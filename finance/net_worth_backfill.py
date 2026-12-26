"""Rebuild past values for the accounts that bank/card transactions cannot see.

Local-only. Reads private Fidelity activity exports, Fidelity/Schwab statements, the dated
snapshot, Plaid investment rows, and Loan Servicer payments. The only network request is for public
daily closes, by ticker symbol. Output: private/atlas/net-worth-backfill.json, a daily series
of reconstructed investment and student-loan totals, plus the checks against statement values.

Methods, per account:
- Fidelity brokerage, IRAs, HSA: share counts walked from the 2026-08-31 statement through
  every dated activity row, times daily closes. Cash moves with each row's amount, except
  in-kind share deposits and rollovers.
- Employer 401(k): fund units walked the same way. These collective trusts have no public
  ticker, so unit prices come from the export's own dated trades and statements, bridged
  day to day by a public proxy fund.
- Schwab prior-employer 401(k): no contributions since 2024, so each fund's 2026-09-29
  balance is moved back by that fund's total return. Unpriced funds stay flat.
- SoFi brokerage: 2026-09-30 NVDA shares and cash, walked back through Plaid investment rows.
- Loan Servicer: balance walked back through observed payments' principal.
Everything else (crypto, ESPP contributions, small app balances) stays at today's value.
"""

import argparse
import csv
from datetime import date, datetime, timedelta, timezone
from decimal import Decimal
import hashlib
import io
import json
import math
from pathlib import Path
import re
import time
import urllib.request

from analyze import DataError, cents, inside, load_json

START, ANCHOR, END = date(2025, 1, 1), date(2026, 8, 31), date(2026, 9, 30)
CORE = {"FCASH", "SPAXX", "FDRXX"}
IN_KIND = ("CONVERSION SHARES DEPOSITED", "ROLLOVER SHARES", "NORMAL DISTRIBUTION")
PERSONAL = {"INDIVIDUAL": ("Individual", "Taxable brokerage"), "ROTH": ("ROTH IRA", "Roth IRA"),
            "TRADITIONAL": ("Traditional IRA", "Traditional IRA"),
            "HEALTH SAVINGS": ("Health Savings Account", "Health savings account")}
# Public funds tracking each collective trust's mandate; used only between observed unit prices.
PROXY_401K = {"VANG RUS 1000 GR TR": "VONG", "VANG RUS 1000 VAL TR": "VONV", "VANG 500 INDEX TRUST": "VOO",
              "VANG 500 IDX IS SEL": "VOO", "SMID CAP VALUE ACCT": "IJJ", "INTL VALUE ACCOUNT": "EFV",
              "INTL GROWTH ACCOUNT": "EFG", "PIMCO TOTAL RETURN": "PTTRX", "FID CONTRA POOL CL S": "FCNTX",
              "FID GR CO POOL CL S": "FDGRX"}
HEADER = ["Run Date", "Account", "Account Number", "Action", "Symbol", "Description", "Type", "Price ($)",
          "Quantity", "Commission ($)", "Fees ($)", "Accrued Interest ($)", "Amount ($)", "Settlement Date"]


def days():
    day = START
    while day <= END:
        yield day
        day += timedelta(days=1)


def number(text: str) -> float:
    return float(text.replace("$", "").replace(",", ""))


def fund_key(text: str) -> str:
    return re.sub(r"\s+", " ", text).strip().upper()


# ---------- public prices ----------

def closes(symbols: set[str], cache: Path, fetch=None) -> dict:
    """{symbol: {iso_date: (close, adjclose)}}, cached; only ticker symbols leave the machine."""
    stored = json.loads(cache.read_text()) if cache.exists() else {}
    fetch = fetch or yahoo
    for symbol in sorted(symbols - set(stored)):
        stored[symbol] = fetch(symbol)
        time.sleep(0.3)
    cache.write_text(json.dumps(stored))
    return {s: {d: tuple(v) for d, v in stored[s].items()} for s in symbols}


