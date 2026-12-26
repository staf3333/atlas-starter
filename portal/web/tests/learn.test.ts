import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import test, { afterEach } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { Database, QueryExecutor } from "../lib/db";
import { SCHEMA_STATEMENTS } from "../lib/db-schema";
import { MEAL_PICK_NOW_WEIGHT, pickMealItem } from "../lib/learn/picker";
import {
  LEARN_WRITE_LOCK,
  applyLearnOpsPostgres,
  readLearnStateFromPostgres
} from "../lib/learn/postgres";
import { STARTER_LEARNING_ITEMS, STARTER_SEED_RECEIPT_ID } from "../lib/learn/seed";
import {
  MAX_PAYLOAD_BYTES,
  MAX_REASON_LENGTH,
  MAX_TITLE_LENGTH,
  MAX_TOPIC_LENGTH,
  MAX_URL_LENGTH,
  type LearningItem
} from "../lib/learn/types";
import {
  detectLearningKind,
  sanitizeLearningItemRow,
  validateLearningBatch,
  validateLearningUrl
} from "../lib/learn/validation";
import { LearnApp } from "../components/learn/learn-app";
import { LearnHomeCard } from "../components/learn/learn-home-card";
import { ThemeProvider } from "../components/theme-provider";

type Row = Record<string, unknown>;
type ReceiptRow = { request_id: string; error: string | null; created_at: string };

class FakeLearnDatabase implements Database {
  items = new Map<string, Row>();
  receipts: ReceiptRow[] = [];
  locks: number[] = [];
  log: string[] = [];
  failOn: RegExp | null = null;

  async query(text: string, values: unknown[] = []) {
    this.log.push(text);
    if (this.failOn?.test(text)) throw new Error("db error");

    if (text.startsWith("SELECT pg_advisory_xact_lock")) {
      this.locks.push(Number(values[0]));
      return { rows: [] };
    }
    if (text.startsWith("SELECT json_build_object")) {
      const okReceipts = this.receipts.filter(r => r.error === null);
      const latest = okReceipts.length > 0 ? okReceipts[okReceipts.length - 1]!.created_at : null;
      return {
        rows: [
          structuredClone({
            state: {
              items: [...this.items.values()],
              receipt_count: okReceipts.length,
              latest_receipt_at: latest
            }
          })
        ]
      };
    }
    if (text.startsWith("SELECT request_id FROM learning_receipts")) {
      const wanted = values[0] as string[];
      return {
        rows: this.receipts
          .filter(r => r.error === null && wanted.includes(r.request_id))
          .map(r => ({ request_id: r.request_id }))
      };
    }
    if (text.startsWith("DELETE FROM learning_items")) {
      const ids = values[0] as string[];
      for (const id of ids) this.items.delete(id);
      return { rows: [] };
    }
    if (text.startsWith("INSERT INTO learning_items")) {
      for (const row of JSON.parse(values[0] as string) as Row[]) {
        this.items.set(String(row.id), row);
      }
      return { rows: [] };
    }
    if (text.startsWith("INSERT INTO learning_receipts")) {
      const ids = values[0] as string[];
      const now = new Date().toISOString();
      for (const id of ids) {
        const existing = this.receipts.find(r => r.request_id === id);
        if (existing?.error === null) continue;
        this.receipts = [
          ...this.receipts.filter(r => r !== existing),
          { request_id: id, error: null, created_at: now }
        ];
      }
      return { rows: [] };
    }
    throw new Error(`Unexpected SQL: ${text}`);
  }

  async transaction<T>(work: (tx: QueryExecutor) => Promise<T>): Promise<T> {
    const savedItems = structuredClone(this.items);
    const savedReceipts = structuredClone(this.receipts);
    try {
      return await work(this);
    } catch (error) {
      this.items = savedItems;
      this.receipts = savedReceipts;
      throw error;
    }
  }

  writes(): string[] {
    return this.log.filter(sql => /^(INSERT|DELETE)/.test(sql));
  }
}

test("db-schema defines idempotent learning_items, queue index, and learning_receipts", () => {
  const itemTable = SCHEMA_STATEMENTS.find(s => s.startsWith("CREATE TABLE IF NOT EXISTS learning_items ("));
  const queueIdx = SCHEMA_STATEMENTS.find(s => s.includes("learning_items_queue_idx"));
  const receiptTable = SCHEMA_STATEMENTS.find(s => s.startsWith("CREATE TABLE IF NOT EXISTS learning_receipts ("));

  assert.ok(itemTable, "learning_items DDL missing");
  assert.ok(queueIdx, "learning_items_queue_idx missing");
  assert.ok(receiptTable, "learning_receipts DDL missing");
  for (const col of [
    "id",
    "title",
    "url",
    "kind",
    "priority",
    "topic",
    "reason",
    "status",
    "created_at",
    "completed_at"
  ]) {
    assert.match(itemTable, new RegExp(`\\b${col}\\b`));
  }
});

