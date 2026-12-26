#!/usr/bin/env python3
"""Build private spending reports from a verified, local collection."""

from __future__ import annotations

import argparse
import calendar
import csv
import hashlib
import html
import io
import json
import os
import re
import sys
import tempfile
from collections import defaultdict
from dataclasses import asdict, dataclass
from datetime import date as Date
from datetime import datetime
from decimal import Decimal, ROUND_HALF_UP
from pathlib import Path


class DataError(ValueError):
    """A source or classification input cannot be safely interpreted."""


SCHEMAS = {
    "Chase": ["Transaction Date", "Post Date", "Description", "Category", "Type", "Amount", "Memo"],
    "Amex": ["Date", "Description", "Amount"],
    "Discover": ["Trans. Date", "Post Date", "Description", "Amount", "Category"],
    "SoFi": ["Date", "Description", "Type", "Amount", "Current balance", "Status"],
    "Capital One": ["Account Number", "Transaction Description", "Transaction Date",
                    "Transaction Type", "Transaction Amount", "Balance"],
    "Cash App": ["Date", "Transaction ID", "Transaction Type", "Currency", "Amount",
                 "Fee", "Net Amount", "Asset Type", "Asset Price", "Asset Amount",
                 "Status", "Notes", "Name of sender/receiver", "Account"],
    "Loan Servicer": ["Payment Date", "Payment Amount", "Applied to Principal",
               "Applied to Interest", "Payment Type"],
}
DATE_BASES = {
    "Chase": "Post Date", "Amex": "Date", "Discover": "Trans. Date",
    "SoFi": "Date", "Capital One": "Transaction Date", "Venmo": "Datetime",
    "Cash App": "Date", "Loan Servicer": "Payment Date",
}
KINDS = {
    "expense", "fee", "refund", "reward_credit", "income", "asset_funding",
    "internal_transfer", "card_payment", "debt_service", "tax_payment",
    "cash_withdrawal", "app_funding", "unknown_inflow", "unknown_outflow", "event",
}
CONSUMPTION = {"expense", "fee", "refund", "reward_credit"}
BANKS = {"SoFi", "Capital One"}
CONFIDENCE = {"provider", "inferred", "user_confirmed", "user_tentative"}
CATEGORY_MAP = {
    "Food & Drink": "Dining", "Groceries": "Groceries", "Gas": "Fuel",
    "Automotive": "Transport", "Travel": "Travel", "Shopping": "Shopping",
    "Bills & Utilities": "Bills and subscriptions", "Entertainment": "Entertainment",
    "Education": "Education", "Health & Wellness": "Medical and wellness",
    "Personal": "Personal", "Gifts & Donations": "Gifts and donations",
    "Home": "Home", "Merchandise": "Shopping",
    "Professional Services": "Professional services",
}
MERCHANTS = [
    (r"UBER EATS", "Uber Eats", "Dining"),
    (r"UBER (ONE|PASS)", "Uber membership", "Subscriptions"),
    (r"UBER|LYFT", None, "Transport"),
    (r"TRADER JOE|WHOLE FOODS|SAFEWAY|KROGER", None, "Groceries"),
    (r"EQUINOX|LA FITNESS", None, "Fitness"),
    (r"CRUNCHYROLL|SPOTIFY|LINKEDIN|APPLE\.COM/BILL|APPLE DIGITAL|LIME PRIME",
     None, "Subscriptions"),
    (r"ASTOUND", "Astound", "Utilities"),
    (r"PROG DIRECT INS", "Progressive", "Insurance"),
    (r"LEMONADE INSURANCE", "Lemonade", "Insurance"),
    (r"SURGER|ORTHO|DENTAL|ORAL SURGERY|MEDICAL|HEALTH SYS", None, "Medical"),
    (r"AMTRAK", "Amtrak", "Travel"),
]


def cents(value: str) -> int:
    cleaned = value.strip().replace("$", "").replace(",", "").replace(" ", "")
    if not re.fullmatch(r"[+-]?\d+(?:\.\d{1,2})?", cleaned):
        raise DataError(f"Invalid monetary value: {value!r}")
    return int(Decimal(cleaned) * 100)


def dollars(value: int) -> str:
    return ("-" if value < 0 else "") + f"${Decimal(abs(value)) / 100:,.2f}"


def us_date(value: str, short: bool = False) -> Date:
    try:
        return datetime.strptime(value, "%m/%d/%y" if short else "%m/%d/%Y").date()
    except ValueError as error:
        raise DataError(f"Invalid source date: {value!r}") from error


def load_json(path: Path):
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except json.JSONDecodeError as error:
        raise DataError(f"Invalid JSON in {path.name}: {error.msg}") from error


def inside(root: Path, relative: str) -> Path:
    resolved_root = root.resolve()
    repository = Path(__file__).resolve().parent.parent
    ignored_storage = repository / "finance" / "private"
    if resolved_root in {Path(resolved_root.anchor), Path.home().resolve()}:
        raise DataError("Use a dedicated private data folder, not the home or filesystem root")
    if resolved_root.is_relative_to(repository) and not resolved_root.is_relative_to(ignored_storage):
        raise DataError("In-repository financial data must stay under finance/private")
    candidate = Path(relative)
    if candidate.is_absolute() or ".." in candidate.parts:
        raise DataError("Source paths must be relative to private storage")
    path = root / candidate
    current = root
    for part in [None, *candidate.parts]:
        if part is not None:
            current = current / part
        if current.is_symlink():
            raise DataError(f"Symlink source/output is not supported: {relative}")
    if not path.resolve().is_relative_to(resolved_root):
        raise DataError(f"Path escapes private storage: {relative}")
    return path


