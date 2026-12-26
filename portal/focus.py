"""Strict schema, validation, and idempotent mutations for Atlas Focus."""

import base64
import binascii
from copy import deepcopy
from datetime import datetime, timezone
import json
import math
import re

DEFAULT_CATEGORIES = [
    "Study",
    "Building",
    "System Design",
    "Reading",
    "Work",
]

DEFAULT_WORK_CATEGORIES = ["Work"]

MAX_SESSIONS = 5000
MAX_OPS = 25
MAX_PAYLOAD_CHARS = 45000
MAX_RECEIPTS = 100
MAX_FAILURES = 50

ID_PATTERN = re.compile(r"^[A-Za-z0-9._-]{4,80}$")
DATE_PATTERN = re.compile(r"^\d{4}-\d{2}-\d{2}$")
CONTROL_CHARS = re.compile(r"[\x00-\x1f\x7f]")

PRESETS = ("25/5", "50/10", "custom")
SOURCES = ("timer", "manual")
CHIME_SOUNDS = ("classic", "bell", "gong", "alarm", "marimba", "arcade")

DEFAULT_SETTINGS = {
    "focus_minutes": 25,
    "short_break_minutes": 5,
    "long_break_minutes": 15,
    "rounds_per_cycle": 4,
    "active_preset": "25/5",
    "daily_goal_minutes": 180,
    "work_daily_goal_minutes": 240,
    "sprint_target_hours": 60,
    "sprint_start_date": "2026-12-01",
    "sprint_end_date": "2027-01-31",
    "sprint_label": "Deep Work Sprint",
    "categories": list(DEFAULT_CATEGORIES),
    "work_categories": list(DEFAULT_WORK_CATEGORIES),
    "ev_enabled": True,
    "ev_rate_per_hour": 150,
    "sound_enabled": True,
    "chime_sound": "classic",
    "tick_enabled": False,
    "notifications_enabled": False,
    "auto_start_next": False,
}


def now_utc() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def empty(timestamp: str | None = None) -> dict:
    return {
        "version": 1,
        "updated_at": timestamp or now_utc(),
        "settings": deepcopy(DEFAULT_SETTINGS),
        "sessions": [],
        "receipts": [],
        "failures": [],
    }


def _validate_id(value, field: str) -> str:
    if not isinstance(value, str) or not ID_PATTERN.match(value):
        raise ValueError(f"Invalid {field}")
    return value


def _validate_text(value, field: str, max_len: int, allow_empty: bool = False) -> str:
    if not isinstance(value, str):
        raise ValueError(f"Invalid {field}")
    cleaned = value.strip()
    if CONTROL_CHARS.search(cleaned):
        raise ValueError(f"Invalid characters in {field}")
    if len(cleaned) > max_len or (not allow_empty and not cleaned):
        raise ValueError(f"Invalid {field} length")
    return cleaned


def _validate_date(value, field: str) -> str:
    if not isinstance(value, str) or not DATE_PATTERN.match(value):
        raise ValueError(f"Invalid {field}")
    try:
        parsed = datetime.strptime(value, "%Y-%m-%d")
    except ValueError as error:
        raise ValueError(f"Invalid {field}") from error
    if parsed.strftime("%Y-%m-%d") != value:
        raise ValueError(f"Invalid {field}")
    return value


def _validate_timestamp(value, field: str) -> tuple[str, datetime]:
    if not isinstance(value, str) or len(value) > 40 or CONTROL_CHARS.search(value):
        raise ValueError(f"Invalid {field}")
    iso = value[:-1] + "+00:00" if value.endswith("Z") else value
    try:
        parsed = datetime.fromisoformat(iso)
    except ValueError as error:
        raise ValueError(f"Invalid {field}") from error
    if parsed.tzinfo is None:
        raise ValueError(f"{field} must include timezone")
    return value, parsed


def _validate_int(value, field: str, lo: int, hi: int) -> int:
    if not isinstance(value, int) or isinstance(value, bool) or value < lo or value > hi:
        raise ValueError(f"Invalid {field}")
    return value


def _validate_number(value, field: str, lo: float, hi: float) -> int | float:
    if (not isinstance(value, (int, float)) or isinstance(value, bool)
            or not math.isfinite(value) or value < lo or value > hi):
        raise ValueError(f"Invalid {field}")
    return int(value) if isinstance(value, float) and value.is_integer() else round(value, 2)


def _validate_bool(value, field: str) -> bool:
    if not isinstance(value, bool):
        raise ValueError(f"Invalid {field}")
    return value


