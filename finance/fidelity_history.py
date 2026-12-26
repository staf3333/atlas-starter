"""Validate Fidelity history and summarize dated investment movements without double-counting pay."""

from __future__ import annotations

import csv
import hashlib
import io
import re
from collections import Counter, defaultdict
from datetime import date, datetime
from decimal import Decimal
from pathlib import Path

from analyze import DataError, cents, inside, load_json

HEADER = ["Run Date", "Account", "Account Number", "Action", "Symbol", "Description",
          "Type", "Price ($)", "Quantity", "Commission ($)", "Fees ($)",
          "Accrued Interest ($)", "Amount ($)", "Settlement Date"]
KINDS = ("Stock sales (asset conversion)", "Brokerage payouts (existing assets)",
         "ESPP share purchases (payroll-funded)", "RSU share deposits (not cash income)",
         "Other security purchases", "Brokerage dividends / interest",
         "HSA distributions", "IRA in-kind rollover out", "IRA in-kind rollover in")


def activity(root: Path, inventory: dict) -> list[dict]:
    rows = []
    duplicates = []
    for entry in inventory["sources"]:
        if entry["provider"] != "Fidelity":
            continue
        raw = inside(root, entry["file"]).read_bytes()
        if hashlib.sha256(raw).hexdigest() != entry["sha256"]:
            raise DataError(f"Fidelity source hash changed: {entry['file']}")
        parsed = list(csv.reader(io.StringIO(raw.decode("utf-8-sig"))))
        if len(parsed) < 3 or parsed[2] != HEADER:
            raise DataError(f"Fidelity header changed: {entry['file']}")
        transactions = []
        for line in parsed[3:]:
            if len(line) == len(HEADER) and re.fullmatch(r"\d{2}/\d{2}/\d{4}", line[0]):
                row = dict(zip(HEADER, line))
                try:
                    day = datetime.strptime(row["Run Date"], "%m/%d/%Y").date()
                    amount = cents(row["Amount ($)"]) if row["Amount ($)"] else 0
                    shares = Decimal(row["Quantity"]) if row["Quantity"] else Decimal(0)
                except (ValueError, ArithmeticError) as error:
                    raise DataError(f"Invalid Fidelity transaction: {entry['file']}") from error
                if not date.fromisoformat(entry["requested_start"]) <= day <= date.fromisoformat(entry["requested_end"]):
                    raise DataError(f"Fidelity row outside declared period: {entry['file']}")
                transactions.append({"date": day, "account": row["Account"],
                                     "action": row["Action"], "amount_cents": amount,
                                     "shares": shares})
            elif len(line) == len(HEADER) and line[0].strip():
                raise DataError(f"Unrecognized Fidelity transaction row: {entry['file']}")
        if len(transactions) != entry["row_count"]:
            raise DataError(f"Fidelity source row count changed: {entry['file']}")
        if entry.get("integration_status", "").startswith("duplicate"):
            duplicates.append((entry, transactions))
        else:
            rows.extend(transactions)
    for entry, duplicate in duplicates:
        def keys(items):
            return Counter((r["date"], r["account"], r["action"], r["amount_cents"], r["shares"])
                           for r in items)
        first = date.fromisoformat(entry["requested_start"])
        last = date.fromisoformat(entry["requested_end"])
        if keys(duplicate) != keys(r for r in rows if first <= r["date"] <= last):
            raise DataError("Duplicate Fidelity export differs from selected activity")
    return rows


