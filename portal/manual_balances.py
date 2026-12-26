"""Owner-confirmed manual account balance overrides, separate from Plaid and source Markdown."""

from copy import deepcopy
from datetime import date, datetime, timezone
import json
from pathlib import Path
import re
import sys

FINANCE = Path(__file__).resolve().parent.parent / "finance"
if str(FINANCE) not in sys.path:
    sys.path.insert(0, str(FINANCE))

from analyze import DataError
from live_data import mapped_sources

SIDES = ("assets", "liabilities")
MAX_NOTE_LENGTH = 240


def empty() -> dict:
    return {"version": 1, "accounts": {}}


def account_key(side: str, provider: str, account: str) -> str:
    return json.dumps([side, provider, account], ensure_ascii=True, separators=(",", ":"))


def _clean_name(value, label: str, limit: int) -> str:
    if not isinstance(value, str) or not value.strip() or len(value) > limit or re.search(r"[\x00-\x1f\x7f]", value):
        raise DataError(f"Invalid {label}")
    return " ".join(value.split())


def _clean_note(value) -> str:
    if value is None:
        return ""
    if not isinstance(value, str):
        raise DataError("Note must be text")
    if len(value) > 1000 or re.search(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]", value):
        raise DataError("Note contains unsupported characters")
    cleaned = " ".join(value.split())
    if len(cleaned) > MAX_NOTE_LENGTH:
        raise DataError(f"Note must be {MAX_NOTE_LENGTH} characters or fewer")
    return cleaned


def validate(value, *, today: date | None = None) -> dict:
    if not isinstance(value, dict):
        raise DataError("Invalid manual balance update")
    required = {"side", "provider", "account", "value_cents", "observed", "request_id"}
    allowed = required | {"note"}
    if not required <= set(value) or not set(value) <= allowed:
        raise DataError("Invalid manual balance update fields")
    side = value["side"]
    if side not in SIDES:
        raise DataError("Account side must be assets or liabilities")
    provider = _clean_name(value["provider"], "provider", 120)
    account = _clean_name(value["account"], "account name", 160)
    amount = value["value_cents"]
    if type(amount) is not int or not 0 <= amount <= 2**53 - 1:
        raise DataError("Balance must be a nonnegative integer in cents")
    raw_observed = value["observed"]
    if not isinstance(raw_observed, str) or not re.fullmatch(r"\d{4}-\d{2}-\d{2}", raw_observed):
        raise DataError("Choose a valid observation date")
    try:
        observed = date.fromisoformat(raw_observed)
    except ValueError as error:
        raise DataError("Choose a valid observation date") from error
    if observed > (today or date.today()):
        raise DataError("The observation date cannot be in the future")
    note = _clean_note(value.get("note"))
    request_id = value["request_id"]
    if not isinstance(request_id, str) or not re.fullmatch(r"[\w-]{1,80}", request_id):
        raise DataError("Invalid manual-balance request ID")
    return {
        "side": side,
        "provider": provider,
        "account": account,
        "value_cents": amount,
        "observed": observed.isoformat(),
        "note": note,
        "request_id": request_id,
    }


def validate_target(update: dict, baseline_snapshot: dict, mapping: dict, state: dict,
                    *, today: date | None = None) -> dict:
    confirmed = validate(update, today=today)
    target = (confirmed["side"], confirmed["provider"], confirmed["account"])
    baseline_targets = {
        (side, row["provider"], row["account"])
        for side in SIDES
        for row in baseline_snapshot.get(side, [])
    }
    if target not in baseline_targets:
        raise DataError("Account does not exist in the baseline snapshot")
    explicit_mapped = {
        (entry["side"], entry["provider"], entry["account"])
        for entry in mapping.get("accounts", [])
    }
    if target in explicit_mapped:
        raise DataError("Plaid-synced accounts cannot be manually overridden")
    sources, _ = mapped_sources(state, mapping, baseline_snapshot)
    plaid_targets = {(entry["side"], entry["provider"], entry["account"]) for entry, _, _ in sources}
    if target in plaid_targets:
        raise DataError("Plaid-synced accounts cannot be manually overridden")
    return confirmed


def merge(existing: dict | None, update: dict, updated_at: str | None = None) -> dict:
    store = deepcopy(existing) if existing else empty()
    if store.get("version") != 1 or not isinstance(store.get("accounts"), dict):
        raise DataError("Unsupported manual balances store version")
    stamp = updated_at or datetime.now(timezone.utc).isoformat(timespec="seconds")
    key = account_key(update["side"], update["provider"], update["account"])
    store["accounts"][key] = {
        "side": update["side"],
        "provider": update["provider"],
        "account": update["account"],
        "value_cents": update["value_cents"],
        "observed": update["observed"],
        "note": update["note"],
        "updated_at": stamp,
        "request_id": update["request_id"],
    }
    store["latest_request_id"] = update["request_id"]
    return store


def published_summary(store: dict | None) -> dict:
    if not store:
        return {"accounts": [], "latest_request_id": None}
    if store.get("version") != 1 or not isinstance(store.get("accounts"), dict):
        raise DataError("Unsupported manual balances store version")
    rows = sorted(
        store["accounts"].values(),
        key=lambda row: (row["side"], row["provider"], row["account"]),
    )
    return {
        "accounts": [
            {
                "side": row["side"],
                "provider": row["provider"],
                "account": row["account"],
                "value_cents": row["value_cents"],
                "observed": row["observed"],
                "note": row.get("note", ""),
                "updated_at": row["updated_at"],
                "request_id": row["request_id"],
            }
            for row in rows
        ],
        "latest_request_id": store.get("latest_request_id"),
    }
