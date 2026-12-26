import assert from "node:assert/strict";
import test from "node:test";
import { financeFixture } from "./fixtures/finance";
import { parseFinanceData } from "../lib/finance/data";
import { financeHref, financeLocation } from "../lib/finance/navigation";
import { parseReport } from "../lib/report";
import { monthlySpendingStatus, spendingComparison, personalTransactions, spendingTotal } from "../lib/finance/spending";
import { concentrationSummary, netWorthPoints } from "../lib/finance/accounts";
import { cashDraft, cashRunway, esppSchedule, rsuEstimates, scenarioSeries, travelAllowanceUsage, upcomingPayDates, validateCashPlan } from "../lib/finance/planning";
import { coverageLabel } from "../lib/finance/coverage";
import { canonicalCategory } from "../lib/categories";
import { assertFlowBalance, bankFlows, budgetFlows, comparisonPeriods, layoutFlow, slicePeriodMonths } from "../lib/finance/flows";
import { parseReview } from "../lib/review";
import { compactMoney, maskFinancialText } from "../lib/finance/format";
import { legacyFinanceData } from "../lib/finance/legacy-publication";

test("chart money formatting is deterministic across server and browser currency defaults", () => {
  assert.equal(compactMoney(0), "$0");
  assert.equal(compactMoney(100), "$1");
});

test("private narrative values are masked without hiding the underlying explanation", () => {
  assert.equal(maskFinancialText("Recorded $1,200.50 and 123.456 gross shares; still unverified."),
    "Recorded $••• and ••• gross shares; still unverified.");
});

test("structured publications round-trip without HTML and retain nulls and grouped review", () => {
  const data = financeFixture();
  const report = parseReport({ version: 2, data, generated_at: data.generated_at, oldest_fetch: null,
    failed_connections: 0, connection_count: 1, manual_accounts: 0 });
  assert.equal(report.version, 2);
  assert.ok(!("html" in report));
  if (report.version !== 2) throw new Error("Expected structured publication");
  assert.equal(report.data.snapshot.cash_before_bills_cents, null);
  assert.deepEqual(report.data.review.categoryGroups, data.review.categoryGroups);
  assert.deepEqual(parseReview(JSON.parse(JSON.stringify(data.review))).categoryGroups, data.review.categoryGroups);
  assert.throws(() => parseFinanceData({ ...data, snapshot: { ...data.snapshot, net_worth_cents: 0.5 } }), /net_worth_cents/);
  assert.throws(() => parseFinanceData({ ...data, snapshot: { ...data.snapshot, date: "2026-02-31" } }), /date/);
  assert.throws(() => parseFinanceData({ ...data, snapshot: { ...data.snapshot, date: "2026-99-01" } }), /date/);
});

test("deployment compatibility reads only legacy JSON and retains the separately published review", () => {
  const data = financeFixture(), { review, ...legacy } = data;
  const html = `<html><body><script type="application/json" id="finance-data">${JSON.stringify(legacy)}</script><script>throw new Error("Must not execute")</script></body></html>`;
  assert.deepEqual(legacyFinanceData(html, review).snapshot, data.snapshot);
  assert.deepEqual(legacyFinanceData(html, review).review.categoryGroups, review.categoryGroups);
  assert.throws(() => legacyFinanceData("<body>Missing structured data</body>", review), /no structured/);
});

test("finance navigation uses one pathname, preserves deep-link filters and accepts old tab aliases", () => {
  const selection = { view: "transactions" as const, filter: "review", q: "Example & cafe", id: "bank-a", section: "reimbursements" };
  const href = financeHref(selection);
  assert.equal(new URL(href, "https://example.test").pathname, "/finance");
  assert.deepEqual(financeLocation(new URL(href, "https://example.test").hash), selection);
  assert.equal(financeLocation("", "?tab=net-worth").view, "accounts");
  assert.equal(financeLocation("#plan").view, "plan");
});