def validate_settings(raw) -> dict:
    if not isinstance(raw, dict):
        raise ValueError("Invalid settings")
    active_preset = raw.get("active_preset")
    if active_preset not in PRESETS:
        raise ValueError("Invalid active_preset")
    start_date = _validate_date(raw.get("sprint_start_date"), "sprint_start_date")
    end_date = _validate_date(raw.get("sprint_end_date"), "sprint_end_date")
    if start_date > end_date:
        raise ValueError("Sprint start date cannot be after end date")

    raw_categories = raw.get("categories")
    if not isinstance(raw_categories, list) or not (1 <= len(raw_categories) <= 20):
        raise ValueError("Categories must have between 1 and 20 items")
    categories: list[str] = []
    seen: set[str] = set()
    for item in raw_categories:
        cat = _validate_text(item, "category", 40)
        key = cat.casefold()
        if key in seen:
            raise ValueError("Duplicate category")
        seen.add(key)
        categories.append(cat)

    if "work_categories" in raw:
        raw_work_categories = raw["work_categories"]
        if not isinstance(raw_work_categories, list) or len(raw_work_categories) > 20:
            raise ValueError("Work categories must have between 0 and 20 items")
        work_categories: list[str] = []
        seen_work: set[str] = set()
        for item in raw_work_categories:
            cat = _validate_text(item, "work_category", 40)
            key = cat.casefold()
            if key in seen_work:
                raise ValueError("Duplicate work category")
            seen_work.add(key)
            work_categories.append(cat)
    else:
        work_categories = list(DEFAULT_WORK_CATEGORIES)

    work_daily_goal_raw = (
        raw["work_daily_goal_minutes"]
        if "work_daily_goal_minutes" in raw
        else DEFAULT_SETTINGS["work_daily_goal_minutes"]
    )

    chime_sound = (
        raw["chime_sound"]
        if "chime_sound" in raw
        else DEFAULT_SETTINGS["chime_sound"]
    )
    if not isinstance(chime_sound, str) or chime_sound not in CHIME_SOUNDS:
        raise ValueError("Invalid chime_sound")

    return {
        "focus_minutes": _validate_int(raw.get("focus_minutes"), "focus_minutes", 1, 180),
        "short_break_minutes": _validate_int(raw.get("short_break_minutes"), "short_break_minutes", 1, 60),
        "long_break_minutes": _validate_int(raw.get("long_break_minutes"), "long_break_minutes", 1, 90),
        "rounds_per_cycle": _validate_int(raw.get("rounds_per_cycle"), "rounds_per_cycle", 1, 12),
        "active_preset": active_preset,
        "daily_goal_minutes": _validate_int(raw.get("daily_goal_minutes"), "daily_goal_minutes", 15, 960),
        "work_daily_goal_minutes": _validate_int(work_daily_goal_raw, "work_daily_goal_minutes", 15, 960),
        "sprint_target_hours": _validate_number(raw.get("sprint_target_hours"), "sprint_target_hours", 1, 2000),
        "sprint_start_date": start_date,
        "sprint_end_date": end_date,
        "sprint_label": _validate_text(raw.get("sprint_label", ""), "sprint_label", 60, allow_empty=True),
        "categories": categories,
        "work_categories": work_categories,
        "ev_enabled": _validate_bool(raw.get("ev_enabled"), "ev_enabled"),
        "ev_rate_per_hour": _validate_number(raw.get("ev_rate_per_hour"), "ev_rate_per_hour", 0, 100000),
        "sound_enabled": _validate_bool(raw.get("sound_enabled"), "sound_enabled"),
        "chime_sound": chime_sound,
        "tick_enabled": _validate_bool(raw.get("tick_enabled"), "tick_enabled"),
        "notifications_enabled": _validate_bool(raw.get("notifications_enabled"), "notifications_enabled"),
        "auto_start_next": _validate_bool(raw.get("auto_start_next", False), "auto_start_next"),
    }


def validate_session(raw) -> dict:
    if not isinstance(raw, dict):
        raise ValueError("Invalid session")
    started_str, started_dt = _validate_timestamp(raw.get("started_at"), "started_at")
    ended_str, ended_dt = _validate_timestamp(raw.get("ended_at"), "ended_at")
    if ended_dt < started_dt:
        raise ValueError("Session ended_at cannot precede started_at")
    source = raw.get("source")
    if source not in SOURCES:
        raise ValueError("Invalid session source")
    return {
        "id": _validate_id(raw.get("id"), "session id"),
        "date": _validate_date(raw.get("date"), "session date"),
        "started_at": started_str,
        "ended_at": ended_str,
        "duration_minutes": _validate_int(raw.get("duration_minutes"), "duration_minutes", 1, 480),
        "category": _validate_text(raw.get("category"), "category", 40),
        "preset": _validate_text(raw.get("preset"), "preset", 20),
        "note": _validate_text(raw.get("note", ""), "note", 200, allow_empty=True),
        "source": source,
    }


