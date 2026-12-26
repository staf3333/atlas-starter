import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test, { type TestContext } from "node:test";
import { NextRequest } from "next/server";
import type { Database } from "../lib/db";
import { receiptPollDelay, receiptStatus, resolveMutationResponse, waitForReceipt } from "../lib/finance/receipts";
import { financeFixture } from "./fixtures/finance";

const requestId = "synthetic-request";
function review(receipts: string[] = []) {
  const value = financeFixture().review;
  value.activity.receipts = receipts;
  return value;
}

test("pending confirmations are small and failures take priority over receipts", () => {
  const pending = receiptStatus(review(), requestId);
  assert.deepEqual(pending, { status: "pending" });
  assert.ok(JSON.stringify(pending).length < 32);
  const saved = review([requestId]);
  assert.deepEqual(receiptStatus(saved, requestId), { status: "saved", review: saved });
  saved.activity.failures = [{ request_id: requestId, error: "Synthetic rejection" }];
  assert.deepEqual(receiptStatus(saved, requestId), { status: "failed", error: "Synthetic rejection" });
});

test("confirmation polling is responsive initially and backs off during long waits", () => {
  assert.equal(receiptPollDelay(0), 1000);
  assert.equal(receiptPollDelay(19999), 1000);
  assert.equal(receiptPollDelay(20000), 2000);
  assert.equal(receiptPollDelay(59999), 2000);
  assert.equal(receiptPollDelay(60000), 4000);
});

test("an already published receipt is checked immediately, without the old four-second wait", async t => {
  const saved = review([requestId]), controller = new AbortController();
  t.mock.method(globalThis, "fetch", async (url: string, options: RequestInit) => {
    assert.equal(url, `/finance/transactions/activity?request_id=${requestId}`);
    assert.equal(options.cache, "no-store");
    assert.equal(options.signal, controller.signal);
    return Response.json({ status: "saved", review: saved });
  });
  const before = performance.now();
  assert.deepEqual(await waitForReceipt(requestId, controller.signal), saved);
  assert.ok(performance.now() - before < 500);
});

test("pending responses cannot claim saved, and the first recheck is about one second", async t => {
  const saved = review([requestId]);
  let checks = 0;
  t.mock.method(globalThis, "fetch", async () =>
    Response.json(++checks === 1 ? { status: "pending" } : { status: "saved", review: saved }));
  const before = performance.now();
  assert.deepEqual(await waitForReceipt(requestId, new AbortController().signal), saved);
  assert.equal(checks, 2);
  assert.ok(performance.now() - before >= 900);
  assert.ok(performance.now() - before < 3000);
});

test("older full-review responses still confirm a persisted receipt during deployment", async t => {
  const saved = review([requestId]);
  t.mock.method(globalThis, "fetch", async () => Response.json(saved));
  assert.deepEqual(await waitForReceipt(requestId, new AbortController().signal), saved);
});

test("worker rejections and missing receipts remain explicit failures", async t => {
  const fetch = t.mock.method(globalThis, "fetch", async () => Response.json({ status: "failed", error: "Synthetic rejection" }));
  await assert.rejects(waitForReceipt(requestId, new AbortController().signal), /Synthetic rejection/);
  fetch.mock.mockImplementation(async () => Response.json({ status: "saved", review: review(["different-request"]) }));
  await assert.rejects(waitForReceipt(requestId, new AbortController().signal), /receipt is missing/);
  fetch.mock.mockImplementation(async () => Response.json({ status: "failed" }));
  await assert.rejects(waitForReceipt(requestId, new AbortController().signal), /Invalid save confirmation/);
});

test("session and malformed-response errors are not treated as pending or saved", async t => {
  const fetch = t.mock.method(globalThis, "fetch", async () => new Response("Forbidden", { status: 403 }));
  await assert.rejects(waitForReceipt(requestId, new AbortController().signal), /Check your session/);
  fetch.mock.mockImplementation(async () => Response.json(null));
  await assert.rejects(waitForReceipt(requestId, new AbortController().signal), /Invalid save confirmation/);
});

