"""Prepare a private local database/publication. This command never contacts Azure or reads secrets."""

import argparse
import json
from pathlib import Path

from portal.database import Database
from portal.finance import publish, seed_inputs
from portal.storage import LocalPublication
from analyze import DataError, inside
from plaid_sync import DEFAULT_ROOT, locked, read_state


def prepare(root: Path) -> tuple[Path, dict]:
    output = inside(root, "atlas/finance.sqlite")
    with locked(root):
        state = read_state(root, "production")
        if not state["items"]:
            raise DataError("Sync at least one Production connection before preparing Finance")
        inputs = seed_inputs(root)
        db = Database(output)
        backfill = inside(root, "atlas/net-worth-backfill.json")
        if backfill.exists():
            db.put_net_worth_backfill(json.loads(backfill.read_text()))
        activity = db.activity()
        report = publish(inputs, state, db.edits(), db.net_worth_history(), db.net_worth_backfill(), activity, db.manual_balances())
        if activity is not None:
            db.put_activity(activity)
        db.put_net_worth_history(report.pop("net_worth_history"))
        db.put_inputs(inputs)
        db.save(state)
        LocalPublication(inside(root, "atlas/published")).write(report)
    return output, report


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--private-root", type=Path, default=DEFAULT_ROOT)
    args = parser.parse_args()
    try:
        output, report = prepare(args.private_root.absolute())
    except (DataError, ValueError, OSError) as error:
        parser.exit(1, f"Atlas preparation failed: {type(error).__name__}\n")
    print(f"Private database: {output}")
    print(f"Local publication prepared ({report['connection_count']} Production connections). Nothing uploaded.")


if __name__ == "__main__":
    main()