def yahoo(symbol: str) -> dict:
    start = int(datetime(2024, 12, 15, tzinfo=timezone.utc).timestamp())
    end = int(datetime.combine(END + timedelta(days=5), datetime.min.time(), timezone.utc).timestamp())
    request = urllib.request.Request(
        f"https://query1.finance.yahoo.com/v8/finance/chart/{symbol}?period1={start}&period2={end}&interval=1d",
        headers={"User-Agent": "Mozilla/5.0"})
    with urllib.request.urlopen(request, timeout=30) as response:
        result = json.load(response)["chart"]["result"][0]
    quote, adjusted = result["indicators"]["quote"][0]["close"], result["indicators"]["adjclose"][0]["adjclose"]
    out = {}
    for stamp, close, adj in zip(result["timestamp"], quote, adjusted):
        if close is not None and adj is not None:
            out[datetime.fromtimestamp(stamp, timezone.utc).date().isoformat()] = [close, adj]
    if len(out) < 300:
        raise DataError(f"Too little price history for {symbol}")
    return out


def daily(series: dict, index: int = 0) -> dict[date, float]:
    """Carry the last close across weekends and holidays."""
    known = sorted(series.items())
    out, at, last = {}, 0, known[0][1][index]
    for day in days():
        while at < len(known) and known[at][0] <= day.isoformat():
            last, at = known[at][1][index], at + 1
        out[day] = last
    return out


# ---------- Fidelity sources ----------

def fidelity_rows(root: Path) -> list[dict]:
    inventory = load_json(inside(root, "exports/history-2025-2026/collection.json"))
    rows = []
    for entry in inventory["sources"]:
        if entry["provider"] != "Fidelity" or entry.get("integration_status", "").startswith("duplicate"):
            continue
        raw = inside(root, entry["file"]).read_bytes()
        if hashlib.sha256(raw).hexdigest() != entry["sha256"]:
            raise DataError(f"Fidelity source hash changed: {entry['file']}")
        parsed = list(csv.reader(io.StringIO(raw.decode("utf-8-sig"))))
        if len(parsed) < 3 or parsed[2] != HEADER:
            raise DataError(f"Fidelity header changed: {entry['file']}")
        for line in parsed[3:]:
            if len(line) == len(HEADER) and re.fullmatch(r"\d{2}/\d{2}/\d{4}", line[0]):
                row = dict(zip(HEADER, line))
                rows.append({"date": datetime.strptime(row["Run Date"], "%m/%d/%Y").date(),
                             "account": row["Account"], "action": row["Action"], "symbol": row["Symbol"].strip(),
                             "description": fund_key(row["Description"]),
                             "quantity": float(Decimal(row["Quantity"] or "0")),
                             "amount_cents": cents(row["Amount ($)"]) if row["Amount ($)"] else 0})
    return rows


def pdf_text(path: Path) -> str:
    from pypdf import PdfReader  # local-only dependency
    return "\n".join(page.extract_text() or "" for page in PdfReader(path).pages)


def personal_statement(text: str) -> dict:
    """{account: {ending, begin_period, begin_ytd, holdings: {symbol: (quantity, price)}}}."""
    out, current, holdings = {}, None, False
    lines = text.splitlines()
    for i, line in enumerate(lines):
        header = re.match(r".* - (INDIVIDUAL|ROTH|TRADITIONAL|HEALTH SAVINGS)", line)
        if header and i and "Account #" in lines[i - 1]:
            current = out.setdefault(PERSONAL[header.group(1)][0], {"holdings": {}})
            holdings = line.rstrip().endswith(("Holdings", "INDIVIDUAL", "ACCOUNT"))
            continue
        if current is None:
            continue
        money = re.findall(r"-?\$?[\d,]+\.\d{2}|-(?=\s|$)", line)
        if line.startswith("Beginning Account Value") and "begin_period" not in current:
            current["begin_period"] = round(number(money[0]) * 100)
            current["begin_ytd"] = round(number(money[1]) * 100) if len(money) > 1 and money[1] != "-" else 0
        elif line.startswith("Ending Account Value ") and "Incl" not in line and "ending" not in current:
            current["ending"] = round(number(money[0]) * 100)
        ticker = re.search(r"\(([A-Z]{2,5})\)\s*(.*)$", line)
        if ticker and holdings and ticker.group(1) not in CORE | {"EY", "EAI"}:
            tokens = re.findall(r"-|\$?[\d,]+\.\d+|\b\d+\b", ticker.group(2))
            j = i
            while len(tokens) < 3 and j + 1 < len(lines):
                j += 1
                tokens += re.findall(r"-|\$?[\d,]+\.\d+|\b\d+\b", lines[j])
            quantity, price = number(tokens[1]), number(tokens[2])
            held = current["holdings"].get(ticker.group(1), (0.0, price))
            current["holdings"][ticker.group(1)] = (held[0] + quantity, price)
    return out