test("native spending stays account-consistent and never rates partial months against full months", () => {
  const data = financeFixture(), selection = spendingComparison(data, "2026-09", "Example / Card");
  assert.equal(selection.total, 5000);
  assert.equal(selection.average, 10000);
  assert.equal(selection.delta, null);
  assert.equal(selection.pay, null);
  assert.equal(selection.gap, null);
  assert.equal(spendingTotal(personalTransactions(data, "2026-08", "all")), 30000);
  data.spending.monthly[1].partial = false;
  assert.equal(spendingComparison(data, "2026-09", "Example / Card").delta, -5000);
  data.transactions[2].status = "uncleared";
  assert.equal(spendingComparison(data, "2026-09", "Example / Card").delta, null);
});

test("spending status colors use exact net-pay thresholds and remain neutral for incomparable data", () => {
  const data = financeFixture();
  data.spending.monthly[0].payroll_cents = 30001;
  assert.equal(monthlySpendingStatus(data, "2026-08").status, "within");
  assert.equal(monthlySpendingStatus(data, "2026-08").color, "var(--positive)");
  data.spending.monthly[0].payroll_cents = 30000;
  assert.equal(monthlySpendingStatus(data, "2026-08").status, "within");
  data.spending.monthly[0].payroll_cents = 29999;
  assert.equal(monthlySpendingStatus(data, "2026-08").status, "over");
  assert.equal(monthlySpendingStatus(data, "2026-08").color, "var(--negative)");
  assert.equal(monthlySpendingStatus(data, "2026-08", "Example / Card").status, "neutral");
  assert.equal(monthlySpendingStatus(data, "2026-08", "all", true).status, "neutral");
  data.spending.monthly[0].partial = true;
  assert.equal(monthlySpendingStatus(data, "2026-08").status, "neutral");
  data.spending.monthly[0].partial = false;
  data.spending.monthly[0].payroll_cents = 0;
  assert.equal(monthlySpendingStatus(data, "2026-08").pay, null);
  assert.equal(monthlySpendingStatus(data, "2026-08").status, "neutral");
  assert.equal(monthlySpendingStatus(data, "2026-11").status, "neutral");
});

test("net worth never uses cash-only transaction walk-back as a wealth estimate", () => {
  const data = financeFixture();
  const worth = netWorthPoints(data, "net-worth", 0);
  assert.deepEqual(worth.map(row => row.value), [24000, 25000]);
  assert.ok(worth.every(row => !row.estimated));
  assert.deepEqual(netWorthPoints(data, "cash", 0), [{ date: "2026-08-01", value: 16000, estimated: true }]);
  data.net_worth_series.reconstructed = { start: "2026-08-01", generated_at: data.generated_at,
    points: [["2026-08-01", 23000]] };
  assert.deepEqual(netWorthPoints(data, "net-worth", 0).map(row => row.value), [23000, 25000]);
});

test("cash scenarios require explicit unknowns and do not double-reserve travel", () => {
  assert.equal(cashDraft({}).headroom, null);
  const inputs = { "Cash held": "1000", "Non-travel bills": "100", "Additional tax holdback": "0",
    "Emergency reserve target": "200", "Earmarked travel cash": "300", "Unpaid travel bookings": "150" };
  assert.equal(cashDraft(inputs).headroom, 40000);
  assert.equal(cashDraft(inputs).travelHoldback, 30000);
  assert.throws(() => cashDraft({ ...inputs, "Cash held": "1.234" }));
  assert.throws(() => cashDraft({ ...inputs, "Cash held": "9007199254740992" }));
  const data = financeFixture();
  assert.ok(scenarioSeries(data, "", "2").error);
  assert.equal(scenarioSeries(data, "0", "2").series[0].points.at(-1)?.value, 25000);
  assert.equal(scenarioSeries(data, "100", "2").series[0].points.at(-1)?.value, 265000);
});

test("budget and bank flows conserve captured values, including rewards and payroll credits", () => {
  const data = financeFixture(), period = data.history_flows!.periods["2026_matched"];
  let model = budgetFlows(period, data.review.categoryGroups)!;
  assertFlowBalance(model);
  assert.equal(model.links.filter(link => link.source === "gross").reduce((n, link) => n + link.value, 0), 100000);
  assert.equal(model.links.filter(link => link.target === "living").reduce((n, link) => n + link.value, 0), 42000);
  const layout = layoutFlow(model, true, 1);
  assert.ok(layout.nodes.every(node => Number.isFinite(node.height) && node.height > 0));
  assertFlowBalance(bankFlows(period));
  period.payroll_investments!.budget.net = 65000;
  model = budgetFlows(period, data.review.categoryGroups)!;
  assertFlowBalance(model);
  assert.equal(model.links.filter(link => link.target === "netinc").reduce((n, link) => n + link.value, 0), 75000);
  period.categories[0].value_cents++;
  assert.throws(() => budgetFlows(period, data.review.categoryGroups), /reconcile/);
});

