"""Reconcile historical provider exports into a private, period-filterable flow view."""

from __future__ import annotations

import hashlib
import json
import csv
import io
from collections import Counter, defaultdict
import calendar
from copy import deepcopy
from datetime import date
from pathlib import Path

from analyze import (BANKS, CONSUMPTION, DataError, apply_rules, inside, load_json,
                     cents, normalize, source_rows, write_private)
from fidelity_history import activity as fidelity_activity, period as fidelity_period

HISTORY = "exports/history-2025-2026/collection.json"
SUPPLEMENTAL = {"Capital One", "Loan Servicer", "Venmo"}
FIELDS = ("spending", "card_spending", "direct_spending", "app_spending", "payroll_cash",
          "other_income", "asset_receipts", "unknown_receipts", "bank_inflows",
          "bank_outflows", "card_settlement", "debt_service", "extra_taxes",
          "cash_withdrawals", "bank_transfers", "unknown_outflows", "app_funding")


def identity(t) -> tuple:
    return (t.provider, t.account, t.date, t.amount_cents, t.description, t.source_type, t.status)


def read_entry(root: Path, entry: dict) -> list:
    raw = inside(root, entry["file"]).read_bytes()
    if hashlib.sha256(raw).hexdigest() != entry["sha256"]:
        raise DataError(f"Historical source hash changed: {entry['file']}")
    if entry.get("original_source_file"):
        original = inside(root, entry["original_source_file"]).read_bytes()
        if hashlib.sha256(original).hexdigest() != entry["original_source_sha256"]:
            raise DataError(f"Original provider source changed: {entry['original_source_file']}")
    rows = source_rows(raw, entry["provider"])
    if len(rows) != entry["row_count"]:
        raise DataError(f"Historical source row count changed: {entry['file']}")
    first = date.fromisoformat(entry["requested_start"])
    last = date.fromisoformat(entry["requested_end"])
    if first > last:
        raise DataError(f"Historical source range reversed: {entry['file']}")
    result = []
    for number, row in enumerate(rows, 1):
        try:
            transaction = normalize(row, entry, number)
        except (ValueError, KeyError) as error:
            raise DataError(f"{entry['file']}, row {number}: {error}") from error
        if not first <= transaction.date <= last:
            raise DataError(f"Historical row outside declared period: {entry['file']}, row {number}")
        result.append(transaction)
    return result


def load_history(root: Path) -> tuple[list, dict]:
    inventory = load_json(inside(root, HISTORY))
    if inventory["version"] != 1:
        raise DataError("Unsupported historical inventory")
    old = load_json(inside(root, "exports/coverage-2026-09-30.json"))
    selected = []
    ranges = defaultdict(list)
    for entry in inventory["sources"]:
        if entry["provider"] in {"SoFi Invest", "Fidelity"} or entry.get("requested_start") is None:
            continue
        if entry.get("integration_status", "").startswith(("superseded", "duplicates")):
            continue
        if entry["provider"] == "Venmo" and not entry["file"].endswith("-provider.csv"):
            continue
        start, end = date.fromisoformat(entry["requested_start"]), date.fromisoformat(entry["requested_end"])
        key = (entry["provider"], entry["account_nickname"])
        if any(start <= right and end >= left for left, right in ranges[key]):
            raise DataError(f"Overlapping historical exports: {key}")
        ranges[key].append((start, end))
        selected.extend(read_entry(root, entry))
    for entry in old["canonical_source_files"]:
        if entry["provider"] not in SUPPLEMENTAL:
            continue
        existing = ranges[entry["provider"], entry["account_nickname"]]
        first, last = date.fromisoformat(entry["requested_start"]), date.fromisoformat(entry["requested_end"])
        if entry["provider"] == "Loan Servicer":
            continue  # The bank loan debit is the counted cash leg; old loan records are splits, not extra payments.
        if any(first <= right and last >= left for left, right in existing):
            continue
        selected.extend(read_entry(root, entry))
        existing.append((first, last))
    policy = load_json(inside(root, "classification-rules.json"))
    apply_rules([t for t in selected if t.status == "posted" and t.kind != "event"], policy)
    previous = Counter(identity(t)[:1] + identity(t)[2:] for entry in old["canonical_source_files"]
                       if entry["provider"] not in {"Cash App", "Loan Servicer"}
                       for t in read_entry(root, entry))
    current = Counter(identity(t)[:1] + identity(t)[2:] for t in selected if t.date.year == 2026)
    if any(current[key] < count for key, count in previous.items()):
        raise DataError("Historical selection lost previously captured 2026 transactions")
    sources = defaultdict(set)
    for t in selected:
        sources[identity(t)].add(t.source)
    if any(len(files) > 1 for files in sources.values()):
        raise DataError("Duplicate normalized historical activity across selected exports")
    return selected, {"inventory": inventory, "ranges": ranges, "old": old}