def plan_statement(text: str) -> dict:
    """401(k) {fund: (units_begin, units_end, price_begin, price_end)} and period totals."""
    funds, pending = {}, []
    for line in text.splitlines():
        values = re.findall(r"\$?[\d,]+\.\d+", line)
        name = re.sub(r"\$?[\d,]+\.\d+", "", line).strip()
        if len(values) == 6:
            key = fund_key(" ".join(pending[-2:] + [name]) if name else " ".join(pending[-2:]))
            match = next((k for k in PROXY_401K if k.replace(" ", "") in key.replace(" ", "")), None)
            if match:
                funds[match] = tuple(number(v) for v in values[:4])
            pending = []
        elif line.strip():
            pending.append(line.strip())
    totals = {}
    for label in ("Beginning Balance", "Ending Balance"):
        found = re.search(label + r" \$([\d,]+\.\d{2})\n", text)
        totals[label] = round(number(found.group(1)) * 100)
    return {"funds": funds, "begin_cents": totals["Beginning Balance"], "end_cents": totals["Ending Balance"]}


# ---------- reconstruction ----------

def schwab_statement(text: str) -> dict[date, int]:
    """Quarterly Schwab plan statement: Beginning/Ending Value for the period and the year."""
    period = re.search(r"Period covered: (\w+ \d+, \d{4}) TO (\w+ \d+, \d{4})", text)
    start, end = (datetime.strptime(v.title(), "%B %d, %Y").date() for v in period.groups())
    begin = [cents(v) for v in re.search(r"Beginning Value \$([\d,]+\.\d{2}) \$([\d,]+\.\d{2})", text).groups()]
    ending = cents(re.search(r"Ending Value \$([\d,]+\.\d{2})", text).group(1))
    return {start - timedelta(days=1): begin[0], date(start.year - 1, 12, 31): begin[1], end: ending}


def walk(anchor_day: date, anchor: dict, deltas: dict[date, dict]) -> dict[date, dict]:
    """Positions on each day, from anchor positions and per-day changes on both sides of it."""
    out, state = {}, dict(anchor)
    for day in sorted(d for d in days() if d >= anchor_day):
        if day > anchor_day:
            for key, change in deltas.get(day, {}).items():
                state[key] = state.get(key, 0) + change
        out[day] = dict(state)
    state = dict(anchor)
    for day in sorted((d for d in days() if d < anchor_day), reverse=True):
        for key, change in deltas.get(day + timedelta(days=1), {}).items():
            state[key] = state.get(key, 0) - change
        out[day] = dict(state)
    return out


def fidelity_personal(rows, statement, prices) -> dict[str, dict[date, int]]:
    out = {}
    for account, info in statement.items():
        held = {s: q for s, (q, _) in info["holdings"].items()}
        cash = info["ending"] / 100 - sum(q * p for q, p in info["holdings"].values())
        deltas = {}
        for row in rows:
            if row["account"] != account:
                continue
            change = deltas.setdefault(row["date"], {})
            symbol, quantity = row["symbol"], row["quantity"]
            if row["action"].startswith(IN_KIND) and symbol:
                change[symbol] = change.get(symbol, 0) + quantity
                continue
            change["$"] = change.get("$", 0) + row["amount_cents"] / 100
            if symbol in CORE:
                change["$"] += quantity
            elif symbol and quantity:
                change[symbol] = change.get(symbol, 0) + quantity
        positions = walk(ANCHOR, {**held, "$": cash}, deltas)
        out[account] = {day: round(100 * (p.get("$", 0) + sum(q * prices[s][day] for s, q in p.items() if s != "$" and abs(q) > 1e-6)))
                        for day, p in positions.items()}
    return out


def bridged(observed: dict[date, float], proxy: dict[date, float]) -> dict[date, float]:
    """Proxy-shaped daily path that passes exactly through every observed unit price."""
    points = sorted((d, math.log(p / proxy[d])) for d, p in observed.items() if START <= d <= END)
    out = {}
    for day in days():
        before = [x for x in points if x[0] <= day]
        after = [x for x in points if x[0] >= day]
        if not before:
            gap = after[0][1]
        elif not after:
            gap = before[-1][1]
        else:
            (d0, g0), (d1, g1) = before[-1], after[0]
            gap = g0 if d0 == d1 else g0 + (g1 - g0) * (day - d0).days / (d1 - d0).days
        out[day] = proxy[day] * math.exp(gap)
    return out


