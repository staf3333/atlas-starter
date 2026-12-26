import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test, { type TestContext } from "node:test";
import { ManagedIdentityCredential } from "@azure/identity";

const load = createRequire(import.meta.url);
const guard = load.resolve("server-only");
load.cache[guard] = { id: guard, filename: guard, loaded: true, exports: {} } as unknown as NodeJS.Module;

const tenant = "00000000-0000-0000-0000-000000000001";
const owner = "00000000-0000-0000-0000-000000000002";
const baseEnv = {
  ATLAS_MODE: "azure",
  ATLAS_TENANT_ID: tenant,
  ATLAS_OWNER_OBJECT_ID: owner,
  ATLAS_AUTH_PROXY: "container-apps-easy-auth",
  AZURE_CLIENT_ID: owner,
  ATLAS_LINK_JOB_ID: `/subscriptions/${tenant}/resourceGroups/rg/providers/Microsoft.App/jobs/atlas-finance-sync`
};

function withEnv(t: TestContext, overrides: Record<string, string | undefined>) {
  const previous = { ...process.env };
  Object.assign(process.env, baseEnv);
  for (const [key, value] of Object.entries(overrides)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  t.after(() => { process.env = previous; });
}

test("validateWorkerUrl accepts https and loopback http, rejects insecure remote or malformed URLs", async () => {
  const { validateWorkerUrl } = await import("../lib/jobs");
  assert.equal(
    validateWorkerUrl("https://atlas-finance-worker.internal.env.westus2.azurecontainerapps.io/"),
    "https://atlas-finance-worker.internal.env.westus2.azurecontainerapps.io"
  );
  assert.equal(validateWorkerUrl("http://127.0.0.1:8081/"), "http://127.0.0.1:8081");
  assert.equal(validateWorkerUrl("http://localhost:8081"), "http://localhost:8081");
  assert.equal(validateWorkerUrl("http://[::1]:8081"), "http://[::1]:8081");

  for (const bad of [
    "",
    "not-a-url",
    "http://atlas-finance-worker.internal.example.com",
    "https://user:pass@atlas-finance-worker.internal.example.com",
    "https://atlas-finance-worker.internal.example.com?foo=bar",
    "https://atlas-finance-worker.internal.example.com#frag",
    "ftp://127.0.0.1:8081"
  ]) {
    assert.throws(() => validateWorkerUrl(bad), /Invalid ATLAS_WORKER_URL/);
  }
});

test("warm worker mode dispatches /run, /status, and /cancel-links with Bearer auth without calling ARM", async t => {
  withEnv(t, {
    ATLAS_WORKER_URL: "https://atlas-finance-worker.internal.example.azurecontainerapps.io/",
    ATLAS_WORKER_TOKEN: "test-bearer-token"
  });
  const armCalls: string[] = [];
  t.mock.method(ManagedIdentityCredential.prototype, "getToken", async () => {
    armCalls.push("getToken");
    return { token: "should-not-be-used", expiresOnTimestamp: 0 };
  });

  const requests: { url: string; method: string; auth: string | null; body: unknown }[] = [];
  t.mock.method(globalThis, "fetch", async (input: string, options: RequestInit = {}) => {
    const url = String(input);
    const headers = new Headers(options.headers);
    requests.push({
      url,
      method: options.method ?? "GET",
      auth: headers.get("authorization"),
      body: options.body ? JSON.parse(String(options.body)) : null
    });
    if (url.endsWith("/run")) return Response.json({ accepted: true, id: "task-1" }, { status: 202 });
    if (url.endsWith("/status")) return Response.json({ running: true, links: ["link-1"] });
    if (url.endsWith("/cancel-links")) return Response.json({ cancelled: 1 });
    throw new Error(`Unexpected URL: ${url}`);
  });

  const jobs = await import("../lib/jobs");
  const defaultResult = await jobs.startWorker();
  const asyncClassifyResult = await jobs.startWorker(["classify", "payload", "req-1"]);
  const status = await jobs.financeJobs();
  const running = await jobs.workerRunning();
  const links = await jobs.runningLinks();
  const cancelled = await jobs.cancelLinks();

  assert.equal(defaultResult, "queued");
  assert.equal(asyncClassifyResult, "queued");
  assert.equal(armCalls.length, 0);
  assert.deepEqual(status, { available: true, running: true, links: ["link-1"] });
  assert.equal(running, true);
  assert.deepEqual(links, ["link-1"]);
  assert.equal(cancelled, 1);

  assert.equal(requests[0].url, "https://atlas-finance-worker.internal.example.azurecontainerapps.io/run");
  assert.equal(requests[0].method, "POST");
  assert.equal(requests[0].auth, "Bearer test-bearer-token");
  assert.deepEqual(requests[0].body, { args: [] });

  assert.equal(requests[1].url, "https://atlas-finance-worker.internal.example.azurecontainerapps.io/run");
  assert.deepEqual(requests[1].body, { args: ["classify", "payload", "req-1"] });

  assert.equal(requests[5].url, "https://atlas-finance-worker.internal.example.azurecontainerapps.io/cancel-links");
  assert.equal(requests[5].method, "POST");
});

test("warm worker mode fails closed if ATLAS_WORKER_URL is set without ATLAS_WORKER_TOKEN", async t => {
  withEnv(t, {
    ATLAS_WORKER_URL: "http://127.0.0.1:8081",
    ATLAS_WORKER_TOKEN: undefined
  });
  const jobs = await import("../lib/jobs");
  await assert.rejects(() => jobs.startWorker([]), /ATLAS_WORKER_TOKEN is not configured/);
});

test("when ATLAS_WORKER_URL is unset, startWorker falls back to Azure Container Apps Job API", async t => {
  withEnv(t, {
    ATLAS_WORKER_URL: undefined,
    ATLAS_WORKER_TOKEN: undefined
  });
  t.mock.method(ManagedIdentityCredential.prototype, "getToken", async () => ({
    token: "arm-token",
    expiresOnTimestamp: 0
  }));

  const armUrls: string[] = [];
  let startedBody: { containers: { args?: string[] }[] } | null = null;
  t.mock.method(globalThis, "fetch", async (input: string, options: RequestInit = {}) => {
    const url = String(input);
    armUrls.push(url);
    if (url.includes("/start?")) {
      startedBody = JSON.parse(String(options.body));
      return Response.json({});
    }
    return Response.json({ properties: { template: { containers: [{ name: "finance-sync", image: "img" }] } } });
  });

  const jobs = await import("../lib/jobs");
  const result = await jobs.startWorker(["plan", "encoded-plan"], { sync: true });

  assert.equal(result, "queued");
  assert.equal(armUrls.length, 2);
  assert.match(armUrls[0], /^https:\/\/management\.azure\.com\//);
  assert.match(armUrls[1], /\/start\?api-version=/);
  assert.deepEqual(startedBody!.containers[0].args, ["plan", "encoded-plan"]);
});

test("startWorker sync mode returns saved, failed, or queued based on warm worker response", async t => {
  withEnv(t, {
    ATLAS_WORKER_URL: "https://atlas-finance-worker.internal.example.azurecontainerapps.io",
    ATLAS_WORKER_TOKEN: "test-bearer-token"
  });

  const bodies: unknown[] = [];
  const signals: (AbortSignal | null | undefined)[] = [];
  const responses = [
    () => Response.json({ ok: true, status: "saved", id: "task-1" }, { status: 200 }),
    () => Response.json({ ok: false, status: "failed", id: "task-2" }, { status: 200 }),
    () => Response.json({ accepted: true, status: "queued", id: "task-3" }, { status: 202 })
  ];
  t.mock.method(globalThis, "fetch", async (_input: string, options: RequestInit = {}) => {
    bodies.push(options.body ? JSON.parse(String(options.body)) : null);
    signals.push(options.signal);
    const next = responses.shift();
    if (!next) throw new Error("Unexpected extra fetch");
    return next();
  });

  const jobs = await import("../lib/jobs");
  assert.equal(await jobs.startWorker(["classify", "payload", "req-1"], { sync: true }), "saved");
  assert.equal(await jobs.startWorker(["plan", "payload"], { sync: true }), "failed");
  assert.equal(await jobs.startWorker(["manual-balance", "payload"], { sync: true }), "queued");

  assert.deepEqual(bodies, [
    { args: ["classify", "payload", "req-1"], sync: true },
    { args: ["plan", "payload"], sync: true },
    { args: ["manual-balance", "payload"], sync: true }
  ]);
  for (const signal of signals) assert.ok(signal instanceof AbortSignal);
});