def _bank_channels(totals: dict) -> tuple[list[dict], list[dict], int]:
    # Provider category credits are negative spending; they must not become positive Sankey widths.
    sources = [(name, totals[field]) for name, field in (
        ("Paycheck cash", "payroll_cash"), ("Other identified income", "other_income"),
        ("Own-asset receipts (not new earnings)", "asset_receipts"),
        ("Other / unclassified bank receipts", "unknown_receipts"))]
    transfer_in = totals["bank_inflows"] - sum(amount for _, amount in sources)
    if transfer_in < 0:
        raise DataError("Bank receipt classification exceeds actual deposits")
    sources.append(("Transfer-like bank receipts", transfer_in))
    uses = [(name, max(0, totals[field]) if field == "direct_spending" else totals[field]) for name, field in (
        ("Direct bank purchases", "direct_spending"), ("Card bill settlement (not extra spending)", "card_settlement"),
        ("Student loan payments", "debt_service"), ("Additional tax payments", "extra_taxes"),
        ("Cash withdrawals (use unknown)", "cash_withdrawals"),
        ("Transfer-like bank debits", "bank_transfers"),
        ("Payment-app funding (use tracked separately)", "app_funding"),
        ("Other / unclassified bank outflows", "unknown_outflows"))]
    missing = totals["bank_outflows"] - sum(amount for _, amount in uses)
    if missing < 0:
        raise DataError("Bank outflow classification exceeds actual withdrawals")
    if missing:
        uses.append(("Other classified bank outflows", missing))
    if sum(amount for _, amount in sources) != totals["bank_inflows"] or sum(
            amount for _, amount in uses) != totals["bank_outflows"]:
        raise DataError("Bank movement channels do not reconcile")
    if any(amount < 0 for _, amount in sources + uses):
        raise DataError("A flow channel is negative; review classification before drawing it")
    net = totals["bank_inflows"] - totals["bank_outflows"]
    if net < 0:
        sources.append(("Net draw on captured bank cash", -net))
    elif net > 0:
        uses.append(("Net increase in captured bank cash", net))
    return ([{"name": name, "value_cents": value} for name, value in sources if value],
            [{"name": name, "value_cents": value} for name, value in uses if value],
            net)


