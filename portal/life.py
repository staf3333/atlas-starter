"""Strict schema, validation, and idempotent mutations for Atlas Life.

`portal/web/lib/life/decoder.ts` mirrors these rules; `portal/web/tests/fixtures/life-parity.json`
is replayed by both test suites so the two implementations cannot drift apart.
"""

import base64
import binascii
from copy import deepcopy
from datetime import date, datetime, timedelta, timezone
import json
import re

from portal.focus import (
    ID_PATTERN,
    _validate_bool,
    _validate_date,
    _validate_id,
    _validate_int,
    _validate_text,
    _validate_timestamp,
)

MAX_OPS = 25
MAX_PAYLOAD_BYTES = 32000
MAX_WORKER_ARG_CHARS = 45000
MAX_RECEIPTS = 200
MAX_FAILURES = 50
MAX_ROOTS = 8
MAX_BRANCHES = 24
MAX_ACTIVE_BRANCHES = 12
MAX_TASKS = 5000
MAX_ROOT_LOGS = 12000
MAX_PEOPLE = 1000
MAX_REVIEWS = 520
MAX_TOP3 = 3
MAX_SAMPLE_TASKS = 400

SAMPLE_PREFIX = "demo-"
TREE_VIEWS = ("elevation", "year_rings")
CADENCES = ("daily", "weekly")
DIRECTIONS = ("reach_out", "waiting_on")
CLEAR_SCOPES = ("sample", "all")
COLORS = ("ember", "moss", "amber", "cyan", "rose", "indigo",
          "sky", "mint", "violet", "lime", "clay", "steel")
HREF_PATTERN = re.compile(r"^(/|/[A-Za-z0-9][A-Za-z0-9/_#?=&.-]*|https://[^\s<>\"'\\]+)$")

DEFAULT_ROOT_RULES = {
    "root-sleep": "7h+ sleep · consistent bedtime",
    "root-body": "30m movement, gym, or mobility",
    "root-focus": "Auto · any Focus session today",
    "root-review": "Auto · weekly review completed",
}

DEFAULT_ROOTS = [
    {"id": "root-sleep", "name": "Sleep & Recovery", "rule": DEFAULT_ROOT_RULES["root-sleep"], "cadence": "daily",
     "target_per_week": 7, "feeds_branch_ids": "all", "color": "sky"},
    {"id": "root-body", "name": "Body & Durability", "rule": DEFAULT_ROOT_RULES["root-body"], "cadence": "daily",
     "target_per_week": 4, "feeds_branch_ids": ["branch-gym", "branch-work"], "color": "moss"},
    {"id": "root-focus", "name": "Deep Focus", "rule": DEFAULT_ROOT_RULES["root-focus"], "cadence": "daily",
     "target_per_week": 5, "feeds_branch_ids": ["branch-work", "branch-coding", "branch-trading"], "color": "indigo"},
    {"id": "root-review", "name": "Weekly Review & People", "rule": DEFAULT_ROOT_RULES["root-review"],
     "cadence": "weekly", "target_per_week": 1,
     "feeds_branch_ids": ["branch-finance", "branch-relationships", "branch-trading"], "color": "mint"},
]


def _branch(key: str, name: str, color: str, href: str | None = None) -> dict:
    return {"id": f"branch-{key}", "name": name, "color": color, "portal_href": href,
            "last_touched": None, "notes": "", "archived": False}


DEFAULT_BRANCHES = [
    _branch("work", "Work / Career", "ember"),
    _branch("gym", "Gym", "moss"),
    _branch("finance", "Personal Finance", "amber", "/finance"),
    _branch("coding", "Coding", "cyan", "/focus"),
    _branch("relationships", "Relationships", "rose"),
    _branch("trading", "Trading", "indigo"),
]


