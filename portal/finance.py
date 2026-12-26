"""Adapt the verified local finance renderer to structured, portable inputs."""

from copy import deepcopy
from datetime import date, datetime, timedelta, timezone
import os
from pathlib import Path
import sys
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

FINANCE = Path(__file__).resolve().parent.parent / "finance"
sys.path.insert(0, str(FINANCE))

from analyze import Transaction, collection_paths, inside, load_json
from dashboard_data import build_data
from balance_sheet import liquidity_groups
from planning import control_center_data, scenario_coefficients
from investment_flows import investment_flow_data
from flow_history import extend_ytd
from live_data import integrate_state, observed
from plaid_sync import connection_data
import net_worth_history
import user_edits
from categories import canonical, catalog
import activity as owner_activity
from portal import finance_plan
from portal import manual_balances as manual_store


def seed_inputs(root: Path) -> dict:
    """Derive approved inputs locally; original PDFs/exports never enter the portal bundle."""
    manifest, _, _ = collection_paths(root)
    control = inside(root, "control-center.md")
    base = build_data(root, include_live=False)
    base["sources"] = []
    return {
        "baseline": base,
        "manifest": load_json(manifest),
        "mapping": load_json(inside(root, "plaid/account-map.json")),
        "control_text": control.read_text() if control.exists() else "",
    }


def owner_now() -> datetime:
    name = os.environ.get("ATLAS_TIMEZONE", "America/New_York")
    try:
        tz = ZoneInfo(name)
    except ZoneInfoNotFoundError:
        tz = timezone(timedelta(hours=-5))
    return datetime.now(tz)


def publish(inputs: dict, state: dict, edits: dict | None = None, history: dict | None = None,
            backfill: dict | None = None, activity: dict | None = None,
            manual_balances: dict | None = None) -> dict:
    data = deepcopy(inputs["baseline"])
    generated = owner_now()
    snapshot, spending, transactions, live = integrate_state(
        state, inputs["mapping"], data["snapshot"], data["spending"],
        data["transactions"], inputs["manifest"], generated, edits, manual_balances)
    original_transactions = deepcopy(transactions)
    owner = owner_activity.reconcile(activity, transactions, owner_activity.aliases(state))
    transactions, spending, activity_info = owner_activity.project(owner, transactions, spending, inputs["manifest"], generated)
    if activity is not None:
        activity.clear()
        activity.update(owner)
    data.update(snapshot=snapshot, spending=spending, transactions=transactions, live=live,
                generated_at=generated.isoformat(timespec="seconds"),
                # `id` is the opaque hashed connection key, never Plaid's item_id.
                plaid=[connection_data(item, "production") | {"id": key} for key, item in state["items"].items()],
                sources=[], hosted=True, activity=activity_info,
                manual_balances=manual_store.published_summary(manual_balances))
    data["control_center"] = control_center_data(
        inputs["control_text"], snapshot, data["profile"], data["stock"], generated.date().isoformat(), transactions)
    if inputs.get("cash_plan"):
        finance_plan.apply(data["control_center"], inputs["cash_plan"])
    data["investment_flows"] = investment_flow_data(spending, data["payroll"], data["stock"])
    data["liquidity_groups"] = liquidity_groups(snapshot)
    data["scenario_model"] = scenario_coefficients(snapshot)
    complete = not snapshot["unvalued_rows"] and not any(row["stale"] and row["basis"] == "Plaid" for row in live["coverage"])
    today = net_worth_history.point(snapshot, generated.date().isoformat(), complete)
    estimated = live.pop("estimated_history")
    data["net_worth_series"] = net_worth_history.series(
        history, today, estimated, data.get("history", []),
        net_worth_history.reconstruct(backfill, snapshot, estimated))
    review = review_data(original_transactions, edits)
    for row in review["transactions"]:
        manual = next((m for m in activity_info["manuals"] if m.get("matched") == row["id"]), None)
        if manual:
            row.update(linked=True, editable=False, category=manual["category"], kind="expense")
    mark_repaid_receipts(review["transactions"], activity_info)
    for row in review["transactions"]:
        row["original_category"] = row["category"]
        row["category"] = canonical(row["category"])
    for row in transactions:
        row["category"] = canonical(row["category"])
    for manual in activity_info["manuals"]:
        manual["category"] = canonical(manual["category"])
    if data.get("history_flows"):
        for period in data["history_flows"]["periods"].values():
            totals = {}
            for category in period["categories"]:
                name = canonical(category["name"])
                totals[name] = totals.get(name, 0) + category["value_cents"]
            period["categories"] = [{"name": name, "value_cents": value} for name, value in totals.items()]
            for purchase in period["purchases"]:
                purchase["category"] = canonical(purchase["category"])
        extend_ytd(data["history_flows"], transactions, spending)
    data["review_inbox"] = review_inbox(review["transactions"], activity_info,
                                       sum(observed(item, generated)[1] for item in state["items"].values()))
    failures = sum(bool(item.get("error")) for item in state["items"].values())
    times = [item.get("last_success") for item in state["items"].values()]
    review["activity"] = activity_info
    review["accounts"] = sorted({f'{e["provider"]} / {e["ledger_account"]}'
                                 for e in inputs["mapping"]["accounts"] if e.get("ledger_account")})
    for manual in activity_info["manuals"]:
        if manual["category"] not in review["categories"]:
            review["categories"].append(manual["category"])
    review["category_groups"] = catalog(review["categories"])
    review["categories"] = sorted({name for group in review["category_groups"] for name in group["categories"]})
    data["review"] = review
    return {
        "review": review,
        "net_worth_history": net_worth_history.record(history, today),
        "version": 2, "data": data, "generated_at": data["generated_at"],
        "oldest_fetch": min(times) if times and all(times) else None,
        "failed_connections": failures, "connection_count": len(state["items"]),
        "manual_accounts": live["manual_count"],
    }


