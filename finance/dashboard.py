#!/usr/bin/env python3
"""Generate the optional offline finance snapshot; the hosted UI is native React."""

import argparse
import sys
from pathlib import Path

from analyze import DataError, inside, write_private
from balance_sheet import asset_bucket, balance_sheet, liquidity_groups, snapshot_data
from dashboard_data import build_data
from investment_flows import investment_flow_data, next_month
from markdown_inputs import money_or_unknown, section, table
from planning import cash_readiness, control_center_data, nonnegative_amount, scenario_coefficients
from profile_inputs import payroll_data, profile_data, travel_allowance
from offline_dashboard import HTML, render


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--private-root", type=Path, default=Path(__file__).resolve().parent / "private")
    args = parser.parse_args()
    root = args.private_root.absolute()
    try:
        data = build_data(root)
        output = inside(root, "dashboard.html")
        write_private(output, render(data), root)
    except (DataError, OSError, KeyError, ValueError) as error:
        print(f"Dashboard build failed: {error}", file=sys.stderr)
        return 1
    print(f"Saved private dashboard: {output}")
    return 0



if __name__ == "__main__":
    raise SystemExit(main())