def now_utc() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def empty(timestamp: str | None = None) -> dict:
    timestamp = timestamp or now_utc()
    return {
        "version": 1,
        "updated_at": timestamp,
        "settings": {"default_tree_view": "elevation", "active_year": int(timestamp[:4]), "show_on_home": True},
        "roots": deepcopy(DEFAULT_ROOTS),
        "root_logs": [],
        "branches": deepcopy(DEFAULT_BRANCHES),
        "tasks": [],
        "top3": [],
        "daily_top3": [],
        "people": [],
        "reviews": [],
        "receipts": [],
        "failures": [],
    }


def _record(raw, label: str) -> dict:
    if not isinstance(raw, dict):
        raise ValueError(f"Invalid {label}")
    return raw


def _list(raw, label: str, limit: int) -> list:
    if not isinstance(raw, list) or len(raw) > limit:
        raise ValueError(f"Invalid {label}")
    return raw


def _choice(value, field: str, choices: tuple[str, ...]) -> str:
    if not isinstance(value, str) or value not in choices:
        raise ValueError(f"Invalid {field}")
    return value


def _optional_id(value, field: str) -> str | None:
    return None if value is None else _validate_id(value, field)


def _optional_date(value, field: str) -> str | None:
    return None if value is None else _validate_date(value, field)


def _ids(raw, label: str, limit: int) -> list[str]:
    ids = [_validate_id(item, label) for item in _list(raw, label, limit)]
    if len(set(ids)) != len(ids):
        raise ValueError(f"Duplicate {label}")
    return ids


def _notes(value, field: str, limit: int) -> str:
    """Multi-line text: newlines are allowed, other control characters are not."""
    if not isinstance(value, str):
        raise ValueError(f"Invalid {field}")
    cleaned = value.replace("\r\n", "\n").replace("\r", "\n").strip()
    if len(cleaned) > limit:
        raise ValueError(f"Invalid {field} length")
    _validate_text(cleaned.replace("\n", " "), field, limit, allow_empty=True)
    return cleaned


def _completion(raw: dict, label: str) -> tuple[bool, str | None]:
    done = _validate_bool(raw.get("done"), f"{label} done")
    completed = _optional_date(raw.get("completed_date"), f"{label} completed_date")
    if done != (completed is not None):
        raise ValueError(f"Invalid {label} completion")
    return done, completed


def validate_settings(raw) -> dict:
    raw = _record(raw, "settings")
    return {
        "default_tree_view": _choice(raw.get("default_tree_view"), "default_tree_view", TREE_VIEWS),
        "active_year": _validate_int(raw.get("active_year"), "active_year", 2020, 2100),
        "show_on_home": _validate_bool(raw.get("show_on_home"), "show_on_home"),
    }


def validate_root(raw) -> dict:
    raw = _record(raw, "root")
    feeds = raw.get("feeds_branch_ids")
    rule = raw.get("rule", "")
    if rule is None:
        rule = ""
    return {
        "id": _validate_id(raw.get("id"), "root id"),
        "name": _validate_text(raw.get("name"), "root name", 40),
        "rule": _validate_text(rule, "root rule", 120, allow_empty=True),
        "cadence": _choice(raw.get("cadence"), "root cadence", CADENCES),
        "target_per_week": _validate_int(raw.get("target_per_week"), "target_per_week", 1, 7),
        "feeds_branch_ids": "all" if feeds == "all" else _ids(feeds, "feeds_branch_ids", MAX_BRANCHES),
        "color": _choice(raw.get("color"), "root color", COLORS),
    }


def validate_root_log(raw) -> dict:
    raw = _record(raw, "root log")
    return {
        "id": _validate_id(raw.get("id"), "root log id"),
        "root_id": _validate_id(raw.get("root_id"), "root id"),
        "date": _validate_date(raw.get("date"), "root log date"),
        "note": _validate_text(raw.get("note", ""), "root log note", 200, allow_empty=True),
        "created_at": _validate_timestamp(raw.get("created_at"), "created_at")[0],
    }


