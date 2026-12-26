import json
import math
import re
import unittest
from copy import deepcopy

from analyze import DataError
from dashboard import cash_readiness, control_center_data, investment_flow_data, liquidity_groups, profile_data, render, scenario_coefficients, snapshot_data, table, travel_allowance


SNAPSHOT = """# Example snapshot
## Assets
| Provider | Account nickname | Value USD | Observation / limitation |
| --- | --- | ---: | --- |
| Example bank | Checking | 100.00 | Example only |
| Example broker | Taxable brokerage | 50.00 | Example only |
| Example retirement | Prior employer 401(k) | 150.00 | Example only |

**Tracked assets: $300.00.**
## Liabilities
| Provider | Account nickname | Balance USD | Notes |
| --- | --- | ---: | --- |
| Example card | Credit card | 20.00 | Full statement policy |
| Example servicer | Federal student loans | 30.00 | Example only |

**Tracked liabilities: $50.00.**
**Provisional tracked net worth: $250.00.**
## Accessible cash and investments
| Taxable account | Holding | Value USD | Quantity | Displayed cost basis USD |
| --- | --- | ---: | ---: | ---: |
| Example broker | Cash | 5.00 | n/a | n/a |
| Example broker | EXAMPLE | 45.00 | 1 | 40.00 |
## Dashboard holding classifications
| Holding | Asset type |
| --- | --- |
| Cash | cash |
| EXAMPLE | stock |
"""

PROFILE = """# Example profile
## Current payroll
| Input | Amount / basis |
| --- | ---: |
| Annualized current base rate | $24,000.00 |
| Net on this check | $500.00 |
| Twice-monthly net equivalent at this check's settings | $1,000.00 |
## User-confirmed cash-flow behavior
- Example, not real user data.
## Still needed before a reliable projection
- Review input.
## Dashboard planning inputs
| Input | Value | Status |
| --- | --- | --- |
| Net-worth milestone | $10,000 | Example aspiration |
| Current age | 20 | Synthetic |
| Target age | 25 | Synthetic |
| Essential monthly floor | Unknown | Not reviewed |
"""


class SnapshotTests(unittest.TestCase):
    def test_exact_totals_and_restricted_liquidity(self):
        result = snapshot_data(SNAPSHOT, "2026-03-31")
        self.assertEqual(result["assets_cents"], 30000)
        self.assertEqual(result["liabilities_cents"], 5000)
        self.assertEqual(result["net_worth_cents"], 25000)
        self.assertEqual(result["cash_before_bills_cents"], 10500)
        self.assertEqual(result["retirement_cents"], 15000)
        self.assertEqual(result["concentration_percent"], 90)
        self.assertEqual(result["concentration_names"], ["EXAMPLE"])

    def test_excluded_rows_leave_totals_after_validation(self):
        text = SNAPSHOT + """## Excluded from net worth - later
| Provider | Account nickname | Reason |
| --- | --- | --- |
| Example card | Credit card | Employer liability |
"""
        result = snapshot_data(text, "2026-03-31")
        self.assertEqual(result["liabilities_cents"], 3000)
        self.assertEqual(result["net_worth_cents"], 27000)
        with self.assertRaisesRegex(DataError, "not in the snapshot"):
            snapshot_data(text.replace("| Example card | Credit card | Employer", "| Example card | Other | Employer"), "2026-03-31")

    def test_account_totals_cannot_disagree_with_declared_totals(self):
        with self.assertRaises(DataError):
            snapshot_data(SNAPSHOT.replace("$300.00", "$310.00"), "2026-03-31")

    def test_holding_totals_must_equal_taxable_accounts(self):
        with self.assertRaises(DataError):
            snapshot_data(SNAPSHOT.replace("| 45.00 |", "| 44.00 |"), "2026-03-31")

    def test_unknown_value_is_not_a_silent_zero(self):
        text = SNAPSHOT.replace("| 150.00 |", "| Unknown |").replace(
            "**Tracked assets: $300.00.**", "").replace(
            "**Provisional tracked net worth: $250.00.**", "")
        result = snapshot_data(text, "2026-03-31")
        self.assertEqual(len(result["unvalued_rows"]), 1)
        self.assertIsNone(result["unvalued_rows"][0]["value_cents"])
        self.assertIsNone(result["retirement_cents"])

    def test_unclassified_instrument_does_not_invent_stock_exposure(self):
        text = SNAPSHOT[:SNAPSHOT.index("## Dashboard holding classifications")]
        result = snapshot_data(text, "2026-03-31")
        self.assertIsNone(result["concentration_percent"])


