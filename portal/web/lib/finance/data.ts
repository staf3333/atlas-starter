import { parseReview } from "../review";
import { array, cents, date, flag, nullable, number, object, optional, record, text, tuple, type Decoded, type Decoder } from "./decoder";

const value = object({ name: text, value_cents: cents });
const account = object({ provider: text, account: text, value_cents: nullable(cents), note: text,
  bucket: optional(text), kind: optional(text) });
const payrollValue = object({ current_cents: cents, ytd_cents: cents });

const snapshot = object({
  date, assets: array(account), liabilities: array(account),
  holdings: array(object({ account: text, symbol: text, value_cents: cents, quantity: text,
    basis_cents: nullable(cents), asset_type: text })),
  assets_cents: cents, liabilities_cents: cents, net_worth_cents: cents,
  cash_before_bills_cents: nullable(cents), retirement_cents: nullable(cents),
  taxable_cents: cents, taxable_cash_cents: cents, card_balances_cents: nullable(cents),
  student_loans_cents: nullable(cents), concentration_percent: nullable(number),
  concentration_names: array(text), buckets: array(value), unvalued_rows: array(account),
  scope_signature: text, balance_basis: optional(text),
  synced_cash: optional(nullable(object({
    cents: cents, accounts: array(text),
    excluded_manual_cents: cents, excluded_manual_accounts: array(text)
  }))),
  reconciled_concentration: optional(nullable(object({
    percent: number, reconciled_cents: cents, excluded_cents: cents,
    included_accounts: array(text), excluded_accounts: array(text),
    stocks: array(object({ symbol: text, value_cents: cents, percent: number }))
  })))
});

const profile = object({
  goal_cents: nullable(cents), goal_status: text, current_age: nullable(cents), target_age: nullable(cents),
  horizon_years: nullable(cents), annual_base_cents: cents, net_check_cents: cents,
  monthly_cash_cents: cents, deferral_limit_cents: nullable(cents), deferral_limit_year: nullable(cents),
  planning_inputs: array(object({ input: text, Value: text, Status: text })),
  confirmed_behavior: text, projection_inputs_needed: text, retirement_election_note: text,
  travel: nullable(object({ annual_cents: cents, home_cents: nullable(cents), other_cents: nullable(cents),
    funded_cash_cents: nullable(cents), monthly_equivalent_cents: cents, start: date, end: date,
    funding_source: text, status: text }))
});

const payroll = object({
  period_start: date, period_end: date, advice_date: date, checks_per_year: cents,
  base_salary: object({ current_cents: cents, ytd_cents: cents, annualized_current_rate_cents: cents }),
  gross_earnings: payrollValue, net_pay: payrollValue, taxes: payrollValue,
  retirement: payrollValue, pretax_401k: payrollValue, aftertax_401k_label: payrollValue,
  employee_hsa: payrollValue, espp_contributions: payrollValue, employer_401k_match: payrollValue,
  employer_hsa_ytd_cents: cents, employee_payroll_allocations_current_cents: cents,
  regular_monthly_cash_equivalent_cents: cents, check_segments: array(value), limits_and_caveats: array(text)
});

const stock = object({
  as_of: date, symbol: text,
  awards: array(object({ grant: text, award_date: date, type: text, awarded_shares: text,
    vested_shares: text, unvested_shares: text })),
  schedule: array(object({ grant: text, date, shares: text })),
  transactions: array(object({ grant: text, date, gross_shares: text, withheld_shares: text,
    net_shares: text, price_cents: cents, gross_cents: cents, withholding_cents: cents, net_delivery_value_cents: cents })),
  reference_price_cents: cents, reference_price_date: date, reference_price_basis: text
});

const transaction = object({
  id: text, provider: text, account: text, date, amount_cents: cents, description: text,
  kind: text, category: text, status: text, confidence: text, review_reason: text,
  duplicate_of: nullable(text), matched_to: nullable(text),
  principal_cents: nullable(cents), interest_cents: nullable(cents)
});

const monthly = object({
  month: text, partial: flag, coverage_reasons: optional(array(text)), spending_cents: cents, tentative_spending_cents: cents, payroll_cents: cents,
  other_income_cents: cents, asset_funding_cents: cents, debt_service_cents: cents,
  debt_principal_cents: nullable(cents), debt_interest_cents: nullable(cents), taxes_cents: cents,
  unknown_outflows_cents: cents, unknown_inflows_cents: cents, cash_withdrawals_cents: cents,
  bank_inflows_cents: cents, bank_outflows_cents: cents, bank_net_change_cents: cents
});

