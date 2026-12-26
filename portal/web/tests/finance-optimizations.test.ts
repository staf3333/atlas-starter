import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, test } from "node:test";
import { financeFixture } from "./fixtures/finance";
import {
  ALL_SECTIONS_LOADED,
  CORE_SECTIONS_LOADED,
  mergeFinanceStateRefresh,
  parseFinanceSection,
  parseFinanceState,
  toCoreFinanceData,
  type FinanceState
} from "../lib/finance/state";
import {
  categoryColors,
  categoryPurchases,
  defaultMonth,
  monthlySpendingStatus,
  priorAverage,
  spendingComparison,
  spendingPace
} from "../lib/finance/spending";
import { concentrationSummary, netWorthPoints } from "../lib/finance/accounts";
import { cashRunway, travelAllowanceUsage } from "../lib/finance/planning";
import { syncFix } from "../lib/report";
import type { Database } from "../lib/db";

const originalEnv = { ...process.env };
afterEach(() => { process.env = { ...originalEnv }; });

function stubServerOnly() {
  const require = createRequire(__filename);
  const id = require.resolve("server-only");
  require.cache[id] = { id, filename: id, loaded: true, exports: {} } as never;
}

test("toCoreFinanceData trims heavy sections, plaid blobs, and prior-month transactions with zero numerical regressions", () => {
  const full = financeFixture();
  // Populate realistic snapshot cash, payroll, travel allowance, history, and bloated plaid connections.
  full.snapshot.synced_cash = {
    cents: 1500000,
    accounts: ["Example Checking"],
    excluded_manual_cents: 0,
    excluded_manual_accounts: []
  };
  full.history = Array.from({ length: 40 }, (_, i) => ({
    date: `2026-08-${String((i % 28) + 1).padStart(2, "0")}`,
    net_worth_cents: 25000 + i * 100,
    scope_signature: "synthetic"
  }));
  full.profile.travel = {
    annual_cents: 500000,
    home_cents: 200000,
    other_cents: 300000,
    funded_cash_cents: 500000,
    monthly_equivalent_cents: 41667,
    start: "2026-01-01",
    end: "2026-12-31",
    funding_source: "Checking",
    status: "Active"
  };
  full.control_center.travel = {
    spent_cents: null,
    booked_cents: 50000,
    funded_cash_cents: 500000,
    remaining_allowance_cents: null,
    uncommitted_cash_cents: 450000,
    period_status: "In progress"
  };
  full.plaid = [
    {
      id: "0123456789abcdef01234567",
      environment: "production",
      institution: "Chase",
      products: ["transactions", "investments"],
      last_success: "2026-10-01T10:00:00+00:00",
      last_attempt: "2026-10-01T10:00:00+00:00",
      error: "ITEM_LOGIN_REQUIRED",
      transaction_status: "complete",
      accounts: [{
        name: "Sapphire",
        type: "credit",
        subtype: "credit card",
        currency: "USD",
        current: 500,
        available: 9500,
        balance_as_of: "2026-10-01T10:00:00+00:00"
      }],
      holdings: Array.from({ length: 25 }, (_, i) => ({
        account: "Brokerage",
        name: `Holding ${i}`,
        quantity: 10 + i,
        value: 1000 + i * 50,
        currency: "USD",
        price_as_of: "2026-10-01"
      })),
      transaction_count: 150,
      transactions: Array.from({ length: 150 }, (_, i) => ({
        account: "Sapphire",
        date: "2026-09-15",
        name: `Merchant purchase number ${i} with long description text`,
        amount: 25.5 + i,
        currency: "USD",
        pending: false
      })),
      investment_count: 40,
      investments: Array.from({ length: 40 }, (_, i) => ({
        account: "Brokerage",
        date: "2026-09-10",
        name: `Investment trade ${i}`,
        type: "buy",
        amount: 250 + i,
        currency: "USD"
      })),
      investment_start: "2026-07-01"
    }
  ];

  // Add older historical months, recurring bank/card bills over 95 days, recent paychecks, early-year travel, and non-consumption rows.
  full.spending.monthly.unshift(
    {
      month: "2025-11",
      partial: false,
      spending_cents: 120000,
      tentative_spending_cents: 0,
      payroll_cents: 450000,
      other_income_cents: 0,
      asset_funding_cents: 0,
      debt_service_cents: 0,
      debt_principal_cents: null,
      debt_interest_cents: null,
      taxes_cents: 0,
      unknown_outflows_cents: 0,
      unknown_inflows_cents: 0,
      cash_withdrawals_cents: 0,
      bank_inflows_cents: 450000,
      bank_outflows_cents: 120000,
      bank_net_change_cents: 330000
    },
    {
      month: "2026-07",
      partial: false,
      spending_cents: 215000,
      tentative_spending_cents: 0,
      payroll_cents: 600000,
      other_income_cents: 0,
      asset_funding_cents: 0,
      debt_service_cents: 0,
      debt_principal_cents: null,
      debt_interest_cents: null,
      taxes_cents: 0,
      unknown_outflows_cents: 0,
      unknown_inflows_cents: 0,
      cash_withdrawals_cents: 0,
      bank_inflows_cents: 600000,
      bank_outflows_cents: 215000,
      bank_net_change_cents: 385000
    }
  );
  // Adjust August monthly spending_cents to include the recurring rows we add below.
  full.spending.monthly.find(m => m.month === "2026-08")!.spending_cents = 30000 + 200000 + 15000;

  full.transactions.push(
    {
      ...full.transactions[0],
      id: "old-2025-11",
      provider: "OldBank",
      account: "Legacy Card",
      date: "2025-11-15",
      amount_cents: -120000,
      category: "Travel"
    },
    {
      ...full.transactions[0],
      id: "travel-2026-03",
      provider: "Example",
      account: "Card",
      date: "2026-03-10",
      amount_cents: -85000,
      description: "AIRLINE TICKET",
      category: "Travel"
    },
    // Recurring direct-bank rent in Jul & Aug (within 95 days of view_date 2026-10-01)
    {
      ...full.transactions[0],
      id: "rent-jul",
      provider: "Example",
      account: "Checking",
      date: "2026-07-05",
      amount_cents: -200000,
      description: "APARTMENT RENT 07",
      category: "Housing"
    },
    {
      ...full.transactions[0],
      id: "rent-aug",
      provider: "Example",
      account: "Checking",
      date: "2026-08-05",
      amount_cents: -200000,
      description: "APARTMENT RENT 08",
      category: "Housing"
    },
    // Recurring card subscription in Jul & Aug
    {
      ...full.transactions[0],
      id: "gym-jul",
      provider: "Example",
      account: "Card",
      date: "2026-07-12",
      amount_cents: -15000,
      description: "GYM MEMBERSHIP",
      category: "Fitness"
    },
    {
      ...full.transactions[0],
      id: "gym-aug",
      provider: "Example",
      account: "Card",
      date: "2026-08-12",
      amount_cents: -15000,
      description: "GYM MEMBERSHIP",
      category: "Fitness"
    },
    // Recent paychecks in Aug & Sep (within 65 days of view_date 2026-10-01)
    {
      ...full.transactions[0],
      id: "pay-aug-31",
      provider: "Example",
      account: "Checking",
      date: "2026-08-31",
      amount_cents: 300000,
      description: "EMPLOYER PAYROLL",
      kind: "income",
      category: "Payroll take-home"
    },
    {
      ...full.transactions[0],
      id: "pay-sep-15",
      provider: "Example",
      account: "Checking",
      date: "2026-09-15",
      amount_cents: 310000,
      description: "EMPLOYER PAYROLL",
      kind: "income",
      category: "Payroll take-home"
    },
    // Active-month non-consumption transfer (should be omitted from core)
    {
      ...full.transactions[0],
      id: "transfer-sep",
      provider: "Example",
      account: "Checking",
      date: "2026-09-20",
      amount_cents: -50000,
      description: "CARD PAYMENT",
      kind: "transfer",
      category: "Transfers"
    }
  );
  full.review.transactions.push(
    {
      ...full.review.transactions[0],
      id: "old-2025-11",
      date: "2025-11-15",
      account: "OldBank Legacy Card",
      amount_cents: -120000,
      category: "Travel"
    },
    {
      ...full.review.transactions[0],
      id: "transfer-sep",
      date: "2026-09-20",
      account: "Example Checking",
      amount_cents: -50000,
      kind: "transfer",
      category: "Transfers"
    }
  );
  full.review.activity.receipts = ["req-saved-1"];

  const core = toCoreFinanceData(full);

  // Heavy sections, plaid arrays, history, prior-month & non-consumption transactions are trimmed.
  assert.equal(core.history_flows, null);
  assert.deepEqual(core.history, []);
  assert.ok(!core.transactions.some(t => t.id === "old-2025-11"));
  assert.ok(!core.transactions.some(t => t.id === "rent-aug"));
  assert.ok(!core.transactions.some(t => t.id === "pay-sep-15"));
  assert.ok(!core.transactions.some(t => t.id === "transfer-sep"));
  assert.ok(core.transactions.some(t => t.id === "sep-card"));
  assert.ok(!core.review.transactions.some(t => t.id === "old-2025-11"));
  assert.ok(!core.review.transactions.some(t => t.id === "transfer-sep"));
  assert.ok(core.review.transactions.some(t => t.id === "sep-card"));

  // Plaid keeps connection metadata & accounts while stripping heavy holdings/transactions/investments.
  assert.equal(core.plaid.length, 1);
  assert.equal(core.plaid[0].id, full.plaid[0].id);
  assert.equal(core.plaid[0].institution, "Chase");
  assert.equal(core.plaid[0].error, "ITEM_LOGIN_REQUIRED");
  assert.equal(core.plaid[0].transaction_count, 150);
  assert.equal(core.plaid[0].investment_count, 40);
  assert.deepEqual(core.plaid[0].accounts, full.plaid[0].accounts);
  assert.deepEqual(core.plaid[0].holdings, []);
  assert.deepEqual(core.plaid[0].transactions, []);
  assert.deepEqual(core.plaid[0].investments, []);
  assert.deepEqual(syncFix(1, core.plaid), syncFix(1, full.plaid));
  assert.ok(JSON.stringify(core.plaid).length < JSON.stringify(full.plaid).length * 0.1);
  assert.ok(JSON.stringify(core.transactions).length < JSON.stringify(full.transactions).length * 0.25);

  // Receipts, categories, groups, and core_window stay intact.
  assert.deepEqual(core.review.activity.receipts, ["req-saved-1"]);
  assert.deepEqual(core.review.categoryGroups, full.review.categoryGroups);
  assert.ok(core.transaction_accounts?.includes("OldBank / Legacy Card"));
  assert.equal(core.core_window?.active_month, "2026-09");
  assert.equal(core.core_window?.transactions_since, "2026-09-01");

  // Spending metrics match full data to the penny.
  const active = defaultMonth(full);
  assert.equal(defaultMonth(core), active);
  assert.deepEqual(spendingComparison(core, active, "all"), spendingComparison(full, active, "all"));
  assert.equal(priorAverage(core, active, "all"), priorAverage(full, active, "all"));
  assert.deepEqual(spendingPace(core, active, "all"), spendingPace(full, active, "all"));
  assert.deepEqual(monthlySpendingStatus(core, "2025-11", "all"), monthlySpendingStatus(full, "2025-11", "all"));
  assert.deepEqual(monthlySpendingStatus(core, "2026-08", "all"), monthlySpendingStatus(full, "2026-08", "all"));
  assert.deepEqual([...categoryColors(core)], [...categoryColors(full)]);
  assert.deepEqual(categoryPurchases(core, active, "all", null), categoryPurchases(full, active, "all", null));

  // Plan metrics (cashRunway & travelAllowanceUsage) match full data to the penny despite trimming transactions.
  const fullRunway = cashRunway(full);
  const coreRunway = cashRunway(core);
  assert.ok(fullRunway && coreRunway);
  assert.equal(coreRunway.monthlyBankRecurringCents, 200000);
  assert.equal(coreRunway.monthlyCardRecurringCents, 15000);
  assert.equal(coreRunway.netCheckCents, 310000);
  assert.equal(coreRunway.latestPayDate, "2026-09-15");
  assert.deepEqual(coreRunway, fullRunway);

  const fullTravel = travelAllowanceUsage(full);
  const coreTravel = travelAllowanceUsage(core);
  assert.ok(fullTravel && coreTravel);
  assert.equal(coreTravel.spentCents, 85000);
  assert.deepEqual(coreTravel, fullTravel);

  // Accounts metrics match full data exactly.
  assert.deepEqual(netWorthPoints(core, "net-worth", 0), netWorthPoints(full, "net-worth", 0));
  assert.deepEqual(netWorthPoints(core, "cash", 0), netWorthPoints(full, "cash", 0));
  assert.deepEqual(concentrationSummary(core.snapshot), concentrationSummary(full.snapshot));
});