test("live YTD budget flow adds post-paystub Plaid net pay without inflating verified gross pay", () => {
  const data = financeFixture();
  const base = data.history_flows!.periods["2026_matched"];
  const ytd = {
    ...base,
    end: "2026-11-15",
    months: [
      { month: "2026-09", spending: 40000, partial: false, payroll_cash: 60000, asset_receipts: 0, debt_service: 2000 },
      { month: "2026-10", spending: 20000, partial: false, payroll_cash: 30000, asset_receipts: 0, debt_service: 0 },
      { month: "2026-11", spending: 10000, partial: true, payroll_cash: 15000, asset_receipts: 0, debt_service: 0 }
    ],
    totals_cents: { ...base.totals_cents, spending: 70000, card_spending: 70000, payroll_cash: 105000 },
    categories: [{ name: "Dining", value_cents: 72000 }, { name: "Rewards credits", value_cents: -2000 }],
    purchases: [
      ...base.purchases,
      { date: "2026-10-15", category: "Dining", amount_cents: 20000, description: "Oct dinner",
        provider: "Example", account: "Card", kind: "expense", confidence: "user_confirmed" },
      { date: "2026-11-10", category: "Dining", amount_cents: 10000, description: "Nov dinner",
        provider: "Example", account: "Card", kind: "expense", confidence: "user_confirmed" }
    ],
    live: {
      verified_through: "2026-09-30",
      post_cutoff_payroll_cash_cents: 45000,
      post_cutoff_other_income_cents: 0,
      post_cutoff_spending_cents: 30000,
      post_cutoff_transactions: 4
    }
  };
  const model = budgetFlows(ytd, data.review.categoryGroups)!;
  assertFlowBalance(model);
  assert.equal(model.basis, "captured pay");
  assert.equal(model.gross, 145000);
  assert.equal(model.nodes.find(n => n.id === "gross")?.label, "Verified gross pay");
  assert.equal(model.links.find(l => l.source === "postpay" && l.target === "netinc")?.value, 45000);
  assert.equal(model.links.filter(l => l.source === "gross").reduce((n, l) => n + l.value, 0), 100000);
  assert.equal(model.links.filter(l => l.target === "living").reduce((n, l) => n + l.value, 0), 72000);
  const layout = layoutFlow(model, true, 1);
  assert.ok(layout.nodes.every(node => Number.isFinite(node.height) && node.height > 0));
});