def validate_op(raw) -> dict:
    if not isinstance(raw, dict):
        raise ValueError("Invalid focus operation")
    request_id = _validate_id(raw.get("request_id"), "request_id")
    action = raw.get("action")
    if action == "upsert_session":
        return {"request_id": request_id, "action": action, "session": validate_session(raw.get("session"))}
    if action == "delete_session":
        return {"request_id": request_id, "action": action, "id": _validate_id(raw.get("id"), "session id")}
    if action == "update_settings":
        return {"request_id": request_id, "action": action, "settings": validate_settings(raw.get("settings"))}
    raise ValueError("Unknown focus action")


def validate_batch(raw) -> list[dict]:
    if not isinstance(raw, dict):
        raise ValueError("Invalid focus payload")
    ops = raw.get("ops")
    if not isinstance(ops, list) or not (1 <= len(ops) <= MAX_OPS):
        raise ValueError(f"Focus payload must contain 1 to {MAX_OPS} operations")
    return [validate_op(op) for op in ops]


def decode_batch(payload: str) -> list[dict]:
    if not isinstance(payload, str) or not payload or len(payload) > MAX_PAYLOAD_CHARS:
        raise ValueError("Focus payload size out of bounds")
    try:
        raw = base64.urlsafe_b64decode(payload + "=" * (-len(payload) % 4))
        parsed = json.loads(raw)
    except (binascii.Error, UnicodeDecodeError, json.JSONDecodeError) as error:
        raise ValueError("Unreadable focus payload") from error
    return validate_batch(parsed)


def normalize_state(state: dict | None, timestamp: str | None = None) -> dict:
    if not state or not isinstance(state, dict):
        return empty(timestamp)
    settings = validate_settings({**DEFAULT_SETTINGS, **(state.get("settings") or {})})
    sessions = [validate_session(s) for s in (state.get("sessions") or [])]
    sessions.sort(key=lambda s: (s["date"], s["started_at"], s["id"]), reverse=True)
    receipts = [r for r in (state.get("receipts") or []) if isinstance(r, str) and ID_PATTERN.match(r)][-MAX_RECEIPTS:]
    failures = [
        {"request_id": f["request_id"], "error": str(f.get("error", ""))[:200]}
        for f in (state.get("failures") or [])
        if isinstance(f, dict) and isinstance(f.get("request_id"), str) and ID_PATTERN.match(f["request_id"])
    ][-MAX_FAILURES:]
    return {
        "version": 1,
        "updated_at": state.get("updated_at") if isinstance(state.get("updated_at"), str) else (timestamp or now_utc()),
        "settings": settings,
        "sessions": sessions[:MAX_SESSIONS],
        "receipts": receipts,
        "failures": failures,
    }


def apply_ops(state: dict | None, ops: list[dict], timestamp: str | None = None) -> tuple[dict, bool]:
    current = normalize_state(state, timestamp)
    sessions_by_id = {s["id"]: s for s in current["sessions"]}
    receipts: list[str] = list(current["receipts"])
    receipt_set = set(receipts)
    failures: list[dict] = list(current["failures"])
    all_ok = True

    for raw_op in ops:
        op = validate_op(raw_op)
        req_id = op["request_id"]
        if req_id in receipt_set:
            continue
        try:
            action = op["action"]
            if action == "upsert_session":
                session = op["session"]
                if session["id"] not in sessions_by_id and len(sessions_by_id) >= MAX_SESSIONS:
                    raise ValueError(f"Session limit ({MAX_SESSIONS}) reached")
                sessions_by_id[session["id"]] = session
            elif action == "delete_session":
                sessions_by_id.pop(op["id"], None)
            elif action == "update_settings":
                current["settings"] = op["settings"]
            receipts.append(req_id)
            receipt_set.add(req_id)
            failures = [f for f in failures if f["request_id"] != req_id]
        except ValueError as error:
            failures = [f for f in failures if f["request_id"] != req_id]
            failures.append({"request_id": req_id, "error": str(error)[:200]})
            all_ok = False

    ordered_sessions = sorted(
        sessions_by_id.values(),
        key=lambda s: (s["date"], s["started_at"], s["id"]),
        reverse=True,
    )
    current["sessions"] = ordered_sessions
    current["receipts"] = receipts[-MAX_RECEIPTS:]
    current["failures"] = failures[-MAX_FAILURES:]
    current["updated_at"] = timestamp or now_utc()
    return current, all_ok
