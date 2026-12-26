import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { DataTable } from "../components/finance/shared/ui";
import { Money, PrivacyProvider } from "../components/finance/shared/privacy";
import { BarChart, LineChart } from "../components/finance/shared/charts";
import { DetailsDialog, DetailTabs } from "../components/finance/shared/details-dialog";
import { FinanceNavigation } from "../components/finance/shared/navigation";
import { HideValuesToggle } from "../components/hide-values-toggle";
import { SyncButton } from "../components/sync-button";
import { DataStatus } from "../components/finance/shared/data-status";
import { FinanceHomeCard } from "../components/finance/finance-home-card";
import type { ReportMetadata } from "../lib/report";
import { AccountDirectory } from "../components/finance/accounts/account-directory";
import { AccountsView } from "../components/finance/accounts/accounts-view";
import { PlanView } from "../components/finance/plan/plan-view";
import { SpendingView } from "../components/finance/spending/spending-view";
import { ReviewView } from "../components/finance/review/review-view";
import { TransactionActivity } from "../components/finance/transactions/transaction-activity";
import { TransactionList } from "../components/finance/transactions/transaction-list";
import { FlowsView } from "../components/finance/flows/flows-view";
import { Sankey } from "../components/finance/flows/sankey";
import { budgetFlows } from "../lib/finance/flows";
import {
  buildQuickTriageFormData,
  nextTriageTargetId,
  resolveQuickPickOptions
} from "../lib/finance/quick-triage";
import { changesFromForm } from "../lib/review";
import { parseSpendingCap, spendingPace } from "../lib/finance/spending";
import { parsePrivacyFlag, shouldTogglePrivacyKey } from "../lib/hide-values";
import { financeFixture } from "./fixtures/finance";

test("financial table labels and values share numeric-column alignment", () => {
  const html = renderToStaticMarkup(createElement(DataTable, {
    headers: ["Account", "Value", "Records"],
    rows: [["Example", createElement(Money, { value: 120000 }), 3],
      ["Unknown account", createElement(Money, { value: null }), 0]]
  }));
  assert.match(html, /<th scope="col">Account<\/th>/);
  assert.match(html, /<th scope="col" class="nf-numeric">Value<\/th>/);
  assert.match(html, /<th scope="col" class="nf-numeric">Records<\/th>/);
  assert.match(html, /<td class="nf-numeric"><span>\$1,200\.00<\/span><\/td>/);
  assert.match(html, /<td class="nf-numeric"><span>Unknown<\/span><\/td>/);
});

test("explicit financial columns align even when every value is unknown", () => {
  const html = renderToStaticMarkup(createElement(DataTable, {
    headers: ["Description", "Amount"], rows: [["Example", "Not recorded"]], numericColumns: [1]
  }));
  assert.match(html, /<th scope="col" class="nf-numeric">Amount<\/th>/);
  assert.match(html, /<td class="nf-numeric">Not recorded<\/td>/);
});

test("repeated column labels do not confuse alignment", () => {
  const html = renderToStaticMarkup(createElement(DataTable, {
    headers: ["Label", "Value", "Label", "Value"], rows: [["Source", 100, "Use", 100]]
  }));
  assert.equal((html.match(/<th scope="col" class="nf-numeric">Value<\/th>/g) ?? []).length, 2);
});

test("monthly chart exposes one target and combined tooltip for each pair of bars", () => {
  const html = renderToStaticMarkup(createElement(BarChart, {
    label: "Monthly spending", labels: ["June", "July"], selected: 0, onSelect: () => {},
    series: [{ label: "Posted spending", color: "#58a6ff", values: [10000, 12000] },
      { label: "Identified net pay", color: "#3ecf8e", sensitive: true, values: [20000, null] }]
  }));
  assert.equal((html.match(/role="button"/g) ?? []).length, 2);
  assert.equal((html.match(/class="nf-month-bar"/g) ?? []).length, 3);
  assert.match(html, /<title>June: Posted spending \$100\.00; Identified net pay \$200\.00<\/title>/);
  assert.match(html, /<title>July: Posted spending \$120\.00; Identified net pay Not identified<\/title>/);
  assert.doesNotMatch(html, /<rect[^>]*role="button"/);
});

test("spending bars support per-month status colors and text equivalents without changing net-pay colors", () => {
  const html = renderToStaticMarkup(createElement(BarChart, {
    label: "Monthly spending", labels: ["June", "July"], notes: ["Within net pay", "Above net pay"],
    series: [{ label: "Posted spending", color: "var(--chart-9)", values: [10000, 22000],
      pointColors: ["var(--positive)", "var(--negative)"] },
    { label: "Identified net pay", color: "var(--chart-2)", values: [20000, 20000] }]
  }));
  assert.equal((html.match(/fill="var\(--positive\)"/g) ?? []).length, 1);
  assert.equal((html.match(/fill="var\(--negative\)"/g) ?? []).length, 1);
  assert.equal((html.match(/fill="var\(--chart-2\)"/g) ?? []).length, 2);
  assert.match(html, /; Within net pay<\/title>/);
  assert.match(html, /; Above net pay<\/title>/);
});