@dataclass
class Transaction:
    id: str
    provider: str
    account: str
    date: Date
    transaction_date: Date
    posted_date: Date | None
    amount_cents: int
    description: str
    source: str
    source_row: int
    date_basis: str = "export date"
    funding_source: str = ""
    kind: str = "unknown_outflow"
    category: str = "Unclassified"
    status: str = "posted"
    source_type: str = ""
    source_category: str = ""
    confidence: str = "inferred"
    review_reason: str = ""
    duplicate_of: str | None = None
    matched_to: str | None = None
    principal_cents: int | None = None
    interest_cents: int | None = None

    def data(self) -> dict:
        return {key: value.isoformat() if isinstance(value, Date) else value
                for key, value in asdict(self).items()}


def source_rows(raw: bytes, provider: str) -> list[dict]:
    text = raw.decode("utf-8-sig")
    if provider == "Venmo":
        rows = list(csv.reader(io.StringIO(text)))
        header_index = next((i for i, row in enumerate(rows)
                             if "Datetime" in row and "ID" in row), None)
        if header_index is None:
            raise DataError("Venmo transaction header is missing")
        header = rows[header_index]
        if len(set(header)) != len(header):
            raise DataError("Venmo header has duplicate columns")
        required = {"ID", "Datetime", "Type", "Status", "Note", "From", "To",
                    "Amount (total)", "Amount (fee)", "Funding Source"}
        if not required.issubset(header):
            raise DataError("Venmo transaction columns are incomplete")
        result = []
        for row in rows[header_index + 1:]:
            fields = dict(zip(header, row))
            if not fields.get("ID") and not fields.get("Datetime"):
                continue
            if len(row) != len(header) or not fields.get("ID") or not fields.get("Datetime"):
                raise DataError("Malformed Venmo transaction row")
            result.append(fields)
        return result
    if provider not in SCHEMAS:
        raise DataError(f"Unsupported source provider: {provider}")
    reader = csv.DictReader(io.StringIO(text))
    if reader.fieldnames != SCHEMAS[provider]:
        raise DataError(f"Unexpected {provider} CSV columns")
    result = list(reader)
    if any(None in row or any(value is None for value in row.values()) for row in result):
        raise DataError(f"Malformed {provider} CSV row")
    return result


def normalize(row: dict, entry: dict, row_number: int) -> Transaction:
    provider = entry["provider"]
    if provider not in DATE_BASES or entry["date_basis"] != DATE_BASES[provider]:
        raise DataError(f"Unsupported date basis for {provider}")
    posted = None
    status = "posted"
    source_type = row.get("Type", row.get("Transaction Type", ""))
    category = row.get("Category", "")
    principal = interest = None
    if provider == "Chase":
        transaction_date = us_date(row["Transaction Date"])
        posted = us_date(row["Post Date"])
        amount = cents(row["Amount"])
        description = row["Description"]
    elif provider == "Amex":
        transaction_date = us_date(row["Date"])
        amount = -cents(row["Amount"])
        description = row["Description"]
    elif provider == "Discover":
        transaction_date = us_date(row["Trans. Date"])
        posted = us_date(row["Post Date"])
        amount = -cents(row["Amount"])
        description = row["Description"]
    elif provider == "SoFi":
        transaction_date = Date.fromisoformat(row["Date"])
        posted = transaction_date
        amount = cents(row["Amount"])
        description = row["Description"]
        status = "posted" if row["Status"].lower() == "posted" else row["Status"].lower()
    elif provider == "Capital One":
        transaction_date = us_date(row["Transaction Date"], short=True)
        posted = transaction_date
        native = cents(row["Transaction Amount"])
        if native < 0 or source_type not in {"Credit", "Debit"}:
            raise DataError("Capital One requires unsigned amounts with Credit/Debit type")
        amount = native if source_type == "Credit" else -native
        description = row["Transaction Description"]
    elif provider == "Venmo":
        transaction_date = Date.fromisoformat(row["Datetime"][:10])
        amount = cents(row["Amount (total)"])
        if row["Amount (fee)"].strip() and cents(row["Amount (fee)"]) != 0:
            raise DataError("Nonzero Venmo fees require confirmation of export total semantics")
        description = f"{row['Note']} | {row['From']} -> {row['To']}"
        status = "posted" if row["Status"].lower() == "complete" else row["Status"].lower()
    elif provider == "Cash App":
        if row["Currency"] != "USD":
            raise DataError("Cash App currency is not USD")
        transaction_date = Date.fromisoformat(row["Date"][:10])
        amount = cents(row["Net Amount"])
        description = " | ".join(filter(None, [row["Notes"], row["Name of sender/receiver"]]))
        status = "posted" if row["Status"] == "COMPLETE" else row["Status"].lower()
        if source_type == "Account Notifications" and amount != 0:
            raise DataError("Non-monetary notification has a nonzero amount")
    elif provider == "Loan Servicer":
        transaction_date = us_date(row["Payment Date"])
        amount = -cents(row["Payment Amount"])
        principal, interest = cents(row["Applied to Principal"]), cents(row["Applied to Interest"])
        if -amount != principal + interest:
            raise DataError("Loan Servicer payment does not equal principal plus interest")
        description = row["Payment Type"]
        source_type = "Loan payment"
    else:
        raise DataError(f"Unsupported source provider: {provider}")
    basis = posted if entry["date_basis"] == "Post Date" else transaction_date
    if basis is None:
        raise DataError("Posting-date source has no posting date")
    fingerprint = f"{entry['file']}:{row_number}:{basis.isoformat()}:{amount}:{description}"
    transaction = Transaction(
        id=hashlib.sha256(fingerprint.encode()).hexdigest()[:20],
        provider=provider, account=entry["account_nickname"], date=basis,
        transaction_date=transaction_date, posted_date=posted, amount_cents=amount,
        description=description, source=entry["file"], source_row=row_number,
        date_basis=entry["date_basis"], funding_source=row.get("Funding Source", ""),
        status=status, source_type=source_type, source_category=category,
        principal_cents=principal, interest_cents=interest,
    )
    classify(transaction)
    return transaction


