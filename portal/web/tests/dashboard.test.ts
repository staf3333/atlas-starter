import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";

const source = readFileSync(new URL("../../../finance/offline_dashboard.py", import.meta.url), "utf8");
function body(name: string) {
  const start = source.indexOf(`function ${name}(`);
  assert.ok(start >= 0);
  const end = source.indexOf("\nfunction ", start);
  return source.slice(start, end);
}
function fixture() {
  const elements: Record<string, { textContent: string; innerHTML: string; className: string;
    hidden: boolean; dataset: Record<string, string> }> = {};
  const $ = (id: string) => elements[id] ??= {
    textContent: "", innerHTML: "", className: "", hidden: false, dataset: {}
  };
  const R = { monthly: [
    { month: "2026-08", partial: false, spending_cents: 99999, payroll_cents: 0 },
    { month: "2026-09", partial: true, spending_cents: 5000, payroll_cents: 0 }
  ] };
  const plannerState = { month: "2026-09", account: "card", mode: "spending" };
  const transactions = [
    { month: "2026-08", account: "card", amount_cents: -10000, status: "posted" },
    { month: "2026-08", account: "cash", amount_cents: -20000, status: "posted" },
    { month: "2026-09", account: "card", amount_cents: -5000, status: "posted" }
  ];
  const plannerTx = (month = plannerState.month) => transactions.filter(t =>
    t.month === month && (plannerState.account === "all" || t.account === plannerState.account));
  const plannerMonthSpending = () => plannerTx().reduce((n, t) => n - t.amount_cents, 0);
  const noop = () => {};
  const context = { $, R, D: { activity: {} }, plannerState, plannerTx, plannerMonthSpending,
    monthRow: (month: string) => R.monthly.find(r => r.month === month),
    set: (id: string, value: string) => { $(id).textContent = value; },
    monthName: (value: string) => value, shortMonth: (value: string) => value,
    money0: (value: number) => `$${value / 100}`,
    sum: (rows: { value_cents: number }[]) => rows.reduce((n, r) => n + r.value_cents, 0),
    plannerCategories: () => [{ name: "Food", value_cents: plannerMonthSpending() }],
    renderPlannerControls: noop, renderSpendBars: noop, renderTopMerchants: noop,
    renderSpendDonut: noop, renderAverageMode: noop, renderUpcoming: noop
  };
  return { elements, context, render: () => runInNewContext(
    [body("closedAverage"), body("identifiedPay"), body("renderPlanner"), "renderPlanner()"].join("\n"), context) };
}

test("partial month has neutral comparison and account-consistent totals", () => {
  const { elements, render } = fixture();
  render();
  assert.equal(elements["spend-headline"].textContent, "$50");
  assert.equal(elements["spend-planner"].dataset.reconciled, "true");
  assert.equal(elements["spend-delta"].className, "delta-line muted");
  assert.match(elements["spend-delta"].textContent, /in progress/);
  assert.match(elements["spend-pay-context"].textContent, /Selected account/);
});

test("missing payroll stays unidentified, not a zero-dollar gap", () => {
  const { elements, context, render } = fixture();
  context.plannerState.account = "all";
  render();
  assert.equal(elements["spend-pay-context"].textContent, "Net pay not identified for this month.");
});

test("complete months compare only with prior filtered closed months", () => {
  const { elements, context, render } = fixture();
  context.R.monthly[1].partial = false;
  render();
  assert.match(elements["spend-delta"].textContent, /^\$50 less than/);
  assert.match(elements["spend-delta"].textContent, /prior closed-month average/);
});

test("category averages do not rate an incomplete month", () => {
  const { elements, context } = fixture();
  runInNewContext(`${body("renderAverageMode")}\nrenderAverageMode([])`, context);
  assert.match(elements["planner-average-view"].innerHTML, /still in progress/);
  assert.doesNotMatch(elements["planner-average-view"].innerHTML, /class="avg-row"/);
});
