import { parseFinanceData } from "../../lib/finance/data";

export function financeFixture() {
  const transaction = (id: string, date: string, account: string, amount_cents: number) => ({
    id, date, provider: "Example", account, amount_cents, description: "Example purchase",
    kind: "expense", category: "Dining", status: "posted", confidence: "user_confirmed", review_reason: "",
    duplicate_of: null, matched_to: null, principal_cents: null, interest_cents: null
  });
  const transactions = [transaction("aug-card", "2026-08-15", "Card", -10000),
    transaction("aug-cash", "2026-08-15", "Checking", -20000), transaction("sep-card", "2026-09-15", "Card", -5000)];
  const month = (month: string, partial: boolean, spending_cents: number) => ({
    month, partial, spending_cents, tentative_spending_cents: 0, payroll_cents: 0, other_income_cents: 0,
    asset_funding_cents: 0, debt_service_cents: 0, debt_principal_cents: null, debt_interest_cents: null, taxes_cents: 0,
    unknown_outflows_cents: 0, unknown_inflows_cents: 0, cash_withdrawals_cents: 0,
    bank_inflows_cents: 0, bank_outflows_cents: spending_cents, bank_net_change_cents: -spending_cents
  });
  const totalFields = {
    spending: 40000, card_spending: 40000, direct_spending: 0, app_spending: 0, payroll_cash: 60000,
    other_income: 0, asset_receipts: 0, unknown_receipts: 0, bank_inflows: 60000, bank_outflows: 45000,
    card_settlement: 40000, debt_service: 2000, extra_taxes: 3000, cash_withdrawals: 0,
    bank_transfers: 0, unknown_outflows: 0, app_funding: 0
  };
  const period = {
    year: 2026, end: "2026-09-30", months: [{ month: "2026-09", spending: 40000 }],
    totals_cents: totalFields, bank_sources: [{ name: "Paycheck", value_cents: 60000 }],
    bank_uses: [{ name: "Uses", value_cents: 45000 }, { name: "Net increase", value_cents: 15000 }],
    categories: [{ name: "Dining", value_cents: 42000 }, { name: "Rewards credits", value_cents: -2000 }],
    purchases: [{ date: "2026-09-15", category: "Dining", amount_cents: 42000, description: "Example",
      provider: "Example", account: "Card", kind: "expense", confidence: "user_confirmed" },
      { date: "2026-09-16", category: "Rewards credits", amount_cents: -2000, description: "Example credit",
        provider: "Example", account: "Card", kind: "reward_credit", confidence: "user_confirmed" }],
    bank_net_change_cents: 15000, unresolved_cents: 0,
    sofi_invest: { rows: [], note: "Synthetic" },
    fidelity: { rows: [], note: "Synthetic", matched_bank_payouts: [], unmatched_bank_payouts: [] },
    payroll_investments: { date: "2026-09-30", note: "Synthetic", rows: [
      { name: "Employee 401(k)", value_cents: 10000 }, { name: "Employee HSA", value_cents: 2000 },
      { name: "ESPP contributions before share purchase/sales", value_cents: 3000 },
      { name: "Employer 401(k) match", value_cents: 3000 }, { name: "Employer HSA", value_cents: 1000 }
    ], budget: { gross: 100000, salary: 80000, bonus: 10000, taxes: 15000, net: 60000,
      rsu_gross: 10000, rsu_withholding: 3000, tax_lines: [{ name: "Federal Income Tax", value_cents: 15000 }] } },
    loan_bill_match: null
  };
  return parseFinanceData({
    generated_at: "2026-10-01T12:00:00+00:00",
    snapshot: { date: "2026-10-01", assets: [], liabilities: [], holdings: [],
      assets_cents: 30000, liabilities_cents: 5000, net_worth_cents: 25000, cash_before_bills_cents: null,
      retirement_cents: null, taxable_cents: 0, taxable_cash_cents: 0, card_balances_cents: 5000,
      student_loans_cents: null, concentration_percent: null, concentration_names: [], buckets: [],
      unvalued_rows: [], scope_signature: "synthetic" },
    history: [], profile: { goal_cents: 100000, goal_status: "Synthetic", current_age: null, target_age: null,
      horizon_years: null, annual_base_cents: 0, net_check_cents: 0, monthly_cash_cents: 0,
      deferral_limit_cents: null, deferral_limit_year: null, planning_inputs: [], confirmed_behavior: "",
      projection_inputs_needed: "", retirement_election_note: "", travel: null },
    payroll: null, stock: null, transactions, consumption_kinds: ["expense", "refund", "reward_credit"],
    bank_providers: ["Example"],
    review: { version: 1, categories: ["Dining"], category_groups: [{ name: "Food", categories: ["Dining"] }],
      transactions: transactions.map(row => ({ ...row, account: `Example ${row.account}`, merchant: "out:EXAMPLE",
        editable: true, pending: false, edited: null })), accounts: ["Example / Card"], activity: {} },
    spending: { as_of: "2026-09-30", monthly: [month("2026-08", false, 30000), month("2026-09", true, 5000)],
      review_groups: [], limitations: [], source_row_count: 3, excluded_activity_count: 0, mirrored_record_count: 0, recurring_candidates: [] },
    live: { enabled: true, last_success: null, manual_count: 0, source_count: 1,
      historical_date: "2026-09-30", warnings: [], coverage: [], boundary: [] }, plaid: [],
    control_center: { view_date: "2026-10-01", planning_date: null,
      readiness: { inputs: { "Cash held": null, "Non-travel bills": null, "Additional tax holdback": null,
        "Emergency reserve target": null, "Earmarked travel cash": null, "Unpaid travel bookings": null },
        missing: ["Cash held"], travel_holdback_cents: null, headroom_cents: null },
      travel: { spent_cents: null, booked_cents: null, funded_cash_cents: null,
        remaining_allowance_cents: null, uncommitted_cash_cents: null, period_status: "Not chosen" },
      bills: [], stock_events: [], listed_bill_total_cents: 0 },
    investment_flows: { spending_average_cents: 30000, spending_period: "Synthetic", components: [],
      comparison_total_cents: null, long_term_monthly_cents: null, retained_investing_cents: null,
      ytd_channels: [], ytd_date: null, rsu_outlook: null }, liquidity_groups: [],
    scenario_model: { enabled: true, investment_base_cents: 25000, fixed_other_net_assets_cents: 0, max_years: 2,
      assumptions: ["Synthetic"], series: [{ return_percent: 0, points: [0, 1, 2].map(year =>
        ({ year, baseline_cents: 25000, monthly_contribution_factor: year * 12 })) }] },
    history_flows: { as_of: "2026-09-30", periods: { "2026_matched": period }, coverage: [] },
    net_worth_series: { recorded: [{ date: "2026-10-01", net_worth_cents: 25000, assets_cents: 30000,
      liabilities_cents: 5000, cash_cents: null, cards_cents: 5000, complete: false }],
      estimated: { start: "2026-08-01", late_accounts: [], points: [["2026-08-01", 999999, 20000, 4000]] },
      reconstructed: null, manual: [{ date: "2026-09-01", net_worth_cents: 24000 }] },
    review_inbox: { categories: 0, matches: 0, claims: 0, connections: 0, total: 0 }
  });
}