class ProfileTests(unittest.TestCase):
    def test_goals_come_from_markdown_not_hardcoded_market_assumptions(self):
        result = profile_data(PROFILE)
        self.assertEqual(result["goal_cents"], 1000000)
        self.assertEqual(result["horizon_years"], 5)
        floor = next(row for row in result["planning_inputs"] if row["input"] == "Essential monthly floor")
        self.assertEqual(floor["Value"], "Unknown")

    def test_unset_goal_stays_missing(self):
        result = profile_data(PROFILE[:PROFILE.index("## Dashboard planning inputs")])
        self.assertIsNone(result["goal_cents"])
        self.assertIsNone(result["target_age"])

    def test_malformed_markdown_table_fails(self):
        with self.assertRaises(DataError):
            table("## Example\n| A | B |\n| --- | --- |\n| one |", "Example")

    def test_election_verification_is_optional_and_latest_dated_note_wins(self):
        self.assertEqual(profile_data(PROFILE)["retirement_election_note"], "")
        text = PROFILE + """
## Retirement election verification - 2026-03-01
Contribution type unconfirmed.
## Retirement election verification - 2026-04-01
Example verified non-Roth after-tax; automatic conversion disabled.
"""
        result = profile_data(text)
        self.assertIn("verified non-Roth", result["retirement_election_note"])
        self.assertNotIn("unconfirmed", result["retirement_election_note"])


class VisualModelTests(unittest.TestCase):
    def test_liquidity_groups_partition_assets_without_double_counting_cash(self):
        snapshot = snapshot_data(SNAPSHOT, "2026-03-31")
        groups = liquidity_groups(snapshot)
        self.assertEqual(sum(row["value_cents"] for row in groups), snapshot["assets_cents"])
        self.assertEqual(groups[0]["value_cents"], 10500)
        self.assertEqual(groups[1]["value_cents"], 4500)

    def test_unknown_retirement_stays_unknown_in_liquidity_and_disables_scenario(self):
        text = SNAPSHOT.replace("| 150.00 |", "| Unknown |").replace(
            "**Tracked assets: $300.00.**", "").replace(
            "**Provisional tracked net worth: $250.00.**", "")
        snapshot = snapshot_data(text, "2026-03-31")
        self.assertIsNone(next(row for row in liquidity_groups(snapshot)
                              if row["name"] == "Retirement accounts")["value_cents"])
        self.assertFalse(scenario_coefficients(snapshot)["enabled"])

    def test_zero_return_is_linear_new_invested_additions_not_asset_transfers(self):
        model = scenario_coefficients(snapshot_data(SNAPSHOT, "2026-03-31"), 2)
        zero = model["series"][0]["points"]
        self.assertEqual(zero[0]["monthly_contribution_factor"], 0)
        self.assertEqual(zero[2]["baseline_cents"], 25000)
        self.assertEqual(zero[2]["monthly_contribution_factor"], 24)
        self.assertEqual(zero[2]["baseline_cents"] + 1000 * zero[2]["monthly_contribution_factor"], 49000)

    def test_returns_apply_to_approximate_investments_not_all_net_worth(self):
        model = scenario_coefficients(snapshot_data(SNAPSHOT, "2026-03-31"), 1)
        self.assertEqual(model["investment_base_cents"], 19500)
        self.assertEqual(model["fixed_other_net_assets_cents"], 5500)
        four = model["series"][1]["points"][1]
        self.assertAlmostEqual(four["baseline_cents"], 25780)
        monthly_growth = 1.04 ** (1 / 12)
        self.assertAlmostEqual(four["monthly_contribution_factor"],
                               sum(monthly_growth ** month for month in range(12)), places=8)

    def test_invalid_horizons_do_not_generate_a_success_shaped_chart(self):
        snapshot = snapshot_data(SNAPSHOT, "2026-03-31")
        for horizon in (0, -1, 51, 2.5):
            with self.subTest(horizon=horizon), self.assertRaises(DataError):
                scenario_coefficients(snapshot, horizon)


