"""Assemble structured finance inputs independently of any UI renderer."""
from datetime import datetime
from pathlib import Path
from analyze import BANKS, CONSUMPTION, DataError, analyze, collection_paths, inside, load_json
from balance_sheet import snapshot_data, liquidity_groups
from profile_inputs import profile_data, payroll_data
from planning import control_center_data, scenario_coefficients
from investment_flows import investment_flow_data
from flow_history import build as historical_flows, extend_ytd
from stock import stock_data
from plaid_sync import dashboard_data as plaid_data
from live_data import integrate


def build_data(root: Path, *, include_live: bool = True) -> dict:
    snapshots = sorted((root / "snapshots").glob("*.md"))
    if not snapshots:
        raise DataError("A dated Markdown balance-sheet snapshot is required")
    history = [snapshot_data(path.read_text(encoding="utf-8"), path.stem) for path in snapshots]
    profile = profile_data(inside(root, "profile.md").read_text(encoding="utf-8"))
    manifest_path, policy, matches = collection_paths(root)
    summary = analyze(root, manifest_path, policy, matches)
    collection_date = summary["as_of"]
    ledger = load_json(inside(root, f"reports/{summary['as_of']}/ledger.json"))
    snapshot = history[-1]
    payroll = payroll_data(root, profile)
    stock = stock_data(root, summary["as_of"])
    control_path = inside(root, "control-center.md")
    control_text = control_path.read_text(encoding="utf-8") if control_path.exists() else ""
    generated = datetime.now().astimezone()
    live = {"enabled": False}
    if include_live:
        snapshot, summary, ledger, live = integrate(root, snapshot, summary, ledger,
                                                   load_json(manifest_path), generated)
    history_flows = historical_flows(root) if inside(root, "exports/history-2025-2026/collection.json").exists() else None
    if include_live and history_flows and live.get("enabled"):
        extend_ytd(history_flows, ledger, summary)
    return {
        "generated_at": generated.isoformat(timespec="seconds"),
        "snapshot": snapshot,
        "history": [{"date": item["date"], "net_worth_cents": item["net_worth_cents"],
                     "scope_signature": item["scope_signature"]} for item in history],
        "profile": profile, "payroll": payroll, "stock": stock,
        "plaid": plaid_data(root) if include_live else [],
        "live": live,
        "investment_flows": investment_flow_data(summary, payroll, stock),
        "control_center": control_center_data(control_text, snapshot, profile, stock,
                                              generated.date().isoformat(), ledger),
        "spending": summary, "transactions": ledger, "consumption_kinds": sorted(CONSUMPTION),
        "history_flows": history_flows,
        "bank_providers": sorted(BANKS), "liquidity_groups": liquidity_groups(snapshot),
        "scenario_model": scenario_coefficients(snapshot),
        "sources": [
            {"name": "Financial profile", "path": "profile.md"},
            {"name": "Balance-sheet snapshot", "path": f"snapshots/{snapshots[-1].name}"},
            {"name": "Historical spending report", "path": f"reports/{collection_date}/spending.md"},
            {"name": "Collection / caveats", "path": "collection.md"},
        ] + ([{"name": "RSU schedule / actual vesting", "path": f"exports/rsu-summary-{stock['as_of']}.json"}] if stock else [])
          + ([{"name": "Cash / travel / event context", "path": "control-center.md"}] if control_text else []),
    }
