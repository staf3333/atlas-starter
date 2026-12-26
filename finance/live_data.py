"""Overlay explicitly mapped Production observations without altering historical records."""

from copy import deepcopy
from datetime import date, datetime, timedelta, timezone
from decimal import Decimal, ROUND_HALF_UP
import hashlib

from analyze import BANKS, DataError, Transaction, inside, load_json, merchant_name, summarize
from plaid_sync import number, read_state, state_path
import user_edits


def amount(value, currency: str | None) -> int | None:
    if value is None or currency != "USD":
        return None
    number(value)
    result = int((Decimal(str(value)) * 100).quantize(Decimal("1"), rounding=ROUND_HALF_UP))
    if abs(result) > 2**53 - 1:
        raise DataError("Plaid amount exceeds the dashboard's safe range")
    return result


def observed(item: dict, at: datetime) -> tuple[str, bool]:
    stamp = item.get("last_success")
    if not stamp:
        return "Never synced", True
    fetched = datetime.fromisoformat(stamp)
    if fetched.tzinfo is None or fetched > at + timedelta(minutes=5):
        raise DataError("Invalid Plaid fetch timestamp")
    stale = bool(item.get("error")) or at - fetched > timedelta(hours=24)
    return stamp, stale


def mapped_sources(state: dict, config: dict, snapshot: dict) -> tuple[list, list[str]]:
    if config.get("version") != 1:
        raise DataError("Unsupported live account mapping version")
    targets = {(side, row["provider"], row["account"])
               for side in ("assets", "liabilities") for row in snapshot[side]}
    selected, warnings, used_sources, used_targets = [], [], set(), set()
    for entry in config["accounts"]:
        source = (entry["item"], entry["account_id"])
        target = (entry["side"], entry["provider"], entry["account"])
        if source in used_sources or target in used_targets or target not in targets:
            raise DataError("Duplicate or unknown account in live mapping")
        used_sources.add(source)
        used_targets.add(target)
        item = state["items"].get(entry["item"])
        account = next((a for a in item["accounts"] if a["account_id"] == entry["account_id"]), None) if item else None
        if account and (account["type"] != entry["type"] or account.get("subtype") != entry["subtype"]):
            raise DataError("Mapped Plaid account type changed; review live mapping")
        if not account:
            warnings.append(f"{entry['provider']} / {entry['account']}: mapped source missing; balance is unknown.")
        selected.append((entry, item, account))
    ignored = {(row["item"], row["account_id"]) for row in config.get("ignored", [])}
    if ignored & used_sources or len(ignored) != len(config.get("ignored", [])):
        raise DataError("Conflicting ignored accounts in live mapping")
    if any(not row.get("reason") for row in config.get("ignored", [])):
        raise DataError("Ignored live accounts require a reason")
    # A newly connected loan replaces the dated manual row for the same lender, but only when
    # both sides are unambiguous (one unmapped loan, one unmapped liability row for that provider).
    for key, item in state["items"].items():
        loans = [a for a in item["accounts"] if a["type"] == "loan" and (key, a["account_id"]) not in used_sources | ignored]
        rows = [row for row in snapshot["liabilities"] if ("liabilities", row["provider"], row["account"]) not in used_targets
                and row["provider"].lower() in item["institution"].lower()]
        if len(loans) == 1 and len(rows) == 1:
            account, row = loans[0], rows[0]
            entry = {"item": key, "account_id": account["account_id"], "side": "liabilities",
                     "provider": row["provider"], "account": row["account"],
                     "type": account["type"], "subtype": account.get("subtype"), "auto": True}
            used_sources.add((key, account["account_id"]))
            used_targets.add(("liabilities", row["provider"], row["account"]))
            selected.append((entry, item, account))
    for key, item in state["items"].items():
        for account in item["accounts"]:
            if (key, account["account_id"]) not in used_sources | ignored:
                warnings.append(f"{item['institution']} / {account['name']}: unmapped account excluded; review coverage.")
    return selected, warnings


