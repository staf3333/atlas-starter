import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test, { type TestContext } from "node:test";
import { ManagedIdentityCredential } from "@azure/identity";
import { NextRequest } from "next/server";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ConnectionsView } from "../components/finance/settings/connections-view";
import { parseFinanceData } from "../lib/finance/data";
import type { LinkStatus } from "../lib/link";
import { financeFixture } from "./fixtures/finance";

// `server-only` throws outside React Server Components; the route itself is plain Node.
const load = createRequire(import.meta.url);
const guard = load.resolve("server-only");
load.cache[guard] = { id: guard, filename: guard, loaded: true, exports: {} } as unknown as NodeJS.Module;

const id = "0123456789abcdef01234567", site = "https://atlas.example";
const tenant = "00000000-0000-0000-0000-000000000001", owner = "00000000-0000-0000-0000-000000000002";
const environment = {
  ATLAS_MODE: "azure", ATLAS_TENANT_ID: tenant, ATLAS_OWNER_OBJECT_ID: owner,
  ATLAS_AUTH_PROXY: "container-apps-easy-auth", AZURE_CLIENT_ID: owner,
  ATLAS_LINK_JOB_ID: `/subscriptions/${tenant}/resourceGroups/rg/providers/Microsoft.App/jobs/worker`
};
const principal = Buffer.from(JSON.stringify({ auth_typ: "aad",
  claims: [{ typ: "tid", val: tenant }, { typ: "oid", val: owner }] })).toString("base64");

function post(path: string, fields: Record<string, string>, headers: Record<string, string> = {}) {
  return new NextRequest(`${site}/finance/connections/${path}`, {
    method: "POST", body: new URLSearchParams(fields),
    headers: { host: "atlas.example", origin: site, "x-ms-client-principal": principal, ...headers }
  });
}

/** Fakes Azure's job API; `running` holds the args of executions in progress. */
function azure(t: TestContext, running: string[][] = [], env: Record<string, string> = {}) {
  const previous = { ...process.env };
  Object.assign(process.env, environment, env);
  t.after(() => { process.env = previous; });
  t.mock.method(console, "warn", () => {});
  t.mock.method(ManagedIdentityCredential.prototype, "getToken", async () => ({ token: "synthetic", expiresOnTimestamp: 0 }));
  const started: string[][] = [], stopped: string[] = [];
  t.mock.method(globalThis, "fetch", async (input: string, options: RequestInit = {}) => {
    const url = String(input);
    if (url.includes("/executions?")) return Response.json({ value: running.map((args, index) =>
      ({ name: `run-${index}`, properties: { status: "Running", template: { containers: [{ args }] } } })) });
    if (url.includes("/stop/")) { stopped.push(url.split("/stop/")[1].split("?")[0]); return new Response(null, { status: 202 }); }
    if (url.includes("/start?")) { started.push(JSON.parse(String(options.body)).containers[0].args); return Response.json({}); }
    return Response.json({ properties: { template: { containers: [{ name: "w", image: "img" }] } } });
  });
  return { started, stopped };
}

test("reconnect starts one worker for the chosen connection and returns to Connections", async t => {
  const { started } = azure(t, [["classify", "x"]]);
  const { POST } = await import("../app/finance/connections/reconnect/route");
  const response = await POST(post("reconnect", { connection_id: id }));
  assert.equal(response.status, 303);
  assert.match(response.headers.get("location")!, /^https:\/\/atlas\.example\/finance\?tab=connections&go=\d+$/);
  assert.deepEqual(started, [["reconnect", id, `${site}/finance?tab=connections`]]);
});

test("reconnect rejects strangers, cross-site posts, malformed ids, and overlapping sessions", async t => {
  const { POST } = await import("../app/finance/connections/reconnect/route");
  await t.test("before a session is running", async t => {
    const { started } = azure(t);
    assert.equal((await POST(post("reconnect", { connection_id: id }, { "x-ms-client-principal": "" }))).status, 403);
    assert.equal((await POST(post("reconnect", { connection_id: id }, { origin: "https://evil.example" }))).status, 403);
    for (const bad of ["", id.slice(1), id.toUpperCase(), `${id}\n`, `../${id.slice(3)}`]) {
      const response = await POST(post("reconnect", { connection_id: bad }));
      assert.equal(response.headers.get("location"), `${site}/finance?tab=connections&error=connection`);
    }
    assert.deepEqual(started, []);
  });
  for (const args of [["link", "transactions"], ["reconnect", id]]) {
    await t.test(`while ${args[0]} is running`, async t => {
      const { started } = azure(t, [args]);
      const response = await POST(post("reconnect", { connection_id: id }));
      assert.equal(response.headers.get("location"), `${site}/finance?tab=connections&error=busy`);
      assert.deepEqual(started, []);
    });
  }
  await t.test("in local mode", async t => {
    const { started } = azure(t, [], { ATLAS_MODE: "local" });
    const local = post("reconnect", { connection_id: id }, { host: "localhost:3000", origin: "http://localhost:3000" });
    assert.equal((await POST(local)).headers.get("location"), "http://localhost:3000/finance?tab=connections&error=unavailable");
    assert.deepEqual(started, []);
  });
});