def merchant_category(description: str) -> str | None:
    for pattern, _, category in MERCHANTS:
        if re.search(pattern, description, re.IGNORECASE):
            return category
    return None


def merchant_name(description: str) -> str:
    for pattern, name, _ in MERCHANTS:
        if name and re.search(pattern, description, re.IGNORECASE):
            return name
    value = re.sub(r"^APLPAY\s+", "", description.upper().strip())
    value = re.sub(r"\b\d{5,}\b", "", value)
    return re.sub(r"\s+", " ", value).strip()


def classify(t: Transaction) -> None:
    desc = t.description.upper()
    t.kind = "unknown_inflow" if t.amount_cents > 0 else "unknown_outflow"
    t.review_reason = "The purpose of this cash movement is unconfirmed."
    if t.status != "posted" or (t.provider == "Cash App"
                                and t.source_type == "Account Notifications"):
        t.kind, t.category, t.review_reason = "event", "Excluded activity", ""
        return
    if t.provider in {"Chase", "Amex", "Discover"}:
        if t.source_type == "Payment" or desc.startswith(
                ("AUTOPAY PAYMENT", "DIRECTPAY FULL BALANCE")):
            t.kind, t.category, t.review_reason = "card_payment", "Card payments", ""
            return
        if t.provider == "Chase" and t.source_type not in {
                "Sale", "Fee", "Return", "Adjustment", "Reversal"}:
            raise DataError(f"Unsupported Chase transaction type: {t.source_type}")
        t.kind = "refund" if t.amount_cents > 0 else "expense"
        t.category = CATEGORY_MAP.get(t.source_category, "Unclassified purchases")
        t.category = merchant_category(t.description) or t.category
        t.confidence = "provider" if t.source_category else "inferred"
        t.review_reason = "" if t.category != "Unclassified purchases" else "Category needs review."
        if t.source_type == "Fee" or re.search(r"MEMBERSHIP FEE|INTEREST CHARGE", desc):
            t.kind, t.category, t.review_reason = "fee", "Fees and interest", ""
        elif t.source_type == "Adjustment" and desc.startswith("OFFER:"):
            t.kind, t.category, t.review_reason = "reward_credit", "Rewards credits", ""
        elif t.source_type == "Adjustment":
            t.review_reason = "Card adjustment is not confirmed as a merchant refund."
        elif t.source_type == "Reversal":
            if t.amount_cents <= 0:
                raise DataError("Chase reversal must be a positive credit")
            t.review_reason = "Provider reversal; confirm the original charge before netting it against spending."
        return
    if t.provider == "Loan Servicer":
        t.kind, t.category, t.review_reason = "debt_service", "Student loans", ""
        return
    if t.provider in BANKS:
        if any(name in desc for name in ("CHASE CREDIT CRD", "AMEX EPAYMENT", "DISCOVER")):
            t.kind, t.category = "card_payment", "Card payments"
            t.review_reason = "Bank card payment needs a matching card record."
        elif "DEPT EDUCATION" in desc:
            t.kind, t.category = "debt_service", "Student loans"
            t.review_reason = "Loan principal/interest split needs a servicing record."
        elif t.source_type == "DIRECT_DEPOSIT":
            t.category = "Direct deposits"
            t.review_reason = "Identify the payer before treating a direct deposit as payroll."
        elif t.source_type in {"INTEREST_EARNED", "BONUS"}:
            t.kind, t.category, t.review_reason = "income", "Bank interest and bonuses", ""
        elif desc == "IRS":
            t.kind, t.category, t.review_reason = "tax_payment", "Additional tax payments", ""
        elif t.source_type == "ATM":
            t.kind, t.category = "cash_withdrawal", "Cash withdrawals"
            t.review_reason = "Cash use is unknown; withdrawal is not itself consumption."
        elif desc.startswith(("FROM SAVINGS -", "TO CHECKING -")) or (
                t.provider == "Capital One" and "WITHDRAWAL TO SOFI" in desc) or desc == "CAPITAL ONE":
            t.kind, t.category = "internal_transfer", "Own-account transfers"
            t.review_reason = "Own-account transfer needs a matching opposite movement."
        elif "FID BKG SVC" in desc:
            t.kind, t.category = "asset_funding", "Brokerage distributions"
            t.review_reason = "Sales/withdrawals are funding, not additional take-home pay."
        elif desc == "VENMO":
            t.category = "Payment-app funding"
            t.review_reason = "Link bank funding to the payment-app record."
        elif t.source_type == "DEBIT_CARD" and not (
                "APPLE CASH" in desc or "PAYPAL" in desc):
            t.kind = "expense"
            t.category = merchant_category(desc) or "Unclassified purchases"
            t.review_reason = "" if t.category != "Unclassified purchases" else "Category needs review."
        elif t.amount_cents < 0 and merchant_category(desc):
            t.kind, t.category, t.review_reason = "expense", merchant_category(desc), ""
        return
    if t.provider == "Venmo" and "AMTRAK" in desc and t.amount_cents < 0:
        t.kind, t.category, t.review_reason = "expense", "Travel", ""