class RenderingTests(unittest.TestCase):
    def test_embedded_records_cannot_close_the_json_script(self):
        payload = {"text": '</script><script>alert("x")</script>&<'}
        output = render(payload)
        content = re.search(r'<script type="application/json" id="finance-data">(.*?)</script>',
                            output, re.DOTALL).group(1)
        self.assertEqual(json.loads(content), payload)
        self.assertNotIn("</script>", content)
        self.assertNotIn("<", content)
        self.assertIn(r"\u003c", content)

    def test_single_file_has_no_external_assets_or_live_bank_requests(self):
        output = render({})
        self.assertNotRegex(output, r'<script[^>]+src=')
        self.assertNotRegex(output, r'<link[^>]+href="https?:')
        self.assertNotIn("fetch(", output)
        self.assertNotIn("localStorage", output)
        self.assertIn('placeholder="Not set"', output)
        self.assertIn("Projection status: not yet calibrated", output)

    def test_net_worth_trend_has_controls_and_empty_state(self):
        output = render({})
        for marker in ('id="nw-trend"', 'data-nw-mode="cash"', 'data-nw-range="0"', "Past net worth is not estimated", "History will appear after the next daily sync."):
            self.assertIn(marker, output)

    def test_hide_values_mode_keeps_only_spending_public(self):
        output = render({})
        self.assertIn('atlas_hide_values=1', output)
        self.assertIn('id="spending" data-public', output)
        self.assertIn('id="review" data-public', output)
        self.assertIn('id="upcoming" data-private', output)
        self.assertNotIn('id="overview" data-public', output)

    def test_visuals_exist_and_controls_do_not_assume_a_contribution(self):
        output = render({})
        for identifier in ("asset-ring", "liquidity-chart", "overview-pay-flow",
                           "funding-ring", "holdings-ring",
                           "overview-bank-chart", "scenario-chart", "investment-flow-chart",
                           "rsu-vesting-chart"):
            self.assertIn(f'id="{identifier}"', output)
        monthly = re.search(r'<input id="scenario-monthly"[^>]*>', output).group(0)
        self.assertNotIn('value=', monthly)
        self.assertIn("No contribution amount is assumed", output)
        ids = re.findall(r'\bid="([^"]+)"', output)
        self.assertEqual(len(ids), len(set(ids)))

    def test_matched_category_comparison_precedes_collapsed_bank_flow(self):
        output = render({})
        self.assertLess(output.index('id="flow-category-compare"'), output.index('id="history-sankey"'))
        self.assertLess(output.index('id="budget-sankey"'), output.index('id="flow-category-compare"'))
        self.assertIn("renderBudgetSankey();", output)
        self.assertIn('id="flow-category-compare"', output)
        self.assertIn('id="flow-category-note"', output)
        self.assertIn('<details class="card full visual"><summary>Bank cash routing', output)
        self.assertIn('before.totals_cents.spending', output)
        self.assertIn('after.totals_cents.spending', output)
        self.assertIn('id="flow-category-detail"', output)
        self.assertIn('id="flow-full-year"', output)
        self.assertIn('showCategoryTransactions(name,year)', output)
        self.assertIn('p.purchases.reduce(', output)

    def test_shared_tooltip_is_floating_safe_and_handles_individual_slices(self):
        output = render({})
        self.assertIn('id="chart-tooltip"', output)
        self.assertIn('role="tooltip"', output)
        self.assertIn("position:fixed", output)
        self.assertIn('title.textContent=data.title', output)
        self.assertIn("function tipAttrs", output)
        self.assertIn("function scenarioHover", output)
        self.assertIn("Share of chart total", output)
        self.assertIn('svg+=`<path ${tipAttrs', output)

    def test_plain_summaries_and_legends_do_not_add_redundant_tooltips(self):
        output = render({})
        self.assertIn('<div class="liquidity-row"><div class="bar-label">', output)
        self.assertIn('<div class="key-row"><i class="dot"', output)
        self.assertNotRegex(output, r'<div class="(?:liquidity-row|key-row)"\s+\$\{tipAttrs')
        self.assertNotIn('parentElement.dataset.tip', output)
        self.assertIn('<div class="fill" ${tipAttrs', output)


    def test_spending_planner_structure_and_new_tabs_exist(self):
        output = render({})
        for identifier in ("spend-planner", "spend-month", "spend-account", "spend-bars",
                           "spend-donut", "upcoming", "planner-mode-spending",
                           "planner-mode-average"):
            self.assertIn(f'id="{identifier}"', output)
        for tab in ("tab-spending", "tab-net-worth", "tab-plan", "tab-flows", "tab-connections", "tab-review"):
            self.assertIn(f'id="{tab}"', output)
        self.assertLess(output.index('id="tab-spending"'), output.index('id="tab-net-worth"'))
        self.assertIn('const jumpMap={overview:"net-worth",portfolio:"net-worth",planning:"plan"', output)
        self.assertIn('connections:"connections"', output)
        self.assertIn('review:"review"', output)

    def test_dashboard_has_no_external_urls_or_inline_event_handlers(self):
        output = render({})
        self.assertNotRegex(output, r'https?://')
        self.assertNotRegex(output, r'\son[a-z]+\s*=')

    def test_category_color_assignment_is_deterministic_in_client(self):
        output = render({})
        self.assertIn('function stableHash(text)', output)
        self.assertIn('function categoryColor(name)', output)
        self.assertIn('categoryColorMap=new Map', output)



    def test_hosted_transaction_edit_links_are_guarded(self):
        output = render({})
        self.assertIn('function editLink(t)', output)
        self.assertIn('D.hosted&&t&&t.id', output)
        self.assertIn('href="/finance/transactions?id=${encodeURIComponent(t.id)}"', output)
        self.assertIn('target="_top"', output)
        self.assertIn('rel="noopener"', output)
        self.assertIn('/finance/transactions?filter=review', output)
        self.assertIn('id="spend-category-edit"', output)
        self.assertIn('id="review-edit-link"', output)

    def test_connections_and_review_are_top_level_tabs_with_collapsed_connection_activity(self):
        output = render({})
        self.assertIn('id="tab-connections"', output)
        self.assertIn('id="tab-review"', output)
        self.assertIn('Review <span id="review-count"', output)
        self.assertNotIn('More <span id="review-count"', output)
        self.assertNotIn('more-subnav', output)
        self.assertIn('more:"review"', output)
        self.assertIn('connections:"connections"', output)
        self.assertIn('class=\"plaid-disclosure\"', output)
        self.assertIn('Show transactions (${item.transactions.length})', output)
        self.assertIn('replace(/^Show /,"Hide ")', output)
        start = '<div class="controls"><button type="button" class="action" id="plaid-reload">'
        end = '<p class="note">Only explicitly mapped Production'
        self.assertIn(start, output)
        self.assertIn(end, output)
        self.assertLess(output.index(start), output.index(end))

    def test_hosted_transactions_tab_links_out_and_starts_hidden(self):
        output = render({})
        self.assertIn('<a class="tab-link" id="tab-transactions" href="/finance/transactions" target="_top" rel="noopener" hidden>', output)
        self.assertIn('if(D.hosted){document.documentElement.classList.add("hosted");$("tab-transactions").hidden=false;}', output)
        self.assertIn('editLink({id:(r.records||[])[0]})', output)

    def test_hosted_connections_add_button_is_guarded(self):
        output = render({})
        self.assertIn('id="connection-add"', output)
        self.assertIn("D.hosted?'<a class=\"action primary\" href=\"/finance/connections\" target=\"_top\" rel=\"noopener\">+ Add connection</a>'", output)

    def test_control_center_is_up_front_and_preserves_charts_in_details(self):
        output = render({})
        self.assertLess(output.index("What can I spend?"), output.index('id="investment-flow-chart"'))
        for identifier in ("cash-headroom", "travel-control-lines", "stock-calendar",
                           "cash-scenario-reset", "data-freshness"):
            self.assertIn(f'id="{identifier}"', output)
        for identifier in ("wealth-details", "pay-flow-details", "bank-flow-details"):
            self.assertIn(f'<details id="{identifier}">', output)
            self.assertNotIn(f'<details id="{identifier}" open', output)
        for name in ("cash", "bills", "taxes", "reserve", "travel", "bookings"):
            element = re.search(f'<input id="draft-{name}"[^>]*>', output).group(0)
            self.assertNotIn('value=', element)
            self.assertIn('min="0"', element)
        self.assertIn('aria-live="polite"', output)
        self.assertIn("Blank means unknown", output)


