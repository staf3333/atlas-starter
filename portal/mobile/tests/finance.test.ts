import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { parseFinanceData } from "atlas-finance/data";
import { CORE_SECTIONS_LOADED, toCoreFinanceData } from "atlas-finance/state";
import { money } from "atlas-finance/format";
import { personalTransactions, spendingTotal } from "atlas-finance/spending";
import { readFinance, UnreadableFinance } from "../src/lib/finance-parse";
import { MASK, categoryRows, initialMonth, limitGroups, monthsOf, netWorthTrend, paceFor, recentSpending, shiftMonth, transactionGroups } from "../src/lib/finance-view";

// Build the payload exactly as the server does: the published report, narrowed to the core section.
const demo = JSON.parse(readFileSync(new URL("../../web/demo-data/finance.json", import.meta.url), "utf8"));
const payload = () => JSON.parse(JSON.stringify({
  data: toCoreFinanceData(parseFinanceData(demo.data)), version: "demo-1", sections: CORE_SECTIONS_LOADED, syncing: false, link: null,
  linking: false, jobStatusError: null,
  metadata: { generated_at: demo.generated_at, oldest_fetch: demo.oldest_fetch, failed_connections: demo.failed_connections,
    connection_count: demo.connection_count, manual_accounts: demo.manual_accounts }
}));

test("the server's core payload is readable by the app, and a changed schema is reported as unreadable", () => {
  const state = readFinance(payload());
  assert.ok(state.data);
  const broken = payload();
  delete broken.data.snapshot;
  assert.throws(() => readFinance(broken), UnreadableFinance);
  assert.throws(() => readFinance("nonsense"), UnreadableFinance);
});

test("months are ordered, the default month has spending, and stepping stops at the ends", () => {
  const data = readFinance(payload()).data!;
  const months = monthsOf(data);
  assert.deepEqual(months, [...months].sort());
  assert.ok(months.includes(initialMonth(data)));
  assert.equal(shiftMonth(months, months[0], -1), months[0]);
  assert.equal(shiftMonth(months, months.at(-1)!, 1), months.at(-1));
  assert.equal(shiftMonth(months, months[0], 1), months[1] ?? months[0]);
});

test("category rows sum to the month's posted spending and are ordered largest first", () => {
  const data = readFinance(payload()).data!;
  const month = initialMonth(data);
  const rows = categoryRows(data, month);
  assert.ok(rows.length > 0);
  assert.deepEqual(rows.map(r => r.cents), rows.map(r => r.cents).sort((a, b) => b - a));
  assert.equal(rows[0].fraction, 1);
  assert.ok(rows.every(r => r.fraction > 0 && r.fraction <= 1 && /^#[0-9a-f]{6}$/i.test(r.color.dark) && /^#[0-9a-f]{6}$/i.test(r.color.light)));
  assert.equal(rows.reduce((n, r) => n + r.cents, 0), spendingTotal(personalTransactions(data, month, "all", true)), "categories add up to the month total");
});

test("the spending pace for the active month is computed and consistent", () => {
  const data = readFinance(payload()).data!;
  const pace = paceFor(data, initialMonth(data));
  assert.ok(pace);
  assert.ok(["on_track", "ahead", "over"].includes(pace.tone));
  assert.ok(pace.targetCents > 0 && pace.postedCents >= 0);
  assert.ok(pace.fillPct >= 0);
  assert.equal(paceFor(data, "not-a-month"), null);
});

test("net worth trend and account totals agree with the snapshot", () => {
  const data = readFinance(payload()).data!;
  const trend = netWorthTrend(data, 90);
  assert.ok(trend && trend.values.length >= 2);
  assert.equal(trend.latest, trend.values.at(-1));
  assert.equal(data.snapshot.net_worth_cents, data.snapshot.assets_cents - data.snapshot.liabilities_cents);
  assert.ok(recentSpending(data, initialMonth(data), 3).length <= 3);
});

test("hiding values masks every amount and nothing numeric leaks", () => {
  assert.equal(money(123456), "$1,234.56");
  assert.equal(MASK, "••••");
  assert.doesNotMatch(MASK, /\d/);
});

// The review section as the server serves it: the full published review, wrapped with a version.
const reviewPayload = () => JSON.parse(JSON.stringify({ version: "demo-1", review: demo.data.review }));

test("the review section parses, and the web app's filters give consistent lists", async () => {
  const { readSection } = await import("../src/lib/finance-parse");
  const { filterRows, needsReview } = await import("atlas-lib/review");
  const { review } = readSection("review", reviewPayload());
  assert.ok(review.transactions.length > 0);
  const all = transactionGroups(review, "all", "");
  assert.equal(all.total, review.transactions.length);
  const needing = transactionGroups(review, "review", "");
  assert.equal(needing.total, review.transactions.filter(needsReview).length);
  assert.equal(needing.total, filterRows(review.transactions, "review", "").length);
  assert.throws(() => readSection("review", { version: "x" }), UnreadableFinance);
});

test("transactions are grouped by day, newest first, and search narrows them", async () => {
  const { readSection } = await import("../src/lib/finance-parse");
  const { review } = readSection("review", reviewPayload());
  const { groups, total } = transactionGroups(review, "all", "");
  assert.deepEqual(groups.map(g => g.date), groups.map(g => g.date).sort().reverse());
  assert.equal(groups.reduce((n, g) => n + g.rows.length, 0), total);
  assert.ok(groups.every(g => g.rows.every(r => r.date === g.date)));
  const probe = review.transactions[0].description.split(/\s+/)[0].toLowerCase();
  const hit = transactionGroups(review, "all", probe);
  assert.ok(hit.total >= 1 && hit.total <= total);
  assert.equal(transactionGroups(review, "all", "zzzz-no-such-thing").total, 0);
});

test("long histories are cut to a page without splitting the order or losing rows", async () => {
  const { readSection } = await import("../src/lib/finance-parse");
  const { review } = readSection("review", reviewPayload());
  const { groups, total } = transactionGroups(review, "all", "");
  const page = limitGroups(groups, 3);
  assert.equal(page.reduce((n, g) => n + g.rows.length, 0), Math.min(3, total));
  assert.deepEqual(page.map(g => g.date), groups.slice(0, page.length).map(g => g.date));
  assert.equal(limitGroups(groups, 10_000).reduce((n, g) => n + g.rows.length, 0), total);
  assert.deepEqual(limitGroups(groups, 0), []);
});