def read_collection(root: Path, manifest: dict) -> list[Transaction]:
    observed = Date.fromisoformat(manifest["observed_on"])
    entries = manifest.get("canonical_source_files")
    if not isinstance(entries, list) or not entries:
        raise DataError("Coverage manifest has no canonical source files")
    transactions = []
    paths = set()
    intervals = defaultdict(list)
    for entry in entries:
        for field in ("file", "provider", "account_nickname", "date_basis", "sha256",
                      "row_count", "requested_start", "requested_end", "month_to_date"):
            if field not in entry:
                raise DataError(f"Coverage entry is missing {field}")
        path = inside(root, entry["file"])
        resolved = path.resolve()
        if resolved in paths:
            raise DataError("A canonical source file is listed more than once")
        paths.add(resolved)
        raw = path.read_bytes()
        if type(entry["row_count"]) is not int or entry["row_count"] < 0:
            raise DataError("Source row count must be a nonnegative integer")
        if type(entry["month_to_date"]) is not bool:
            raise DataError("Source month-to-date flag must be a boolean")
        if hashlib.sha256(raw).hexdigest() != entry["sha256"]:
            raise DataError(f"Source changed since collection: {path.name}")
        first, last = Date.fromisoformat(entry["requested_start"]), Date.fromisoformat(entry["requested_end"])
        if first > last:
            raise DataError("Source range is reversed")
        key = (entry["provider"], entry["account_nickname"], entry["date_basis"])
        if any(first <= other_last and last >= other_first
               for other_first, other_last in intervals[key]):
            raise DataError(f"Overlapping canonical ranges for {key}")
        intervals[key].append((first, last))
        rows = source_rows(raw, entry["provider"])
        if len(rows) != entry["row_count"]:
            raise DataError(f"Source row count changed: {path.name}")
        for index, row in enumerate(rows, 1):
            try:
                t = normalize(row, entry, index)
            except (KeyError, ValueError) as error:
                raise DataError(f"{path.name}, row {index}: {error}") from error
            if not first <= t.date <= last:
                raise DataError(f"Source date outside declared range: {path.name}, row {index}")
            if t.date > observed:
                raise DataError(f"Future-dated activity requires separate review: {path.name}, row {index}")
            transactions.append(t)
    return transactions


def apply_rules(transactions: list[Transaction], policy: dict) -> None:
    if policy.get("version") != 1:
        raise DataError("Classification policy requires version 1")
    rules = policy.get("rules", [])
    overrides = policy.get("records", {})
    if not isinstance(rules, list) or not isinstance(overrides, dict):
        raise DataError("Invalid classification policy shape")
    known_ids = {t.id for t in transactions}
    if set(overrides) - known_ids:
        raise DataError("Classification policy contains stale/unknown transaction IDs")

    def validate(spec: dict) -> None:
        if not isinstance(spec, dict):
            raise DataError("Classification specifications must be objects")
        if "kind" in spec and spec["kind"] not in KINDS:
            raise DataError("Invalid override kind")
        if spec.get("confidence", "user_confirmed") not in CONFIDENCE:
            raise DataError("Invalid override confidence")
        if "category" in spec and (not isinstance(spec["category"], str) or not spec["category"]):
            raise DataError("Classification category must be a nonempty string")
        if not isinstance(spec.get("review_reason", ""), str):
            raise DataError("Review reason must be text")
        if spec.get("confidence") == "user_tentative" and not spec.get("review_reason"):
            raise DataError("Tentative classifications require a review reason")
        if spec.get("provider") not in (None, *DATE_BASES):
            raise DataError("Classification rule has an unsupported provider")
        if spec.get("direction") not in (None, "incoming", "outgoing"):
            raise DataError("Invalid rule direction")
        if "amount_cents" in spec and type(spec["amount_cents"]) is not int:
            raise DataError("Rule amount_cents must be an integer")
        if spec.get("date"):
            Date.fromisoformat(spec["date"])

    compiled = []
    for rule in rules:
        validate(rule)
        try:
            pattern = re.compile(rule["description_regex"], re.IGNORECASE)
        except (KeyError, TypeError, re.error) as error:
            raise DataError(f"Invalid classification regex: {error}") from error
        compiled.append((rule, pattern))
    for spec in overrides.values():
        validate(spec)
    for t in transactions:
        chosen = overrides.get(t.id)
        if chosen is None:
            for rule, pattern in compiled:
                if rule.get("provider") not in (None, t.provider) or not pattern.search(t.description):
                    continue
                direction = rule.get("direction")
                if direction == "incoming" and t.amount_cents <= 0:
                    continue
                if direction == "outgoing" and t.amount_cents >= 0:
                    continue
                if rule.get("date") and rule["date"] != t.date.isoformat():
                    continue
                if "amount_cents" in rule and rule["amount_cents"] != t.amount_cents:
                    continue
                chosen = rule
                break
        if chosen is None:
            continue
        kind = chosen.get("kind", t.kind)
        if kind not in KINDS or chosen.get("confidence", "user_confirmed") not in CONFIDENCE:
            raise DataError("Invalid override kind/confidence")
        if t.kind in {"card_payment", "debt_service", "event"} and kind != t.kind:
            raise DataError("Cannot turn a payment or non-monetary event into consumption")
        if t.status != "posted" and kind != "event":
            raise DataError("Cannot count unposted activity")
        t.kind, t.category = kind, chosen.get("category", t.category)
        t.confidence = chosen.get("confidence", "user_confirmed")
        t.review_reason = chosen.get("review_reason", "")


