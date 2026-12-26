"""Net worth over time.

Two kinds of history, never mixed silently:
- recorded: one exact point per day, saved by the worker after each sync.
- estimated: today's balances walked backward through posted bank/card transactions.
  Cash and card debt are reconstructed; investments and unsynced accounts are held at
  today's value, so market moves before today are not shown.
- reconstructed: the estimate with investment accounts and student loans replaced by the
  offline backfill (statements, trades and public prices; see net_worth_backfill.py).
"""

from datetime import date, timedelta

from live_data import amount

CASH = "Bank / payment-app cash"


def point(snapshot: dict, day: str, complete: bool) -> dict:
    buckets = {row["name"]: row["value_cents"] for row in snapshot["buckets"]}
    return {"date": day, "net_worth_cents": snapshot["net_worth_cents"],
            "assets_cents": snapshot["assets_cents"], "liabilities_cents": snapshot["liabilities_cents"],
            "cash_cents": buckets.get(CASH, 0), "cards_cents": snapshot.get("card_balances_cents"),
            "complete": complete}


def record(history: dict | None, new: dict) -> dict:
    """Keeps one point per date; a complete point is never replaced by an incomplete one."""
    history = dict(history or {})
    old = history.get(new["date"])
    if old is None or new["complete"] or not old["complete"]:
        history[new["date"]] = new
    return history


def estimate(snapshot: dict, sources: list, today: date) -> dict | None:
    """Daily [date, net_worth, cash, card_debt] in cents, from the shared transaction start to yesterday."""
    deltas, starts, accounts = {}, [], 0
    for entry, item, account in sources:
        if not item or not account or account.get("type") not in ("depository", "credit"):
            continue
        if "transactions" not in item.get("products", []) or not item.get("last_success"):
            continue
        rows = list(item.get("transactions", {}).values())
        if not rows:
            continue
        starts.append((min(row["date"] for row in rows), f"{entry['provider']} / {entry['account']}"))
        accounts += 1
        for row in rows:
            if row["account_id"] != account["account_id"] or row.get("pending"):
                continue
            cents = amount(row["amount"], row.get("iso_currency_code"))
            if cents is None:
                continue
            nw, cash, cards = deltas.get(row["date"], (0, 0, 0))
            # Plaid amounts are positive for money leaving the account (or debt added to a card).
            if entry["side"] == "assets":
                deltas[row["date"]] = (nw + cents, cash + cents, cards)
            else:
                deltas[row["date"]] = (nw + cents, cash, cards - cents)
    if not accounts:
        return None
    # Before an account's first transaction its balance is held flat (exact for newly opened accounts).
    start = date.fromisoformat(min(day for day, _ in starts))
    late = sorted({f"{name} from {day}" for day, name in starts if date.fromisoformat(day) > start + timedelta(days=45)})
    nw, cash = snapshot["net_worth_cents"], dict((r["name"], r["value_cents"]) for r in snapshot["buckets"]).get(CASH, 0)
    cards = snapshot.get("card_balances_cents")
    points, day = [], today
    while day > start:
        change = deltas.get(day.isoformat(), (0, 0, 0))
        nw, cash = nw + change[0], cash + change[1]
        cards = None if cards is None else cards + change[2]
        day -= timedelta(days=1)
        points.append([day.isoformat(), nw, cash, cards])
    points.reverse()
    return {"start": start.isoformat(), "accounts": accounts, "late_accounts": late, "points": points}


def reconstruct(backfill: dict | None, snapshot: dict, estimated: dict | None) -> dict | None:
    """Daily [date, net_worth] in cents: estimate - today's backfilled accounts + their rebuilt values."""
    if not backfill or not estimated:
        return None
    value = {(row["provider"], row["account"]): row["value_cents"] for row in snapshot["assets"] + snapshot["liabilities"]}
    keys = [tuple(k) for k in backfill["assets"] + backfill["liabilities"]]
    if any(value.get(k) is None for k in keys):
        return None
    today = sum(value[tuple(k)] for k in backfill["assets"]) - sum(value[tuple(k)] for k in backfill["liabilities"])
    walked = {row[0]: row[1] for row in estimated["points"]}
    points = [[day, walked[day] - today + assets - loans] for day, assets, loans in backfill["points"] if day in walked]
    return {"start": points[0][0], "generated_at": backfill["generated_at"], "points": points} if points else None


def series(recorded: dict | None, today_point: dict, estimated: dict | None, manual: list[dict],
           reconstructed: dict | None = None) -> dict:
    points = record(recorded, today_point)
    return {"recorded": [points[key] for key in sorted(points)], "estimated": estimated, "reconstructed": reconstructed,
            "manual": [{"date": row["date"], "net_worth_cents": row["net_worth_cents"]} for row in manual]}