const historicalTotals = object({
  spending: cents, card_spending: cents, direct_spending: cents, app_spending: cents,
  payroll_cash: cents, other_income: cents, asset_receipts: cents, unknown_receipts: cents,
  bank_inflows: cents, bank_outflows: cents, card_settlement: cents, debt_service: cents,
  extra_taxes: cents, cash_withdrawals: cents, bank_transfers: cents, unknown_outflows: cents, app_funding: cents
});
const investmentRows = array(object({ name: text, value_cents: cents, count: cents }));
const historicalPeriod = object({
  year: cents, end: date,
  months: array(object({
    month: text, spending: cents, partial: optional(flag),
    payroll_cash: optional(cents), asset_receipts: optional(cents), debt_service: optional(cents)
  })),
  totals_cents: historicalTotals, bank_sources: array(value), bank_uses: array(value),
  categories: array(value),
  purchases: array(object({ date, category: text, amount_cents: cents, description: text,
    provider: text, account: text, kind: text, confidence: text })),
  bank_net_change_cents: cents, unresolved_cents: cents,
  sofi_invest: object({ rows: investmentRows, note: text }),
  fidelity: object({ rows: investmentRows, note: text,
    matched_bank_payouts: array(object({ date, amount_cents: cents, bank_date: date })),
    unmatched_bank_payouts: array(object({ date, amount_cents: cents })) }),
  payroll_investments: nullable(object({ date, rows: array(value), note: text,
    budget: object({ gross: cents, salary: cents, bonus: cents, taxes: cents, net: cents,
      rsu_gross: cents, rsu_withholding: cents, tax_lines: array(value) }) })),
  loan_bill_match: nullable(object({ matched_bank_debits: cents, bank_debits: cents, note: text })),
  live: optional(nullable(object({
    verified_through: nullable(date),
    post_cutoff_payroll_cash_cents: cents,
    post_cutoff_other_income_cents: cents,
    post_cutoff_spending_cents: cents,
    post_cutoff_transactions: cents
  })))
});

const scenarioEnabled = object({
  enabled: flag, investment_base_cents: cents, fixed_other_net_assets_cents: cents, max_years: cents,
  series: array(object({ return_percent: number, points: array(object({
    year: cents, baseline_cents: number, monthly_contribution_factor: number
  })) })), assumptions: array(text)
});
const scenarioDisabled = object({ enabled: flag, reason: text });
const scenario: Decoder<Decoded<typeof scenarioEnabled> | Decoded<typeof scenarioDisabled>> = (value, path) => {
  if (value && typeof value === "object" && "enabled" in value && value.enabled === true) return scenarioEnabled(value, path);
  return scenarioDisabled(value, path);
};

const historicalCashPoint: Decoder<[string, number | null, number | null, number | null]> = (value, path) => {
  if (!Array.isArray(value) || value.length !== 4) throw new Error(`Invalid cash history at ${path}`);
  return [date(value[0], path), nullable(cents)(value[1], path),
    nullable(cents)(value[2], path), nullable(cents)(value[3], path)];
};
const vest = object({ date, shares: text, grants: array(text) });

const plaidConnection = object({
  id: optional(text), environment: text, institution: text, products: array(text), last_success: nullable(text),
  last_attempt: nullable(text), error: nullable(text), transaction_status: text,
  accounts: array(object({ name: text, type: text, subtype: nullable(text), currency: text,
    current: nullable(number), available: nullable(number), balance_as_of: nullable(text) })),
  holdings: array(object({ account: text, name: text, quantity: nullable(number), value: nullable(number),
    currency: text, price_as_of: nullable(text) })),
  transaction_count: cents, transactions: array(object({ account: text, date, name: text,
    amount: nullable(number), currency: text, pending: flag })),
  investment_count: cents, investments: array(object({ account: text, date, name: text,
    type: text, amount: nullable(number), currency: text })), investment_start: nullable(text)
});
const plaidConnections = array(plaidConnection);
const cashRunwaySummary = object({
  monthly_bank_recurring_cents: cents,
  monthly_card_recurring_cents: cents,
  recent_net_check_cents: nullable(cents),
  latest_pay_date: nullable(date)
});

const historyFlows = nullable(object({ as_of: date, periods: record(historicalPeriod), coverage: array(text) }));
const transactionsArray = array(transaction);

