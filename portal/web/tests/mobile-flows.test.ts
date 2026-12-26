import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { bankFlows, budgetFlows, buildMobileFlowStages } from "../lib/finance/flows";
import { MobileFlow } from "../components/finance/flows/mobile-flow";
import { ResponsiveFlow } from "../components/finance/flows/sankey";
import { FinanceNavigation } from "../components/finance/shared/navigation";
import { PrivacyProvider } from "../components/finance/shared/privacy";
import { financeFixture } from "./fixtures/finance";

test("buildMobileFlowStages groups verified budget flows into four conserved stages with subcategories toggle", () => {
  const data = financeFixture();
  const period = data.history_flows!.periods["2026_matched"];
  period.categories = [
    { name: "Dining", value_cents: 25000 },
    { name: "Groceries", value_cents: 17000 },
    { name: "Rewards credits", value_cents: -2000 }
  ];
  period.purchases = [
    { date: "2026-09-15", category: "Dining", amount_cents: 25000, description: "Dinner",
      provider: "Example", account: "Card", kind: "expense", confidence: "user_confirmed" },
    { date: "2026-09-15", category: "Groceries", amount_cents: 17000, description: "Market",
      provider: "Example", account: "Card", kind: "expense", confidence: "user_confirmed" },
    { date: "2026-09-16", category: "Rewards credits", amount_cents: -2000, description: "Credit",
      provider: "Example", account: "Card", kind: "reward_credit", confidence: "user_confirmed" }
  ];
  data.review.categoryGroups = [{ name: "Food", categories: ["Dining", "Groceries"] }];

  const model = budgetFlows(period, data.review.categoryGroups)!;
  const collapsed = buildMobileFlowStages(model, false, 1);
  assert.equal(collapsed.kind, "budget");
  assert.equal(collapsed.basis, "gross pay");
  assert.deepEqual(collapsed.stages.map(stage => stage.id), ["income", "allocation", "routing", "living"]);
  assert.deepEqual(collapsed.stages.map(stage => stage.step), [1, 2, 3, 4]);

  const [income, allocation, routing, living] = collapsed.stages;
  assert.equal(income.title, "Income sources");
  assert.equal(income.total, 100000);
  assert.equal(income.items.reduce((sum, item) => sum + item.value, 0), 100000);

  const taxes = allocation.items.find(item => item.id === "taxes");
  assert.equal(taxes?.value, 15000);
  assert.equal(taxes?.children?.[0]?.label, "Federal Income Tax");
  const pretax = allocation.items.find(item => item.id === "pretax");
  assert.equal(pretax?.children?.some(child => child.id === "k401"), true);
  assert.equal(allocation.additions?.some(add => add.id === "match" && add.value === 3000), true);
  assert.equal(allocation.additions?.some(add => add.id === "erhsa" && add.value === 1000), true);

  assert.equal(routing.items.find(item => item.id === "living")?.value, 42000);
  assert.equal(routing.items.find(item => item.id === "savings")?.children?.length, 2);
  assert.equal(routing.additions?.some(add => add.id === "rewards" && add.value === 2000), true);

  assert.equal(living.total, 42000);
  assert.deepEqual(living.items[0].categories, ["Dining", "Groceries"]);
  assert.equal(living.items[0].children, undefined);

  const expanded = buildMobileFlowStages(model, true, 1);
  const food = expanded.stages[3].items[0];
  assert.deepEqual(food.children?.map(child => child.label), ["Dining", "Groceries"]);
  assert.deepEqual(food.children?.[0].categories, ["Dining"]);

  const averaged = buildMobileFlowStages(model, true, 2);
  assert.equal(averaged.basisTotal, 50000);
  assert.equal(averaged.stages[0].total, 50000);
  assert.equal(averaged.stages[3].items[0].value, 21000);
  assert.equal(averaged.stages[3].items[0].percentOfBasis, living.items[0].percentOfBasis);
  assert.equal(averaged.stages[3].items[0].share, living.items[0].share);
  assert.throws(() => buildMobileFlowStages(model, false, 0), /Invalid cash-flow period length/);
});