def unique_record(transactions: list[Transaction], source: str, date: Date,
                  amount: int, provider: str) -> Transaction:
    candidates = [t for t in transactions if Path(t.source).name == source
                  and t.date == date and t.amount_cents == amount and t.provider == provider]
    if len(candidates) != 1:
        raise DataError(f"Saved payment match is stale or ambiguous: {source}, {date}")
    return candidates[0]


def reconcile_saved(transactions: list[Transaction], matches: dict, root: Path) -> int:
    used = set()
    matched = matches.get("matched")
    if not isinstance(matched, list):
        raise DataError("Payment-match file has no matched records")
    for item in matched:
        bank = unique_record(transactions, item["bank_source"], Date.fromisoformat(item["bank_date"]),
                             cents(item["bank_signed_amount"]), "SoFi")
        amount = cents(item["amount"])
        if item["provider"] not in {"Chase", "Amex", "Discover", "Loan Servicer"}:
            raise DataError("Saved match has an unsupported payment provider")
        expected_kind = "debt_service" if item["provider"] == "Loan Servicer" else "card_payment"
        if bank.kind != expected_kind:
            raise DataError("Saved match targets a bank movement that is not this payment type")
        if abs((bank.date - Date.fromisoformat(item["date"])).days) > 7:
            raise DataError("Saved match is outside its seven-day evidence window")
        if bank.amount_cents != -amount or bank.id in used or bank.status != "posted":
            raise DataError("Payment match repeats a bank record or has inconsistent amounts/status")
        used.add(bank.id)
        if item["provider"] == "Loan Servicer":
            principal, interest = cents(item["principal"]), cents(item["interest"])
            if amount != principal + interest:
                raise DataError("Saved loan split does not equal payment")
            bank.principal_cents, bank.interest_cents = principal, interest
            bank.kind, bank.category, bank.review_reason = "debt_service", "Student loans", ""
        if item.get("boundary_record"):
            if item["provider"] != "Loan Servicer":
                raise DataError("Boundary matches must be observed loan payments")
            boundary = load_json(inside(root, "exports/" + item["source"]))
            rows = boundary.get("rows", [])
            expected = [us_date(row[0]).isoformat() == item["date"]
                        and cents(row[1]) == amount and cents(row[2]) == principal
                        and cents(row[3]) == interest for row in rows if len(row) == 5]
            if expected.count(True) != 1:
                raise DataError("Boundary loan match does not match its observed source")
            bank.matched_to = "boundary:" + item["source"]
            continue
        provider_amount = -amount if item["provider"] == "Loan Servicer" else amount
        provider = unique_record(transactions, item["source"], Date.fromisoformat(item["date"]),
                                 provider_amount, item["provider"])
        if provider.id in used or provider.status != "posted":
            raise DataError("Payment match repeats an unposted/provider record")
        if provider.kind != expected_kind:
            raise DataError("Saved provider counterpart is not a payment")
        if item["provider"] == "Loan Servicer" and (
                provider.principal_cents != principal or provider.interest_cents != interest):
            raise DataError("Saved loan split disagrees with the observed servicing record")
        used.add(provider.id)
        bank.matched_to, provider.matched_to = provider.id, bank.id
        if item["provider"] == "Loan Servicer":
            provider.duplicate_of = bank.id
        else:
            bank.duplicate_of = provider.id
            bank.review_reason = provider.review_reason = ""
    return len(matched)


def reconcile_other(transactions: list[Transaction]) -> list[dict]:
    results = []
    for app in [t for t in transactions if t.provider == "Venmo" and t.status == "posted"]:
        if "SOFI" not in app.funding_source.upper() or app.amount_cents >= 0:
            if app.amount_cents < 0:
                app.review_reason += " Funding source is not a captured SoFi bank debit."
            continue
        candidates = [t for t in transactions if t.provider == "SoFi"
                      and t.description.upper() == "VENMO" and t.status == "posted"
                      and t.amount_cents == app.amount_cents and t.matched_to is None
                      and abs((t.date - app.date).days) <= 7]
        if len(candidates) == 1:
            bank = candidates[0]
            bank.kind, bank.category, bank.review_reason = "app_funding", "Payment-app funding", ""
            bank.duplicate_of, bank.matched_to, app.matched_to = app.id, app.id, bank.id
            results.append({"kind": "app_funding", "records": [bank.id, app.id]})
        else:
            app.review_reason += " Bank funding is missing or ambiguous."
    transfers = [t for t in transactions if t.kind == "internal_transfer" and t.status == "posted"]
    for outgoing in [t for t in transfers if t.amount_cents < 0]:
        candidates = [t for t in transfers if t.amount_cents == -outgoing.amount_cents
                      and t.matched_to is None and t.id != outgoing.id
                      and abs((t.date - outgoing.date).days) <= 3]
        if len(candidates) == 1:
            incoming = candidates[0]
            outgoing.matched_to, incoming.matched_to = incoming.id, outgoing.id
            outgoing.review_reason = incoming.review_reason = ""
            results.append({"kind": "internal_transfer", "records": [outgoing.id, incoming.id]})
    return results


def month_range(first: Date, last: Date) -> list[str]:
    months = []
    year, month = first.year, first.month
    while (year, month) <= (last.year, last.month):
        months.append(f"{year:04d}-{month:02d}")
        year, month = (year + 1, 1) if month == 12 else (year, month + 1)
    return months