def employer_401k(rows, statement, prices) -> dict[date, int]:
    deltas, observed = {}, {fund: {} for fund in PROXY_401K}
    for row in rows:
        if row["account"] != "EMPLOYER 401K PLAN" or row["description"] not in PROXY_401K:
            continue
        fund = row["description"]
        if row["quantity"]:
            change = deltas.setdefault(row["date"], {})
            change[fund] = change.get(fund, 0) + row["quantity"]
            if abs(row["quantity"]) > 0.01:
                observed[fund][row["date"]] = abs(row["amount_cents"] / 100 / row["quantity"])
    anchor = {}
    for fund, (_, units, begin_price, end_price) in statement["funds"].items():
        anchor[fund] = units
        observed[fund][date(2026, 7, 31)] = begin_price
        observed[fund][ANCHOR] = end_price
    positions = walk(ANCHOR, anchor, deltas)
    paths = {fund: bridged(observed[fund], daily(prices[PROXY_401K[fund]], 1)) if observed[fund] else None
             for fund in PROXY_401K}
    return {day: round(100 * sum(q * paths[f][day] for f, q in p.items() if paths.get(f) and abs(q) > 1e-6))
            for day, p in positions.items()}


def schwab(text: str, prices) -> tuple[dict[date, int], int]:
    funds = re.findall(r"\n([A-Z]{4,5})\n[^\n]*\n[^\n]*\n\$([\d,]+\.\d{2})", text)
    total = round(number(re.search(r"All Accounts\n\$([\d,]+\.\d{2})", text).group(1)) * 100)
    priced = {s: round(number(v) * 100) for s, v in funds if s in prices}
    flat = total - sum(priced.values())
    anchor = date(2026, 9, 29)
    paths = {s: daily(prices[s], 1) for s in priced}
    return {day: flat + sum(round(v * paths[s][day] / paths[s][anchor]) for s, v in priced.items()) for day in days()}, total


def sofi_brokerage(snapshot_holdings, item, prices) -> dict[date, int]:
    rows = [h for h in snapshot_holdings if h["account"] == "SoFi"]
    shares = {h["symbol"]: float(str(h["quantity"]).replace(",", "")) for h in rows if h["symbol"] != "Cash"}
    cash = sum(h["value_cents"] for h in rows if h["symbol"] == "Cash") / 100
    tickers = {s["security_id"]: s.get("ticker_symbol") for s in item.get("securities", [])}
    deltas = {}
    for row in (item.get("investment_activity") or {}).get("rows", []):
        change = deltas.setdefault(date.fromisoformat(row["date"]), {})
        symbol = tickers.get(row.get("security_id"))
        if row["type"] in ("buy", "sell") and symbol in shares:
            change[symbol] = change.get(symbol, 0) + row["quantity"]
        # Plaid investment amounts are positive when cash leaves the account.
        change["$"] = change.get("$", 0) - row["amount"]
    positions = walk(END, {**shares, "$": cash}, deltas)
    return {day: round(100 * (p["$"] + sum(q * prices[s][day] for s, q in p.items() if s != "$"))) for day, p in positions.items()}


def student_loans(root: Path, balance: int) -> dict[date, int]:
    observed = {}
    for path in sorted((root / "exports").glob("loan-payments-observed-*.csv")):
        for row in csv.DictReader(path.open()):
            observed[datetime.strptime(row["Payment Date"], "%m/%d/%Y").date()] = (cents(row["Payment Amount"]), cents(row["Applied to Principal"]))
    share = sum(p for _, p in observed.values()) / sum(a for a, _ in observed.values())
    payments = {d: p for d, (_, p) in observed.items()}
    history = load_json(inside(root, "exports/history-2025-2026/loan-last-payments.json"))["observations"]
    for row in history:
        day = date.fromisoformat(row["effective_date"])
        if day < min(observed):
            payments.setdefault(day, round(row["amount_cents"] * share))
    deltas = {d: {"$": -p} for d, p in payments.items()}
    return {day: round(p["$"]) for day, p in walk(END, {"$": balance}, deltas).items()}