def period(transactions: list, year: int, through_month: int) -> dict:
    first, last = date(year, 1, 1), date(year, through_month + 1, 1) if through_month < 12 else date(year + 1, 1, 1)
    selected = [t for t in transactions if first <= t.date < last and t.status == "posted" and t.kind != "event"]
    months = {f"{year}-{month:02d}": dict.fromkeys(FIELDS, 0) for month in range(1, through_month + 1)}
    purchase_categories = defaultdict(int)
    purchases = []
    counts = Counter()
    for t in selected:
        row = months[t.date.strftime("%Y-%m")]
        counts[t.provider] += 1
        value = abs(t.amount_cents)
        if t.kind in CONSUMPTION:
            signed = -t.amount_cents
            row["spending"] += signed
            field = "direct_spending" if t.provider in BANKS else (
                "app_spending" if t.provider == "Venmo" else "card_spending")
            row[field] += signed
            purchase_categories[t.category] += signed
            purchases.append({
                "date": t.date.isoformat(), "category": t.category,
                "amount_cents": signed, "description": t.description,
                "provider": t.provider, "account": t.account, "kind": t.kind,
                "source": t.source, "source_row": t.source_row,
                "confidence": t.confidence,
            })
        if t.provider not in BANKS:
            continue
        row["bank_inflows" if t.amount_cents > 0 else "bank_outflows"] += value
        if t.amount_cents > 0:
            if t.kind == "income":
                row["payroll_cash" if t.category == "Payroll take-home" else "other_income"] += value
            elif t.kind == "asset_funding":
                row["asset_receipts"] += value
            elif t.kind != "internal_transfer":
                row["unknown_receipts"] += value
        elif t.kind in CONSUMPTION:
            pass
        elif t.kind == "card_payment":
            row["card_settlement"] += value
        elif t.kind == "debt_service":
            row["debt_service"] += value
        elif t.kind == "tax_payment":
            row["extra_taxes"] += value
        elif t.kind == "cash_withdrawal":
            row["cash_withdrawals"] += value
        elif t.kind == "internal_transfer":
            row["bank_transfers"] += value
        elif t.kind == "app_funding" or (t.description.upper() == "VENMO" and t.kind == "unknown_outflow"):
            row["app_funding"] += value
        else:
            row["unknown_outflows"] += value
    totals = {field: sum(row[field] for row in months.values()) for field in FIELDS}
    bank_sources, bank_uses, net = _bank_channels(totals)
    return {
        "year": year, "end": date.fromordinal(last.toordinal() - 1).isoformat(),
        "months": [{"month": month, **row} for month, row in months.items()],
        "totals_cents": totals, "bank_sources": bank_sources,
        "bank_uses": bank_uses,
        "categories": [{"name": name, "value_cents": value} for name, value in sorted(
            purchase_categories.items(), key=lambda item: item[1], reverse=True)],
        "purchases": sorted(purchases, key=lambda row: (row["date"], row["source"], row["source_row"]), reverse=True),
        "records_by_provider": dict(counts), "bank_net_change_cents": net,
        "unresolved_cents": totals["unknown_outflows"] + totals["unknown_receipts"] + totals["cash_withdrawals"],
    }