def summarize(transactions: list[Transaction], manifest: dict, *,
              month_coverage: list[dict] | None = None,
              post_cutoff_accounts: set[tuple[str, str]] | None = None,
              historical_cutoff: Date | str | None = None) -> dict:
    entries = manifest["canonical_source_files"]
    observed = Date.fromisoformat(manifest["observed_on"])
    cutoff = (Date.fromisoformat(historical_cutoff)
              if isinstance(historical_cutoff, str) else historical_cutoff)
    months = month_range(min(Date.fromisoformat(e["requested_start"]) for e in entries),
                         max(Date.fromisoformat(e["requested_end"]) for e in entries))
    source_partial = {e["requested_end"][:7] for e in entries if e.get("month_to_date")}
    partial = set(source_partial)
    reasons = defaultdict(set)
    for month in source_partial:
        reasons[month].add("Source marked month-to-date")
    accounts = defaultdict(list)
    for entry in entries:
        accounts[(entry["provider"], entry["account_nickname"])].append(
            (Date.fromisoformat(entry["requested_start"]), Date.fromisoformat(entry["requested_end"])))
    for month in months:
        first = Date.fromisoformat(month + "-01")
        last = Date(first.year, first.month, calendar.monthrange(first.year, first.month)[1])
        if last > observed:
            partial.add(month)
            reasons[month].add("Calendar month in progress at the observation date")
        incomplete = False
        if post_cutoff_accounts is not None and cutoff is not None and first > cutoff:
            checked = [accounts.get(key, []) for key in post_cutoff_accounts]
            if not checked:
                incomplete = True
                partial.add(month)
                reasons[month].add("Incomplete source coverage")
        else:
            checked = list(accounts.values())
        for intervals in checked:
            cursor = first.toordinal()
            for start, end in sorted(intervals):
                if start.toordinal() <= cursor:
                    cursor = max(cursor, end.toordinal() + 1)
            if cursor <= last.toordinal():
                incomplete = True
                partial.add(month)
                reasons[month].add("Incomplete source coverage")
        if month in source_partial and observed > last and not incomplete:
            partial.discard(month)
            reasons[month].discard("Source marked month-to-date")
    if month_coverage is not None:
        imported = {row["month"]: row for row in month_coverage}
        for month in months:
            coverage = imported.get(month)
            if coverage is None:
                partial.add(month)
                reasons[month] = {"Incomplete source coverage"}
            else:
                if coverage["partial"]:
                    partial.add(month)
                else:
                    partial.discard(month)
                reasons[month] = set(coverage.get("coverage_reasons", []))
    fields = ["spending_cents", "tentative_spending_cents", "payroll_cents", "other_income_cents",
              "asset_funding_cents", "debt_service_cents", "debt_principal_cents",
              "debt_interest_cents", "taxes_cents", "unknown_outflows_cents",
              "unknown_inflows_cents", "cash_withdrawals_cents", "bank_inflows_cents",
              "bank_outflows_cents"]
    monthly = {month: {"month": month, "partial": month in partial,
                        "coverage_reasons": sorted(reasons[month]),
                       **dict.fromkeys(fields, 0)} for month in months}
    categories = defaultdict(lambda: {"amount_cents": 0, "transactions": 0})
    closed_categories = defaultdict(lambda: {"amount_cents": 0, "transactions": 0})
    merchants = defaultdict(lambda: {"amount_cents": 0, "transactions": 0, "months": set()})
    reviews = defaultdict(list)
    for t in transactions:
        if t.status != "posted" or t.kind == "event":
            continue
        month = t.date.isoformat()[:7]
        if month not in monthly:
            raise DataError("Normalized transaction month is outside report coverage")
        stats = monthly[month]
        # Cash-account movements remain real even when another source mirrors them.
        if t.provider in BANKS:
            stats["bank_inflows_cents" if t.amount_cents > 0 else "bank_outflows_cents"] += abs(t.amount_cents)
        if t.duplicate_of:
            continue
        if t.review_reason:
            reviews[(t.kind, merchant_name(t.description), t.review_reason)].append(t)
        if t.kind in CONSUMPTION:
            spending = -t.amount_cents
            stats["spending_cents"] += spending
            if t.confidence == "user_tentative":
                stats["tentative_spending_cents"] += spending
            categories[t.category]["amount_cents"] += spending
            categories[t.category]["transactions"] += 1
            if not stats["partial"]:
                closed_categories[t.category]["amount_cents"] += spending
                closed_categories[t.category]["transactions"] += 1
            key = (merchant_name(t.description), t.category)
            merchants[key]["amount_cents"] += spending
            merchants[key]["transactions"] += 1
            merchants[key]["months"].add(month)
        elif t.kind == "income":
            stats["payroll_cents" if t.category == "Payroll take-home" else "other_income_cents"] += t.amount_cents
        elif t.kind == "asset_funding":
            stats["asset_funding_cents"] += t.amount_cents
        elif t.kind == "debt_service":
            stats["debt_service_cents"] += -t.amount_cents
            if t.principal_cents is not None and t.interest_cents is not None:
                stats["debt_principal_cents"] += t.principal_cents
                stats["debt_interest_cents"] += t.interest_cents
        elif t.kind == "tax_payment":
            stats["taxes_cents"] += -t.amount_cents
        elif t.kind == "cash_withdrawal":
            stats["cash_withdrawals_cents"] += -t.amount_cents
        elif t.kind.startswith("unknown_"):
            stats["unknown_inflows_cents" if t.amount_cents > 0 else "unknown_outflows_cents"] += abs(t.amount_cents)
    rows = list(monthly.values())
    for row in rows:
        row["spending_with_obligations_cents"] = row["spending_cents"] + row["debt_service_cents"] + row["taxes_cents"]
        row["payroll_less_spending_with_obligations_cents"] = row["payroll_cents"] - row["spending_with_obligations_cents"]
        row["bank_net_change_cents"] = row["bank_inflows_cents"] - row["bank_outflows_cents"]
    closed = [row for row in rows if not row["partial"]]
    average = lambda field: int((Decimal(sum(row[field] for row in closed)) / len(closed)).quantize(
        Decimal("1"), rounding=ROUND_HALF_UP)) if closed else None
    merchant_rows = [{"merchant": key[0], "category": key[1], **value,
                      "months": sorted(value["months"])} for key, value in merchants.items()]
    recurring_categories = {"Housing", "Utilities", "Insurance", "Subscriptions", "Fitness",
                            "Education", "Bills and subscriptions"}
    return {
        "as_of": manifest["observed_on"], "monthly": rows,
        "closed_month_count": len(closed),
        "closed_months": [row["month"] for row in closed],
        "closed_spending_total_cents": sum(row["spending_cents"] for row in closed),
        "closed_payroll_total_cents": sum(row["payroll_cents"] for row in closed),
        "closed_spending_with_obligations_total_cents": sum(row["spending_with_obligations_cents"] for row in closed),
        "average_spending_cents": average("spending_cents"),
        "average_payroll_cents": average("payroll_cents"),
        "average_spending_with_obligations_cents": average("spending_with_obligations_cents"),
        "categories": [{"category": key, **value} for key, value in sorted(
            categories.items(), key=lambda item: item[1]["amount_cents"], reverse=True)],
        "closed_categories": [{"category": key, **value} for key, value in sorted(
            closed_categories.items(), key=lambda item: item[1]["amount_cents"], reverse=True)],
        "merchants": sorted(merchant_rows, key=lambda row: row["amount_cents"], reverse=True),
        "recurring_candidates": [row for row in merchant_rows if len(row["months"]) >= 3
                                 and row["category"] in recurring_categories],
        "review_groups": [{"kind": key[0], "merchant": key[1], "reason": key[2],
                           "records": [t.id for t in group], "count": len(group),
                           "signed_amount_cents": sum(t.amount_cents for t in group),
                           "first_date": min(t.date for t in group).isoformat(),
                           "last_date": max(t.date for t in group).isoformat()}
                          for key, group in reviews.items()],
        "source_row_count": len(transactions),
        "excluded_activity_count": sum(t.kind == "event" or t.status != "posted" for t in transactions),
        "mirrored_record_count": sum(t.duplicate_of is not None for t in transactions),
        "limitations": [
            "Monthly dates follow each export's declared basis; posting, purchase, and effective dates differ.",
            "Month-to-date periods are excluded from the historical monthly average.",
            "Spending includes tentative user classifications and is before unconfirmed reimbursements.",
            "Cash withdrawals and unknown outflows are separate; they are not silently treated as zero spending.",
            "Card payments, own-account transfers, and brokerage funding are not new consumption or wages.",
            "Debt service includes principal and interest; its interest column is a component, not an extra expense.",
            "Spending includes card charges when recorded, not just paid bank bills; actual bank cash changes are separate.",
            "Take-home payroll excludes retirement/ESPP deductions and equity compensation; cash shortfall is not a wealth loss.",
            "An employer deposit may include a bonus; a single month's receipts are not necessarily repeatable salary.",
            "Recurring candidates are observed patterns, not verified contracts or amounts to add to spending again.",
            "Collected months are not a full-year budget; one-offs and annual charges can distort extrapolation.",
            "Discover search exports may exclude interest; no zero-interest guarantee is inferred.",
        ],
    }