test("rich details remain behind an explicitly opened, labelled non-submitting dialog", () => {
  const html = renderToStaticMarkup(createElement(DetailsDialog, {
    title: "Spending details", open: false, close: () => {},
    children: createElement("p", null, "Preserved reference data")
  }));
  assert.match(html, /<dialog[^>]*aria-labelledby=/);
  assert.doesNotMatch(html, /<dialog[^>]* open(?:[=>\s])/);
  assert.match(html, /Preserved reference data/);
  assert.match(html, /type="button"[^>]*aria-label="Close spending details"/);
  assert.doesNotMatch(html, /type="submit"/);
});

test("detail navigation exposes explicit sections and selected state", () => {
  const html = renderToStaticMarkup(createElement(DetailTabs, {
    label: "Spending detail sections", tabs: [{ value: "chart", label: "Chart & averages" }, { value: "cash", label: "Cash flow" }],
    selected: "cash", onChange: () => {}
  }));
  assert.match(html, /role="group" aria-label="Spending detail sections"/);
  assert.match(html, /aria-pressed="true">Cash flow/);
});

test("inline spending lists allow page scroll chaining while details dialogs contain it", () => {
  const css = readFileSync(new URL("../components/finance/finance.css", import.meta.url), "utf8");
  for (const selector of [".nf-spending-categories .nf-chart-key", ".nf-category-drill .transaction-ledger"]) {
    const rule = css.split(`\n${selector} {`)[1]?.split("}")[0];
    assert.ok(rule, `Missing scrollable rule for ${selector}`);
    assert.match(rule, /overflow-y:\s*auto/);
    assert.match(rule, /overscroll-behavior:\s*auto/);
  }
  const modal = css.split(".nf-details-body {")[1]?.split("}")[0];
  assert.ok(modal);
  assert.match(modal, /overscroll-behavior:\s*contain/);
  const drillDayHeader = css.split(".nf-root .nf-category-drill .txm-day > h2 {")[1]?.split("}")[0];
  assert.ok(drillDayHeader);
  assert.match(drillDayHeader, /position:\s*static/);
});