def classify(row: dict) -> str | None:
    action, account, amount = row["action"], row["account"], row["amount_cents"]
    if account == "Individual":
        if action.startswith("YOU SOLD "):
            kind, positive = KINDS[0], True
        elif action.startswith(("Electronic Funds Transfer Paid", "WIRE TRANSFER TO BANK")):
            kind, positive = KINDS[1], False
        elif action.startswith("YOU BOUGHT ESPP"):
            kind, positive = KINDS[2], False
        elif action.startswith("JOURNALED SPP PURCHASE CREDIT"):
            kind, positive = None, True
        elif action.startswith("CONVERSION SHARES DEPOSITED"):
            kind, positive = KINDS[3], True
        elif action.startswith("YOU BOUGHT "):
            kind, positive = KINDS[4], False
        elif action.startswith(("DIVIDEND RECEIVED", "INTEREST EARNED")):
            kind, positive = KINDS[5], True
        elif action.startswith("REINVESTMENT "):
            return None
        else:
            raise DataError(f"Unclassified Fidelity Individual action: {action}")
        if (amount > 0) != positive:
            raise DataError(f"Fidelity Individual activity has unexpected sign: {action}")
        return kind
    if account == "Health Savings Account" and action.startswith("NORMAL DISTR"):
        if amount >= 0:
            raise DataError("Fidelity HSA distribution must be negative")
        return KINDS[6]
    if account == "Traditional IRA" and action.startswith("ROLLOVER SHARES"):
        if amount <= 0:
            raise DataError("Fidelity in-kind rollover must be positive")
        return KINDS[8]
    if account == "ROTH IRA" and action.startswith("NORMAL DISTRIBUTION"):
        if amount >= 0:
            raise DataError("Fidelity in-kind rollover out must be negative")
        return KINDS[7]
    return None


def period(root: Path, rows: list[dict], bank: list, year: int, through_month: int) -> dict:
    selected = [r for r in rows if r["date"].year == year and r["date"].month <= through_month]
    totals = defaultdict(int)
    counts = defaultdict(int)
    matching = []
    missing = []
    matched_receipts = set()
    for row in selected:
        kind = classify(row)
        if kind is None:
            continue
        totals[kind] += abs(row["amount_cents"])
        counts[kind] += 1
        if kind == KINDS[1]:
            candidates = [t for t in bank if t.provider == "SoFi" and t.kind == "asset_funding"
                          and t.amount_cents == -row["amount_cents"]
                          and abs((t.date - row["date"]).days) <= 10]
            if len(candidates) == 1 and candidates[0].id not in matched_receipts:
                matched_receipts.add(candidates[0].id)
                matching.append({"date": row["date"].isoformat(), "amount_cents": -row["amount_cents"],
                                 "bank_date": candidates[0].date.isoformat()})
            else:
                missing.append({"date": row["date"].isoformat(), "amount_cents": -row["amount_cents"],
                                "bank_candidates": len(candidates)})
    purchases = [r for r in selected if r["account"] == "Individual"
                 and r["action"].startswith("YOU BOUGHT ESPP")]
    credits = [r for r in selected if r["account"] == "Individual"
               and r["action"].startswith("JOURNALED SPP PURCHASE CREDIT")]
    if sorted((r["date"], -r["amount_cents"]) for r in purchases) != sorted(
            (r["date"], r["amount_cents"]) for r in credits):
        raise DataError("Fidelity ESPP purchase and payroll-funded journal credits disagree")
    if totals[KINDS[7]] != totals[KINDS[8]]:
        raise DataError("Fidelity IRA in-kind rollover legs disagree")
    stock = load_json(inside(root, "exports/rsu-summary-2026-09-30.json"))
    delivered = [r for r in selected if r["account"] == "Individual"
                 and r["action"].startswith("CONVERSION SHARES DEPOSITED")]
    vested = [r for r in stock["transactions"] if r["date"].startswith(f"{year}-")
              and int(r["date"][5:7]) <= through_month]
    if sorted((r["date"].isoformat(), r["shares"]) for r in delivered) != sorted(
            (r["date"], Decimal(r["net_shares"])) for r in vested):
        raise DataError("Fidelity RSU deposits do not match dated net shares in the stock export")
    return {"rows": [{"name": kind, "value_cents": totals[kind], "count": counts[kind]}
                     for kind in KINDS if counts[kind]],
            "matched_bank_payouts": matching, "unmatched_bank_payouts": missing,
            "note": "Dated Fidelity account activity, separate from bank cash and payroll. Sales convert existing shares; ESPP purchases pair with journal credits and must not be added to payroll deductions. RSU share quantities match the stock export; Fidelity deposit-date values differ from payroll vest-date valuations. Brokerage payouts match bank receipts only by exact amount within 10 days before or after Fidelity's Run Date; unmatched payouts have no inferred destination. No retained wealth is inferred."}
