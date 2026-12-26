"""Balance-sheet observations, reconciled totals and liquidity buckets."""
import json
import re
from datetime import date
from analyze import DataError, cents, dollars
from markdown_inputs import table, money_or_unknown


def asset_bucket(account: str) -> str:
    name = account.lower()
    if "401(k)" in name or re.search(r"\bira\b", name):
        return "Retirement"
    if "health savings" in name or re.search(r"\bhsa\b", name):
        return "HSA (restricted)"
    if "espp" in name:
        return "ESPP contributions"
    if "taxable brokerage" in name:
        return "Taxable investments"
    if "crypto" in name or "bitcoin" in name:
        return "Crypto"
    if name in {"checking", "savings", "additional deposit account", "cash balance"}:
        return "Bank / payment-app cash"
    return "Other assets"



def snapshot_data(text: str, source_date: str) -> dict:
    date.fromisoformat(source_date)
    assets, liabilities, holdings = [], [], []
    for row in table(text, "Assets"):
        value = money_or_unknown(row["Value USD"])
        if value is not None and value < 0:
            raise DataError("Asset values must be nonnegative")
        assets.append({"provider": row["Provider"], "account": row["Account nickname"],
                       "value_cents": value, "bucket": asset_bucket(row["Account nickname"]),
                       "note": row["Observation / limitation"]})
    for row in table(text, "Liabilities"):
        value = money_or_unknown(row["Balance USD"])
        if value is not None and value < 0:
            raise DataError("Liabilities must be positive balances, not signed cash movements")
        name = row["Account nickname"]
        kind = "Student loans" if "student loan" in name.lower() else (
            "Other loans" if "loan" in name.lower() else "Card balances")
        liabilities.append({"provider": row["Provider"], "account": name,
                            "value_cents": value, "kind": kind, "note": row["Notes"]})
    types = {row["Holding"].upper(): row["Asset type"]
             for row in table(text, "Dashboard holding classifications", required=False)}
    if any(value not in {"cash", "stock", "fund", "other"} for value in types.values()):
        raise DataError("Invalid holding classification")
    for row in table(text, "Accessible cash and investments", required=False):
        holdings.append({"account": row["Taxable account"], "symbol": row["Holding"],
                         "value_cents": cents(row["Value USD"]), "quantity": row["Quantity"],
                         "basis_cents": money_or_unknown(row["Displayed cost basis USD"]),
                         "asset_type": types.get(row["Holding"].upper(),
                                                 "cash" if row["Holding"] == "Cash" else "unknown")})
    total_assets = sum(row["value_cents"] for row in assets if row["value_cents"] is not None)
    total_debt = sum(row["value_cents"] for row in liabilities if row["value_cents"] is not None)
    values = {"Tracked assets": total_assets, "Tracked liabilities": total_debt,
              "Provisional tracked net worth": total_assets - total_debt}
    for label, expected in values.items():
        match = re.search(r"\*\*" + re.escape(label) + r":\s*(\$[\d,.-]+)\.", text)
        if match and cents(match.group(1).rstrip(".")) != expected:
            raise DataError(f"Snapshot's declared {label} disagrees with its account table")
    # Appended later: closed or work-owned accounts kept in the record but not in net worth.
    excluded = {(row["Provider"], row["Account nickname"]) for row in table(text, "Excluded from net worth", required=False)}
    if excluded - {(row["provider"], row["account"]) for row in assets + liabilities}:
        raise DataError("Excluded account is not in the snapshot")
    assets = [row for row in assets if (row["provider"], row["account"]) not in excluded]
    liabilities = [row for row in liabilities if (row["provider"], row["account"]) not in excluded]
    return balance_sheet(assets, liabilities, holdings, source_date)