test("cancel stops a reconnect and returns to the view that asked", async t => {
  const { stopped } = azure(t, [["reconnect", id]]);
  const { POST } = await import("../app/finance/connections/cancel/route");
  const response = await POST(post("cancel", { view: "connections" }));
  assert.equal(response.headers.get("location"), `${site}/finance?tab=connections&cancelled=1`);
  assert.deepEqual(stopped, ["run-0"]);
  assert.equal((await POST(post("cancel", {}))).headers.get("location"), `${site}/finance/connections?cancelled=1`);
});

const connection = { environment: "production", institution: "Discover", products: ["transactions"],
  last_success: null, last_attempt: null, error: "ITEM_LOGIN_REQUIRED" as string | null, transaction_status: "", accounts: [],
  holdings: [], transaction_count: 0, transactions: [], investment_count: 0, investments: [], investment_start: null };

test("connection ids decode when published and stay optional for older publications", () => {
  const decode = (row: object) => parseFinanceData({ ...financeFixture(), plaid: [row] }).plaid[0].id;
  assert.equal(decode({ ...connection, id }), id);
  assert.equal(decode(connection), undefined);
  assert.throws(() => decode({ ...connection, id: 7 }));
});

function view(row: object, options: { local?: boolean; linking?: boolean; link?: LinkStatus | null; go?: string } = {}) {
  const data = financeFixture();
  data.plaid = [{ ...connection, id, ...row }];
  return renderToStaticMarkup(createElement(ConnectionsView, { data, local: options.local ?? false,
    state: { link: options.link ?? null, linking: options.linking ?? false, syncing: false },
    params: { go: options.go }, active: true, navigate: () => {}, onSync: () => {}, pendingSync: false }));
}

test("only a failing hosted connection offers Reconnect", () => {
  const html = view({});
  assert.match(html, /action="\/finance\/connections\/reconnect"/);
  assert.match(html, new RegExp(`name="connection_id" value="${id}"`));
  assert.match(html, />Reconnect Discover<\/button>/);
  assert.doesNotMatch(html, /disconnect it with the finance tool/);
  for (const other of [view({ error: null }), view({ id: undefined }), view({}, { local: true })]) {
    assert.doesNotMatch(other, /connections\/reconnect/);
  }
  assert.match(view({}, { linking: true }), /disabled=""[^>]*>Connection in progress/);
});

test("Connections shows each reconnect stage without exposing a stale attempt", () => {
  const now = Date.now(), go = String(Math.floor(now / 1000) - 5);
  const link = (status: LinkStatus["status"], ageMs = 0): LinkStatus => ({ status, kind: "reconnect", institution: "Discover",
    started_at: new Date(now - ageMs).toISOString(), updated_at: new Date(now - ageMs).toISOString(),
    url: status === "ready" ? "https://secure.plaid.com/hl/x" : null });
  const cancel = /connections\/cancel/;
  const opening = view({}, { linking: true, go, link: link("failed", 600000) });
  assert.match(opening, /Opening Plaid…/);
  assert.doesNotMatch(opening, /did not complete/);
  const ready = view({}, { linking: true, go, link: link("ready") });
  assert.match(ready, /Waiting for Plaid sign-in…/);
  assert.match(ready, cancel);
  const syncing = view({}, { linking: true, link: link("syncing") });
  assert.match(syncing, /Syncing Discover…/);
  assert.doesNotMatch(syncing, cancel);
  assert.match(view({ error: null }, { link: link("done") }), /Reconnected and synced/);
  assert.doesNotMatch(view({ error: null }, { link: link("done", 7200000) }), /Reconnected and synced/);
});