test("buildMobileFlowStages includes live post-paystub pay and From savings additions accurately", () => {
  const data = financeFixture();
  const base = data.history_flows!.periods["2026_matched"];
  const ytd = {
    ...base,
    totals_cents: { ...base.totals_cents, spending: 130000, card_spending: 130000 },
    categories: [{ name: "Dining", value_cents: 130000 }],
    purchases: [{ date: "2026-09-15", category: "Dining", amount_cents: 130000, description: "Big spend",
      provider: "Example", account: "Card", kind: "expense", confidence: "user_confirmed" }],
    live: {
      verified_through: "2026-09-30",
      post_cutoff_payroll_cash_cents: 25000,
      post_cutoff_other_income_cents: 0,
      post_cutoff_spending_cents: 90000,
      post_cutoff_transactions: 1
    }
  };
  const model = budgetFlows(ytd, data.review.categoryGroups)!;
  const mobile = buildMobileFlowStages(model, false, 1);
  assert.equal(mobile.basis, "captured pay");
  assert.equal(mobile.stages[0].title, "Captured income");
  assert.equal(mobile.stages[0].total, 125000);
  assert.equal(mobile.stages[0].items.some(item => item.id === "postpay" && item.value === 25000), true);
  const routing = mobile.stages.find(stage => stage.id === "routing")!;
  assert.equal(routing.additions?.some(add => add.id === "fromsav" && add.value === model.fromSavings), true);
  assert.equal(routing.total, 130000 + 2000 + 3000);
});

test("buildMobileFlowStages supports 3-column bank cash routing models", () => {
  const period = financeFixture().history_flows!.periods["2026_matched"];
  const mobile = buildMobileFlowStages(bankFlows(period), false, 2);
  assert.equal(mobile.kind, "bank");
  assert.equal(mobile.basis, "routed bank cash");
  assert.deepEqual(mobile.stages.map(stage => stage.id), ["bank-sources", "bank-uses"]);
  assert.equal(mobile.stages[0].total, 30000);
  assert.equal(mobile.stages[1].total, 30000);
  assert.deepEqual(mobile.stages[1].items.map(item => item.label), ["Uses", "Net increase"]);
});

test("MobileFlow and ResponsiveFlow respect divisor, subcategories, drill-down buttons and privacy mode", () => {
  const data = financeFixture(), period = data.history_flows!.periods["2026_matched"];
  const model = budgetFlows(period, data.review.categoryGroups)!;
  const render = (hidden: boolean, divisor: number) => renderToStaticMarkup(createElement(PrivacyProvider, {
    initial: hidden,
    children: createElement(ResponsiveFlow, { model, divisor, categories: true, onCategory: () => {} })
  }));

  const html = render(false, 1);
  assert.match(html, /class="nf-mflow"/);
  assert.match(html, /aria-label="Flow chart layout"/);
  assert.match(html, />Stages<\/button>/);
  assert.match(html, />Full Sankey<\/button>/);
  assert.match(html, /Income sources/);
  assert.match(html, /Primary allocation/);
  assert.match(html, /Net income routing/);
  assert.match(html, /Living expenses by category/);
  assert.match(html, /Federal Income Tax/);
  assert.match(html, /class="nf-mflow-cat-btn"/);
  assert.match(html, /\$1,000/);

  const averaged = render(false, 2);
  assert.match(averaged, /\$500/);

  const hidden = renderToStaticMarkup(createElement(PrivacyProvider, {
    initial: true,
    children: createElement(MobileFlow, { model, divisor: 1, categories: true, onCategory: () => {} })
  }));
  assert.doesNotMatch(hidden, /\$1,000|\$420|\$150/);
  assert.match(hidden, /\$•••/);
  assert.match(hidden, /Hidden/);
  assert.match(hidden, /42\.0%/);
});

test("mobile bottom navigation configures viewportFit cover, safe-area clearance and compact narrow-screen labels", () => {
  const layoutSource = readFileSync(new URL("../app/layout.tsx", import.meta.url), "utf8");
  assert.match(layoutSource, /viewportFit:\s*"cover"/);

  const navHtml = renderToStaticMarkup(createElement(FinanceNavigation, {
    active: "transactions", navigate: () => {}, reviewCount: 3, children: null
  }));
  assert.match(navHtml, /aria-label="Transactions"[^>]*aria-current="page"/);
  assert.match(navHtml, /class="nf-nav-label-full">Transactions<\/span>/);
  assert.match(navHtml, /class="nf-nav-label-short" aria-hidden="true">Ledger<\/span>/);
  assert.match(navHtml, /class="nf-nav-badge" aria-label="3 items to review">3<\/span>/);

  const css = readFileSync(new URL("../components/finance/finance.css", import.meta.url), "utf8");
  assert.match(css, /padding:\s*8px max\(18px, env\(safe-area-inset-right\)\) max\(16px, calc\(10px \+ env\(safe-area-inset-bottom\)\)\) max\(18px, env\(safe-area-inset-left\)\)/);
  assert.match(css, /\.nf-main\s*\{\s*padding-bottom:\s*calc\(124px \+ env\(safe-area-inset-bottom\)\)/);
});