def _build_ytd_period(history_flows: dict, transactions: list[dict], spending: dict | None,
                      year: int, end_date: date) -> tuple[dict, date]:
    base = history_flows["periods"].get(f"{year}_matched")
    cutoff = date.fromisoformat(base["end"]) if base is not None else date(year - 1, 12, 31)
    spending_monthly = {row["month"]: row for row in (spending or {}).get("monthly", [])}
    base_months = {row["month"]: row for row in base["months"]} if base else {}
    months: dict[str, dict] = {}
    partial_flags: dict[str, bool] = {}
    for month_num in range(1, end_date.month + 1):
        key = f"{year}-{month_num:02d}"
        if key in base_months:
            months[key] = {field: base_months[key].get(field, 0) for field in FIELDS}
            partial_flags[key] = False
        else:
            months[key] = dict.fromkeys(FIELDS, 0)
            month_last = date(year, month_num, calendar.monthrange(year, month_num)[1])
            monthly_row = spending_monthly.get(key)
            partial_flags[key] = True if monthly_row is None else (
                bool(monthly_row.get("partial")) or month_last > end_date)
    purchase_categories = defaultdict(
        int, {row["name"]: row["value_cents"] for row in base["categories"]} if base else {})
    purchases = deepcopy(base["purchases"]) if base else []
    counts = Counter(base.get("records_by_provider", {}) if base else {})
    post_totals = dict.fromkeys(FIELDS, 0)
    post_count = 0
    for row in transactions:
        if row.get("status") != "posted" or row.get("kind") == "event":
            continue
        tx_date = date.fromisoformat(row["date"])
        if not (cutoff < tx_date <= end_date and tx_date.year == year):
            continue
        amount = row["amount_cents"]
        if amount == 0:
            continue
        post_count += 1
        m_row = months[row["date"][:7]]
        provider, kind, category = row["provider"], row["kind"], row["category"]
        description = row["description"]
        counts[provider] += 1
        value = abs(amount)
        if kind in CONSUMPTION and not row.get("duplicate_of"):
            signed = -amount
            m_row["spending"] += signed
            post_totals["spending"] += signed
            field = "direct_spending" if provider in BANKS else (
                "app_spending" if provider == "Venmo" else "card_spending")
            m_row[field] += signed
            post_totals[field] += signed
            purchase_categories[category] += signed
            purchases.append({
                "date": row["date"], "category": category,
                "amount_cents": signed, "description": description,
                "provider": provider, "account": row["account"], "kind": kind,
                "source": row.get("source") or "Plaid Production",
                "source_row": row.get("source_row", 0),
                "confidence": row.get("confidence") or "provider",
            })
        if provider not in BANKS:
            continue
        channel = "bank_inflows" if amount > 0 else "bank_outflows"
        m_row[channel] += value
        post_totals[channel] += value
        if amount > 0:
            if kind == "income":
                key = "payroll_cash" if category == "Payroll take-home" else "other_income"
                m_row[key] += value
                post_totals[key] += value
            elif kind == "asset_funding":
                m_row["asset_receipts"] += value
                post_totals["asset_receipts"] += value
            elif kind != "internal_transfer":
                m_row["unknown_receipts"] += value
                post_totals["unknown_receipts"] += value
        elif kind in CONSUMPTION:
            pass
        elif kind == "card_payment":
            m_row["card_settlement"] += value
            post_totals["card_settlement"] += value
        elif kind == "debt_service":
            m_row["debt_service"] += value
            post_totals["debt_service"] += value
        elif kind == "tax_payment":
            m_row["extra_taxes"] += value
            post_totals["extra_taxes"] += value
        elif kind == "cash_withdrawal":
            m_row["cash_withdrawals"] += value
            post_totals["cash_withdrawals"] += value
        elif kind == "internal_transfer":
            m_row["bank_transfers"] += value
            post_totals["bank_transfers"] += value
        elif kind == "app_funding" or (description.upper() == "VENMO" and kind == "unknown_outflow"):
            m_row["app_funding"] += value
            post_totals["app_funding"] += value
        else:
            m_row["unknown_outflows"] += value
            post_totals["unknown_outflows"] += value
    totals = {field: sum(row[field] for row in months.values()) for field in FIELDS}
    bank_sources, bank_uses, net = _bank_channels(totals)
    categories = [{"name": name, "value_cents": value} for name, value in sorted(
        purchase_categories.items(), key=lambda item: item[1], reverse=True)]
    if sum(c["value_cents"] for c in categories) != totals["spending"] or sum(
            p["amount_cents"] for p in purchases) != totals["spending"]:
        raise DataError("Live YTD categories and purchases do not reconcile to spending")
    payroll_inv = deepcopy(base["payroll_investments"]) if base and base.get("payroll_investments") else None
    if payroll_inv:
        payroll_inv["note"] = (
            payroll_inv["note"] + " Post-paystub Plaid bank paychecks are added separately as net cash; "
            "post-paystub gross pay, taxes, 401(k), HSA, ESPP, and RSU vests are not observed by Plaid.")
    sofi_invest = deepcopy(base["sofi_invest"]) if base else {
        "rows": [], "note": "Investment-account exports are not yet imported for this period."}
    fidelity = deepcopy(base["fidelity"]) if base else {
        "rows": [], "note": "Fidelity brokerage exports are not yet imported for this period.",
        "matched_bank_payouts": [], "unmatched_bank_payouts": []}
    if base:
        sofi_invest["note"] += f" Verified exports only through {base['end']}; not live-extended."
        fidelity["note"] += f" Verified exports only through {base['end']}; not live-extended."
    ytd_period = {
        "year": year, "end": end_date.isoformat(),
        "months": [{"month": month, "partial": partial_flags[month], **row} for month, row in months.items()],
        "totals_cents": totals, "bank_sources": bank_sources, "bank_uses": bank_uses,
        "categories": categories,
        "purchases": sorted(purchases, key=lambda row: (row["date"], row.get("source", ""), row.get("source_row", 0)),
                            reverse=True),
        "records_by_provider": dict(counts), "bank_net_change_cents": net,
        "unresolved_cents": totals["unknown_outflows"] + totals["unknown_receipts"] + totals["cash_withdrawals"],
        "sofi_invest": sofi_invest, "fidelity": fidelity,
        "payroll_investments": payroll_inv,
        "loan_bill_match": deepcopy(base["loan_bill_match"]) if base else None,
        "live": {
            "verified_through": base["end"] if base else None,
            "post_cutoff_payroll_cash_cents": post_totals["payroll_cash"],
            "post_cutoff_other_income_cents": post_totals["other_income"],
            "post_cutoff_spending_cents": post_totals["spending"],
            "post_cutoff_transactions": post_count,
        },
    }
    return ytd_period, cutoff