def validate_branch(raw) -> dict:
    raw = _record(raw, "branch")
    href = raw.get("portal_href")
    if href is not None and (not isinstance(href, str) or len(href) > 200 or not HREF_PATTERN.match(href)
                             or href.endswith("\n")):
        raise ValueError("Portal link must be an Atlas path or https URL")
    branch_notes = raw.get("notes", "")
    if branch_notes is None:
        branch_notes = ""
    return {
        "id": _validate_id(raw.get("id"), "branch id"),
        "name": _validate_text(raw.get("name"), "branch name", 40),
        "color": _choice(raw.get("color"), "branch color", COLORS),
        "portal_href": href,
        "last_touched": _optional_date(raw.get("last_touched"), "last_touched"),
        "notes": _notes(branch_notes, "branch notes", 2000),
        "archived": _validate_bool(raw.get("archived", False), "archived"),
    }


def validate_task(raw) -> dict:
    raw = _record(raw, "task")
    done, completed = _completion(raw, "task")
    return {
        "id": _validate_id(raw.get("id"), "task id"),
        "branch_id": _validate_id(raw.get("branch_id"), "branch id"),
        "title": _validate_text(raw.get("title"), "task title", 160),
        "done": done,
        "completed_date": completed,
        "due_date": _optional_date(raw.get("due_date"), "due_date"),
        "is_milestone": _validate_bool(raw.get("is_milestone"), "is_milestone"),
        "order": _validate_int(raw.get("order"), "task order", 0, 1000000),
        "created_at": _validate_timestamp(raw.get("created_at"), "created_at")[0],
    }


def validate_top3(raw) -> list[dict]:
    items = []
    for item in _list(raw, "top3", MAX_TOP3):
        item = _record(item, "top3 item")
        items.append({"task_id": _validate_id(item.get("task_id"), "task id")})
    if len({item["task_id"] for item in items}) != len(items):
        raise ValueError("Duplicate top3 task_id")
    return items


def _parse_top3(raw, known_tasks: set[str]) -> list[dict]:
    """Decodes persisted Top 3 rows against `known_tasks`, dropping legacy unlinked/orphan entries."""
    items = []
    seen: set[str] = set()
    for item in _list(raw, "top3", MAX_TOP3):
        item = _record(item, "top3 item")
        raw_task_id = item.get("task_id")
        if raw_task_id is None:
            continue
        task_id = _validate_id(raw_task_id, "task id")
        if task_id not in known_tasks:
            continue
        if task_id in seen:
            raise ValueError("Duplicate top3 task_id")
        seen.add(task_id)
        items.append({"task_id": task_id})
    return items


def validate_person(raw) -> dict:
    raw = _record(raw, "person")
    done, completed = _completion(raw, "person")
    return {
        "id": _validate_id(raw.get("id"), "person id"),
        "name": _validate_text(raw.get("name"), "person name", 80),
        "direction": _choice(raw.get("direction"), "direction", DIRECTIONS),
        "branch_id": _optional_id(raw.get("branch_id"), "branch id"),
        "topic": _validate_text(raw.get("topic", ""), "topic", 200, allow_empty=True),
        "follow_up_date": _validate_date(raw.get("follow_up_date"), "follow_up_date"),
        "done": done,
        "completed_date": completed,
    }


def validate_review(raw) -> dict:
    raw = _record(raw, "review")
    wins = _record(raw.get("wins"), "wins")
    if len(wins) > MAX_BRANCHES:
        raise ValueError("Invalid wins")
    return {
        "id": _validate_id(raw.get("id"), "review id"),
        "date": _validate_date(raw.get("date"), "review date"),
        "week_of": _validate_date(raw.get("week_of"), "week_of"),
        "wins": {_validate_id(key, "branch id"): _validate_text(value, "win", 200) for key, value in wins.items()},
        "top3_titles": [_validate_text(title, "priority title", 160)
                        for title in _list(raw.get("top3_titles"), "top3_titles", MAX_TOP3)],
        "notes": _notes(raw.get("notes", ""), "review notes", 2000),
    }


def _sample_ids(items: list[dict]) -> list[dict]:
    if any(not item["id"].startswith(SAMPLE_PREFIX) for item in items):
        raise ValueError("Sample records must use sample ids")
    return items