def markdown(summary: dict) -> str:
    lines = [f"# Spending analysis - {summary['as_of']}", "",
             "Private generated view. Provider exports and reviewed classification rules remain the inputs.",
             "Amounts are USD. This is not a forecast, essential-expense budget, or complete income statement.", "",
             f"Historical months excluding month-to-date: **{summary['closed_month_count']}**.",
             f"Average identified consumption: **{dollars(summary['average_spending_cents']) if summary['average_spending_cents'] is not None else 'not available'}**.",
             f"Average payroll take-home: **{dollars(summary['average_payroll_cents']) if summary['average_payroll_cents'] is not None else 'not available'}**.",
             f"Average spending plus loan payments/additional taxes: **{dollars(summary['average_spending_with_obligations_cents']) if summary['average_spending_with_obligations_cents'] is not None else 'not available'}**.", "",
             "## Monthly view", "",
             "| Month | Consumption | Payroll take-home | Loan payments | Additional taxes | Payroll less spending/obligations | Unclassified outflows | Asset funding |",
             "| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |"]
    for row in summary["monthly"]:
        label = row["month"] + (" (partial)" if row["partial"] else "")
        keys = ["spending_cents", "payroll_cents", "debt_service_cents", "taxes_cents",
                "payroll_less_spending_with_obligations_cents", "unknown_outflows_cents", "asset_funding_cents"]
        lines.append("| " + label + " | " + " | ".join(dollars(row[key]) for key in keys) + " |")
    lines += ["", "Consumption includes purchases and fees less identified merchant/offer credits.",
              "Loan principal is not consumption. Brokerage receipts are funding, not additional take-home.",
              "Payroll less spending/obligations is a comparison, not a savings rate or total wealth-contribution measure.",
              "Card charges are counted on their export dates; they may be paid from the bank in a different month.", "",
              "## Actual movements in captured bank accounts", "",
              "All posted SoFi/Capital One movements are included here, including card bills and brokerage funding.",
              "Own-account transfer legs may cancel in aggregate. Payment mirrors are not deleted from bank cash flow.",
              "| Month | Bank inflows | Bank outflows | Net change |", "| --- | ---: | ---: | ---: |"]
    for row in summary["monthly"]:
        label = row["month"] + (" (partial)" if row["partial"] else "")
        lines.append(f"| {label} | {dollars(row['bank_inflows_cents'])} | {dollars(row['bank_outflows_cents'])} | {dollars(row['bank_net_change_cents'])} |")
    lines += ["",
              "## Categories in complete collected months", "",
              "This table uses the same months as the historical averages above. The JSON retains all-month totals separately.",
              "",
              "| Category | Net consumption | Records |", "| --- | ---: | ---: |"]
    for row in summary["closed_categories"]:
        lines.append(f"| {escape_cell(row['category'])} | {dollars(row['amount_cents'])} | {row['transactions']} |")
    lines += ["", "## Recurring/frequent obligation candidates", "",
              "These totals cover the entire collection; they are not monthly subscription prices.",
              "| Merchant | Category | Observed months | Total |", "| --- | --- | ---: | ---: |"]
    for row in summary["recurring_candidates"]:
        lines.append(f"| {escape_cell(row['merchant'])} | {escape_cell(row['category'])} | {len(row['months'])} | {dollars(row['amount_cents'])} |")
    lines += ["", "## Review queue", "",
              "Review IDs refer to ledger.json. Incoming possible reimbursements are not applied to expenses yet.",
              "| Movement | Merchant | Count | Signed amount | Why review |", "| --- | --- | ---: | ---: | --- |"]
    for row in summary["review_groups"]:
        lines.append(f"| {row['kind']} | {escape_cell(row['merchant'])} | {row['count']} | {dollars(row['signed_amount_cents'])} | {escape_cell(row['reason'])} |")
    lines += ["", "## Coverage and limitations", "",
              f"- {summary['source_row_count']} source rows; {summary['mirrored_record_count']} linked mirror records; {summary['excluded_activity_count']} non-posted/non-monetary rows.",
              *["- " + text for text in summary["limitations"]], ""]
    return "\n".join(lines)