def extend_ytd(history_flows: dict | None, transactions: list[dict], spending: dict | None,
               as_of: date | str | None = None) -> dict | None:
    """Append live YTD period(s) combining verified history through cutoff with post-cutoff posted transactions."""
    if not history_flows or not history_flows.get("periods"):
        return history_flows
    end_raw = as_of or (spending or {}).get("as_of")
    if not end_raw:
        return history_flows
    end_date = date.fromisoformat(end_raw) if isinstance(end_raw, str) else end_raw
    verified_as_of = date.fromisoformat(history_flows["as_of"])
    if end_date <= verified_as_of:
        return history_flows
    targets: list[tuple[int, date]] = []
    # Keep the prior verified year's full live period across a Jan 1 rollover so Q4 Plaid data is never lost.
    if end_date.year > verified_as_of.year:
        prior_base = history_flows["periods"].get(f"{verified_as_of.year}_matched")
        if prior_base is not None and date.fromisoformat(prior_base["end"]) < date(verified_as_of.year, 12, 31):
            targets.append((verified_as_of.year, date(verified_as_of.year, 12, 31)))
    current_base = history_flows["periods"].get(f"{end_date.year}_matched")
    if current_base is None or end_date > date.fromisoformat(current_base["end"]):
        targets.append((end_date.year, end_date))
    if not targets:
        return history_flows
    built: list[tuple[str, dict, date]] = []
    for target_year, target_end in targets:
        ytd_period, cutoff = _build_ytd_period(history_flows, transactions, spending, target_year, target_end)
        built.append((f"{target_year}_ytd", ytd_period, cutoff))
    ordered: dict[str, dict] = {}
    for key, value, _ in reversed(built):
        ordered[key] = value
    for key, value in history_flows["periods"].items():
        if key not in ordered:
            ordered[key] = value
    history_flows["periods"] = ordered
    coverage = list(history_flows.get("coverage", []))
    for _, ytd_period, cutoff in built:
        year = ytd_period["year"]
        live_note = (f"Live YTD ({year}) combines verified historical exports through {cutoff.isoformat()} "
                     f"with posted Plaid transactions (after category edits and reimbursement adjustments) through "
                     f"{ytd_period['end']}; post-paystub gross salary, taxes, 401(k), HSA, ESPP, and RSU vests "
                     f"are not observed by Plaid.")
        coverage = [note for note in coverage if not note.startswith(f"Live YTD ({year})")]
        coverage.insert(0, live_note)
    history_flows["coverage"] = coverage
    return history_flows


def investment_period(root: Path, inventory: dict, year: int, through_month: int) -> dict:
    kinds = ("Dividend", "Deposit", "Withdrawal", "NVDA market buy", "NVDA market sell")
    totals = dict.fromkeys(kinds, 0)
    counts = dict.fromkeys(kinds, 0)
    for entry in inventory["sources"]:
        if entry["provider"] != "SoFi Invest":
            continue
        raw = inside(root, entry["file"]).read_bytes()
        if hashlib.sha256(raw).hexdigest() != entry["sha256"]:
            raise DataError(f"Investment source hash changed: {entry['file']}")
        for page in entry["source_pages"]:
            original = inside(root, page["file"]).read_bytes()
            if hashlib.sha256(original).hexdigest() != page["sha256"]:
                raise DataError(f"Investment provider source changed: {page['file']}")
        reader = csv.DictReader(io.StringIO(raw.decode("utf-8-sig")))
        required = {"Date", "Description", "Amount", "Status", "Source file", "Source item"}
        if not reader.fieldnames or not required.issubset(reader.fieldnames):
            raise DataError(f"Investment source columns changed: {entry['file']}")
        rows = list(reader)
        if len(rows) != entry["row_count"]:
            raise DataError(f"Investment source row count changed: {entry['file']}")
        for row in rows:
            day = date.fromisoformat(row["Date"])
            if not date.fromisoformat(entry["requested_start"]) <= day <= date.fromisoformat(entry["requested_end"]):
                raise DataError(f"Investment row outside declared period: {entry['file']}")
            if row["Status"] == "Canceled":
                continue
            if row["Status"] != "Completed" or row["Description"] not in kinds:
                raise DataError(f"Unrecognized investment activity: {entry['file']}")
            amount = cents(row["Amount"])
            expected_positive = row["Description"] in {"Dividend", "Deposit", "NVDA market sell"}
            if (amount > 0) != expected_positive:
                raise DataError(f"Investment activity sign disagrees with type: {entry['file']}")
            if day.year == year and day.month <= through_month:
                totals[row["Description"]] += abs(amount)
                counts[row["Description"]] += 1
    return {"rows": [{"name": key, "value_cents": totals[key], "count": counts[key]}
                     for key in kinds if counts[key]],
            "note": "Investment-account activity only. Deposits/withdrawals move existing cash; sale proceeds are not new compensation. Dividends are account income, buys/sells rearrange assets. No retained balance inferred."}