def _validate_sample(raw: dict) -> dict:
    """A whole sample year in one small op: compact task rows and one watered-day bitmap per root."""
    year = _validate_int(raw.get("year"), "year", 2020, 2100)
    days = 366 if date(year, 12, 31).timetuple().tm_yday == 366 else 365
    tasks = []
    for row in _list(raw.get("tasks"), "sample tasks", MAX_SAMPLE_TASKS):
        if not isinstance(row, list) or len(row) != 4:
            raise ValueError("Invalid sample task")
        completed = _optional_date(row[2], "sample date")
        if completed and not completed.startswith(f"{year}-"):
            raise ValueError("Invalid sample date")
        tasks.append([_validate_id(row[0], "branch id"), _validate_text(row[1], "task title", 160),
                      completed, _validate_bool(row[3], "is_milestone")])
    root_days = _record(raw.get("root_days"), "root_days")
    if len(root_days) > MAX_ROOTS:
        raise ValueError("Invalid root_days")
    for root_id, bitmap in root_days.items():
        _validate_id(root_id, "root id")
        if not isinstance(bitmap, str) or len(bitmap) != days or set(bitmap) - {"0", "1"}:
            raise ValueError("Invalid root_days")
    top3 = validate_top3(raw.get("top3"))
    if any(not item["task_id"].startswith(SAMPLE_PREFIX) for item in top3):
        raise ValueError("Sample records must use sample ids")
    return {
        "year": year,
        "created_at": _validate_timestamp(raw.get("created_at"), "created_at")[0],
        "tasks": tasks,
        "root_days": dict(root_days),
        "people": _sample_ids([validate_person(p) for p in _list(raw.get("people"), "sample people", 20)]),
        "top3": top3,
        "reviews": _sample_ids([validate_review(r) for r in _list(raw.get("reviews"), "sample reviews", 12)]),
    }


def validate_op(raw) -> dict:
    raw = _record(raw, "life operation")
    op = {"request_id": _validate_id(raw.get("request_id"), "request_id"), "action": raw.get("action")}
    action = op["action"]
    if action == "update_settings":
        return {**op, "settings": validate_settings(raw.get("settings"))}
    if action == "upsert_root":
        return {**op, "root": validate_root(raw.get("root"))}
    if action == "log_root":
        return {**op, "log": validate_root_log(raw.get("log"))}
    if action == "unlog_root":
        return {**op, "root_id": _validate_id(raw.get("root_id"), "root id"),
                "date": _validate_date(raw.get("date"), "root log date")}
    if action == "upsert_branch":
        return {**op, "branch": validate_branch(raw.get("branch"))}
    if action == "upsert_task":
        return {**op, "task": validate_task(raw.get("task"))}
    if action in ("complete_task", "toggle_top3"):
        return {**op, "id": _validate_id(raw.get("id"), "id"), "done": _validate_bool(raw.get("done"), "done"),
                "date": _validate_date(raw.get("date"), "date")}
    if action == "upsert_person":
        return {**op, "person": validate_person(raw.get("person"))}
    if action == "complete_person":
        return {**op, "id": _validate_id(raw.get("id"), "id"), "date": _validate_date(raw.get("date"), "date")}
    if action in ("delete_root", "delete_branch", "delete_task", "delete_person", "delete_review"):
        return {**op, "id": _validate_id(raw.get("id"), "id")}
    if action == "reorder_roots":
        return {**op, "ids": _ids(raw.get("ids"), "root ids", MAX_ROOTS)}
    if action == "reorder_branches":
        return {**op, "ids": _ids(raw.get("ids"), "branch ids", MAX_BRANCHES)}
    if action == "reorder_tasks":
        return {**op, "branch_id": _validate_id(raw.get("branch_id"), "branch id"),
                "ids": _ids(raw.get("ids"), "task ids", 400)}
    if action in ("set_top3", "set_daily_top3"):
        return {**op, "top3": validate_top3(raw.get("top3"))}
    if action == "complete_review":
        return {**op, "review": validate_review(raw.get("review")), "top3": validate_top3(raw.get("top3"))}
    if action == "load_sample":
        return {**op, **_validate_sample(raw)}
    if action == "clear_slate":
        return {**op, "scope": _choice(raw.get("scope"), "scope", CLEAR_SCOPES),
                "active_year": _validate_int(raw.get("active_year"), "active_year", 2020, 2100)}
    raise ValueError("Unknown life action")