def review_inbox(rows, activity, connections):
    categories = sum(r["editable"] and not r.get("reimbursement_cents") and (r["kind"] in {"unknown_outflow", "unknown_inflow"}
                         or "unclassified" in r["category"].lower()) for r in rows)
    matches = sum(bool(m.get("missing") or (not m.get("matched") and m.get("candidates")))
                  for m in activity["manuals"])
    claims = sum(c["needs_review"] for c in activity["claims"])
    return {"categories": categories, "matches": matches, "claims": claims, "connections": connections,
            "total": categories + matches + claims + connections}


def mark_repaid_receipts(rows, activity):
    allocated = {}
    for claim in activity["claims"]:
        for payment in claim["payments"]:
            if not payment.get("missing"):
                allocated[payment["id"]] = allocated.get(payment["id"], 0) + payment["amount_cents"]
    for row in rows:
        amount = allocated.get(row["id"], 0)
        claim = next((c for c in activity["claims"] if c["transaction"] == row["id"] and not c["needs_review"]), None)
        if claim and row["amount_cents"] < 0:
            row.update(reimbursement_cents=claim["amount_cents"], personal_cents=-row["amount_cents"] - claim["amount_cents"])
        if amount and row["amount_cents"] > 0:
            row.update(reimbursement_cents=amount, unallocated_cents=row["amount_cents"] - amount)
        if row["amount_cents"] > 0 and amount == row["amount_cents"]:
            row.update(editable=False, category="Reimbursements", kind="internal_transfer")


def review_data(transactions: list[dict], edits: dict | None) -> dict:
    """The owner-only transaction list behind the portal's category editor."""
    records = (edits or {}).get("records", {})
    merchants = (edits or {}).get("merchants", {})
    rows = []
    for row in transactions:
        values = dict(row)
        for field in ("date", "transaction_date", "posted_date"):
            values[field] = date.fromisoformat(values[field]) if values[field] else None
        t = Transaction(**values)
        key = user_edits.merchant_key(t)
        rows.append({
            "id": t.id, "date": row["date"], "description": t.description, "account": f"{t.provider} {t.account}",
            "amount_cents": t.amount_cents, "kind": t.kind, "category": t.category, "merchant": key,
            "pending": t.status == "pending", "editable": user_edits.editable(t),
            "edited": "record" if t.id in records else "merchant" if key in merchants else None,
        })
    rows.sort(key=lambda r: (r["date"], r["id"]), reverse=True)
    categories = {row["category"] for row in rows}
    for specs in (records, merchants):
        categories.update(spec["category"] for spec in specs.values() if spec.get("category"))
    groups = catalog(categories)
    return {"version": 1, "transactions": rows,
            "categories": sorted({name for group in groups for name in group["categories"]}),
            "category_groups": groups}