TAX_LABELS = ("Federal Income Tax", "Social Security Tax", "Medicare Tax", "WA Cares Fund LTC",
              "WA Paid Family Leave", "WA PFML", "Total Taxes")


def printed_tax_lines(path: Path) -> list[dict]:
    """Tax rows from a paystub's text layer; the last amount on each row is year-to-date."""
    import re
    from pypdf import PdfReader  # local-only dependency
    text = "\n".join(page.extract_text() or "" for page in PdfReader(path).pages)
    lines = []
    for label in TAX_LABELS:
        found = re.findall(rf"^{re.escape(label)}((?: [\d,]+\.\d\d-)+)\s*$", text, re.M)
        if len(found) > 1:
            raise DataError(f"Paystub prints {label} more than once")
        if found:
            amount = found[0].split()[-1]
            lines.append({"section": "taxes", "label": label,
                          "ytd_cents": -round(float(amount.rstrip("-").replace(",", "")) * 100)})
    return lines


def tax_lines(lines: list[dict], total: int) -> list[dict]:
    """Year-to-date tax lines printed on a paystub; they must add up to its Total Taxes."""
    taxes = [{"name": line["label"], "value_cents": -line["ytd_cents"]} for line in lines
             if line["section"] == "taxes" and line["label"] != "Total Taxes" and line["ytd_cents"]]
    if sum(row["value_cents"] for row in taxes) != total or any(row["value_cents"] < 0 for row in taxes):
        raise DataError("Paystub tax lines do not add up to total taxes")
    return taxes