def validate_batch(raw) -> list[dict]:
    ops = _record(raw, "life payload").get("ops")
    if not isinstance(ops, list) or not (1 <= len(ops) <= MAX_OPS):
        raise ValueError(f"Life payload must contain 1 to {MAX_OPS} operations")
    return [validate_op(op) for op in ops]


def decode_batch(payload: str) -> list[dict]:
    if not isinstance(payload, str) or not payload or len(payload) > MAX_WORKER_ARG_CHARS:
        raise ValueError("Life payload size out of bounds")
    try:
        raw = base64.urlsafe_b64decode(payload + "=" * (-len(payload) % 4))
        if len(raw) > MAX_PAYLOAD_BYTES:
            raise ValueError("Life payload size out of bounds")
        parsed = json.loads(raw)
    except (binascii.Error, UnicodeDecodeError, json.JSONDecodeError) as error:
        raise ValueError("Unreadable life payload") from error
    return validate_batch(parsed)


def _unique(items: list[dict], label: str) -> list[dict]:
    if len({item["id"] for item in items}) != len(items):
        raise ValueError(f"Duplicate {label} id")
    return items


def _sorted(state: dict) -> dict:
    position = {branch["id"]: index for index, branch in enumerate(state["branches"])}
    state["tasks"].sort(key=lambda t: (position.get(t["branch_id"], len(position)), t["order"], t["id"]))
    state["root_logs"].sort(key=lambda log: (log["date"], log["root_id"]))
    state["people"].sort(key=lambda p: (p["follow_up_date"], p["id"]))
    state["reviews"].sort(key=lambda r: (r["date"], r["id"]), reverse=True)
    return state


def normalize_state(state: dict | None, timestamp: str | None = None) -> dict:
    if not state or not isinstance(state, dict):
        return empty(timestamp)
    base = empty(timestamp)

    def rows(key, validate, limit):
        return _unique([validate(item) for item in _list(state.get(key, base[key]), key, limit)], key)

    receipts = [r for r in (state.get("receipts") or []) if isinstance(r, str) and ID_PATTERN.match(r)]
    failures = [
        {"request_id": f["request_id"], "error": str(f.get("error", ""))[:200]}
        for f in (state.get("failures") or [])
        if isinstance(f, dict) and isinstance(f.get("request_id"), str) and ID_PATTERN.match(f["request_id"])
    ]
    tasks = rows("tasks", validate_task, MAX_TASKS)
    known_tasks = {t["id"] for t in tasks}
    return _sorted({
        "version": 1,
        "updated_at": state["updated_at"] if isinstance(state.get("updated_at"), str) else base["updated_at"],
        "settings": validate_settings({**base["settings"], **(state.get("settings") or {})}),
        "roots": rows("roots", validate_root, MAX_ROOTS),
        "root_logs": rows("root_logs", validate_root_log, MAX_ROOT_LOGS),
        "branches": rows("branches", validate_branch, MAX_BRANCHES),
        "tasks": tasks,
        "top3": _parse_top3(state.get("top3", []), known_tasks),
        "daily_top3": _parse_top3(state.get("daily_top3", []), known_tasks),
        "people": rows("people", validate_person, MAX_PEOPLE),
        "reviews": rows("reviews", validate_review, MAX_REVIEWS),
        "receipts": receipts[-MAX_RECEIPTS:],
        "failures": failures[-MAX_FAILURES:],
    })


def _find(items: list[dict], item_id: str) -> dict | None:
    return next((item for item in items if item["id"] == item_id), None)


def _put(items: list[dict], item: dict, limit: int, label: str) -> None:
    for index, existing in enumerate(items):
        if existing["id"] == item["id"]:
            items[index] = item
            return
    if len(items) >= limit:
        raise ValueError(f"{label} limit ({limit}) reached")
    items.append(item)