test("mergeFinanceStateRefresh preserves loaded lazy sections for same version and invalidates on version change", () => {
  const full = financeFixture();
  full.plaid = [{
    id: "0123456789abcdef01234567",
    environment: "production",
    institution: "Chase",
    products: ["transactions"],
    last_success: "2026-10-01T10:00:00+00:00",
    last_attempt: "2026-10-01T10:00:00+00:00",
    error: null,
    transaction_status: "complete",
    accounts: [],
    holdings: [],
    transaction_count: 1,
    transactions: [{ account: "Card", date: "2026-09-15", name: "Coffee", amount: 5.5, currency: "USD", pending: false }],
    investment_count: 0,
    investments: [],
    investment_start: null
  }];
  const core = toCoreFinanceData(full);
  const baseState = (data: FinanceState["data"], version: string, sections: FinanceState["sections"]): FinanceState => ({
    data,
    version,
    sections,
    metadata: {
      generated_at: full.generated_at,
      oldest_fetch: full.generated_at,
      failed_connections: 0,
      connection_count: 1,
      manual_accounts: 0
    },
    syncing: false,
    linking: false,
    link: null,
    jobStatusError: null
  });

  // Client started with core and then lazy-loaded flows, review, and plaid.
  const hydratedData = { ...core, history_flows: full.history_flows, review: full.review, plaid: full.plaid };
  const hydratedCurrent = baseState(
    hydratedData,
    "v1",
    { flows: true, transactions: false, review: true, plaid: true }
  );
  const polledSameVersion = baseState(core, "v1", CORE_SECTIONS_LOADED);

  const sameResult = mergeFinanceStateRefresh(hydratedCurrent, polledSameVersion, {
    flows: true,
    transactions: false,
    review: true,
    plaid: true
  });
  assert.equal(sameResult.versionChanged, false);
  assert.deepEqual(sameResult.loaded, { flows: true, transactions: false, review: true, plaid: true });
  assert.equal(sameResult.state.data, hydratedData);
  assert.deepEqual(sameResult.state.data?.history_flows, full.history_flows);
  assert.deepEqual(sameResult.state.data?.review, full.review);
  assert.deepEqual(sameResult.state.data?.plaid, full.plaid);

  // After a sync produces v2, loaded sections reset to core so tabs reload fresh data.
  const polledNewVersion = baseState(core, "v2", CORE_SECTIONS_LOADED);
  const changedResult = mergeFinanceStateRefresh(hydratedCurrent, polledNewVersion, {
    flows: true,
    transactions: false,
    review: true,
    plaid: true
  });
  assert.equal(changedResult.versionChanged, true);
  assert.deepEqual(changedResult.loaded, CORE_SECTIONS_LOADED);
  assert.equal(changedResult.state.data?.history_flows, null);
  assert.equal(changedResult.state.data?.review.transactions.length, core.review.transactions.length);
  assert.deepEqual(changedResult.state.data?.plaid[0].transactions, []);
  assert.deepEqual(ALL_SECTIONS_LOADED, { flows: true, transactions: true, review: true, plaid: true });
});