def payroll_channels(root: Path, year: int, through_month: int) -> dict | None:
    if year == 2025:
        end = f"2025-{through_month:02d}-{30 if through_month == 9 else 31}"
        if through_month not in (9, 12):
            raise DataError("2025 payroll checkpoint is available only for September or December")
        pay = load_json(inside(root, "exports/history-2025-2026/payroll-2025-reconciliation.json"))
        if pay["year"] != 2025 or not pay["coverage"]["all_checks_passed"] or pay["coverage"]["statements"] != 24:
            raise DataError("2025 payroll collection or checks are incomplete")
        for stub in pay["periods"]:
            source = stub["source"]
            original = inside(root, source["file"]).read_bytes()
            if hashlib.sha256(original).hexdigest() != source["sha256"] or not source["documents_json_sha256_match"]:
                raise DataError(f"2025 payroll source changed: {source['file']}")
        checkpoints = [stub for stub in pay["periods"] if stub["advice_date"] == end]
        if len(checkpoints) != 1:
            raise DataError("2025 payroll checkpoint is missing or ambiguous")
        fields = checkpoints[0]["fields"]
        get = lambda name: fields[name]["ytd_cents"]
        named = [
            ("Employee 401(k)", get("employee_401k_total")),
            ("Employee HSA", get("employee_hsa")),
            ("Employer 401(k) match", get("employer_401k_match")),
            ("Employer HSA", get("employer_hsa")),
            ("ESPP contributions before share purchase/sales", get("espp_contributions")),
        ]
        gross, withholding = get("rsu_gross_income"), get("rsu_tax_offset")
        ytd = lambda name: fields.get(name, {}).get("ytd_cents") or 0
        budget = None if "gross_earnings" not in fields else {"gross": ytd("gross_earnings"), "salary": ytd("base_salary"),
                  "bonus": ytd("reward_bonus") + ytd("signing_bonus"), "taxes": ytd("taxes_total"),
                  "net": ytd("net_pay")}
        if budget:
            budget["tax_lines"] = tax_lines(checkpoints[0]["lines"], budget["taxes"])
        if end == "2025-12-31" and any(
                fields[name]["ytd_cents"] != pay["annual"]["fields"][name]["ytd_cents"]
                for name in ("employee_401k_total", "employee_hsa", "employer_401k_match",
                             "employer_hsa", "espp_contributions", "rsu_gross_income", "rsu_tax_offset")):
            raise DataError("Annual 2025 payroll summary disagrees with year-end stub")
    elif (year, through_month) == (2026, 9):
        end = "2026-09-30"
        pay = load_json(inside(root, "exports/payroll-summary-2026-09-30.json"))
        if pay["advice_date"] != end:
            raise DataError("2026 payroll YTD observation date differs")
        named = [
            ("Employee 401(k)", pay["retirement"]["ytd_cents"]),
            ("Employee HSA", pay["employee_hsa"]["ytd_cents"]),
            ("Employer 401(k) match", pay["employer_401k_match"]["ytd_cents"]),
            ("Employer HSA", pay["employer_hsa_ytd_cents"]),
            ("ESPP contributions before share purchase/sales", pay["espp_contributions"]["ytd_cents"]),
        ]
        gross, withholding = pay["gross_stock_awards_ytd_cents"], pay["stock_award_tax_offset_ytd_cents"]
        totals = ("gross_earnings", "base_salary", "taxes", "net_pay")
        budget = {"gross": pay["gross_earnings"]["ytd_cents"], "salary": pay["base_salary"]["ytd_cents"],
                  "bonus": pay.get("reward_bonus_ytd_cents") or 0, "taxes": pay["taxes"]["ytd_cents"],
                  "net": pay["net_pay"]["ytd_cents"]} if all(name in pay for name in totals) else None
        stub = pay.get("source_file") and inside(root, pay["source_file"])
        if budget and stub and stub.exists():
            if hashlib.sha256(stub.read_bytes()).hexdigest() != pay["source_sha256"]:
                raise DataError("2026 payroll source changed")
            budget["tax_lines"] = tax_lines(printed_tax_lines(stub), budget["taxes"])
    else:
        return None
    stock = load_json(inside(root, "exports/rsu-summary-2026-09-30.json"))
    if stock["as_of"] != "2026-09-30":
        raise DataError("RSU export observation date differs from stored stock record")
    vest = [row for row in stock["transactions"] if f"{year}-01-01" <= row["date"] <= end]
    if sum(row["gross_cents"] for row in vest) != gross or sum(
            row["withholding_cents"] for row in vest) != withholding:
        raise DataError("Payroll stock awards do not reconcile to vest transactions")
    if sum(row["net_delivery_value_cents"] for row in vest) != gross - withholding:
        raise DataError("Net stock delivery does not equal vest value less withholding")
    channels = named + [("RSU net delivery value before subsequent sales",
                         sum(row["net_delivery_value_cents"] for row in vest))]
    if any(type(amount) is not int or amount < 0 for _, amount in channels):
        raise DataError("Payroll channel must be a nonnegative number of cents")
    return {"date": end,
            "rows": [{"name": name, "value_cents": amount} for name, amount in channels],
            # Paystub totals for the income-to-spending flow; channels above supply the rest.
            "budget": budget and budget | {"rsu_gross": gross, "rsu_withholding": withholding},
            "note": "Verified payroll YTD and dated RSU vest records. These are allocation/delivery channels, not net retained investing; later stock sales and HSA use are not netted here. Payroll cash is already counted in bank receipts."}