def _reordered(items: list[dict], ids: list[str]) -> list[dict]:
    """Requested ids first; anything the client did not know about keeps its relative order after them."""
    by_id = {item["id"]: item for item in items}
    chosen = [by_id[item_id] for item_id in ids if item_id in by_id]
    wanted = set(ids)
    return chosen + [item for item in items if item["id"] not in wanted]


def _next_order(state: dict, branch_id: str) -> int:
    return max((t["order"] for t in state["tasks"] if t["branch_id"] == branch_id), default=-1) + 1


def _latest_completion(state: dict, branch_id: str) -> str | None:
    return max((t["completed_date"] for t in state["tasks"]
                if t["branch_id"] == branch_id and t["completed_date"]), default=None)


def _touch(state: dict, branch_id: str, day: str) -> None:
    branch = _find(state["branches"], branch_id)
    if branch and (branch["last_touched"] is None or branch["last_touched"] < day):
        branch["last_touched"] = day


def _untouch(state: dict, branch_id: str, day: str | None) -> None:
    """Roll last_touched back only when the removed completion is what set it."""
    branch = _find(state["branches"], branch_id)
    if branch and day and branch["last_touched"] == day:
        branch["last_touched"] = _latest_completion(state, branch_id)


def _set_task_done(state: dict, task: dict, done: bool, day: str) -> None:
    previous = task["completed_date"]
    task["done"], task["completed_date"] = done, day if done else None
    if previous and previous != task["completed_date"]:
        _untouch(state, task["branch_id"], previous)
    if done:
        _touch(state, task["branch_id"], day)


def _linked_top3(state: dict, items: list[dict]) -> list[dict]:
    tasks = {t["id"] for t in state["tasks"]}
    seen: set[str] = set()
    result = []
    for item in items:
        task_id = item["task_id"]
        if task_id not in tasks or task_id in seen:
            continue
        seen.add(task_id)
        result.append({"task_id": task_id})
    return result[:MAX_TOP3]


def _drop_tasks(state: dict, removed: set[str]) -> None:
    state["tasks"] = [t for t in state["tasks"] if t["id"] not in removed]
    state["top3"] = [item for item in state["top3"] if item["task_id"] not in removed]
    state["daily_top3"] = [item for item in state["daily_top3"] if item["task_id"] not in removed]


def _clear_sample(state: dict) -> None:
    def real(item: dict) -> bool:
        return not item["id"].startswith(SAMPLE_PREFIX)
    sample = [t for t in state["tasks"] if not real(t)]
    _drop_tasks(state, {t["id"] for t in sample})
    state["top3"] = [item for item in state["top3"] if not item["task_id"].startswith(SAMPLE_PREFIX)]
    state["daily_top3"] = [item for item in state["daily_top3"] if not item["task_id"].startswith(SAMPLE_PREFIX)]
    for key in ("root_logs", "people", "reviews"):
        state[key] = [item for item in state[key] if real(item)]
    for task in sample:
        _untouch(state, task["branch_id"], task["completed_date"])