test("both cash-flow charts provide mobile stage views, horizontal Sankey diagrams, and optional text breakdowns", () => {
  const html = renderToStaticMarkup(createElement(FlowsView, { data: financeFixture() }));
  assert.equal((html.match(/class="nf-mflow"/g) ?? []).length, 2);
  assert.equal((html.match(/class="nf-sankey"/g) ?? []).length, 2);
  assert.equal((html.match(/aria-label="Flow chart layout"/g) ?? []).length, 2);
  assert.equal((html.match(/aria-label="Cash-flow diagram; scroll sideways for more" tabindex="0"/g) ?? []).length, 2);
  assert.equal((html.match(/<details class="nf-disclosure"><summary>Text breakdown<\/summary>/g) ?? []).length, 2);
  const css = readFileSync(new URL("../components/finance/finance.css", import.meta.url), "utf8");
  assert.match(css, /@media \(max-width: 680px\)[\s\S]*?\.nf-flow-stages-panel\s*\{\s*display:\s*block/);
  assert.match(css, /\.nf-sankey-wrap\s*\{[^}]*overflow-x:\s*auto/);
  assert.match(css, /\.nf-sankey\s*\{\s*width:\s*auto/);
});

test("Sankey canvases retain full-size mobile labels, category actions, scale and privacy", () => {
  const data = financeFixture(), period = data.history_flows!.periods["2026_matched"];
  const model = budgetFlows(period, data.review.categoryGroups);
  assert.ok(model);
  const render = (hidden: boolean, divisor: number) => renderToStaticMarkup(createElement(PrivacyProvider, {
    initial: hidden, children: createElement(Sankey, { model, divisor, categories: true, onCategory: () => {} })
  }));
  const html = render(false, 1);
  assert.match(html, /width="1320" height="[\d.]+" viewBox="0 0 1320 [\d.]+"/);
  assert.match(html, /Swipe sideways to explore the chart/);
  assert.match(html, /role="button"/);
  assert.match(html, /\$1,000\.00/);
  assert.match(render(false, 2), /\$500\.00/);
  const hidden = render(true, 1);
  assert.doesNotMatch(hidden, /\$1,000\.00|\$500\.00/);
  assert.match(hidden, /Hidden/);
});

test("FlowsView defaults to live YTD period when available and labels partial months honestly", () => {
  const data = financeFixture();
  const base = data.history_flows!.periods["2026_matched"];
  const priorFull = {
    ...base, year: 2025, end: "2025-12-31",
    months: [
      { month: "2025-01", spending: 10000, partial: false, payroll_cash: 20000, asset_receipts: 0, debt_service: 0 },
      { month: "2025-02", spending: 12000, partial: false, payroll_cash: 20000, asset_receipts: 0, debt_service: 0 }
    ],
    purchases: [
      { date: "2025-01-10", category: "Dining", amount_cents: 10000, description: "Jan",
        provider: "Example", account: "Card", kind: "expense", confidence: "user_confirmed" },
      { date: "2025-02-10", category: "Dining", amount_cents: 12000, description: "Feb",
        provider: "Example", account: "Card", kind: "expense", confidence: "user_confirmed" }
    ],
    categories: [{ name: "Dining", value_cents: 22000 }],
    totals_cents: { ...base.totals_cents, spending: 22000, payroll_cash: 40000 }
  };
  const ytd = {
    ...base, year: 2026, end: "2026-11-15",
    months: [
      { month: "2026-01", spending: 30000, partial: false, payroll_cash: undefined, asset_receipts: undefined, debt_service: undefined },
      { month: "2026-02", spending: 10000, partial: true, payroll_cash: undefined, asset_receipts: undefined, debt_service: undefined }
    ],
    live: {
      verified_through: "2026-09-30", post_cutoff_payroll_cash_cents: 25000,
      post_cutoff_other_income_cents: 0, post_cutoff_spending_cents: 10000, post_cutoff_transactions: 2
    }
  };
  data.history_flows = { as_of: "2026-09-30", periods: { "2026_ytd": ytd, "2026_matched": base, "2025_full": priorFull }, coverage: [] };
  const html = renderToStaticMarkup(createElement(FlowsView, { data }));
  assert.match(html, /Live YTD/);
  assert.match(html, /Post-paystub net pay \(Plaid\)/);
  assert.match(html, /Verified gross pay/);
  assert.match(html, /YTD monthly spending/);
  assert.match(html, /partial through Nov 15, 2026/);
  assert.match(html, /YTD bank cash routing/);

  // Across a Jan 1 rollover, default to the latest live period that still has payroll_investments rather than hiding the Sankey.
  const nextYear = {
    ...ytd, year: 2027, end: "2027-01-05", payroll_investments: null,
    months: [{ month: "2027-01", spending: 10000, partial: true, payroll_cash: undefined, asset_receipts: undefined, debt_service: undefined }],
    totals_cents: { ...ytd.totals_cents, spending: 10000 },
    categories: [{ name: "Dining", value_cents: 10000 }],
    purchases: [{ date: "2027-01-03", category: "Dining", amount_cents: 10000, description: "Jan",
      provider: "Example", account: "Card", kind: "expense", confidence: "user_confirmed" }],
    live: { verified_through: null, post_cutoff_payroll_cash_cents: 0, post_cutoff_other_income_cents: 0,
      post_cutoff_spending_cents: 10000, post_cutoff_transactions: 1 }
  };
  data.history_flows = { as_of: "2026-09-30", periods: { "2027_ytd": nextYear, "2026_ytd": ytd, "2026_matched": base, "2025_full": priorFull }, coverage: [] };
  const rolloverHtml = renderToStaticMarkup(createElement(FlowsView, { data }));
  assert.match(rolloverHtml, /Verified gross pay/);
  assert.match(rolloverHtml, /2026 YTD/);
  assert.doesNotMatch(rolloverHtml, /Verified payroll totals are unavailable/);
});

test("finance has one header with primary navigation and a separate labelled Settings utility", () => {
  const html = renderToStaticMarkup(createElement(FinanceNavigation, {
    active: "transactions", navigate: () => {}, children: null
  }));
  assert.equal((html.match(/<header/g) ?? []).length, 1);
  assert.equal((html.match(/<nav/g) ?? []).length, 1);
  const primary = html.match(/<nav\b[^>]*>[\s\S]*?<\/nav>/)?.[0];
  assert.ok(primary);
  assert.match(primary, /aria-label="Finance sections"/);
  assert.match(primary, /aria-current="page" href="\/finance#transactions"/);
  assert.doesNotMatch(primary, /Settings|nf-mobile-parent/);
  assert.match(primary, /href="\/finance#flows"/);
  assert.doesNotMatch(primary, /nf-desktop-link/);
  const home = html.match(/<a\b[^>]*class="nf-home-link"[^>]*>/)?.[0];
  assert.ok(home);
  assert.match(home, /href="\/"/);
  assert.match(home, /aria-label="Back to Atlas home"/);
  assert.match(html, /href="\/finance#settings"[^>]*aria-label="Settings"/);
  const css = readFileSync(new URL("../components/finance/finance.css", import.meta.url), "utf8");
  assert.doesNotMatch(css, /nf-desktop-link/);
  assert.match(css, /grid-template-columns:\s*repeat\(6,\s*minmax\(0,\s*1fr\)\)/);
  assert.match(css, /background:\s*var\(--surface\);\s*border-top:\s*1px solid var\(--border-strong\)/);
  const headerRule = css.split("\n.nf-header {")[1]?.split("}")[0];
  assert.ok(headerRule);
  assert.doesNotMatch(headerRule, /backdrop-filter/, "Header backdrop-filter breaks mobile position:fixed bottom tab bar");
});

test("Settings stays selected for Connections without highlighting another primary destination", () => {
  for (const active of ["settings", "connections"] as const) {
    const html = renderToStaticMarkup(createElement(FinanceNavigation, { active, navigate: () => {}, children: null }));
    assert.equal((html.match(/aria-current="page"/g) ?? []).length, 1);
    assert.match(html, /aria-label="Settings"[^>]*aria-current="page"/);
  }
});

test("Review navigation tab renders a count pill only when items need review", () => {
  const empty = renderToStaticMarkup(createElement(FinanceNavigation, { active: "spending", navigate: () => {}, reviewCount: 0, children: null }));
  assert.doesNotMatch(empty, /nf-nav-badge/);
  const populated = renderToStaticMarkup(createElement(FinanceNavigation, { active: "spending", navigate: () => {}, reviewCount: 7, children: null }));
  assert.match(populated, /class="nf-nav-badge" aria-label="7 items to review">7<\/span>/);
});

test("AccountsView displays partial concentration breakdown with excluded-account note and PlanView renders live runway, travel and RSU estimates", () => {
  const data = financeFixture();
  data.snapshot.assets = [
    { provider: "SoFi", account: "Checking", value_cents: 500000, note: "Plaid", bucket: "Bank / payment-app cash", kind: undefined },
    { provider: "Capital One", account: "Savings", value_cents: 1, note: "Manual", bucket: "Bank / payment-app cash", kind: undefined }
  ];
  data.live.coverage = [
    { provider: "SoFi", account: "Checking", basis: "Plaid", fetched: "2026-10-01T12:00:00Z", stale: false, note: "Live" },
    { provider: "Fidelity", account: "Brokerage", basis: "Plaid", fetched: "2026-10-01T12:00:00Z", stale: false, note: "Live" }
  ];
  data.snapshot.holdings = [
    { account: "Fidelity", symbol: "ACME", value_cents: 800000, quantity: "20", basis_cents: null, asset_type: "stock" },
    { account: "Fidelity", symbol: "FXAIX", value_cents: 200000, quantity: "10", basis_cents: null, asset_type: "fund" },
    { account: "SoFi Invest", symbol: "Unreported / unreconciled holdings", value_cents: 100000, quantity: "Unknown", basis_cents: null, asset_type: "unknown" }
  ];
  data.profile.net_check_cents = 300000;
  data.profile.travel = {
    annual_cents: 300000, home_cents: 100000, other_cents: 200000, funded_cash_cents: 150000,
    monthly_equivalent_cents: 25000, start: "2026-10-01", end: "2027-09-30",
    funding_source: "Savings", status: "Approved"
  };
  data.control_center.view_date = "2026-10-15";
  data.control_center.travel.period_status = "Active allowance";
  data.control_center.stock_events = [{
    date: "2026-11-15", kind: "rsu_vest", label: "ACME RSU vest", value_cents: null, shares: "10",
    observed: "2026-09-30", note: "Scheduled", status: "planned", state: "Scheduled; not cash"
  }];
  data.stock = {
    as_of: "2026-09-30", symbol: "ACME", awards: [],
    schedule: [{ grant: "G1", date: "2026-11-15", shares: "10" }],
    transactions: [{ grant: "G1", date: "2026-08-15", gross_shares: "10", withheld_shares: "3",
      net_shares: "7", price_cents: 40000, gross_cents: 400000, withholding_cents: 120000,
      net_delivery_value_cents: 280000 }],
    reference_price_cents: 40000, reference_price_date: "2026-09-30", reference_price_basis: "Ref"
  };
  const accountsHtml = renderToStaticMarkup(createElement(AccountsView, { data, navigate: () => {} }));
  assert.match(accountsHtml, /Reconciled direct-stock concentration \(Fidelity\): 80\.0%/);
  assert.match(accountsHtml, /excludes SoFi Invest/);
  assert.match(accountsHtml, /Synced bank cash/);
  const planHtml = renderToStaticMarkup(createElement(PlanView, { data, local: true, onSaved: () => {}, active: true }));
  assert.match(planHtml, /Est\. 30-day cash position/);
  assert.match(planHtml, /Live estimate/);
  assert.match(planHtml, /Scheduled · not cash/);
  assert.match(planHtml, /Captured spend/);
  assert.match(planHtml, /Live posted spend/);
  assert.match(planHtml, /milestone, not a forecast/);
  assert.match(planHtml, /~7 net/);
  assert.match(planHtml, /Dated references—not proof of unpaid bills or available stock cash/);
  assert.match(planHtml, /Estimates are not verified spendable cash/);
});

test("compact privacy and sync controls retain their accessible state and non-compact variants", () => {
  const privacy = renderToStaticMarkup(createElement(HideValuesToggle, { initial: true, iconOnly: true }));
  assert.match(privacy, /role="switch" aria-label="Hide values"/);
  assert.match(privacy, /aria-checked="true"/);
  assert.match(privacy, /<svg[^>]*aria-hidden="true"/);
  assert.doesNotMatch(privacy, /privacy-label/);
  assert.match(renderToStaticMarkup(createElement(HideValuesToggle, { initial: false })), /class="privacy-label">Hide values/);
  const sync = renderToStaticMarkup(createElement(SyncButton, { running: true, disabled: false, iconOnly: true }));
  const form = sync.match(/<form\b[^>]*>/)?.[0];
  assert.ok(form);
  assert.match(form, /method="post"/);
  assert.match(form, /action="\/finance\/sync"/);
  assert.match(sync, /disabled=""/);
  assert.match(sync, /aria-label="Syncing…"/);
  assert.match(sync, /aria-busy="true"/);
  assert.match(renderToStaticMarkup(createElement(SyncButton, { running: false, disabled: false })), />Sync now<\/button>/);
});

const oldMetadata: ReportMetadata = {
  generated_at: "2020-01-01T12:00:00Z", oldest_fetch: "2020-01-01T11:00:00Z",
  failed_connections: 0, connection_count: 1, manual_accounts: 0
};
function dataStatus(metadata: ReportMetadata | null, error = "", jobError?: string) {
  return renderToStaticMarkup(createElement(DataStatus, {
    metadata, error, jobError, local: true, retry: async () => {}, onSources: () => {}
  }));
}

test("compact age status retains dates and explanations in explicitly requested details", () => {
  const html = dataStatus(oldMetadata);
  assert.match(html, /aria-label="Older data: open data status"/);
  assert.match(html, /aria-haspopup="dialog"/);
  assert.match(html, /Jan 1, 2020 · 12:00 PM UTC/);
  assert.match(html, /Jan 1, 2020 · 11:00 AM UTC/);
  assert.match(html, /over two hours old/);
  assert.match(html, /over 24 hours old/);
  assert.match(html, /Refreshing reloads the saved dashboard/);
  assert.doesNotMatch(html, /<dialog[^>]* open(?:[=>\s])/);
});

test("healthy data adds no badge, but refresh failures retain an explicit alert and retry", () => {
  const date = new Date().toISOString(), current = { ...oldMetadata, generated_at: date, oldest_fetch: date };
  assert.equal(dataStatus(current), "");
  const html = dataStatus(current, "Unlock Atlas to refresh financial data.");
  assert.match(html, /aria-label="Refresh failed: open data status"/);
  assert.match(html, /role="alert">Refresh failed: Unlock Atlas/);
  assert.match(html, /Last loaded data remains on screen/);
  assert.match(html, />Refresh dashboard<\/button>/);
  assert.match(html, />View source status<\/button>/);
});

test("unknown and unpublished data never imply fresh values; sync and publication failures remain available", () => {
  assert.match(dataStatus({ ...oldMetadata, oldest_fetch: null }), /aria-label="Age unknown: open data status"/);
  assert.match(dataStatus(null), /Missing balances are not zero/);
  assert.match(dataStatus(oldMetadata, "", "Cannot read sync status"), /role="alert">Check data: Cannot read sync status/);
  const failed = dataStatus({ ...oldMetadata, failed_connections: 2, job_error: "Publication failed" });
  assert.match(failed, /2 connections failed to sync/);
  assert.match(failed, /role="alert">Publication failed/);
});

test("a failing connection gets a direct link on Home and in the status dialog without nested anchors", () => {
  const data = financeFixture();
  const connection = { environment: "production", institution: "Discover", products: ["transactions"],
    last_success: null, last_attempt: null, error: "ITEM_LOGIN_REQUIRED", transaction_status: "", accounts: [], holdings: [],
    transaction_count: 0, transactions: [], investment_count: 0, investments: [], investment_start: null };
  data.plaid = [connection];
  const metadata = { ...oldMetadata, failed_connections: 1 };
  const home = renderToStaticMarkup(createElement(FinanceHomeCard, { report: { version: 2, data, ...metadata } }));
  const status = renderToStaticMarkup(createElement(DataStatus, { metadata, error: "", local: true,
    connections: data.plaid, retry: async () => {}, onSources: () => {} }));
  for (const html of [home, status]) {
    assert.match(html, /<a [^>]*href="\/finance#connections"[^>]*>Reconnect Discover →<\/a>/);
  }
  assert.match(home, /<a [^>]*href="\/finance"[^>]*>Open Finance →<\/a>/);
  assert.doesNotMatch(home, /<a\b[^>]*>(?:(?!<\/a>)[\s\S])*<a\b/);

  const healthy = renderToStaticMarkup(createElement(FinanceHomeCard, { report: { version: 2, data: financeFixture(), ...oldMetadata } }));
  assert.doesNotMatch(healthy, /#connections/);
});

function accountFixture() {
  const data = financeFixture();
  data.snapshot.assets = [
    { provider: "Example", account: "Everyday checking", value_cents: 123456, note: "Synthetic", bucket: "Cash", kind: undefined },
    { provider: "Example", account: "Unvalued account", value_cents: null, note: "Synthetic", kind: "Other", bucket: undefined }
  ];
  data.snapshot.liabilities = [
    { provider: "Example", account: "Example card", value_cents: -50001, note: "Synthetic", bucket: "Cards", kind: undefined }
  ];
  data.snapshot.unvalued_rows = [data.snapshot.assets[1]];
  data.live.coverage = [{ provider: "Example", account: "Everyday checking", basis: "Bank import",
    fetched: "2026-09-01", stale: true, note: "Synthetic source coverage" }];
  return data;
}

test("account directory preserves assets, liabilities, signs, unknown balances and source coverage", () => {
  const html = renderToStaticMarkup(createElement(AccountDirectory, { data: accountFixture(), navigate: () => {} }));
  assert.match(html, /Your accounts/);
  assert.match(html, /3 accounts/);
  assert.equal((html.match(/class="nf-account-row"/g) ?? []).length, 3);
  assert.equal((html.match(/class="nf-account-list"/g) ?? []).length, 3);
  assert.match(html, /<h3>Cash<\/h3>/);
  assert.match(html, /<h3>Cards<\/h3>/);
  assert.match(html, /\$1,234\.56/);
  assert.match(html, /-\$500\.01/);
  assert.match(html, /Balance unknown/);
  assert.match(html, /Older source/);
  assert.match(html, /title="Example · Bank import"/);
  assert.match(html, /Synthetic source coverage/);
  assert.match(html, /Some account valuations are missing; totals are provisional/);
  assert.match(html, /nf-account-avatar" aria-hidden="true"/);
});

test("directory privacy masks amounts but retains account identity, uncertainty and actions", () => {
  const html = renderToStaticMarkup(createElement(PrivacyProvider, { initial: true,
    children: createElement(AccountDirectory, { data: accountFixture(), navigate: () => {} }) }));
  assert.doesNotMatch(html, /\$1,234\.56|\$500\.01/);
  assert.equal((html.match(/\$•••/g) ?? []).length, 2);
  assert.match(html, /Everyday checking/);
  assert.match(html, /Unvalued account/);
  assert.match(html, />Unknown<\/span>/);
  assert.equal((html.match(/class="nf-account-row"/g) ?? []).length, 3);
});

test("an empty account snapshot is explicit rather than implying zero balances", () => {
  const html = renderToStaticMarkup(createElement(AccountDirectory, { data: financeFixture(), navigate: () => {} }));
  assert.match(html, /No account rows in this snapshot/);
  assert.match(html, /Balance coverage/);
  assert.doesNotMatch(html, /class="nf-account-row"/);
});

test("chart dates and observation tooltips use readable calendar dates without changing the series", () => {
  const points = [{ date: "2026-09-01", value: 10000 }, { date: "2026-10-05", value: 20000 }];
  const before = JSON.stringify(points);
  const html = renderToStaticMarkup(createElement(LineChart, {
    label: "Synthetic account history", points, markers: [{ date: "2026-09-01", value: 10000 }]
  }));
  assert.match(html, />Sep 1, 2026<\/text>/);
  assert.match(html, />Oct 5, 2026<\/text>/);
  assert.match(html, /Manual observation Sep 1, 2026:/);
  assert.equal(JSON.stringify(points), before);
});

test("global Privacy Lock P shortcut helper respects input focus and modifier keys", () => {
  assert.equal(parsePrivacyFlag("1"), true);
  assert.equal(parsePrivacyFlag("0"), false);
  assert.equal(parsePrivacyFlag("invalid"), null);

  assert.equal(shouldTogglePrivacyKey({ key: "p" }), true);
  assert.equal(shouldTogglePrivacyKey({ key: "P" }), true);
  assert.equal(shouldTogglePrivacyKey({ key: "p", metaKey: true }), false);
  assert.equal(shouldTogglePrivacyKey({ key: "p", ctrlKey: true }), false);
  assert.equal(shouldTogglePrivacyKey({ key: "p", repeat: true }), false);
  assert.equal(shouldTogglePrivacyKey({ key: "x" }), false);
  assert.equal(shouldTogglePrivacyKey({ key: "p", target: { tagName: "INPUT" } as unknown as EventTarget }), false);
  assert.equal(shouldTogglePrivacyKey({ key: "p", target: { tagName: "TEXTAREA" } as unknown as EventTarget }), false);
  assert.equal(shouldTogglePrivacyKey({ key: "p", target: { tagName: "SELECT" } as unknown as EventTarget }), false);
  assert.equal(shouldTogglePrivacyKey({ key: "p", target: { tagName: "DIV", isContentEditable: true } as unknown as EventTarget }), false);
  assert.equal(shouldTogglePrivacyKey({ key: "p", target: { tagName: "BUTTON" } as unknown as EventTarget }), true);
});

test("global Privacy Lock masks Finance spending, transactions, and SVG bar/line chart axes", () => {
  const data = financeFixture();
  const spendingHtml = renderToStaticMarkup(createElement(PrivacyProvider, {
    initial: true,
    children: createElement(SpendingView, {
      data, navigate: () => {}, active: true, local: true, onPublication: () => {}, onStatus: () => {}
    })
  }));
  assert.doesNotMatch(spendingHtml, /\$120|\$100|\$500/);
  assert.match(spendingHtml, /\$•••/);
  assert.match(spendingHtml, />•••<\/text>/);

  const txHtml = renderToStaticMarkup(createElement(PrivacyProvider, {
    initial: true,
    children: createElement(TransactionActivity, {
      initial: data.review, local: true, toolbar: false,
      children: createElement(TransactionList, { rows: data.review.transactions, local: true })
    })
  }));
  assert.doesNotMatch(txHtml, /\$120\.00|\$100\.00|\$500\.00/);
  assert.match(txHtml, /Hidden amount/);
  assert.match(txHtml, /\$•••/);

  const barHtml = renderToStaticMarkup(createElement(PrivacyProvider, {
    initial: true,
    children: createElement(BarChart, {
      label: "YTD spending", labels: ["Jan", "Feb"],
      series: [{ label: "2025", color: "var(--chart-1)", values: [250000, 310000] }]
    })
  }));
  assert.doesNotMatch(barHtml, /\$2,500|\$3,100|\$2\.5K|\$3\.1K/);
  assert.match(barHtml, />•••<\/text>/);
  assert.match(barHtml, /2025 \$•••/);

  const lineHtml = renderToStaticMarkup(createElement(PrivacyProvider, {
    initial: true,
    children: createElement(LineChart, {
      label: "Net worth",
      points: [{ date: "2026-01-01", value: 13800000 }, { date: "2026-12-01", value: 19954700 }],
      goal: 100000000
    })
  }));
  assert.doesNotMatch(lineHtml, /\$138K|\$200K|\$1M/);
  assert.match(lineHtml, />•••<\/text>/);
  assert.match(lineHtml, />MILESTONE<\/text>/);
});

test("spendingPace calculates partial-month calendar pace, target precedence, and safe daily burn", () => {
  assert.equal(parseSpendingCap("460000"), 460000);
  assert.equal(parseSpendingCap("0"), null);
  assert.equal(parseSpendingCap("-100"), null);
  assert.equal(parseSpendingCap("abc"), null);

  const data = financeFixture();
  const baseMonth = data.spending.monthly[0];
  const baseTx = data.transactions[0];
  data.spending.as_of = "2026-10-15";
  data.spending.monthly = [
    { ...baseMonth, month: "2026-09", spending_cents: 400000, payroll_cents: 700000, partial: false },
    { ...baseMonth, month: "2026-10", spending_cents: 220000, payroll_cents: 700000, partial: true }
  ];
  data.transactions = [
    { ...baseTx, id: "t-sep", date: "2026-09-10", provider: "Example", account: "Card", amount_cents: -400000,
      kind: "expense", category: "Dining", description: "Sep", status: "posted", duplicate_of: null },
    { ...baseTx, id: "t-oct", date: "2026-10-12", provider: "Example", account: "Card", amount_cents: -220000,
      kind: "expense", category: "Dining", description: "Oct", status: "posted", duplicate_of: null }
  ];
  const baseReviewTx = data.review.transactions[0];
  data.review.transactions = [
    { ...baseReviewTx, id: "t-sep", date: "2026-09-10", account: "Example Card", amount_cents: -400000, category: "Dining", description: "Sep" },
    { ...baseReviewTx, id: "t-oct", date: "2026-10-12", account: "Example Card", amount_cents: -220000, category: "Dining", description: "Oct" }
  ];

  // Defaults to prior closed-month average ($4,000) when no custom cap is set
  const avgPace = spendingPace(data, "2026-10", "all", null);
  assert.ok(avgPace);
  assert.equal(avgPace.targetSource, "average");
  assert.equal(avgPace.targetCents, 400000);
  assert.equal(avgPace.postedCents, 220000);
  assert.equal(avgPace.elapsedDays, 15);
  assert.equal(avgPace.daysInMonth, 31);
  assert.equal(avgPace.daysRemaining, 16);
  assert.equal(avgPace.remainingCents, 180000);
  assert.equal(avgPace.safeDailyBurnCents, Math.floor(180000 / 16));
  assert.equal(avgPace.tone, "ahead"); // 55.0% spent vs 48.4% elapsed (+6.6% > 5%)

  // Custom local cap overrides prior average and marks over-target honestly
  const customPace = spendingPace(data, "2026-10", "all", 200000);
  assert.ok(customPace);
  assert.equal(customPace.targetSource, "custom");
  assert.equal(customPace.tone, "over");
  assert.equal(customPace.remainingCents, -20000);

  // Falls back to identified net pay when no prior closed month exists
  const payFallback = spendingPace(data, "2026-09", "all", null);
  assert.ok(payFallback);
  assert.equal(payFallback.targetSource, "pay");
  assert.equal(payFallback.targetCents, 700000);
  assert.equal(payFallback.tone, "on_track");

  // Renders MTD pace bar on SpendingView
  const html = renderToStaticMarkup(createElement(SpendingView, {
    data, navigate: () => {}, active: true, local: true, onPublication: () => {}, onStatus: () => {}
  }));
  assert.match(html, /aria-label="Month-to-date spending pace"/);
  assert.match(html, /MTD pace · Prior monthly avg/);
  assert.match(html, /nf-pace-marker/);
});

test("PlanView displays 401(k)-reset paycheck breakdown and quarterly ESPP rows, and masks all under Privacy Lock", () => {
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
  data.transactions.push(
    { id: "pay-dec11", provider: "SoFi", account: "Checking", date: "2026-12-11", amount_cents: 323000,
      description: "EXAMPLE CORP PAYROLL", kind: "income", category: "Payroll take-home", status: "posted",
      confidence: "provider", review_reason: "", duplicate_of: null, matched_to: null, principal_cents: null, interest_cents: null }
  );

  const openHtml = renderToStaticMarkup(createElement(PlanView, { data, local: true, onSaved: () => {}, active: true }));
  assert.match(openHtml, /1 Dec \+ 1 Jan check · 401\(k\) reset/);
  assert.match(openHtml, /1 Dec \+ 3 Jan\/Feb checks · 401\(k\) reset/);
  assert.match(openHtml, /\$5,455/);
  assert.match(openHtml, /\$9,905/);
  assert.match(openHtml, /ACME ESPP purchase/);
  assert.match(openHtml, /Dec 31, 2026/);
  assert.match(openHtml, /\$5,650/);
  assert.match(openHtml, /\$5,085/);
  assert.match(openHtml, /~12\.8 shares/);
  assert.match(openHtml, /not cash until sold/);

  const lockedHtml = renderToStaticMarkup(createElement(PrivacyProvider, {
    initial: true,
    children: createElement(PlanView, { data, local: true, onSaved: () => {}, active: true })
  }));
  assert.doesNotMatch(lockedHtml, /\$5,455|\$9,905|\$5,650|\$5,085|\$3,230|\$2,225|12\.8 shares/);
  assert.match(lockedHtml, /\$•••/);
  assert.match(lockedHtml, /••• shares/);
  assert.match(lockedHtml, /ACME ESPP purchase/);
  assert.match(lockedHtml, /1 Dec \+ 1 Jan check · 401\(k\) reset/);
});

test("Finance Review renders 1-click quick-pick category chips, valid FormData payloads, auto-advance targets, and Privacy Lock", () => {
  const data = financeFixture();
  data.review.categories = [
    "Dining",
    "Groceries",
    "Transport",
    "Shopping",
    "Personal",
    "Housing",
    "Travel",
    "Entertainment",
    "Services",
    "Other income",
    "Internal transfer"
  ];
  data.review.categoryGroups = [
    { name: "Food", categories: ["Dining", "Groceries"] },
    { name: "Other", categories: ["Services", "Transport", "Shopping", "Personal", "Housing", "Travel", "Entertainment"] },
    { name: "Income", categories: ["Other income"] }
  ];
  const uncatOut = {
    ...data.review.transactions[0],
    id: "uncat-out",
    description: "BLUE BOTTLE COFFEE",
    amount_cents: -675,
    kind: "unknown_outflow",
    category: "Unclassified",
    editable: true,
    pending: false,
    edited: null
  };
  const uncatIn = {
    ...data.review.transactions[0],
    id: "uncat-in",
    description: "VENMO PAYMENT",
    amount_cents: 4500,
    kind: "unknown_inflow",
    category: "Possible reimbursements",
    editable: true,
    pending: false,
    edited: null
  };
  data.review.transactions = [uncatOut, uncatIn, ...data.review.transactions];

  // Outgoing quick picks resolve canonical aliases (Services -> Professional services label, stored as catalog value)
  const outOptions = resolveQuickPickOptions(uncatOut, data.review);
  assert.equal(outOptions.length, 9);
  assert.equal(outOptions[0]!.label, "Dining");
  assert.equal(outOptions[0]!.type, "spending");
  const prof = outOptions.find(o => o.label === "Professional services");
  assert.ok(prof);
  assert.equal(prof.category, "Services");

  // Built FormData validates cleanly through changesFromForm for outgoing and incoming rows
  const rowMap = new Map(data.review.transactions.map(r => [r.id, r]));
  const outChanges = changesFromForm(buildQuickTriageFormData(uncatOut, outOptions[0]!), rowMap);
  assert.deepEqual(outChanges, [{ id: "uncat-out", scope: "one", type: "spending", category: "Dining" }]);

  const inOptions = resolveQuickPickOptions(uncatIn, data.review);
  assert.equal(inOptions[0]!.type, "income");
  assert.equal(inOptions[1]!.type, "transfer");
  const inChanges = changesFromForm(buildQuickTriageFormData(uncatIn, inOptions[0]!), rowMap);
  assert.deepEqual(inChanges, [{ id: "uncat-in", scope: "one", type: "income", category: "Other income" }]);

  // Auto-advance selects the next uncategorized item and wraps cleanly on the final item
  assert.equal(nextTriageTargetId([uncatOut, uncatIn], "uncat-out"), "uncat-in");
  assert.equal(nextTriageTargetId([uncatOut, uncatIn], "uncat-in"), "uncat-out");
  assert.equal(nextTriageTargetId([uncatOut], "uncat-out"), null);

  // SSR of ReviewView shows quick-pick chips + More… and respects Privacy Lock
  const openHtml = renderToStaticMarkup(createElement(ReviewView, { data, navigate: () => {} }));
  assert.match(openHtml, /BLUE BOTTLE COFFEE/);
  assert.match(openHtml, /class="nf-triage-chip"[^>]*>Dining<\/button>/);
  assert.match(openHtml, /class="nf-triage-chip"[^>]*>Groceries<\/button>/);
  assert.match(openHtml, /class="nf-triage-chip nf-triage-chip-more"[^>]*>More…<\/button>/);
  assert.match(openHtml, /Bulk edit in Transactions/);
  assert.match(openHtml, /\$6\.75/);

  const lockedHtml = renderToStaticMarkup(createElement(PrivacyProvider, {
    initial: true,
    children: createElement(ReviewView, { data, navigate: () => {} })
  }));
  assert.doesNotMatch(lockedHtml, /\$6\.75|\$45\.00/);
  assert.match(lockedHtml, /\$•••/);

  // Caught-up Review omits the triage queue cleanly
  const clean = financeFixture();
  const cleanHtml = renderToStaticMarkup(createElement(ReviewView, { data: clean, navigate: () => {} }));
  assert.doesNotMatch(cleanHtml, /nf-triage-wrap/);
  assert.match(cleanHtml, /You’re caught up\./);
});