test("cancelling before or during polling does not send further checks", async t => {
  let checks = 0;
  const controller = new AbortController();
  t.mock.method(globalThis, "fetch", async () => {
    checks++;
    setTimeout(() => controller.abort(), 10);
    return Response.json({ status: "pending" });
  });
  const aborted = new AbortController();
  aborted.abort();
  await assert.rejects(waitForReceipt(requestId, aborted.signal), /Aborted/);
  assert.equal(checks, 0);
  await assert.rejects(waitForReceipt(requestId, controller.signal), /Aborted/);
  assert.equal(checks, 1);
});

test("unconfirmed changes retain a bounded timeout even if they remain pending", async t => {
  let now = 0;
  t.mock.method(performance, "now", () => now);
  t.mock.method(globalThis, "fetch", async () => {
    now = 360001;
    return Response.json({ status: "pending" });
  });
  await assert.rejects(waitForReceipt(requestId, new AbortController().signal), /Still awaiting confirmation/);
});

test("resolveMutationResponse applies synchronous saved review immediately, falls back on queued, and throws on failed", async () => {
  const saved = review([requestId]);
  const immediate = await resolveMutationResponse(
    Response.json({ status: "saved", review: saved }),
    requestId,
    "Fallback error"
  );
  assert.deepEqual(immediate, { status: "saved", review: saved });

  // Queued response hands off to polling fallback.
  const queued = await resolveMutationResponse(
    Response.json({ status: "queued" }),
    requestId,
    "Fallback error"
  );
  assert.deepEqual(queued, { status: "queued" });

  // Edge case: saved review missing receipt falls back to polling instead of false-confirming.
  const missingReceipt = await resolveMutationResponse(
    Response.json({ status: "saved", review: review(["other-req"]) }),
    requestId,
    "Fallback error"
  );
  assert.deepEqual(missingReceipt, { status: "queued" });

  // Structured worker failure surfaces server error immediately.
  await assert.rejects(
    resolveMutationResponse(Response.json({ status: "failed", error: "Category invalid" }), requestId, "Fallback error"),
    /Category invalid/
  );

  // HTTP error uses server error or fallback.
  await assert.rejects(
    resolveMutationResponse(Response.json({ error: "Worker busy" }, { status: 503 }), requestId, "Fallback error"),
    /Worker busy/
  );
});