def _load_sample(state: dict, op: dict) -> None:
    _clear_sample(state)
    branches = {b["id"] for b in state["branches"]}
    roots = {r["id"] for r in state["roots"]}
    for index, (branch_id, title, completed, milestone) in enumerate(op["tasks"]):
        if branch_id not in branches:
            continue
        state["tasks"].append({
            "id": f"{SAMPLE_PREFIX}task-{index:04d}", "branch_id": branch_id, "title": title,
            "done": completed is not None, "completed_date": completed, "due_date": None,
            "is_milestone": milestone, "order": _next_order(state, branch_id), "created_at": op["created_at"]})
        if completed:
            _touch(state, branch_id, completed)
    logged = {(log["root_id"], log["date"]) for log in state["root_logs"]}
    start = date(op["year"], 1, 1)
    for number, (root_id, bitmap) in enumerate(op["root_days"].items()):
        if root_id not in roots:
            continue
        for offset, watered in enumerate(bitmap):
            day = (start + timedelta(days=offset)).isoformat()
            if watered == "1" and (root_id, day) not in logged:
                state["root_logs"].append({"id": f"{SAMPLE_PREFIX}log-{number}-{offset:03d}", "root_id": root_id,
                                           "date": day, "note": "", "created_at": op["created_at"]})
    if len(state["tasks"]) > MAX_TASKS or len(state["root_logs"]) > MAX_ROOT_LOGS:
        raise ValueError("Not enough room for sample data")
    state["people"] += [{**p, "branch_id": p["branch_id"] if p["branch_id"] in branches else None}
                        for p in op["people"]]
    state["reviews"] += op["reviews"]
    if len(state["people"]) > MAX_PEOPLE or len(state["reviews"]) > MAX_REVIEWS:
        raise ValueError("Not enough room for sample data")
    if not state["top3"]:
        state["top3"] = _linked_top3(state, op["top3"])
    state["settings"]["active_year"] = op["year"]