def build(root: Path, state: dict, snapshot: dict, fetch=None) -> dict:
    rows = fidelity_rows(root)
    personal = personal_statement(pdf_text(inside(root, "statements/fidelity-personal-2026-08-31.pdf")))
    plan = plan_statement(pdf_text(inside(root, "statements/fidelity-employer-401k-2026-08-31.pdf")))
    schwab_text = load_json(inside(root, "exports/schwab-retirement-positions-2026-09-30.json"))["text"]
    sofi_item = next(i for i in state["items"].values() if i.get("institution") == "SoFi" and i.get("investment_activity"))
    symbols = {s for a in personal.values() for s in a["holdings"]} | {r["symbol"] for r in rows if r["symbol"] and r["symbol"] not in CORE}
    symbols |= set(PROXY_401K.values()) | {"NVDA"} | set(re.findall(r"\n([A-Z]{4,5})\n", schwab_text)) - {"TSVA"}
    raw = closes(symbols, inside(root, "atlas/prices.json"), fetch)
    prices = {s: daily(v) for s, v in raw.items()}
    schwab_values, schwab_total = schwab(schwab_text, raw)
    value = {(r["provider"], r["account"]): r["value_cents"] for r in snapshot["assets"] + snapshot["liabilities"]}
    accounts = {("Fidelity", PERSONAL_NAME[a]): v for a, v in fidelity_personal(rows, personal, prices).items()}
    accounts[("Fidelity", "Employer 401(k)")] = employer_401k(rows, plan, raw)
    accounts[("Schwab retirement", "Prior employer 401(k)")] = schwab_values
    accounts[("SoFi", "Taxable brokerage")] = sofi_brokerage(snapshot["holdings"], sofi_item, prices)
    loans = {("Loan Servicer", "Federal student loans"): student_loans(root, value[("Loan Servicer", "Federal student loans")])}
    checks = []
    for account, info in personal.items():
        series = accounts[("Fidelity", PERSONAL_NAME[account])]
        checks += [{"account": PERSONAL_NAME[account], "date": "2025-12-31", "statement_cents": info["begin_ytd"], "rebuilt_cents": series[date(2025, 12, 31)]},
                   {"account": PERSONAL_NAME[account], "date": "2026-07-31", "statement_cents": info["begin_period"], "rebuilt_cents": series[date(2026, 7, 31)]}]
    statement = inside(root, "statements/schwab-retirement-2026-06-30.pdf")
    for day, amount in (schwab_statement(pdf_text(statement)) if statement.exists() else {}).items():
        checks.append({"account": "Schwab 401(k)", "date": day.isoformat(), "statement_cents": amount, "rebuilt_cents": schwab_values[day]})
    checks.append({"account": "Employer 401(k)", "date": "2026-07-31", "statement_cents": plan["begin_cents"], "rebuilt_cents": accounts[("Fidelity", "Employer 401(k)")][date(2026, 7, 31)]})
    for key in [("Fidelity", "Taxable brokerage"), ("Fidelity", "Employer 401(k)"), ("Schwab retirement", "Prior employer 401(k)"), ("SoFi", "Taxable brokerage")]:
        checks.append({"account": " / ".join(key), "date": END.isoformat(), "statement_cents": value[key], "rebuilt_cents": accounts[key][END]})
    return {"version": 1, "start": START.isoformat(), "end": END.isoformat(),
            "generated_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
            "assets": [list(k) for k in accounts], "liabilities": [list(k) for k in loans], "checks": checks,
            "points": [[d.isoformat(), sum(s[d] for s in accounts.values()), sum(s[d] for s in loans.values())] for d in days()]}


PERSONAL_NAME = {code: name for code, name in PERSONAL.values()}


def main():
    import sys
    sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
    from dashboard_data import build_data
    from plaid_sync import DEFAULT_ROOT, read_state
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--private-root", type=Path, default=DEFAULT_ROOT)
    root = parser.parse_args().private_root.absolute()
    snapshot = build_data(root, include_live=False)["snapshot"]
    result = build(root, read_state(root, "production"), snapshot)
    inside(root, "atlas/net-worth-backfill.json").write_text(json.dumps(result))
    for check in result["checks"]:
        gap = check["rebuilt_cents"] - check["statement_cents"]
        print(f"{check['account']:<40} {check['date']}  off by {gap / max(1, check['statement_cents']):+.1%}")
    print(f"Wrote {len(result['points'])} days, {result['start']} to {result['end']}.")


if __name__ == "__main__":
    main()