test("POST /finance/transactions/save returns fresh review immediately on sync save, surfaces failures, and falls back to queued", async (t: TestContext) => {
  const load = createRequire(import.meta.url);
  const guard = load.resolve("server-only");
  load.cache[guard] = { id: guard, filename: guard, loaded: true, exports: {} } as unknown as NodeJS.Module;

  const tenant = "00000000-0000-0000-0000-000000000001";
  const owner = "00000000-0000-0000-0000-000000000002";
  const site = "https://atlas.example";
  const principal = Buffer.from(JSON.stringify({
    auth_typ: "aad",
    claims: [{ typ: "tid", val: tenant }, { typ: "oid", val: owner }]
  })).toString("base64");

  const previousEnv = { ...process.env };
  const shared = globalThis as typeof globalThis & { atlasPostgres?: unknown };
  const previousPg = shared.atlasPostgres;
  const fakeUrl = "postgres://localhost:5432/atlas-sync-route-test";
  Object.assign(process.env, {
    ATLAS_MODE: "azure",
    ATLAS_TENANT_ID: tenant,
    ATLAS_OWNER_OBJECT_ID: owner,
    ATLAS_AUTH_PROXY: "container-apps-easy-auth",
    ATLAS_WORKER_URL: "https://atlas-finance-worker.internal.example.azurecontainerapps.io",
    ATLAS_WORKER_TOKEN: "worker-tok",
    DATABASE_URL: fakeUrl
  });
  t.after(() => {
    process.env = previousEnv;
    shared.atlasPostgres = previousPg;
  });

  let reviewVersion = "v1";
  let storedReview = financeFixture().review;
  const fakeDb: Database = {
    async query(text: string, values?: unknown[]) {
      if (text.includes("FROM finance_publications") && values?.[0] === "review") {
        if (text.includes("payload::text")) {
          return { rows: [{ version: reviewVersion, payload: JSON.stringify(storedReview) }] };
        }
        return { rows: [{ version: reviewVersion }] };
      }
      return { rows: [] };
    },
    async transaction<T>(work: (tx: Database) => Promise<T>) {
      return work(fakeDb);
    }
  };
  shared.atlasPostgres = { url: fakeUrl, pool: { end: async () => {} }, ready: Promise.resolve(fakeDb) };

  const makeSaveRequest = (reqId: string) => {
    const form = new FormData();
    form.set("t.aug-card", "spending");
    form.set("c.aug-card", "Travel");
    form.set("s.aug-card", "one");
    form.set("ot.aug-card", "spending");
    form.set("oc.aug-card", "Dining");
    form.set("request_id", reqId);
    return new NextRequest(`${site}/finance/transactions/save`, {
      method: "POST",
      body: form,
      headers: {
        host: "atlas.example",
        origin: site,
        accept: "application/json",
        "x-ms-client-principal": principal
      }
    });
  };

  let mode: "saved" | "failed" | "queued" | "missing-receipt" = "saved";
  t.mock.method(globalThis, "fetch", async (_input: string, options: RequestInit = {}) => {
    const payload = JSON.parse(String(options.body));
    assert.equal(payload.sync, true);
    const reqId = payload.args[2] as string;
    if (mode === "saved") {
      const updated = structuredClone(storedReview);
      const row = updated.transactions.find(r => r.id === "aug-card");
      assert.ok(row);
      row.category = "Travel";
      updated.activity.receipts = [reqId];
      storedReview = updated;
      reviewVersion = `v-${reqId}`;
      return Response.json({ ok: true, status: "saved", id: "task-1" }, { status: 200 });
    }
    if (mode === "failed") {
      const updated = structuredClone(storedReview);
      updated.activity.failures = [{ request_id: reqId, error: "Transaction is locked" }];
      storedReview = updated;
      reviewVersion = `v-${reqId}`;
      return Response.json({ ok: false, status: "failed", id: "task-2" }, { status: 200 });
    }
    if (mode === "missing-receipt") {
      return Response.json({ ok: true, status: "saved", id: "task-3" }, { status: 200 });
    }
    return Response.json({ accepted: true, status: "queued", id: "task-4" }, { status: 202 });
  });

  const { POST } = await import("../app/finance/transactions/save/route");

  // 1. Synchronous save updates Neon version and returns fresh review immediately.
  mode = "saved";
  const savedRes = await POST(makeSaveRequest("req-sync-1"));
  assert.equal(savedRes.status, 200);
  const savedBody = await savedRes.json();
  assert.equal(savedBody.status, "saved");
  assert.equal(savedBody.review.transactions.find((r: { id: string }) => r.id === "aug-card").category, "Travel");
  assert.ok(savedBody.review.activity.receipts.includes("req-sync-1"));

  // Reset storedReview category back to Dining so next form diff has a change.
  storedReview = financeFixture().review;
  reviewVersion = "v-reset-1";

  // 2. Synchronous worker rejection surfaces the recorded failure error immediately.
  mode = "failed";
  const failedRes = await POST(makeSaveRequest("req-sync-fail"));
  assert.equal(failedRes.status, 200);
  assert.deepEqual(await failedRes.json(), { status: "failed", error: "Transaction is locked" });

  // 3. Timeout fallback (202 queued) returns { status: "queued" } for client polling.
  storedReview = financeFixture().review;
  reviewVersion = "v-reset-2";
  mode = "queued";
  const queuedRes = await POST(makeSaveRequest("req-sync-queued"));
  assert.equal(queuedRes.status, 200);
  assert.deepEqual(await queuedRes.json(), { status: "queued" });

  // 4. Edge case: worker returns saved but receipt isn't visible yet -> falls back to queued.
  mode = "missing-receipt";
  const missingRes = await POST(makeSaveRequest("req-sync-missing"));
  assert.equal(missingRes.status, 200);
  assert.deepEqual(await missingRes.json(), { status: "queued" });
});