class TravelAllowanceTests(unittest.TestCase):
    def setUp(self):
        self.inputs = {key: {"Value": value, "Status": "Synthetic approval"} for key, value in {
            "Annual travel budget": "$1,200",
            "Home / holiday travel allocation": "$400",
            "Other travel allocation": "$800",
            "Travel allowance start": "2026-04-01",
            "Travel allowance end": "2027-03-31",
            "Travel cash already earmarked": "Unknown",
            "Travel funding source": "Realized stock-sale proceeds after taxes",
        }.items()}

    def test_approved_allowance_does_not_invent_funded_cash(self):
        data = travel_allowance(self.inputs)
        self.assertEqual(data["annual_cents"], 120000)
        self.assertEqual(data["home_cents"] + data["other_cents"], data["annual_cents"])
        self.assertEqual(data["monthly_equivalent_cents"], 10000)
        self.assertIsNone(data["funded_cash_cents"])
        self.assertEqual(data["start"], "2026-04-01")

    def test_unset_and_known_cash_remain_distinct(self):
        self.assertIsNone(travel_allowance({}))
        self.assertIsNone(profile_data(PROFILE)["travel"])
        self.inputs["Travel cash already earmarked"]["Value"] = "$250"
        self.assertEqual(travel_allowance(self.inputs)["funded_cash_cents"], 25000)
        self.inputs["Travel cash already earmarked"]["Value"] = "$0"
        self.assertEqual(travel_allowance(self.inputs)["funded_cash_cents"], 0)

    def test_invalid_allocations_or_periods_fail_instead_of_becoming_policy(self):
        for key, value in [("Other travel allocation", "$801"),
                           ("Home / holiday travel allocation", "$1,201"),
                           ("Annual travel budget", "-$1"),
                           ("Travel cash already earmarked", "-$1"),
                           ("Travel allowance start", "2026-04-02"),
                           ("Travel allowance end", "2027-04-30")]:
            with self.subTest(key=key):
                inputs = deepcopy(self.inputs)
                inputs[key]["Value"] = value
                with self.assertRaises(DataError):
                    travel_allowance(inputs)

    def test_unreviewed_split_stays_unknown_not_assumed_zero(self):
        self.inputs["Home / holiday travel allocation"]["Value"] = "Unknown"
        self.assertIsNone(travel_allowance(self.inputs)["home_cents"])

    def test_control_center_auto_tracks_captured_travel_and_liquidity_shows_synced_cash(self):
        snapshot = snapshot_data(SNAPSHOT, "2026-04-15")
        snapshot["cash_before_bills_cents"] = None
        snapshot["synced_cash"] = {
            "cents": 8000, "accounts": ["Example Checking"],
            "excluded_manual_cents": 1, "excluded_manual_accounts": ["Old Bank (2026-03-31)"],
        }
        groups = liquidity_groups(snapshot)
        synced = next(row for row in groups if row["name"] == "Synced bank cash")
        self.assertEqual(synced["value_cents"], 8000)
        self.assertIn("Excludes $0.01", synced["note"])

        profile = {**profile_data(PROFILE), "travel": travel_allowance(self.inputs)}
        txs = [
            {"date": "2026-04-05", "status": "posted", "duplicate_of": None, "kind": "expense",
             "category": "Travel", "amount_cents": -35000},
            {"date": "2026-04-06", "status": "posted", "duplicate_of": None, "kind": "expense",
             "category": "Travel / Flights", "amount_cents": -15000},
            {"date": "2026-03-20", "status": "posted", "duplicate_of": None, "kind": "expense",
             "category": "Travel", "amount_cents": -99000},  # Before allowance window
            {"date": "2026-04-07", "status": "pending", "duplicate_of": None, "kind": "expense",
             "category": "Travel", "amount_cents": -5000},  # Pending excluded
        ]
        cc = control_center_data("", snapshot, profile, None, "2026-04-15", txs)
        self.assertIsNone(cc["travel"]["spent_cents"])
        self.assertEqual(cc["travel"]["captured_spent_cents"], 50000)
        self.assertEqual(cc["travel"]["captured_remaining_allowance_cents"], 70000)