test("YTD comparison slices prior full year to matching month count", () => {
  const data = financeFixture();
  const base = data.history_flows!.periods["2026_matched"];
  const priorFull = {
    ...base, year: 2025, end: "2025-12-31",
    months: [
      { month: "2025-01", spending: 10000, partial: false, payroll_cash: 20000, asset_receipts: 0, debt_service: 1000 },
      { month: "2025-02", spending: 12000, partial: false, payroll_cash: 20000, asset_receipts: 0, debt_service: 1000 },
      { month: "2025-03", spending: 15000, partial: false, payroll_cash: 20000, asset_receipts: 0, debt_service: 1000 }
    ],
    purchases: [
      { date: "2025-01-10", category: "Dining", amount_cents: 10000, description: "Jan",
        provider: "Example", account: "Card", kind: "expense", confidence: "user_confirmed" },
      { date: "2025-02-10", category: "Dining", amount_cents: 12000, description: "Feb",
        provider: "Example", account: "Card", kind: "expense", confidence: "user_confirmed" },
      { date: "2025-03-10", category: "Dining", amount_cents: 15000, description: "Mar",
        provider: "Example", account: "Card", kind: "expense", confidence: "user_confirmed" }
    ],
    categories: [{ name: "Dining", value_cents: 37000 }],
    totals_cents: { ...base.totals_cents, spending: 37000, payroll_cash: 60000, debt_service: 3000 }
  };
  const ytd = {
    ...base, year: 2026, end: "2026-02-15",
    months: [
      { month: "2026-01", spending: 11000, partial: false, payroll_cash: undefined, asset_receipts: undefined, debt_service: undefined },
      { month: "2026-02", spending: 5000, partial: true, payroll_cash: undefined, asset_receipts: undefined, debt_service: undefined }
    ],
    live: { verified_through: null, post_cutoff_payroll_cash_cents: 0, post_cutoff_other_income_cents: 0,
      post_cutoff_spending_cents: 16000, post_cutoff_transactions: 2 }
  };
  const sliced = slicePeriodMonths(priorFull, 2);
  assert.equal(sliced.months.length, 2);
  assert.equal(sliced.totals_cents.spending, 22000);
  assert.equal(sliced.totals_cents.payroll_cash, 40000);
  assert.equal(sliced.categories[0].value_cents, 22000);
  const comp = comparisonPeriods({ as_of: "2026-09-30", periods: { "2026_ytd": ytd, "2025_full": priorFull }, coverage: [] }, "2026_ytd");
  assert.ok(comp);
  assert.equal(comp.isYtd, true);
  assert.equal(comp.before.months.length, 2);
  assert.equal(comp.before.totals_cents.spending, 22000);
});

test("past partial coverage is not described as a calendar month still in progress", () => {
  const data = financeFixture();
  assert.equal(coverageLabel(data, "2026-09").short, "Partial coverage");
  assert.match(coverageLabel(data, "2026-09").comparison, /source coverage/);
  data.spending.as_of = "2026-09-15";
  assert.equal(coverageLabel(data, "2026-09").short, "So far");
});

test("cash plans validate unknowns, exact cents and dated confirmation", () => {
  const plan = { observed: "2026-01-01", request_id: "plan-a",
    inputs: { "Cash held": 100000, "Non-travel bills": null, "Additional tax holdback": 0,
      "Emergency reserve target": 10000, "Earmarked travel cash": 0, "Unpaid travel bookings": 0 } };
  assert.equal(validateCashPlan(plan).inputs["Non-travel bills"], null);
  assert.throws(() => validateCashPlan({ ...plan, observed: "2026-02-31" }));
  assert.throws(() => validateCashPlan({ ...plan, inputs: { ...plan.inputs, "Cash held": 1.1 } }));
});

test("legacy category aliases coalesce for display without rewriting source values", () => {
  assert.equal(canonicalCategory("Home"), "Housing");
  assert.equal(canonicalCategory("Travel and retreats"), "Travel");
  assert.equal(canonicalCategory("Food / Coffee"), "Food / Coffee");
});