def balance_sheet(assets: list[dict], liabilities: list[dict], holdings: list[dict],
                  source_date: str) -> dict:
    """Shared derived metrics for preserved snapshots and explicitly mapped current observations."""
    total_assets = sum(row["value_cents"] for row in assets if row["value_cents"] is not None)
    total_debt = sum(row["value_cents"] for row in liabilities if row["value_cents"] is not None)
    buckets = {}
    for row in assets:
        if row["value_cents"] is not None:
            buckets[row["bucket"]] = buckets.get(row["bucket"], 0) + row["value_cents"]
    taxable = buckets.get("Taxable investments", 0)
    if sum(row["value_cents"] for row in holdings) != taxable:
        raise DataError("Taxable holdings and brokerage account totals disagree")
    broker_cash = sum(row["value_cents"] for row in holdings if row["symbol"] == "Cash")
    def bucket_total(name: str) -> int | None:
        if any(row["bucket"] == name and row["value_cents"] is None for row in assets):
            return None
        return buckets.get(name, 0)

    bank_cash = bucket_total("Bank / payment-app cash")
    cash = bank_cash + broker_cash if bank_cash is not None else None
    def debt_total(kind: str) -> int | None:
        rows = [row for row in liabilities if row["kind"] == kind]
        return None if any(row["value_cents"] is None for row in rows) else sum(row["value_cents"] for row in rows)
    stocks = {}
    for row in holdings:
        if row["asset_type"] == "stock":
            stocks[row["symbol"]] = stocks.get(row["symbol"], 0) + row["value_cents"]
    largest = sorted(stocks.items(), key=lambda item: item[1], reverse=True)[:3]
    stock_values = sum(value for _, value in largest)
    unclassified = any(row["asset_type"] == "unknown" and row["value_cents"] > 0 for row in holdings)
    reconciled_holdings = [row for row in holdings if row["asset_type"] != "unknown" and row["value_cents"] > 0]
    reconciled_total = sum(row["value_cents"] for row in reconciled_holdings)
    reconciled_concentration = None
    if unclassified and reconciled_total > 0:
        excluded_accounts = sorted({row["account"] for row in holdings if row["asset_type"] == "unknown" and row["value_cents"] > 0})
        excluded_cents = sum(row["value_cents"] for row in holdings if row["asset_type"] == "unknown" and row["value_cents"] > 0)
        reconciled_concentration = {
            "percent": stock_values / reconciled_total * 100,
            "reconciled_cents": reconciled_total,
            "excluded_cents": excluded_cents,
            "included_accounts": sorted({row["account"] for row in reconciled_holdings}),
            "excluded_accounts": excluded_accounts,
            "stocks": [{"symbol": name, "value_cents": val, "percent": val / reconciled_total * 100}
                       for name, val in largest],
        }
    keys = sorted((row["provider"], row["account"]) for row in assets + liabilities)
    result = {
        "date": source_date, "assets": assets, "liabilities": liabilities, "holdings": holdings,
        "assets_cents": total_assets, "liabilities_cents": total_debt,
        "net_worth_cents": total_assets - total_debt, "cash_before_bills_cents": cash,
        "retirement_cents": bucket_total("Retirement"), "taxable_cents": taxable,
        "taxable_cash_cents": broker_cash,
        "card_balances_cents": debt_total("Card balances"),
        "student_loans_cents": debt_total("Student loans"),
        "concentration_percent": stock_values / taxable * 100 if taxable > 0 and not unclassified else None,
        "concentration_names": [name for name, _ in largest],
        "buckets": [{"name": key, "value_cents": value} for key, value in buckets.items()],
        "unvalued_rows": [row for row in assets + liabilities if row["value_cents"] is None],
        "scope_signature": json.dumps(keys),
    }
    if reconciled_concentration is not None:
        result["reconciled_concentration"] = reconciled_concentration
    return result



def liquidity_groups(snapshot: dict) -> list[dict]:
    buckets = {row["name"]: row["value_cents"] for row in snapshot["buckets"]}
    def known_bucket(name: str) -> int | None:
        if any(row.get("bucket") == name and row["value_cents"] is None for row in snapshot["unvalued_rows"]):
            return None
        return buckets.get(name, 0)
    groups = [
        {"name": "Cash before bills", "value_cents": snapshot["cash_before_bills_cents"],
         "note": "Immediately held cash, but not all earmarked/available for emergencies.", "level": "cash"},
    ]
    if snapshot["cash_before_bills_cents"] is None and snapshot.get("synced_cash"):
        sc = snapshot["synced_cash"]
        excluded_note = (f"Excludes {dollars(sc['excluded_manual_cents'])} in older manual/stale accounts "
                         f"({', '.join(sc['excluded_manual_accounts'])})." if sc["excluded_manual_accounts"]
                         else "Live Plaid bank accounts only.")
        groups.append({"name": "Synced bank cash", "value_cents": sc["cents"],
                       "note": f"Live Plaid checking/savings ({', '.join(sc['accounts'])}). {excluded_note}", "level": "cash"})
    groups.extend([
        {"name": "Taxable assets requiring a sale",
         "value_cents": snapshot["taxable_cents"] - snapshot["taxable_cash_cents"],
         "note": "Market-dependent; sales may create taxes.", "level": "market"},
        {"name": "HSA / qualified-purpose assets", "value_cents": known_bucket("HSA (restricted)"),
         "note": "Restricted-purpose assets, not an ordinary spending account.", "level": "restricted"},
        {"name": "Retirement accounts", "value_cents": snapshot["retirement_cents"],
         "note": "Long-term retirement wealth, not routine checking cash.", "level": "restricted"},
        {"name": "ESPP contributions / plan balance", "value_cents": buckets.get("ESPP contributions", 0),
         "note": "Not an anticipated discount gain or an already recorded sale.", "level": "plan"},
    ])
    for name in ("Crypto", "Other assets"):
        if name in buckets:
            groups.append({"name": name, "value_cents": buckets[name],
                           "note": "Separately tracked; liquidity/valuation may vary.", "level": "other"})
    return groups