class InvestmentFlowTests(unittest.TestCase):
    def setUp(self):
        self.spending = {"as_of": "2026-09-30", "monthly": [
            {"month": "2026-03", "partial": False, "spending_cents": 10000},
            {"month": "2026-04", "partial": False, "spending_cents": 20000},
            {"month": "2026-09", "partial": True, "spending_cents": 90000},
        ]}
        self.payroll = {"advice_date": "2026-09-30", "checks_per_year": 24,
                        "retirement": {"current_cents": 10000, "ytd_cents": 50000},
                        "employee_hsa": {"current_cents": 1000, "ytd_cents": 5000},
                        "espp_contributions": {"current_cents": 2000, "ytd_cents": 4000},
                        "employer_401k_match": {"current_cents": 5000, "ytd_cents": 25000},
                        "employer_hsa_ytd_cents": 10000,
                        "employee_payroll_allocations_current_cents": 13000,
                        "gross_stock_awards_ytd_cents": 20000,
                        "stock_award_tax_offset_ytd_cents": 4000}
        self.stock = {"as_of": "2026-09-30",
                      "awards": [{"grant": "Grant 1", "type": "Example"}],
                      "schedule": [{"grant": "Grant 1", "date": "2026-03-15", "shares": "2"},
                                   {"grant": "Grant 1", "date": "2026-11-15", "shares": "2"}],
                      "transactions": [{"date": "2026-03-16", "gross_cents": 20000,
                                        "withholding_cents": 4000, "net_delivery_value_cents": 16000}]}

    def test_full_month_comparison_includes_employer_and_net_rsus_not_bank_deposits(self):
        data = investment_flow_data(self.spending, self.payroll, self.stock)
        self.assertEqual(data["spending_average_cents"], 15000)
        self.assertEqual(data["long_term_monthly_cents"], 32000)
        self.assertEqual(data["comparison_total_cents"], 44000)
        self.assertEqual([row["value_cents"] for row in data["components"]], [22000, 10000, 4000, 8000])
        self.assertIsNone(data["retained_investing_cents"])
        self.assertEqual(data["ytd_channels"][-1]["value_cents"], 16000)
        self.assertEqual(data["ytd_channels"][3]["value_cents"], 10000)
        self.assertIn("current-check", data["components"][0]["period"].lower())

    def test_future_schedule_stays_in_shares_and_uses_complete_calendar_months(self):
        outlook = investment_flow_data(self.spending, self.payroll, self.stock)["rsu_outlook"]
        self.assertEqual(len(outlook["months"]), 12)
        self.assertEqual(outlook["months"][0]["month"], "2026-10")
        self.assertEqual(outlook["months"][-1]["month"], "2027-09")
        self.assertEqual(outlook["next_12_month_shares"], "2")
        self.assertEqual(outlook["all_remaining_shares"], "2")
        self.assertEqual(outlook["next_vest"]["date"], "2026-11-15")

    def test_missing_inputs_do_not_imply_zero_rsu_income_or_known_retained_savings(self):
        data = investment_flow_data(self.spending, self.payroll, None)
        self.assertIsNone(data["comparison_total_cents"])
        self.assertIsNone(data["rsu_outlook"])
        self.assertIsNone(data["retained_investing_cents"])
        data = investment_flow_data(self.spending, None, None)
        self.assertIsNone(data["long_term_monthly_cents"])

    def test_no_closed_months_and_partial_rsu_transactions_stay_out_of_average(self):
        spending = deepcopy(self.spending)
        spending["monthly"] = [spending["monthly"][-1]]
        data = investment_flow_data(spending, self.payroll, self.stock)
        self.assertIsNone(data["spending_average_cents"])
        self.assertIsNone(data["comparison_total_cents"])
        stock = deepcopy(self.stock)
        stock["transactions"].append({"date": "2026-09-15", "gross_cents": 100,
                                      "withholding_cents": 10, "net_delivery_value_cents": 90})
        data = investment_flow_data(self.spending, None, stock)
        self.assertEqual(data["components"][0]["value_cents"], 8000)

    def test_stock_payroll_reconciliation_and_period_coverage_fail_explicitly(self):
        for field in ("gross_stock_awards_ytd_cents", "stock_award_tax_offset_ytd_cents",
                      "employee_payroll_allocations_current_cents"):
            with self.subTest(field=field):
                payroll = deepcopy(self.payroll)
                payroll[field] += 1
                with self.assertRaises(DataError):
                    investment_flow_data(self.spending, payroll, self.stock)
        stock = deepcopy(self.stock)
        stock["as_of"] = "2026-02-28"
        with self.assertRaisesRegex(DataError, "Stock export does not cover all complete spending months"):
            investment_flow_data(self.spending, self.payroll, stock)

    def test_post_cutoff_closed_spending_months_after_stock_export_do_not_crash_or_dilute_rsu_average(self):
        spending = {
            "as_of": "2026-12-24",
            "monthly": [
                {"month": "2026-03", "partial": False, "spending_cents": 10000},
                {"month": "2026-04", "partial": False, "spending_cents": 20000},
                {"month": "2026-10", "partial": False, "spending_cents": 30000},
                {"month": "2026-11", "partial": False, "spending_cents": 60000},
                {"month": "2026-12", "partial": True, "spending_cents": 90000},
            ],
        }
        data = investment_flow_data(spending, self.payroll, self.stock)
        self.assertEqual(data["spending_average_cents"], 30000)
        self.assertEqual(data["spending_period"], "2026-03 to 2026-11 (4 complete months)")
        rsu = next(row for row in data["components"] if row["name"] == "RSU deliveries after withholding")
        self.assertEqual(rsu["value_cents"], 8000)
        self.assertEqual(rsu["period"], "2026-03 to 2026-04 (2 complete months); value at vest, before subsequent sales")
        self.assertEqual(data["comparison_total_cents"], 44000)

        march_only = deepcopy(self.stock)
        march_only["as_of"] = "2026-03-31"
        partial_data = investment_flow_data(self.spending, self.payroll, march_only)
        rsu_march = next(row for row in partial_data["components"] if row["name"] == "RSU deliveries after withholding")
        self.assertEqual(rsu_march["value_cents"], 16000)
        self.assertEqual(rsu_march["period"], "2026-03 to 2026-03 (1 complete months); value at vest, before subsequent sales")