test("synced cash runway, auto-tracked travel usage, RSU net estimates and partial concentration work cleanly", () => {
  const data = financeFixture();
  data.snapshot.assets = [
    { provider: "SoFi", account: "Checking", value_cents: 500000, note: "Plaid", bucket: "Bank / payment-app cash", kind: undefined },
    { provider: "Capital One", account: "Old cash", value_cents: 1, note: "Manual", bucket: "Bank / payment-app cash", kind: undefined }
  ];
  data.live.coverage = [
    { provider: "SoFi", account: "Checking", basis: "Plaid", fetched: "2026-10-01T12:00:00Z", stale: false, note: "Live" },
    { provider: "Capital One", account: "Old cash", basis: "Manual", fetched: "2026-09-30", stale: true, note: "Manual" },
    { provider: "Fidelity", account: "Brokerage", basis: "Plaid", fetched: "2026-10-01T12:00:00Z", stale: false, note: "Live" }
  ];
  data.profile.net_check_cents = 300000;
  data.snapshot.card_balances_cents = 100000;
  // Multi-month cumulative recurring_candidates must never inflate 60d outflows or double-count bank rent.
  data.spending.recurring_candidates = [
    { merchant: "RENT", category: "Housing", amount_cents: 2400000, transactions: 12,
      months: ["2025-10", "2025-11", "2025-12", "2026-01", "2026-02", "2026-03", "2026-04", "2026-05", "2026-06", "2026-07", "2026-08", "2026-09"] }
  ];
  data.bank_providers = ["SoFi"];
  data.transactions.push(
    { id: "rent-aug", provider: "SoFi", account: "Checking", date: "2026-08-01", amount_cents: -200000,
      description: "RENT", kind: "expense", category: "Housing", status: "posted",
      confidence: "provider", review_reason: "", duplicate_of: null, matched_to: null, principal_cents: null, interest_cents: null },
    { id: "rent-sep", provider: "SoFi", account: "Checking", date: "2026-09-01", amount_cents: -200000,
      description: "RENT", kind: "expense", category: "Housing", status: "posted",
      confidence: "provider", review_reason: "", duplicate_of: null, matched_to: null, principal_cents: null, interest_cents: null },
    { id: "sub-aug", provider: "Chase", account: "Card", date: "2026-08-05", amount_cents: -2000,
      description: "SPOTIFY", kind: "expense", category: "Subscriptions", status: "posted",
      confidence: "provider", review_reason: "", duplicate_of: null, matched_to: null, principal_cents: null, interest_cents: null },
    { id: "sub-sep", provider: "Chase", account: "Card", date: "2026-09-05", amount_cents: -2000,
      description: "SPOTIFY", kind: "expense", category: "Subscriptions", status: "posted",
      confidence: "provider", review_reason: "", duplicate_of: null, matched_to: null, principal_cents: null, interest_cents: null }
  );
  const runway = cashRunway(data);
  assert.ok(runway);
  assert.equal(runway.cash.cents, 500000);
  assert.equal(runway.cash.excludedManualCents, 1);
  assert.equal(runway.monthlyBankRecurringCents, 200000);
  assert.equal(runway.monthlyCardRecurringCents, 2000);
  assert.equal(runway.inflows30Cents, 600000);
  assert.equal(runway.outflows30Cents, 100000 + 200000);
  assert.equal(runway.outflows60Cents, 100000 + 200000 + 200000 + 2000);
  assert.equal(runway.projected30Cents, 500000 - 300000 + 600000);
  assert.equal(runway.projected60Cents, 500000 - 502000 + 1200000);

  data.profile.travel = {
    annual_cents: 300000, home_cents: 100000, other_cents: 200000, funded_cash_cents: 150000,
    monthly_equivalent_cents: 25000, start: "2026-10-01", end: "2027-09-30",
    funding_source: "Savings", status: "Approved"
  };
  data.control_center.view_date = "2026-10-15";
  data.control_center.travel.period_status = "Active allowance";
  data.transactions.push({
    id: "trip-1", provider: "Chase", account: "Card", date: "2026-10-10", amount_cents: -45000,
    description: "Airline", kind: "expense", category: "Travel", status: "posted",
    confidence: "provider", review_reason: "", duplicate_of: null, matched_to: null,
    principal_cents: null, interest_cents: null
  });
  const travel = travelAllowanceUsage(data);
  assert.ok(travel);
  assert.equal(travel.mode, "captured");
  assert.equal(travel.spentCents, 45000);
  assert.equal(travel.remainingAllowanceCents, 255000);

  data.stock = {
    as_of: "2026-09-30", symbol: "ACME", awards: [],
    schedule: [{ grant: "G1", date: "2026-11-15", shares: "10" }],
    transactions: [{ grant: "G1", date: "2026-08-15", gross_shares: "10", withheld_shares: "3.023",
      net_shares: "6.977", price_cents: 40000, gross_cents: 400000, withholding_cents: 120920,
      net_delivery_value_cents: 279080 }],
    reference_price_cents: 40000, reference_price_date: "2026-09-30", reference_price_basis: "Ref"
  };
  data.snapshot.holdings = [
    { account: "Fidelity", symbol: "ACME", value_cents: 450000, quantity: "10", basis_cents: null, asset_type: "stock" },
    { account: "Fidelity", symbol: "FXAIX", value_cents: 150000, quantity: "10", basis_cents: null, asset_type: "fund" },
    { account: "SoFi Invest", symbol: "Unreported / unreconciled holdings", value_cents: 50000, quantity: "Unknown", basis_cents: null, asset_type: "unknown" }
  ];
  const rsu = rsuEstimates(data);
  assert.ok(rsu);
  assert.equal(rsu.priceCents, 45000);
  assert.equal(rsu.isLivePrice, true);
  assert.ok(Math.abs((rsu.withholdingRate ?? 0) - 0.3023) < 0.0001);
  const vest = rsu.estimate("10");
  assert.equal(vest.netSharesText, "6.98");
  assert.equal(vest.netValueCents, Math.round(10 * (1 - 0.3023) * 45000));

  const conc = concentrationSummary(data.snapshot);
  assert.equal(conc.mode, "partial");
  if (conc.mode === "partial") {
    assert.equal(conc.percent, 75);
    assert.deepEqual(conc.includedAccounts, ["Fidelity"]);
    assert.deepEqual(conc.excludedAccounts, ["SoFi Invest"]);
    assert.equal(conc.excludedCents, 50000);
  }
});