test("starter items are 8 valid https:// items with expected priority distribution", () => {
  assert.equal(STARTER_LEARNING_ITEMS.length, 8);
  const byPriority = { now: 0, next: 0, variation: 0 };
  const ids = new Set<string>();
  for (const item of STARTER_LEARNING_ITEMS) {
    assert.equal(ids.has(item.id), false, `duplicate starter id ${item.id}`);
    ids.add(item.id);
    assert.equal(validateLearningUrl(item.url), item.url);
    assert.equal(detectLearningKind(item.url), item.kind);
    byPriority[item.priority] += 1;
  }
  assert.deepEqual(byPriority, { now: 3, next: 3, variation: 2 });
});

test("strict URL and field validation rejects unsafe schemes, credentials, control chars, and oversized strings", () => {
  assert.equal(
    validateLearningUrl("https://www.youtube.com/watch?v=cr6p0n0N-VA"),
    "https://www.youtube.com/watch?v=cr6p0n0N-VA"
  );
  assert.equal(detectLearningKind("https://youtu.be/abc123"), "youtube");
  assert.equal(detectLearningKind("https://engineering.example.com/some-post/"), "article");

  for (const bad of [
    "",
    "   ",
    "javascript:alert(1)",
    "JAVASCRIPT:alert(1)",
    "data:text/html,<script>alert(1)</script>",
    "http://www.youtube.com/watch?v=cr6p0n0N-VA",
    "https://user:pass@example.com/path",
    "https://localhost/admin",
    "https://example.com/\nfoo",
    `https://example.com/${"a".repeat(MAX_URL_LENGTH)}`
  ]) {
    assert.throws(() => validateLearningUrl(bad), `expected rejection for ${bad}`);
  }

  assert.throws(
    () =>
      validateLearningBatch({
        ops: [
          {
            action: "add_item",
            request_id: "req-long-title",
            title: "x".repeat(MAX_TITLE_LENGTH + 1),
            url: "https://example.com/a",
            kind: "article",
            priority: "now",
            topic: "SD"
          }
        ]
      }),
    /Title/
  );
  assert.throws(
    () =>
      validateLearningBatch({
        ops: [
          {
            action: "add_item",
            request_id: "req-long-topic",
            title: "Valid title",
            url: "https://example.com/a",
            kind: "article",
            priority: "now",
            topic: "t".repeat(MAX_TOPIC_LENGTH + 1)
          }
        ]
      }),
    /Topic/
  );
  assert.throws(
    () =>
      validateLearningBatch({
        ops: [
          {
            action: "add_item",
            request_id: "req-long-reason",
            title: "Valid title",
            url: "https://example.com/a",
            kind: "article",
            priority: "now",
            topic: "SD",
            reason: "r".repeat(MAX_REASON_LENGTH + 1)
          }
        ]
      }),
    /Reason/
  );
});