CONTROL = """# Synthetic control context
## Cash planning inputs - 2026-04-01
| Input | Value |
| --- | --- |
| Observation date | 2026-04-01 |
| Non-travel bills | $10 |
| Additional tax holdback | $5 |
| Emergency reserve target | $50 |
| Travel allowance start | 2026-04-01 |
| Travel allowance end | 2027-03-31 |
| Unpaid travel bookings | $15 |
| Travel spent this allowance | $20 |
## Bill watch
| Date | Item | Amount USD | Observed | Basis |
| --- | --- | --- | --- | --- |
| 2026-04-02 | Example statement | 12 | 2026-03-31 | Reference only, not verified unpaid |
## Stock events
| Date | Item | Kind | Status | Amount USD | Observed | Basis |
| --- | --- | --- | --- | --- | --- | --- |
| 2026-04-01 | Example ESPP | espp_purchase | planned | 40 | 2026-03-31 | Contribution principal, not cash |
"""


class ControlCenterTests(unittest.TestCase):
    def setUp(self):
        self.snapshot = snapshot_data(SNAPSHOT, "2026-03-31")
        self.profile = profile_data(PROFILE)
        self.profile["travel"] = {"annual_cents": 120000, "funded_cash_cents": 3000,
                                 "start": "2026-04-01", "end": "2027-03-31"}

    def model(self, text=CONTROL, day="2026-04-01", stock=None):
        return control_center_data(text, self.snapshot, self.profile, stock, day)

    def test_cash_headroom_protects_booked_travel_once_and_preserves_shortfalls(self):
        data = cash_readiness(10500, 1000, 500, 5000, 3000, 1500)
        self.assertEqual(data["travel_holdback_cents"], 3000)
        self.assertEqual(data["headroom_cents"], 1000)
        self.assertEqual(cash_readiness(10500, 1000, 500, 5000, 1000, 4000)["headroom_cents"], 0)
        self.assertEqual(cash_readiness(10500, 1000, 500, 5000, 1000, 5000)["headroom_cents"], -1000)

    def test_unknowns_are_not_zero_and_known_zero_is_calculable(self):
        data = cash_readiness(10500, None, 0, 0, 0, 0)
        self.assertIsNone(data["headroom_cents"])
        self.assertEqual(data["missing"], ["Non-travel bills"])
        self.assertEqual(cash_readiness(10500, 0, 0, 0, 0, 0)["headroom_cents"], 10500)
        self.assertIsNone(cash_readiness(10500, 0, 0, 0, None, 1000)["travel_holdback_cents"])
        for value in (-1, 1.5, True, 2**53):
            with self.subTest(value=value), self.assertRaises(DataError):
                cash_readiness(10500, value, 0, 0, 0, 0)
        with self.assertRaises(DataError):
            cash_readiness(10500, 2**52, 2**52, 0, 0, 0)

    def test_cash_and_allowance_remaining_are_independent_and_do_not_alter_assets(self):
        data = self.model()
        self.assertEqual(data["readiness"]["headroom_cents"], 1000)
        self.assertEqual(data["travel"]["remaining_allowance_cents"], 116500)
        self.assertEqual(data["travel"]["uncommitted_cash_cents"], 1500)
        self.assertEqual(data["travel"]["period_status"], "Active allowance")
        self.assertEqual(data["listed_bill_total_cents"], 1200)
        self.assertEqual(self.snapshot["net_worth_cents"], 25000)
        self.assertEqual(self.snapshot["cash_before_bills_cents"], 10500)

    def test_missing_control_file_blocks_cash_headroom_and_zero_usage_assumptions(self):
        data = self.model("")
        self.assertIsNone(data["readiness"]["headroom_cents"])
        self.assertIsNone(data["travel"]["remaining_allowance_cents"])
        self.assertIsNone(data["travel"]["uncommitted_cash_cents"])
        self.assertEqual(data["bills"], [])
        self.assertEqual(data["stock_events"], [])

    def test_scheduled_events_do_not_become_cash_when_the_date_is_reached(self):
        stock = {"as_of": "2026-03-31", "symbol": "EXAMPLE", "schedule": [
            {"date": "2026-04-15", "shares": "2"},
            {"date": "2026-04-15", "shares": "1"},
            {"date": "2026-03-15", "shares": "5"}]}
        data = self.model(day="2026-04-16", stock=stock)
        self.assertEqual(len(data["stock_events"]), 2)
        event = data["stock_events"][1]
        self.assertEqual(event["shares"], "3")
        self.assertIsNone(event["value_cents"])
        self.assertEqual(event["state"], "Date reached; confirm actual vest")
        self.assertEqual(data["readiness"]["inputs"]["Cash held"], 10500)
        self.assertEqual(data["bills"][0]["status"], "Date reached; check payment")
        self.assertEqual(data["stock_events"][0]["state"], "Date reached; confirmation needed")

    def test_confirmed_receipt_still_requires_new_balance_and_cancelled_is_not_pending(self):
        text = CONTROL.replace("espp_purchase | planned", "cash_received | confirmed")
        text = text.replace("| 40 | 2026-03-31", "| 40 | 2026-04-01")
        data = self.model(text)
        self.assertEqual(data["stock_events"][0]["state"], "Recorded event; not added to balances")
        self.assertEqual(data["readiness"]["inputs"]["Cash held"], 10500)
        self.assertEqual(self.model(CONTROL.replace("| planned |", "| cancelled |"))["stock_events"], [])

    def test_over_budget_and_underfunded_do_not_silently_clamp_to_zero(self):
        data = self.model(CONTROL.replace("| $20 |", "| $1,200 |").replace("| $15 |", "| $40 |"))
        self.assertEqual(data["travel"]["remaining_allowance_cents"], -4000)
        self.assertEqual(data["travel"]["uncommitted_cash_cents"], -1000)
        self.assertEqual(self.model(day="2027-04-01")["travel"]["period_status"], "Ended; review allowance")

    def test_invalid_dates_amounts_periods_and_event_states_fail_explicitly(self):
        for old, new in [
            ("Observation date | 2026-04-01", "Observation date | 2026-04-02"),
            ("Non-travel bills | $10", "Non-travel bills | -$10"),
            ("Non-travel bills | $10", "Non-travel bills | $90071992547410"),
            ("Non-travel bills |", "Unrecognized bills |"),
            ("Travel allowance end | 2027-03-31", "Travel allowance end | 2027-04-30"),
            ("| planned |", "| submitted |"),
            ("| espp_purchase |", "| rsu_vest |"),
            ("| planned |", "| confirmed |"),
        ]:
            with self.subTest(new=new), self.assertRaises(DataError):
                self.model(CONTROL.replace(old, new))

    def test_latest_cash_inputs_win_without_removing_earlier_context(self):
        text = CONTROL + """
## Cash planning inputs - 2026-04-01 later
| Input | Value |
| --- | --- |
| Observation date | 2026-04-01 |
| Non-travel bills | Unknown |
"""
        self.assertIsNone(self.model(text)["readiness"]["headroom_cents"])

    def test_generic_profile_bill_money_is_not_used_as_a_nonoverlapping_bill_reservation(self):
        self.profile["planning_inputs"].append({"Input": "Cash earmarked for upcoming bills", "Value": "$100"})
        self.assertIsNone(self.model("")["readiness"]["inputs"]["Non-travel bills"])

    def test_duplicate_bill_and_stock_events_are_rejected(self):
        for line in (
            "| 2026-04-02 | Example statement | 12 | 2026-03-31 | Reference only, not verified unpaid |",
            "| 2026-04-01 | Example ESPP | espp_purchase | planned | 40 | 2026-03-31 | Contribution principal, not cash |",
        ):
            with self.subTest(line=line), self.assertRaises(DataError):
                self.model(CONTROL.replace(line, line + "\n" + line))


if __name__ == "__main__":
    unittest.main()