test("cashRunway models semi-monthly year-boundary 401(k) reset and skips early-posted checks", () => {
  const data = financeFixture();
  data.control_center.view_date = "2026-12-14";
  data.snapshot.date = "2026-12-14";
  data.snapshot.card_balances_cents = 100000;
  data.snapshot.assets = [
    { provider: "SoFi", account: "Checking", value_cents: 880000, note: "Plaid", bucket: "Bank / payment-app cash", kind: undefined }
  ];
  data.live.coverage = [
    { provider: "SoFi", account: "Checking", basis: "Plaid", fetched: "2026-12-14T12:00:00Z", stale: false, note: "Live" }
  ];
  data.bank_providers = ["SoFi"];
  data.payroll = {
    period_start: "2026-09-16", period_end: "2026-09-30", advice_date: "2026-09-30", checks_per_year: 24,
    base_salary: { current_cents: 565000, ytd_cents: 10170000, annualized_current_rate_cents: 13560000 },
    gross_earnings: { current_cents: 565000, ytd_cents: 10170000 },
    net_pay: { current_cents: 222500, ytd_cents: 4005000 },
    taxes: { current_cents: 140000, ytd_cents: 2520000 },
    retirement: { current_cents: 100500, ytd_cents: 1809000 },
    pretax_401k: { current_cents: 100500, ytd_cents: 1809000 },
    aftertax_401k_label: { current_cents: 0, ytd_cents: 0 },
    employee_hsa: { current_cents: 17250, ytd_cents: 310500 },
    espp_contributions: { current_cents: 84750, ytd_cents: 1525500 },
    employer_401k_match: { current_cents: 50250, ytd_cents: 904500 },
    employer_hsa_ytd_cents: 50000,
    employee_payroll_allocations_current_cents: 202500,
    regular_monthly_cash_equivalent_cents: 445000,
    check_segments: [], limits_and_caveats: []
  };
  data.transactions.push(
    { id: "pay-nov30", provider: "SoFi", account: "Checking", date: "2026-11-30", amount_cents: 323000,
      description: "EXAMPLE CORP PAYROLL", kind: "income", category: "Payroll take-home", status: "posted",
      confidence: "provider", review_reason: "", duplicate_of: null, matched_to: null, principal_cents: null, interest_cents: null },
    { id: "pay-dec11", provider: "SoFi", account: "Checking", date: "2026-12-11", amount_cents: 323000,
      description: "EXAMPLE CORP PAYROLL", kind: "income", category: "Payroll take-home", status: "posted",
      confidence: "provider", review_reason: "", duplicate_of: null, matched_to: null, principal_cents: null, interest_cents: null }
  );

  // Early Dec 11 deposit covers Dec 15 cycle; next 4 semi-monthly dates are Dec 31, Jan 15, Jan 31, Feb 15.
  assert.deepEqual(upcomingPayDates("2026-12-14", "2026-12-11", 24, 4), [
    "2026-12-31", "2027-01-15", "2027-01-31", "2027-02-15"
  ]);

  const runway = cashRunway(data);
  assert.ok(runway);
  assert.equal(runway.resetsInNewYear, true);
  assert.equal(runway.netCheckCents, 323000);
  assert.equal(runway.baselineNetCheckCents, 222500);
  assert.equal(runway.inflows30Cents, 323000 + 222500);
  assert.equal(runway.inflows60Cents, 323000 + 3 * 222500);
  assert.equal(runway.checks30Summary, "1 Dec + 1 Jan check · 401(k) reset");
  assert.equal(runway.checks60Summary, "1 Dec + 3 Jan/Feb checks · 401(k) reset");
  assert.equal(runway.upcomingChecks60[0].is401kReset, false);
  assert.equal(runway.upcomingChecks60[1].is401kReset, true);

  // Without a recorded 401(k) deferral, new-year checks do not reset downward.
  data.payroll.retirement.current_cents = 0;
  data.payroll.pretax_401k.current_cents = 0;
  const noReset = cashRunway(data);
  assert.ok(noReset);
  assert.equal(noReset.resetsInNewYear, false);
  assert.equal(noReset.inflows30Cents, 2 * 323000);
  assert.equal(noReset.checks30Summary, "2 checks");
});