def overlay_balances(snapshot: dict, sources: list, at: datetime,
                     manual_balances: dict | None = None) -> tuple[dict, list[str], list[dict]]:
    from balance_sheet import balance_sheet

    assets, liabilities, holdings = (deepcopy(snapshot[key]) for key in ("assets", "liabilities", "holdings"))
    warnings, coverage = [], []
    mapped = {}
    overrides = {}
    if manual_balances:
        if manual_balances.get("version") != 1 or not isinstance(manual_balances.get("accounts"), dict):
            raise DataError("Unsupported manual balances store version")
        for entry in manual_balances["accounts"].values():
            overrides[(entry["side"], entry["provider"], entry["account"])] = entry
    cash_unknown = False
    synced_cash_cents = 0
    synced_cash_accounts = []
    excluded_cash_cents = 0
    excluded_cash_accounts = []
    for entry, item, account in sources:
        key = (entry["side"], entry["provider"], entry["account"])
        mapped[key] = True
        rows = assets if entry["side"] == "assets" else liabilities
        row = next(r for r in rows if (r["provider"], r["account"]) == key[1:])
        stamp, stale = observed(item, at) if item else ("Missing connection", True)
        balance = account["balances"] if account else {}
        value = amount(balance.get("current"), balance.get("iso_currency_code"))
        if row.get("bucket") == "Bank / payment-app cash":
            if value is None or value < 0 or stale:
                cash_unknown = True
                if value is not None:
                    excluded_cash_cents += value
                excluded_cash_accounts.append(f"{entry['provider']} {entry['account']} (stale)")
            else:
                synced_cash_cents += value
                synced_cash_accounts.append(f"{entry['provider']} {entry['account']}")
        row["value_cents"] = value
        row["note"] = (f"Plaid fetch {stamp}; source balance time {balance.get('last_updated_datetime') or 'not supplied'}."
                       + (" STALE / sync failed." if stale else "")
                       + (" USD valuation unknown." if value is None else ""))
        if item and item.get("error"):
            row["note"] += " " + item["error"]
        coverage.append({"provider": entry["provider"], "account": entry["account"],
                         "basis": "Plaid", "fetched": stamp, "stale": stale, "note": row["note"]})
        if stale or value is None:
            warnings.append(f"{entry['provider']} / {entry['account']}: {row['note']}")
        if row.get("bucket") != "Taxable investments":
            continue
        # Do not display yesterday's securities as though they explain today's balance.
        holdings = [h for h in holdings if h["account"] != entry["provider"]]
        securities = {s["security_id"]: s for s in (item or {}).get("securities", [])}
        positions = []
        for holding in (item or {}).get("holdings", []):
            if not account or holding["account_id"] != account["account_id"]:
                continue
            security = securities.get(holding["security_id"], {})
            valuation = amount(holding.get("institution_value"), holding.get("iso_currency_code"))
            if valuation is None:
                continue
            kind = security.get("type")
            # Money-market funds need a sale/redemption and are not labelled unrestricted cash.
            asset_type = "cash" if kind == "cash" else "stock" if kind == "equity" else (
                "fund" if kind in {"etf", "mutual fund"} else "other" if kind else "unknown")
            positions.append({"account": entry["provider"],
                              "symbol": "Cash" if asset_type == "cash" else security.get("ticker_symbol") or security.get("name") or "Unidentified security",
                              "value_cents": valuation, "quantity": str(holding.get("quantity", "Unknown")),
                              "basis_cents": amount(holding.get("cost_basis"), holding.get("iso_currency_code")),
                              "asset_type": asset_type})
        position_total = sum(h["value_cents"] for h in positions)
        if value is None:
            positions = []
        elif not positions or abs(position_total - value) > 1:
            warnings.append(f"{entry['provider']} / {entry['account']}: holdings missing or do not reconcile; cash and concentration unknown.")
            positions = [{"account": entry["provider"], "symbol": "Unreported / unreconciled holdings",
                          "value_cents": value, "quantity": "Unknown", "basis_cents": None,
                          "asset_type": "unknown"}]
            cash_unknown = True
        elif position_total != value:
            positions.append({"account": entry["provider"], "symbol": "Rounding difference",
                              "value_cents": value - position_total, "quantity": "n/a",
                              "basis_cents": None, "asset_type": "other"})
        if stale:
            cash_unknown = True
        holdings.extend(positions)
    for side, rows in (("assets", assets), ("liabilities", liabilities)):
        for row in rows:
            if (side, row["provider"], row["account"]) not in mapped:
                override = overrides.get((side, row["provider"], row["account"]))
                if override:
                    obs = override["observed"]
                    row["value_cents"] = override["value_cents"]
                    stale = (at.date() - date.fromisoformat(obs)) > timedelta(days=30)
                    note_suffix = f" {override['note']}" if override.get("note") else ""
                    row["note"] = f"MANUAL / observed {obs}; not synced.{note_suffix}"
                    if row.get("bucket") == "Taxable investments":
                        holdings = [h for h in holdings if h["account"] != row["provider"]]
                        if row["value_cents"] is not None and row["value_cents"] > 0:
                            holdings.append({"account": row["provider"],
                                             "symbol": "Unreported / unreconciled holdings",
                                             "value_cents": row["value_cents"], "quantity": "Unknown",
                                             "basis_cents": None, "asset_type": "unknown"})
                            cash_unknown = True
                else:
                    obs = snapshot["date"]
                    stale = True
                    row["note"] = f"MANUAL / observed {obs}; not synced. " + row["note"]
                coverage.append({"provider": row["provider"], "account": row["account"],
                                 "basis": "Manual", "fetched": obs, "stale": stale, "note": row["note"]})
                if row.get("bucket") == "Bank / payment-app cash":
                    cash_unknown = True
                    if row["value_cents"] is not None:
                        excluded_cash_cents += row["value_cents"]
                    excluded_cash_accounts.append(f"{row['provider']} {row['account']} ({obs})")
    manual = sum(row["basis"] == "Manual" for row in coverage)
    if manual:
        dates = sorted({row["fetched"] for row in coverage if row["basis"] == "Manual"})
        date_desc = f"from {dates[0]}" if len(dates) == 1 else f"dated {dates[0]}–{dates[-1]}"
        warnings.append(f"{manual} accounts still use dated manual balances {date_desc}; totals are mixed-date estimates.")
    result = balance_sheet(assets, liabilities, holdings, at.date().isoformat())
    if cash_unknown:
        result["cash_before_bills_cents"] = None
    if synced_cash_accounts:
        result["synced_cash"] = {
            "cents": synced_cash_cents,
            "accounts": synced_cash_accounts,
            "excluded_manual_cents": excluded_cash_cents,
            "excluded_manual_accounts": excluded_cash_accounts,
        }
    if any(row["asset_type"] == "unknown" for row in holdings):
        result["concentration_percent"] = None
        result["concentration_names"] = []
    result["balance_basis"] = "Production + dated manual records"
    return result, warnings, coverage