def loan_bill_matches(root: Path, transactions: list, year: int, through_month: int) -> dict | None:
    if year != 2025:
        return None
    evidence = load_json(inside(root, "exports/history-2025-2026/loan-last-payments.json"))
    if evidence["version"] != 1:
        raise DataError("Unsupported Loan Servicer billing observation version")
    rows = evidence["observations"]
    if not rows:
        raise DataError("No indexed Loan Servicer billing payment observations")
    for row in rows:
        source = inside(root, row["statement_file"]).read_bytes()
        if hashlib.sha256(source).hexdigest() != row["statement_sha256"]:
            raise DataError(f"Loan Servicer billing source changed: {row['statement_file']}")
        date.fromisoformat(row["effective_date"])
        if type(row["amount_cents"]) is not int or row["amount_cents"] <= 0:
            raise DataError("Loan Servicer billing payment must be positive cents")
    if len({(row["effective_date"], row["amount_cents"]) for row in rows}) != len(rows):
        raise DataError("Duplicate Loan Servicer last-payment observation")
    bank = [t for t in transactions if t.provider == "SoFi" and t.kind == "debt_service"
            and t.date.year == year and t.date.month <= through_month and t.amount_cents < 0]
    observed = set()
    for t in bank:
        matches = [row for row in rows if row["amount_cents"] == -t.amount_cents
                   and abs((date.fromisoformat(row["effective_date"]) - t.date).days) <= 14]
        if len(matches) != 1:
            raise DataError(f"Loan Servicer bill match is missing or ambiguous for bank debit on {t.date}")
        key = (matches[0]["effective_date"], matches[0]["amount_cents"])
        if key in observed:
            raise DataError("Two bank debits match the same Loan Servicer bill")
        observed.add(key)
    if through_month == 12 and len(bank) != 24:
        raise DataError("Expected two observed 2025 Loan Servicer bank debits per month")
    return {"matched_bank_debits": len(bank), "bank_debits": len(bank),
            "note": "Each captured 2025 SoFi loan debit has a unique last-payment date and amount on a Loan Servicer billing statement (including early-2026 bills for year-end payments). Principal and interest splits remain unverified; these are not full servicing ledgers."}


def build(root: Path) -> dict:
    transactions, meta = load_history(root)
    fidelity = fidelity_activity(root, meta["inventory"])
    observed = date.fromisoformat(meta["inventory"]["observed_on"])
    if observed < date(2026, 9, 30):
        raise DataError("Historical inventory predates the requested matched period")
    periods = {"2025_matched": period(transactions, 2025, 9),
               "2026_matched": period(transactions, 2026, 9),
               "2025_full": period(transactions, 2025, 12)}
    for p in periods.values():
        p["sofi_invest"] = investment_period(root, meta["inventory"], p["year"],
                                             int(p["end"][5:7]))
        p["fidelity"] = fidelity_period(root, fidelity, transactions, p["year"], int(p["end"][5:7]))
        p["payroll_investments"] = payroll_channels(root, p["year"], int(p["end"][5:7]))
        p["loan_bill_match"] = loan_bill_matches(root, transactions, p["year"],
                                                 int(p["end"][5:7]))
    coverage = [
        "Bank diagram balances observed inflows/outflows, not total earnings or net retained savings.",
        "Card purchases are a separate charge-date lens; card settlement is shown as bank cash leaving, never added to purchases.",
        "Bank paycheck cash omits 401(k), ESPP, HSA and employer allocations; verified year-specific payroll investment and stock channels are shown separately.",
        "Stock-sale/own-asset receipts are funding, not additional earnings; retained stock holdings and price changes are not inferred.",
        "Capital One 2025 and January-February 2026 remain unverified (user reports infrequent use); Cash App excluded at user request.",
        "Venmo February-April 2025 are user-reported inactive; other Venmo months use original exports or prior canonical statements.",
        "Dated Fidelity History CSVs cover 2025 and January-September 2026. ESPP purchases and RSU share deposits are verified separately from payroll; brokerage sales and transfers are not additional pay.",
        "Fidelity payouts require a unique exact-amount SoFi receipt within 10 days before or after Fidelity's Run Date; sale proceeds are not automatically bank deposits.",
        "2025 bank loan debits uniquely match dated last-payment fields on Loan Servicer bills; bills still do not establish principal/interest splits or a complete servicing ledger.",
        "Unclassified receipts and withdrawals are displayed separately; net bank change is not a savings rate.",
        "Transfer-like legs are classified by description; not every opposite bank leg is verified for the comparison period.",
    ]
    result = {"as_of": observed.isoformat(), "periods": periods, "coverage": coverage,
              "selected_transaction_count": len(transactions)}
    output = inside(root, "reports/history-2025-2026/flows.json")
    write_private(output, json.dumps(result, indent=2) + "\n", root)
    return result


if __name__ == "__main__":
    print("Saved private historical flows:", build(Path(__file__).resolve().parent / "private")["as_of"])