test("esppSchedule projects next 4 quarters with 10% discount, IRS $22,500 cap, and deduplication", () => {
  const data = financeFixture();
  data.control_center.view_date = "2026-12-14";
  data.stock = {
    as_of: "2026-12-14", symbol: "ACME", awards: [], schedule: [], transactions: [],
    reference_price_cents: 44150, reference_price_date: "2026-12-14", reference_price_basis: "Ref"
  };
  data.payroll = {
    period_start: "2026-09-16", period_end: "2026-09-30", advice_date: "2026-09-30", checks_per_year: 24,
    base_salary: { current_cents: 565000, ytd_cents: 10170000, annualized_current_rate_cents: 13560000 },
    gross_earnings: { current_cents: 565000, ytd_cents: 10170000 },
    net_pay: { current_cents: 222500, ytd_cents: 4005000 },
    taxes: { current_cents: 140000, ytd_cents: 2520000 },
    retirement: { current_cents: 100500, ytd_cents: 1809000 },
    pretax_401k: { current_cents: 100500, ytd_cents: 1809000 },
    aftertax_401k_label: { current_cents: 0, ytd_cents: 0 },
    employee_hsa: { current_cents: 17250, ytd_cents: 310500 },
    espp_contributions: { current_cents: 84750, ytd_cents: 1525500 },
    employer_401k_match: { current_cents: 50250, ytd_cents: 904500 },
    employer_hsa_ytd_cents: 50000,
    employee_payroll_allocations_current_cents: 202500,
    regular_monthly_cash_equivalent_cents: 445000,
    check_segments: [], limits_and_caveats: []
  };

  const rows = esppSchedule(data);
  assert.deepEqual(rows.map(r => r.date), ["2026-12-31", "2027-03-31", "2027-06-30", "2027-09-30"]);
  assert.equal(rows[0].label, "ACME ESPP purchase");
  assert.equal(rows[0].contributedCents, 508500);
  assert.equal(rows[0].estimatedFmvCents, 565000);
  assert.equal(rows[0].estimatedSharesText, "12.8");
  assert.equal(rows[0].capped, false);

  // Respect IRS $22,500 annual purchase-cost cap in Q4 when high contribution exceeds remaining room, then reset in 2027.
  data.payroll.espp_contributions = { current_cents: 100000, ytd_cents: 1800000 };
  const capped = esppSchedule(data);
  assert.equal(capped[0].date, "2026-12-31");
  assert.equal(capped[0].contributedCents, 450000);
  assert.equal(capped[0].estimatedFmvCents, 500000);
  assert.equal(capped[0].capped, true);
  assert.equal(capped[1].date, "2027-03-31");
  assert.equal(capped[1].contributedCents, 600000);
  assert.equal(capped[1].capped, false);

  // Skip any quarter date already explicitly recorded in stock_events as espp_purchase.
  data.control_center.stock_events = [{
    date: "2026-12-31", kind: "espp_purchase", label: "Recorded ESPP", value_cents: 450000, shares: null,
    observed: "2026-12-14", note: "Recorded", status: "planned", state: "Scheduled"
  }];
  assert.deepEqual(esppSchedule(data).map(r => r.date), ["2027-03-31", "2027-06-30", "2027-09-30"]);
});