PURCHASES = {
    "FOOD_AND_DRINK": "Dining", "GENERAL_MERCHANDISE": "Shopping", "TRANSPORTATION": "Transport",
    "TRAVEL": "Travel", "ENTERTAINMENT": "Entertainment", "MEDICAL": "Medical and wellness",
    "PERSONAL_CARE": "Personal", "GENERAL_SERVICES": "Services",
    "HOME_IMPROVEMENT": "Home", "RENT_AND_UTILITIES": "Housing and utilities",
}


def _is_payroll_deposit(description: str, primary: str, detail: str, payroll_payers: set[str]) -> bool:
    upper = description.upper()
    if "REFUND" in upper:
        return False
    if detail == "INCOME_WAGES":
        return True
    matched_payer = bool(payroll_payers and (
        merchant_name(description) in payroll_payers
        or any(len(payer) >= 4 and payer in upper for payer in payroll_payers)))
    if primary == "INCOME":
        return matched_payer or "PAYROLL" in upper or "DIRECT DEP" in upper
    if primary in {"TRANSFER_IN", ""}:
        return matched_payer or "DIRECT DEP" in upper or "PAYROLL" in upper
    return False


def live_transaction(row: dict, entry: dict, item_key: str, payroll_payers: set[str] | None = None) -> Transaction:
    value = amount(row["amount"], row.get("iso_currency_code"))
    if value is None:
        raise DataError("Cannot classify a transaction without a USD amount")
    day = date.fromisoformat(row["date"])
    category = row.get("personal_finance_category") or {}
    primary, detail = category.get("primary", ""), category.get("detailed", "")
    description = row["name"]
    t = Transaction(
        id="plaid-" + hashlib.sha256((item_key + ":" + row["transaction_id"]).encode()).hexdigest()[:24],
        provider=entry["provider"], account=entry["ledger_account"], date=day,
        transaction_date=date.fromisoformat(row.get("authorized_date") or row["date"]),
        posted_date=None if row["pending"] else day, amount_cents=-value,
        description=description, source="Plaid Production", source_row=0,
        date_basis="Plaid posting date", status="pending" if row["pending"] else "posted",
        source_type=detail, source_category=primary,
        kind="unknown_outflow" if value >= 0 else "unknown_inflow",
        review_reason="Plaid category requires review; not automatically income or consumption.")
    upper = description.upper()
    if "CREDIT_CARD_PAYMENT" in detail or (entry["type"] == "credit" and value < 0 and
                                         any(word in upper for word in ("PAYMENT", "AUTOPAY", "AUTOMATIC PAY"))):
        t.kind, t.category = "card_payment", "Card payments"
    elif entry["type"] == "depository" and value < 0 and _is_payroll_deposit(
            description, primary, detail, payroll_payers or set()):
        t.kind, t.category = "income", "Payroll take-home"
    elif primary in {"TRANSFER_IN", "TRANSFER_OUT"}:
        t.category = "Transfers / funding"
    elif primary == "LOAN_PAYMENTS":
        t.kind, t.category = "debt_service", "Loan payments"
    elif primary == "BANK_FEES":
        t.kind, t.category = ("fee" if value >= 0 else "refund"), "Fees and interest"
    elif primary in PURCHASES:
        t.kind, t.category = ("expense" if value >= 0 else "refund"), PURCHASES[primary]
        if detail == "FOOD_AND_DRINK_GROCERIES":
            t.category = "Groceries"
    elif primary == "INCOME" and entry["type"] == "depository" and value < 0:
        t.kind = "income"
        t.category = "Provider-classified income"
    elif detail == "GOVERNMENT_AND_NON_PROFIT_TAX_PAYMENT" and value > 0:
        t.kind, t.category = "tax_payment", "Additional tax payments"
    elif detail == "TRANSFER_OUT_CASH_ADVANCES_AND_LOANS" and value > 0:
        t.kind, t.category = "cash_withdrawal", "Cash withdrawals"
    if t.kind != "unknown_inflow" and t.kind != "unknown_outflow":
        t.review_reason = "Provider category, not user-confirmed; review transfers, reimbursements and merchant credits."
    return t