test("Postgres store auto-seeds 8 starter items once, never re-seeds after deletion, and handles CRUD idempotently", async () => {
  const db = new FakeLearnDatabase();

  // 1. First read auto-seeds all 8 starter items under LEARN_WRITE_LOCK and records seed receipt.
  const first = await readLearnStateFromPostgres(db);
  assert.equal(first.items.length, 8);
  assert.equal(first.persisted, true);
  assert.equal(db.locks[0], LEARN_WRITE_LOCK);
  assert.equal(db.receipts.some(r => r.request_id === STARTER_SEED_RECEIPT_ID), true);
  assert.equal(first.items[0]?.id, "learn-starter-01");

  // 2. Second read performs zero writes.
  db.log = [];
  const second = await readLearnStateFromPostgres(db);
  assert.equal(second.items.length, 8);
  assert.deepEqual(db.writes(), []);

  // 3. Add, update, set_priority, set_status (done -> queued), and idempotent retry.
  const afterAdd = await applyLearnOpsPostgres(db, [
    {
      action: "add_item",
      request_id: "req-add-1",
      id: "learn-custom-1",
      title: "Designing Data-Intensive Applications Ch. 7",
      url: "https://dataintensive.net/",
      kind: "article",
      priority: "next",
      topic: "SD",
      reason: "Transactions deep dive",
      at: "2026-12-26T15:00:00.000Z"
    }
  ]);
  assert.equal(afterAdd.items.length, 9);
  assert.equal(afterAdd.items.find(i => i.id === "learn-custom-1")?.priority, "next");

  // Retry same request_id -> zero writes.
  db.log = [];
  await applyLearnOpsPostgres(db, [
    {
      action: "add_item",
      request_id: "req-add-1",
      id: "learn-custom-1",
      title: "Should not overwrite",
      url: "https://dataintensive.net/",
      kind: "article",
      priority: "now",
      topic: "SD",
      reason: "",
      at: "2026-12-26T15:00:00.000Z"
    }
  ]);
  assert.deepEqual(db.writes(), []);

  const afterMutations = await applyLearnOpsPostgres(db, [
    { action: "set_priority", request_id: "req-prio-1", id: "learn-custom-1", priority: "now" },
    { action: "update_item", request_id: "req-upd-1", id: "learn-custom-1", reason: "Updated reason" },
    {
      action: "set_status",
      request_id: "req-done-1",
      id: "learn-custom-1",
      status: "done",
      at: "2026-12-26T16:00:00.000Z"
    }
  ]);
  const updated = afterMutations.items.find(i => i.id === "learn-custom-1");
  assert.equal(updated?.priority, "now");
  assert.equal(updated?.reason, "Updated reason");
  assert.equal(updated?.status, "done");
  assert.equal(updated?.completed_at, "2026-12-26T16:00:00.000Z");

  // Re-queuing clears completed_at.
  const requeued = await applyLearnOpsPostgres(db, [
    {
      action: "set_status",
      request_id: "req-requeue-1",
      id: "learn-custom-1",
      status: "queued",
      at: "2026-12-26T16:05:00.000Z"
    }
  ]);
  assert.equal(requeued.items.find(i => i.id === "learn-custom-1")?.completed_at, null);

  // Failed transaction rolls back cleanly.
  db.failOn = /^INSERT INTO learning_receipts/;
  await assert.rejects(
    applyLearnOpsPostgres(db, [{ action: "delete_item", request_id: "req-fail-del", id: "learn-custom-1" }]),
    /db error/
  );
  db.failOn = null;
  assert.equal(db.items.has("learn-custom-1"), true);

  // 4. Deleting ALL items leaves queue empty and subsequent reads NEVER re-seed!
  const deleteAllOps = [...db.items.keys()].map((id, idx) => ({
    action: "delete_item" as const,
    request_id: `req-del-all-${idx}`,
    id
  }));
  const cleared = await applyLearnOpsPostgres(db, deleteAllOps);
  assert.equal(cleared.items.length, 0);
  assert.equal(cleared.persisted, true);

  db.log = [];
  const rereadEmpty = await readLearnStateFromPostgres(db);
  assert.equal(rereadEmpty.items.length, 0);
  assert.deepEqual(db.writes(), []);

  // 5. Resilient read-time sanitization drops unsafe rows (e.g., javascript: URL) instead of 500-ing.
  db.items.set("bad-xss", {
    id: "bad-xss",
    title: "Unsafe",
    url: "javascript:alert(1)",
    kind: "article",
    priority: "now",
    topic: "SD",
    reason: "",
    status: "queued",
    created_at: "2026-12-26T12:00:00.000Z",
    completed_at: null
  });
  const sanitized = await readLearnStateFromPostgres(db);
  assert.equal(sanitized.items.length, 0);
  assert.equal(sanitizeLearningItemRow({ id: "x", title: "", url: "https://example.com" }), null);
});