def _apply(state: dict, op: dict) -> None:
    action = op["action"]
    if action == "update_settings":
        state["settings"] = op["settings"]
    elif action == "upsert_root":
        known = {b["id"] for b in state["branches"]}
        root = op["root"]
        if root["feeds_branch_ids"] != "all":
            root["feeds_branch_ids"] = [b for b in root["feeds_branch_ids"] if b in known]
        _put(state["roots"], root, MAX_ROOTS, "Root")
    elif action == "delete_root":
        state["roots"] = [r for r in state["roots"] if r["id"] != op["id"]]
        state["root_logs"] = [log for log in state["root_logs"] if log["root_id"] != op["id"]]
    elif action == "reorder_roots":
        state["roots"] = _reordered(state["roots"], op["ids"])
    elif action == "log_root":
        log = op["log"]
        if not _find(state["roots"], log["root_id"]):
            raise ValueError("That root no longer exists")
        kept = [item for item in state["root_logs"] if item["id"] != log["id"]
                and (item["root_id"], item["date"]) != (log["root_id"], log["date"])]
        if len(kept) >= MAX_ROOT_LOGS:
            raise ValueError(f"Watering limit ({MAX_ROOT_LOGS}) reached")
        state["root_logs"] = kept + [log]
    elif action == "unlog_root":
        state["root_logs"] = [log for log in state["root_logs"]
                              if (log["root_id"], log["date"]) != (op["root_id"], op["date"])]
    elif action == "upsert_branch":
        branch = op["branch"]
        active = [b for b in state["branches"] if not b["archived"] and b["id"] != branch["id"]]
        if not branch["archived"] and len(active) >= MAX_ACTIVE_BRANCHES:
            raise ValueError(f"Active branch limit ({MAX_ACTIVE_BRANCHES}) reached")
        _put(state["branches"], branch, MAX_BRANCHES, "Branch")
    elif action == "delete_branch":
        branch_id = op["id"]
        state["branches"] = [b for b in state["branches"] if b["id"] != branch_id]
        _drop_tasks(state, {t["id"] for t in state["tasks"] if t["branch_id"] == branch_id})
        for item in state["people"]:
            if item["branch_id"] == branch_id:
                item["branch_id"] = None
        for root in state["roots"]:
            if root["feeds_branch_ids"] != "all":
                root["feeds_branch_ids"] = [b for b in root["feeds_branch_ids"] if b != branch_id]
    elif action == "reorder_branches":
        state["branches"] = _reordered(state["branches"], op["ids"])
    elif action == "upsert_task":
        task = op["task"]
        if not _find(state["branches"], task["branch_id"]):
            raise ValueError("That branch no longer exists")
        existing = _find(state["tasks"], task["id"])
        same_branch = existing is not None and existing["branch_id"] == task["branch_id"]
        task["order"] = existing["order"] if same_branch else _next_order(state, task["branch_id"])
        done, completed = task["done"], task["completed_date"]
        if existing:
            task["done"], task["completed_date"] = existing["done"], existing["completed_date"]
            _put(state["tasks"], task, MAX_TASKS, "Task")
            if not same_branch:
                _untouch(state, existing["branch_id"], existing["completed_date"])
        else:
            task["done"], task["completed_date"] = False, None
            _put(state["tasks"], task, MAX_TASKS, "Task")
        if done or task["done"]:
            _set_task_done(state, task, done, completed or "")
    elif action == "complete_task":
        task = _find(state["tasks"], op["id"])
        if not task:
            raise ValueError("That task no longer exists")
        _set_task_done(state, task, op["done"], op["date"])
    elif action == "delete_task":
        task = _find(state["tasks"], op["id"])
        if task:
            _drop_tasks(state, {task["id"]})
            _untouch(state, task["branch_id"], task["completed_date"])
    elif action == "reorder_tasks":
        mine = sorted((t for t in state["tasks"] if t["branch_id"] == op["branch_id"]), key=lambda t: t["order"])
        for index, task in enumerate(_reordered(mine, op["ids"])):
            task["order"] = index
    elif action == "set_top3":
        state["top3"] = _linked_top3(state, op["top3"])
    elif action == "set_daily_top3":
        state["daily_top3"] = _linked_top3(state, op["top3"])
    elif action == "toggle_top3":
        item = next(
            (entry for entry in (*state["top3"], *state["daily_top3"]) if entry["task_id"] == op["id"]),
            None,
        )
        if not item:
            raise ValueError("That priority is no longer in the Top 3")
        task = _find(state["tasks"], item["task_id"])
        if not task:
            raise ValueError("That task no longer exists")
        if task["done"] != op["done"]:
            _set_task_done(state, task, op["done"], op["date"])
    elif action == "upsert_person":
        person = op["person"]
        if person["branch_id"] and not _find(state["branches"], person["branch_id"]):
            person["branch_id"] = None
        _put(state["people"], person, MAX_PEOPLE, "People")
    elif action == "complete_person":
        person = _find(state["people"], op["id"])
        if not person:
            raise ValueError("That person no longer exists")
        if not person["done"]:
            person["done"], person["completed_date"] = True, op["date"]
    elif action == "delete_person":
        state["people"] = [p for p in state["people"] if p["id"] != op["id"]]
    elif action == "complete_review":
        _put(state["reviews"], op["review"], MAX_REVIEWS, "Review")
        state["top3"] = _linked_top3(state, op["top3"])
    elif action == "delete_review":
        state["reviews"] = [r for r in state["reviews"] if r["id"] != op["id"]]
    elif action == "load_sample":
        _load_sample(state, op)
    elif action == "clear_slate":
        if op["scope"] == "all":
            for key in ("root_logs", "tasks", "top3", "daily_top3", "people", "reviews"):
                state[key] = []
            for branch in state["branches"]:
                branch["last_touched"] = None
        else:
            _clear_sample(state)
        state["settings"]["active_year"] = op["active_year"]
    _sorted(state)


def apply_ops(state: dict | None, ops: list[dict], timestamp: str | None = None) -> tuple[dict, bool]:
    current = normalize_state(state, timestamp)
    receipts, failures = current["receipts"], current["failures"]
    seen = set(receipts)
    all_ok = True
    for raw_op in ops:
        op = deepcopy(validate_op(raw_op))
        request_id = op["request_id"]
        if request_id in seen:
            continue
        failures = [f for f in failures if f["request_id"] != request_id]
        # Apply to a copy so a rejected operation can never leave a partial mutation behind.
        candidate = deepcopy(current)
        try:
            _apply(candidate, op)
            current = candidate
            receipts.append(request_id)
            seen.add(request_id)
        except ValueError as error:
            failures.append({"request_id": request_id, "error": str(error)[:200]})
            all_ok = False
    current["receipts"] = receipts[-MAX_RECEIPTS:]
    current["failures"] = failures[-MAX_FAILURES:]
    current["updated_at"] = timestamp or now_utc()
    return current, all_ok