def escape_cell(value: str) -> str:
    value = html.escape(value, quote=False).replace("\n", " ").replace("\r", " ")
    return re.sub(r"([\\|*_\[\]`])", r"\\\1", value)


def write_private(path: Path, text: str | bytes, root: Path) -> None:
    inside(root, str(path.relative_to(root)))
    path.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
    for directory in [path.parent, *path.parent.parents]:
        if directory == root.parent:
            break
        os.chmod(directory, 0o700)
    temporary = None
    try:
        with tempfile.NamedTemporaryFile(mode="wb" if isinstance(text, bytes) else "w",
                                          encoding=None if isinstance(text, bytes) else "utf-8", dir=path.parent,
                                         prefix=".analysis-", suffix=".tmp", delete=False) as file:
            temporary = Path(file.name)
            os.fchmod(file.fileno(), 0o600)
            file.write(text)
        os.replace(temporary, path)
    finally:
        if temporary is not None and temporary.exists():
            temporary.unlink()


def analyze(root: Path, manifest_path: Path, policy_path: Path, matches_path: Path) -> dict:
    manifest = load_json(manifest_path)
    transactions = read_collection(root, manifest)
    apply_rules(transactions, load_json(policy_path))
    count = reconcile_saved(transactions, load_json(matches_path), root)
    other = reconcile_other(transactions)
    summary = summarize(transactions, manifest)
    summary["saved_payment_match_count"] = count
    summary["other_inferred_matches"] = other
    output = root / "reports" / manifest["observed_on"]
    write_private(output / "ledger.json", json.dumps([t.data() for t in transactions], indent=2) + "\n", root)
    write_private(output / "summary.json", json.dumps(summary, indent=2) + "\n", root)
    write_private(output / "spending.md", markdown(summary), root)
    return summary


def collection_paths(root: Path, manifest_name: str | None = None,
                     matches_name: str | None = None) -> tuple[Path, Path, Path]:
    manifests = sorted((root / "exports").glob("coverage-*.json"))
    if not manifests and not manifest_name:
        raise DataError("No coverage manifest found; collect sources first")
    manifest_path = inside(root, "exports/" + manifest_name) if manifest_name else manifests[-1]
    manifest = load_json(manifest_path)
    Date.fromisoformat(manifest["observed_on"])
    entries = manifest["canonical_source_files"]
    first = Date.fromisoformat(min(entry["requested_start"] for entry in entries))
    last = Date.fromisoformat(max(entry["requested_end"] for entry in entries))
    end_label = last.strftime("%m" if first.year == last.year else "%Y-%m")
    matches = matches_name or f"payment-matches-{first:%Y-%m}-to-{end_label}.json"
    return manifest_path, inside(root, "classification-rules.json"), inside(root, "exports/" + matches)


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--private-root", type=Path, default=Path(__file__).resolve().parent / "private")
    parser.add_argument("--manifest", help="Coverage filename under private exports; defaults to the latest")
    parser.add_argument("--matches", help="Payment-match filename under private exports")
    args = parser.parse_args()
    root = args.private_root.absolute()
    try:
        summary = analyze(root, *collection_paths(root, args.manifest, args.matches))
    except (DataError, OSError, KeyError, ValueError) as error:
        print(f"Financial analysis failed: {error}", file=sys.stderr)
        return 1
    print(f"Saved private report: {root / 'reports' / summary['as_of'] / 'spending.md'}")
    print(f"Source rows: {summary['source_row_count']}; review groups: {len(summary['review_groups'])}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