test("/finance/data serves core by default, supports section=flows|transactions|review|plaid|full, and enforces auth", async () => {
  stubServerOnly();
  const directory = await mkdtemp(path.join(tmpdir(), "atlas-split-data-"));
  process.env.ATLAS_MODE = "local";
  process.env.ATLAS_PUBLICATION_DIR = directory;
  delete process.env.DATABASE_URL;

  try {
    const full = financeFixture();
    full.plaid = [{
      id: "0123456789abcdef01234567",
      environment: "production",
      institution: "Chase",
      products: ["transactions"],
      last_success: "2026-10-01T10:00:00+00:00",
      last_attempt: "2026-10-01T10:00:00+00:00",
      error: null,
      transaction_status: "complete",
      accounts: [],
      holdings: [],
      transaction_count: 1,
      transactions: [{ account: "Card", date: "2026-09-15", name: "Coffee", amount: 5.5, currency: "USD", pending: false }],
      investment_count: 0,
      investments: [],
      investment_start: null
    }];
    const report = {
      version: 2,
      generated_at: full.generated_at,
      oldest_fetch: full.generated_at,
      failed_connections: 0,
      connection_count: 1,
      manual_accounts: 0,
      data: full
    };
    await writeFile(path.join(directory, "finance.json"), JSON.stringify(report));
    const { GET } = await import("../app/finance/data/route");

    // Unauthorized request stays rejected.
    const denied = await GET(new Request("http://example.com/finance/data", { headers: { host: "example.com" } }));
    assert.equal(denied.status, 403);

    // Default (core) omits history_flows and plaid details, marking lazy sections unloaded.
    const coreRes = await GET(new Request("http://localhost/finance/data", { headers: { host: "localhost" } }));
    assert.equal(coreRes.status, 200);
    const coreState = parseFinanceState(await coreRes.json());
    assert.equal(coreState.data?.history_flows, null);
    assert.deepEqual(coreState.data?.plaid[0].transactions, []);
    assert.deepEqual(coreState.sections, CORE_SECTIONS_LOADED);
    assert.ok(coreState.version);

    // Section endpoints return matching version and parsed section payloads.
    const flowsRes = await GET(new Request("http://localhost/finance/data?section=flows", { headers: { host: "localhost" } }));
    assert.equal(flowsRes.status, 200);
    const flows = parseFinanceSection("flows", await flowsRes.json());
    assert.equal(flows.version, coreState.version);
    assert.deepEqual(flows.history_flows, full.history_flows);

    const txRes = await GET(new Request("http://localhost/finance/data?section=transactions", { headers: { host: "localhost" } }));
    assert.equal(txRes.status, 200);
    const tx = parseFinanceSection("transactions", await txRes.json());
    assert.equal(tx.version, coreState.version);
    assert.equal(tx.transactions.length, full.transactions.length);

    const reviewRes = await GET(new Request("http://localhost/finance/data?section=review", { headers: { host: "localhost" } }));
    assert.equal(reviewRes.status, 200);
    const rev = parseFinanceSection("review", await reviewRes.json());
    assert.equal(rev.version, coreState.version);
    assert.equal(rev.review.transactions.length, full.review.transactions.length);

    const plaidRes = await GET(new Request("http://localhost/finance/data?section=plaid", { headers: { host: "localhost" } }));
    assert.equal(plaidRes.status, 200);
    const plaid = parseFinanceSection("plaid", await plaidRes.json());
    assert.equal(plaid.version, coreState.version);
    assert.deepEqual(plaid.plaid, full.plaid);

    // Full mode remains available.
    const fullRes = await GET(new Request("http://localhost/finance/data?section=full", { headers: { host: "localhost" } }));
    assert.equal(fullRes.status, 200);
    const fullState = parseFinanceState(await fullRes.json());
    assert.deepEqual(fullState.sections, ALL_SECTIONS_LOADED);
    assert.deepEqual(fullState.data?.history_flows, full.history_flows);
    assert.deepEqual(fullState.data?.plaid, full.plaid);

    // Invalid section returns 400.
    const badRes = await GET(new Request("http://localhost/finance/data?section=unknown", { headers: { host: "localhost" } }));
    assert.equal(badRes.status, 400);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("readFinanceState fast SSR path skips worker /status and link queries while /finance/data includes live job status", async () => {
  stubServerOnly();
  const shared = globalThis as typeof globalThis & { atlasPostgres?: unknown };
  const previousPg = shared.atlasPostgres;

  let statusCalls = 0;
  const workerServer = createServer((req, res) => {
    if (req.url === "/status") {
      statusCalls += 1;
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ running: true, links: ["link-run-1"] }));
      return;
    }
    res.writeHead(404);
    res.end();
  });
  await new Promise<void>(resolve => workerServer.listen(0, "127.0.0.1", () => resolve()));
  const address = workerServer.address();
  assert.ok(address && typeof address === "object");

  const full = financeFixture();
  const reportText = JSON.stringify({
    version: 2,
    generated_at: full.generated_at,
    oldest_fetch: full.generated_at,
    failed_connections: 0,
    connection_count: 1,
    manual_accounts: 0,
    data: full
  });
  const linkText = JSON.stringify({
    status: "syncing",
    kind: "reconnect",
    institution: "Chase",
    started_at: "2026-10-01T11:55:00Z",
    updated_at: "2026-10-01T11:59:00Z",
    url: null
  });
  const dbQueries: { sql: string; name: string }[] = [];
  const fakeDb: Database = {
    query: async (text: string, values: unknown[] = []) => {
      const name = String(values[0] ?? "");
      dbQueries.push({ sql: text, name });
      if (name === "finance") {
        return {
          rows: [text.includes("payload::text") ? { version: "v-ssr-test-1", payload: reportText } : { version: "v-ssr-test-1" }]
        };
      }
      if (name === "link") {
        return {
          rows: [text.includes("payload::text") ? { version: "v-link-1", payload: linkText } : { version: "v-link-1" }]
        };
      }
      return { rows: [] };
    },
    transaction: async work => work(fakeDb)
  };

  const tenant = "00000000-0000-0000-0000-000000000001";
  const owner = "00000000-0000-0000-0000-000000000002";
  const fakeUrl = "postgres://localhost:5432/atlas-ssr-fast-path-test";
  process.env.ATLAS_MODE = "azure";
  process.env.ATLAS_TENANT_ID = tenant;
  process.env.ATLAS_OWNER_OBJECT_ID = owner;
  process.env.ATLAS_AUTH_PROXY = "container-apps-easy-auth";
  process.env.AZURE_CLIENT_ID = owner;
  process.env.ATLAS_STORAGE_URL = "https://syntheticatlas.blob.core.windows.net/";
  process.env.DATABASE_URL = fakeUrl;
  process.env.ATLAS_WORKER_URL = `http://127.0.0.1:${address.port}`;
  process.env.ATLAS_WORKER_TOKEN = "ssr-test-token";
  shared.atlasPostgres = { url: fakeUrl, pool: { end: async () => {} }, ready: Promise.resolve(fakeDb) };

  try {
    const { readFinanceState } = await import("../lib/finance/read-state");

    // SSR fast path: skips worker /status AND link query completely.
    const ssrFirst = await readFinanceState("core", { includeJobStatus: false });
    assert.equal(statusCalls, 0);
    assert.equal(ssrFirst.syncing, null);
    assert.equal(ssrFirst.linking, false);
    assert.equal(ssrFirst.link, null);
    assert.equal(ssrFirst.jobStatusError, null);
    assert.equal(ssrFirst.version, "v-ssr-test-1");
    assert.deepEqual(ssrFirst.sections, CORE_SECTIONS_LOADED);
    assert.ok(!dbQueries.some(q => q.name === "link"));

    // Second SSR read with unchanged Neon version hits in-memory cache: only 1 cheap version check, no payload download, same core object.
    dbQueries.length = 0;
    const ssrSecond = await readFinanceState("core", { includeJobStatus: false });
    assert.equal(statusCalls, 0);
    assert.equal(dbQueries.length, 1);
    assert.equal(dbQueries[0].name, "finance");
    assert.ok(!dbQueries[0].sql.includes("payload::text"));
    assert.equal(ssrSecond.data, ssrFirst.data);

    // /finance/data path (default includeJobStatus: true) still calls worker /status and returns live syncing/linking/link.
    dbQueries.length = 0;
    const { GET } = await import("../app/finance/data/route");
    const principal = Buffer.from(JSON.stringify({
      auth_typ: "aad",
      claims: [{ typ: "tid", val: tenant }, { typ: "oid", val: owner }]
    })).toString("base64");
    const liveRes = await GET(new Request("https://atlas.example/finance/data", {
      headers: { host: "atlas.example", "x-ms-client-principal": principal }
    }));
    assert.equal(liveRes.status, 200);
    const liveState = parseFinanceState(await liveRes.json());
    assert.equal(statusCalls, 1);
    assert.equal(liveState.syncing, true);
    assert.equal(liveState.linking, true);
    assert.equal(liveState.link?.status, "syncing");
    assert.equal(liveState.link?.institution, "Chase");
    assert.equal(liveState.jobStatusError, null);
  } finally {
    shared.atlasPostgres = previousPg;
    await new Promise<void>(resolve => workerServer.close(() => resolve()));
  }
});