const dashboard = object({
  generated_at: text, snapshot, profile, payroll: nullable(payroll), stock: nullable(stock),
  transactions: transactionsArray, consumption_kinds: array(text), bank_providers: array(text),
  history: array(object({ date, net_worth_cents: cents, scope_signature: text })),
  review: (value: unknown) => parseReview(value),
  spending: object({ as_of: date, monthly: array(monthly),
    review_groups: array(object({ kind: text, merchant: text, reason: text, records: array(text),
      count: cents, signed_amount_cents: cents, first_date: date, last_date: date })),
    limitations: array(text), source_row_count: cents, excluded_activity_count: cents, mirrored_record_count: cents,
    recurring_candidates: array(object({ merchant: text, category: text, amount_cents: cents, transactions: cents, months: array(text) })) }),
  live: object({ enabled: flag, last_success: nullable(text), manual_count: cents, source_count: cents,
    historical_date: date, warnings: array(text),
    coverage: array(object({ provider: text, account: text, basis: text, fetched: text, stale: flag, note: text })),
    boundary: array(object({ provider: text, account: text, date, description: text, reason: text })) }),
  plaid: plaidConnections,
  control_center: object({
    view_date: date, planning_date: nullable(date),
    cash_plan: optional(object({ observed: date, inputs: record(nullable(cents)), request_id: text })),
    readiness: object({ inputs: record(nullable(cents)), missing: array(text),
      travel_holdback_cents: nullable(cents), headroom_cents: nullable(cents) }),
    travel: object({ spent_cents: nullable(cents), booked_cents: nullable(cents), funded_cash_cents: nullable(cents),
      remaining_allowance_cents: nullable(cents), uncommitted_cash_cents: nullable(cents), period_status: text,
      captured_spent_cents: optional(nullable(cents)), captured_remaining_allowance_cents: optional(nullable(cents)) }),
    bills: array(object({ date, label: text, value_cents: nullable(cents), observed: date, note: text, status: text })),
    stock_events: array(object({ date, kind: text, label: text, value_cents: nullable(cents),
      shares: nullable(text), observed: date, note: text, status: text, state: text })),
    listed_bill_total_cents: cents
  }),
  investment_flows: object({
    spending_average_cents: nullable(cents), spending_period: text,
    components: array(object({ name: text, value_cents: cents, period: text, color: text, kind: text })),
    comparison_total_cents: nullable(cents), long_term_monthly_cents: nullable(cents),
    retained_investing_cents: nullable(cents), ytd_channels: array(value), ytd_date: nullable(date),
    rsu_outlook: nullable(object({ months: array(object({ month: text, shares: text })),
      vests: array(vest), next_vest: nullable(vest), next_12_month_shares: text, all_remaining_shares: text }))
  }),
  liquidity_groups: array(object({ name: text, value_cents: nullable(cents), note: text, level: text })),
  scenario_model: scenario,
  history_flows: historyFlows,
  net_worth_series: object({
    recorded: array(object({ date, net_worth_cents: nullable(cents), assets_cents: nullable(cents),
      liabilities_cents: nullable(cents), cash_cents: nullable(cents), cards_cents: nullable(cents), complete: flag })),
    estimated: nullable(object({ start: date, late_accounts: array(text), points: array(historicalCashPoint) })),
    reconstructed: nullable(object({ start: date, generated_at: text, points: array(tuple(date, cents)) })),
    manual: array(object({ date, net_worth_cents: nullable(cents) }))
  }),
  manual_balances: optional(object({
    accounts: array(object({
      side: text, provider: text, account: text, value_cents: cents,
      observed: date, note: text, updated_at: text, request_id: text
    })),
    latest_request_id: nullable(text)
  })),
  review_inbox: object({ categories: cents, matches: cents, claims: cents, connections: cents, total: cents }),
  transaction_accounts: optional(array(text)),
  category_order: optional(array(text)),
  core_window: optional(object({ active_month: text, transactions_since: date })),
  cash_runway_summary: optional(cashRunwaySummary)
});

export type FinanceData = Decoded<typeof dashboard>;
export type Transaction = Decoded<typeof transaction>;
export type HistoricalPeriod = Decoded<typeof historicalPeriod>;
export type HistoryFlows = Decoded<typeof historyFlows>;
export type PlaidConnection = Decoded<typeof plaidConnection>;
export type CashRunwaySummary = Decoded<typeof cashRunwaySummary>;
export type ValueRow = Decoded<typeof value>;

export function parseFinanceData(value: unknown): FinanceData {
  return dashboard(value, "dashboard");
}

export function parseHistoryFlows(value: unknown): HistoryFlows {
  return historyFlows(value, "history_flows");
}

export function parseTransactions(value: unknown): Transaction[] {
  return transactionsArray(value, "transactions");
}

export function parsePlaidConnections(value: unknown): PlaidConnection[] {
  return plaidConnections(value, "plaid");
}
