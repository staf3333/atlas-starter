"""Owner category edits made in the hosted portal, applied on every rebuild.

Stored as {"version": 1, "records": {id: spec}, "merchants": {merchant_key: spec}} where
spec = {"type": spending|income|transfer, "category": str, "at": iso}. A per-transaction
record beats a merchant rule, which beats the automatic classification.
"""

import re

from analyze import DataError, Transaction, merchant_name

TYPES = {"spending", "income", "transfer"}
LOCKED = {"card_payment", "debt_service", "event"}
MAX_CHANGES = 200
_ID = re.compile(r"^[\w-]{1,80}$")
_TEXT = re.compile(r"^[^\x00-\x1f\x7f]+$")


def empty() -> dict:
    return {"version": 1, "records": {}, "merchants": {}}


def merchant_key(t: Transaction) -> str:
    return ("in:" if t.amount_cents > 0 else "out:") + merchant_name(t.description)


def editable(t: Transaction) -> bool:
    return t.status == "posted" and t.kind not in LOCKED and not t.duplicate_of


def _text(value, limit: int, label: str) -> str:
    if not isinstance(value, str) or not value.strip() or len(value) > limit or not _TEXT.match(value):
        raise DataError(f"Invalid {label}")
    return " ".join(value.split())


def validate_changes(changes) -> list[dict]:
    if not isinstance(changes, list) or not 0 < len(changes) <= MAX_CHANGES:
        raise DataError("Expected 1-200 category changes")
    result = []
    for change in changes:
        if not isinstance(change, dict) or not isinstance(change.get("id"), str) or not _ID.match(change["id"]):
            raise DataError("Invalid transaction id")
        scope = change.get("scope", "one")
        if scope not in ("one", "merchant"):
            raise DataError("Invalid edit scope")
        kind = change.get("type")
        clean = {"id": change["id"], "scope": scope, "type": kind}
        if scope == "merchant":
            clean["merchant"] = _text(change.get("merchant"), 140, "merchant")
            if not clean["merchant"].startswith(("in:", "out:")):
                raise DataError("Invalid merchant key")
        if kind == "auto":
            result.append(clean)
            continue
        if kind not in TYPES:
            raise DataError("Invalid edit type")
        clean["category"] = _text(change.get("category"), 60, "category")
        result.append(clean)
    return result


def merge(edits: dict | None, changes: list[dict], at: str) -> dict:
    merged = {"version": 1, "records": dict((edits or {}).get("records", {})),
              "merchants": dict((edits or {}).get("merchants", {}))}
    for change in validate_changes(changes):
        merged["records"].pop(change["id"], None)
        if change["type"] == "auto":
            if change["scope"] == "merchant":
                merged["merchants"].pop(change["merchant"], None)
            continue
        spec = {"type": change["type"], "category": change["category"], "at": at}
        if change["scope"] == "merchant":
            merged["merchants"][change["merchant"]] = spec
        else:
            merged["records"][change["id"]] = spec
    return merged


def apply(transactions: list[Transaction], edits: dict | None) -> dict[str, str]:
    """Applies saved edits in place; returns {transaction id: "record" | "merchant"}."""
    if not edits:
        return {}
    if edits.get("version") != 1:
        raise DataError("Unsupported category edits version")
    records, merchants = edits.get("records", {}), edits.get("merchants", {})
    changed = {}
    for t in transactions:
        if not editable(t):
            continue
        spec = records.get(t.id)
        source = "record"
        if spec is None:
            spec, source = merchants.get(merchant_key(t)), "merchant"
        if spec is None:
            continue
        outflow = t.amount_cents < 0
        if spec["type"] == "spending":
            kind = "expense" if outflow else "refund"
        elif spec["type"] == "income":
            if outflow:
                continue
            kind = "income"
        else:
            kind = "internal_transfer"
        t.kind, t.category = kind, spec["category"]
        t.confidence, t.review_reason = "user_confirmed", ""
        changed[t.id] = source
    return changed