def extend_spending(summary: dict, ledger: list[dict], manifest: dict, sources: list,
                    at: datetime, edits: dict | None = None) -> tuple[dict, list[dict], list[str], list[dict]]:
    cutoffs = {}
    for row in manifest["canonical_source_files"]:
        key = (row["provider"], row["account_nickname"])
        cutoffs[key] = max(cutoffs.get(key, ""), row["requested_end"])
    manifest_cutoff = max(cutoffs.values()) if cutoffs else None
    live_accounts = {(entry["provider"], entry["ledger_account"])
                     for entry, _, _ in sources if entry.get("ledger_account")}
    expanded = deepcopy(manifest)
    transactions, warnings, boundary = [], [], []
    for row in ledger:
        values = dict(row)
        for field in ("date", "transaction_date", "posted_date"):
            values[field] = date.fromisoformat(values[field]) if values[field] else None
        transactions.append(Transaction(**values))
    payroll_payers = {
        merchant_name(t.description) for t in transactions
        if t.provider in BANKS and t.status == "posted" and t.kind == "income"
        and t.category == "Payroll take-home" and t.amount_cents > 0
    }
    extended = False
    pending = []
    for entry, item, account in sources:
        if not entry.get("ledger_account") or not item or not account or "transactions" not in item["products"]:
            continue
        key = (entry["provider"], entry["ledger_account"])
        if key not in cutoffs:
            raise DataError("Live transaction account lacks a reviewed historical cutoff")
        cutoff = date.fromisoformat(cutoffs[key])
        stamp, stale = observed(item, at)
        if not item.get("last_success"):
            warnings.append(f"{entry['provider']} / {entry['account']}: no synced transactions.")
            continue
        end = min(at.date(), datetime.fromisoformat(stamp).astimezone(at.tzinfo).date())
        # Exports never contain pending authorizations; Plaid drops each one once it posts.
        for row in item.get("transactions", {}).values():
            if row["account_id"] == account["account_id"] and row.get("pending") \
                    and amount(row.get("amount"), row.get("iso_currency_code")) is not None:
                pending.append(live_transaction(row, entry, entry["item"], payroll_payers))
        if end <= cutoff:
            continue
        extended = True
        expanded["canonical_source_files"].append({
            "provider": key[0], "account_nickname": key[1], "requested_start": (cutoff + timedelta(days=1)).isoformat(),
            "requested_end": end.isoformat(), "month_to_date": True})
        if stale or item.get("transaction_status") != "HISTORICAL_UPDATE_COMPLETE":
            warnings.append(f"{entry['provider']} / {entry['account']}: transaction sync stale or history not ready.")
        for row in item.get("transactions", {}).values():
            if row["account_id"] != account["account_id"] or row.get("pending"):
                continue
            posted = date.fromisoformat(row["date"])
            if posted <= cutoff:
                continue
            reason = None
            if posted > end:
                reason = "Transaction is later than its fetched coverage"
            elif row.get("authorized_date") and date.fromisoformat(row["authorized_date"]) <= cutoff:
                reason = "Authorized before historical cutoff; possible export overlap"
            elif amount(row.get("amount"), row.get("iso_currency_code")) is None:
                reason = "Missing USD valuation"
            if reason:
                boundary.append({"provider": key[0], "account": entry["account"], "date": row["date"],
                                 "description": row["name"], "reason": reason})
                continue
            transactions.append(live_transaction(row, entry, entry["item"], payroll_payers))
    edited = user_edits.apply(transactions, edits)
    if not extended and not edited:
        return summary, ledger + [t.data() for t in pending], warnings, boundary
    if extended:
        expanded["observed_on"] = max(summary["as_of"], at.date().isoformat())
    result = {**summary, **summarize(
        transactions + pending, expanded,
        post_cutoff_accounts=live_accounts if extended else None,
        historical_cutoff=manifest_cutoff if extended else None,
    )}
    if extended:
        warnings.append("Plaid activity starts after each reviewed export cutoff; full-month averages require complete source coverage. Unconnected payment apps and other missing sources are not zero.")
    if boundary:
        warnings.append(f"{len(boundary)} cutoff/valuation exceptions excluded from spending pending review.")
    result["limitations"] += warnings
    return result, [t.data() for t in transactions + pending], warnings, boundary