test("pickMealItem applies 70/30 weighting, bucket fallback, and no-repeat logic", () => {
  const mk = (id: string, priority: LearningItem["priority"], status: LearningItem["status"] = "queued"): LearningItem => ({
    id,
    title: id,
    url: `https://example.com/${id}`,
    kind: "youtube",
    priority,
    topic: "SD",
    reason: "",
    status,
    created_at: "2026-12-26T12:00:00.000Z",
    completed_at: status === "done" ? "2026-12-26T13:00:00.000Z" : null
  });

  // Empty or all-done -> null
  assert.equal(pickMealItem([]), null);
  assert.equal(pickMealItem([mk("d1", "now", "done")]), null);

  // Single queued item -> always returns it even if excludeId matches
  const sole = mk("only", "now");
  assert.equal(pickMealItem([sole, mk("d1", "next", "done")], { excludeId: "only" })?.id, "only");

  // 70% now / 30% next+variation threshold check
  const mixed = [mk("n1", "now"), mk("n2", "now"), mk("x1", "next"), mk("v1", "variation")];
  const makeSeq = (values: number[]) => {
    let i = 0;
    return () => values[i++ % values.length]!;
  };
  assert.equal(pickMealItem(mixed, { random: makeSeq([MEAL_PICK_NOW_WEIGHT - 0.01, 0]) })?.priority, "now");
  assert.equal(pickMealItem(mixed, { random: makeSeq([MEAL_PICK_NOW_WEIGHT, 0]) })?.id, "x1");
  assert.equal(pickMealItem(mixed, { random: makeSeq([0.99, 0.99]) })?.id, "v1");

  // Statistical distribution across 100 evenly spaced bucket draws matches 70/30
  let nowPicks = 0;
  for (let i = 0; i < 100; i += 1) {
    const pick = pickMealItem(mixed, { random: makeSeq([i / 100, 0.1]) });
    if (pick?.priority === "now") nowPicks += 1;
  }
  assert.equal(nowPicks, 70);

  // No-repeat when > 1 queued item exists
  const two = [mk("n1", "now"), mk("v1", "variation")];
  assert.equal(pickMealItem(two, { random: () => 0.1, excludeId: "n1" })?.id, "v1");
  assert.equal(pickMealItem(two, { random: () => 0.9, excludeId: "v1" })?.id, "n1");

  // Fallback when one bucket is empty
  const onlyVariation = [mk("v1", "variation"), mk("v2", "variation")];
  assert.equal(pickMealItem(onlyVariation, { random: () => 0.0 })?.id, "v1");
  const onlyNow = [mk("n1", "now"), mk("n2", "now")];
  assert.equal(pickMealItem(onlyNow, { random: () => 0.95 })?.id, "n2");
});

const originalEnv = { ...process.env };
afterEach(() => {
  process.env = { ...originalEnv };
});