test("/finance/webhook validates headers/size, relays exact raw body to worker, and never exposes user data", async () => {
  stubServerOnly();
  const { POST } = await import("../app/finance/webhook/route");

  const received: { auth: string | undefined; sig: string | undefined; body: string }[] = [];
  let workerStatus = 200;
  let workerBody: Record<string, unknown> = { ok: true, internal_leak_must_not_pass: "secret" };

  const server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", chunk => chunks.push(chunk));
    req.on("end", () => {
      received.push({
        auth: req.headers.authorization,
        sig: req.headers["plaid-verification"] as string | undefined,
        body: Buffer.concat(chunks).toString("utf8")
      });
      res.writeHead(workerStatus, { "Content-Type": "application/json" });
      res.end(JSON.stringify(workerBody));
    });
  });
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", () => resolve()));
  const address = server.address();
  assert.ok(address && typeof address === "object");

  try {
    process.env.ATLAS_WORKER_URL = `http://127.0.0.1:${address.port}`;
    process.env.ATLAS_WORKER_TOKEN = "relay-secret-token";

    // Missing Plaid-Verification -> 401 without calling worker.
    const noSig = await POST(new Request("https://atlas.example/finance/webhook", {
      method: "POST",
      body: '{"webhook_type":"TRANSACTIONS"}'
    }));
    assert.equal(noSig.status, 401);
    assert.equal(received.length, 0);

    // Empty body -> 400.
    const empty = await POST(new Request("https://atlas.example/finance/webhook", {
      method: "POST",
      headers: { "Plaid-Verification": "jwt.sig.here" },
      body: ""
    }));
    assert.equal(empty.status, 400);
    assert.equal(received.length, 0);

    // Oversized body (> 64 KB) -> 413 without calling worker.
    const big = await POST(new Request("https://atlas.example/finance/webhook", {
      method: "POST",
      headers: { "Plaid-Verification": "jwt.sig.here" },
      body: "x".repeat(65 * 1024)
    }));
    assert.equal(big.status, 413);
    assert.equal(received.length, 0);

    // Valid request -> forwards exact raw bytes + Plaid-Verification + Bearer token, strips extra worker fields.
    const rawPayload = '{"webhook_type":"TRANSACTIONS","webhook_code":"SYNC_UPDATES_AVAILABLE","item_id":"id-1"}';
    const okRes = await POST(new Request("https://atlas.example/finance/webhook", {
      method: "POST",
      headers: { "Plaid-Verification": "eyJ.payload.sig", "Content-Type": "application/json" },
      body: rawPayload
    }));
    assert.equal(okRes.status, 200);
    assert.deepEqual(await okRes.json(), { ok: true });
    assert.equal(received.length, 1);
    assert.equal(received[0].auth, "Bearer relay-secret-token");
    assert.equal(received[0].sig, "eyJ.payload.sig");
    assert.equal(received[0].body, rawPayload);

    // Ignored webhook -> returns minimal { ok: true, ignored: true }.
    workerBody = { ok: true, ignored: true };
    const ignoredRes = await POST(new Request("https://atlas.example/finance/webhook", {
      method: "POST",
      headers: { "Plaid-Verification": "eyJ.payload.sig" },
      body: '{"webhook_type":"ASSETS","webhook_code":"PRODUCT_READY"}'
    }));
    assert.equal(ignoredRes.status, 200);
    assert.deepEqual(await ignoredRes.json(), { ok: true, ignored: true });

    // Worker 401 -> relay returns 401; worker 500 -> relay returns 503.
    workerStatus = 401;
    workerBody = { error: "bad sig" };
    const unauth = await POST(new Request("https://atlas.example/finance/webhook", {
      method: "POST",
      headers: { "Plaid-Verification": "bad.jwt" },
      body: rawPayload
    }));
    assert.equal(unauth.status, 401);

    workerStatus = 500;
    const errRes = await POST(new Request("https://atlas.example/finance/webhook", {
      method: "POST",
      headers: { "Plaid-Verification": "eyJ.jwt" },
      body: rawPayload
    }));
    assert.equal(errRes.status, 503);

    // Unconfigured worker -> 503.
    delete process.env.ATLAS_WORKER_URL;
    const unconf = await POST(new Request("https://atlas.example/finance/webhook", {
      method: "POST",
      headers: { "Plaid-Verification": "eyJ.jwt" },
      body: rawPayload
    }));
    assert.equal(unconf.status, 503);
  } finally {
    await new Promise<void>(resolve => server.close(() => resolve()));
  }
});