def integrate(root, snapshot: dict, summary: dict, ledger: list[dict], manifest: dict,
              at: datetime | None = None) -> tuple[dict, dict, list[dict], dict]:
    path = inside(root, "plaid/account-map.json")
    if not path.exists() or not state_path(root, "production").exists():
        return snapshot, summary, ledger, {"enabled": False}
    at = at or datetime.now().astimezone()
    state = read_state(root, "production")
    config = load_json(path)
    return integrate_state(state, config, snapshot, summary, ledger, manifest, at)


def integrate_state(state: dict, config: dict, snapshot: dict, summary: dict,
                    ledger: list[dict], manifest: dict, at: datetime, edits: dict | None = None,
                    manual_balances: dict | None = None):
    if state.get("environment") != "production":
        raise DataError("Only Production state may drive the main dashboard")
    sources, warnings = mapped_sources(state, config, snapshot)
    current, balance_warnings, coverage = overlay_balances(snapshot, sources, at, manual_balances)
    spending, records, spending_warnings, boundary = extend_spending(summary, ledger, manifest, sources, at, edits)
    from net_worth_history import estimate
    return current, spending, records, {
        "estimated_history": estimate(current, sources, at.date()),
        "enabled": True, "historical_date": snapshot["date"], "coverage": coverage,
        "warnings": warnings + balance_warnings + spending_warnings,
        "boundary": boundary, "source_count": len(sources),
        "manual_count": sum(row["basis"] == "Manual" for row in coverage),
        "last_success": min((item["last_success"] for item in state["items"].values() if item.get("last_success")), default=None),
    }