test("/learn/data and /learn/save enforce auth, same-origin, strict URL validation, size cap, and local persistence", async () => {
  const require = createRequire(__filename);
  const serverOnlyId = require.resolve("server-only");
  require.cache[serverOnlyId] = { id: serverOnlyId, filename: serverOnlyId, loaded: true, exports: {} } as never;

  const dataRoute = await import("../app/learn/data/route");
  const saveRoute = await import("../app/learn/save/route");

  // 1. Azure mode rejects unauthenticated requests with 403
  process.env.ATLAS_MODE = "azure";
  process.env.ATLAS_TENANT_ID = "11111111-1111-4111-8111-111111111111";
  process.env.ATLAS_OWNER_OBJECT_ID = "22222222-2222-4222-8222-222222222222";
  process.env.ATLAS_AUTH_PROXY = "container-apps-easy-auth";
  delete process.env.DATABASE_URL;

  const unauthGet = await dataRoute.GET(new Request("https://atlas.example/learn/data"));
  assert.equal(unauthGet.status, 403);

  const unauthPost = await saveRoute.POST(
    new Request("https://atlas.example/learn/save", {
      method: "POST",
      headers: { host: "atlas.example", origin: "https://atlas.example" },
      body: JSON.stringify({ action: "delete_item", request_id: "req-unauth", id: "learn-starter-01" })
    })
  );
  assert.equal(unauthPost.status, 403);

  // 2. Local mode enforces same-origin, https:// validation, payload cap, and persists to learn.json
  const dir = await mkdtemp(path.join(tmpdir(), "atlas-learn-"));
  process.env.ATLAS_MODE = "local";
  process.env.ATLAS_PUBLICATION_DIR = dir;
  try {
    const crossOrigin = await saveRoute.POST(
      new Request("http://localhost/learn/save", {
        method: "POST",
        headers: { host: "localhost", origin: "https://evil.example" },
        body: JSON.stringify({ action: "delete_item", request_id: "req-cors", id: "learn-starter-01" })
      })
    );
    assert.equal(crossOrigin.status, 403);

    const jsUrl = await saveRoute.POST(
      new Request("http://localhost/learn/save", {
        method: "POST",
        headers: { host: "localhost", origin: "http://localhost" },
        body: JSON.stringify({
          ops: [
            {
              action: "add_item",
              request_id: "req-bad-url",
              title: "XSS",
              url: "javascript:alert(1)",
              kind: "article",
              priority: "now",
              topic: "SD"
            }
          ]
        })
      })
    );
    assert.equal(jsUrl.status, 400);

    const httpUrl = await saveRoute.POST(
      new Request("http://localhost/learn/save", {
        method: "POST",
        headers: { host: "localhost", origin: "http://localhost" },
        body: JSON.stringify({
          ops: [
            {
              action: "add_item",
              request_id: "req-http-url",
              title: "Plain HTTP",
              url: "http://example.com/post",
              kind: "article",
              priority: "now",
              topic: "SD"
            }
          ]
        })
      })
    );
    assert.equal(httpUrl.status, 400);

    const oversized = await saveRoute.POST(
      new Request("http://localhost/learn/save", {
        method: "POST",
        headers: { host: "localhost", origin: "http://localhost" },
        body: "x".repeat(MAX_PAYLOAD_BYTES + 16)
      })
    );
    assert.equal(oversized.status, 413);

    // Initial GET auto-seeds 8 starter items
    const initialRes = await dataRoute.GET(
      new Request("http://localhost/learn/data", { headers: { host: "localhost" } })
    );
    assert.equal(initialRes.status, 200);
    assert.equal(initialRes.headers.get("cache-control"), "no-store, private");
    const initialJson = (await initialRes.json()) as { items: LearningItem[]; persisted: boolean };
    assert.equal(initialJson.items.length, 8);
    assert.equal(initialJson.persisted, true);

    // POST adds an item and marks another done
    const saveRes = await saveRoute.POST(
      new Request("http://localhost/learn/save", {
        method: "POST",
        headers: { host: "localhost", origin: "http://localhost" },
        body: JSON.stringify({
          ops: [
            {
              action: "add_item",
              request_id: "req-local-add",
              id: "learn-local-1",
              title: "PostgreSQL Indexing Internals",
              url: "https://www.postgresql.org/docs/current/indexes.html",
              kind: "article",
              priority: "now",
              topic: "SD",
              reason: "Index review"
            },
            {
              action: "set_status",
              request_id: "req-local-done",
              id: "learn-starter-01",
              status: "done"
            }
          ]
        })
      })
    );
    assert.equal(saveRes.status, 200);
    const savedJson = (await saveRes.json()) as { items: LearningItem[] };
    assert.equal(savedJson.items.length, 9);
    assert.equal(savedJson.items.find(i => i.id === "learn-starter-01")?.status, "done");
    assert.equal(savedJson.items.find(i => i.id === "learn-local-1")?.title, "PostgreSQL Indexing Internals");

    // Deleting all items in local mode does NOT re-seed on subsequent GET
    const clearRes = await saveRoute.POST(
      new Request("http://localhost/learn/save", {
        method: "POST",
        headers: { host: "localhost", origin: "http://localhost" },
        body: JSON.stringify({
          ops: savedJson.items.map((item, idx) => ({
            action: "delete_item",
            request_id: `req-local-clear-${idx}`,
            id: item.id
          }))
        })
      })
    );
    assert.equal(clearRes.status, 200);
    const afterClear = await dataRoute.GET(
      new Request("http://localhost/learn/data", { headers: { host: "localhost" } })
    );
    assert.equal(afterClear.status, 200);
    const afterClearJson = (await afterClear.json()) as { items: LearningItem[] };
    assert.equal(afterClearJson.items.length, 0);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("LearnApp and LearnHomeCard SSR cleanly with safe HTML escaping", () => {
  const xssItems: LearningItem[] = [
    {
      ...STARTER_LEARNING_ITEMS[0]!,
      title: "<script>alert(1)</script> Safe Title",
      reason: "<b>Check</b> escaping"
    },
    ...STARTER_LEARNING_ITEMS.slice(1)
  ];

  const appHtml = renderToStaticMarkup(
    React.createElement(ThemeProvider, {
      initial: "dark",
      children: React.createElement(LearnApp, {
        initialState: { items: xssItems, version: "2026-12-26T12:11:00.000Z", persisted: true },
        local: false
      })
    })
  );
  assert.match(appHtml, />Learn</);
  assert.match(appHtml, /Meal Pick/);
  assert.match(appHtml, /3 Now/);
  assert.match(appHtml, /8 queued/);
  assert.doesNotMatch(appHtml, /<script>alert\(1\)<\/script>/);
  assert.match(appHtml, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);

  const homeHtml = renderToStaticMarkup(React.createElement(LearnHomeCard, { items: STARTER_LEARNING_ITEMS }));
  assert.match(homeHtml, /href="\/learn"/);
  assert.match(homeHtml, />05</);
  assert.match(homeHtml, /3 Now · 8 queued/);
  assert.match(homeHtml, /Combining Database Indexes/);
  assert.match(homeHtml, /Open Learn →/);

  const unavailableHtml = renderToStaticMarkup(React.createElement(LearnHomeCard, { items: null }));
  assert.match(unavailableHtml, /Unavailable/);
});
