import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, test } from "node:test";
import { BlobCache } from "../lib/blob-cache";
import { createDatabase, isPostgresEnabled, poolConfig, type Database, type QueryExecutor } from "../lib/db";
import { SCHEMA_STATEMENTS, ensureSchema } from "../lib/db-schema";
import { importState, readState, saveOps, type Store } from "../lib/db-store";
import { financePublicationName, readFinancePublication } from "../lib/finance/postgres";
import { focusStore } from "../lib/focus/postgres";
import { parseFocusData, validateFocusOp } from "../lib/focus/decoder";
import { emptyFocusData, type FocusData, type FocusOp, type FocusSession } from "../lib/focus/types";
import { lifeStore } from "../lib/life/postgres";
import { applyLifeOps, parseLifeData, validateLifeOp } from "../lib/life/decoder";
import { emptyLifeData, type LifeOp } from "../lib/life/types";
import { applyMuseOps } from "../lib/mcp/tools";

type Row = Record<string, unknown>;
type Receipt = { request_id: string; error: string | null };

/** Understands just the statements the store issues, and rolls back like a real transaction. */
class FakeDatabase implements Database {
  tables = new Map<string, Map<unknown, Row>>();
  receipts: Receipt[] = [];
  log: string[] = [];
  failOn: RegExp | null = null;

  constructor(private store: Pick<Store<never, never>, "tables" | "receiptsTable">) {
    for (const table of store.tables) this.tables.set(table.name, new Map());
  }

  async query(text: string, values: unknown[] = []) {
    this.log.push(text);
    if (this.failOn?.test(text)) throw new Error("connection lost");
    if (text.startsWith("SELECT json_build_object")) {
      const rows = (failed: boolean, limit: unknown) =>
        this.receipts.filter(item => (item.error !== null) === failed).slice(-Number(limit));
      const state = Object.fromEntries([...this.tables].map(([name, table]) => [name, [...table.values()]]));
      return { rows: [structuredClone({ state: { ...state, receipts: rows(false, values[0]), failures: rows(true, values[1]) } })] };
    }
    if (text.startsWith("SELECT request_id")) {
      const wanted = values[0] as string[];
      return { rows: this.receipts.filter(item => item.error === null && wanted.includes(item.request_id)) };
    }
    if (text.startsWith(`INSERT INTO ${this.store.receiptsTable}`)) {
      const [ids, errors] = values as [string[], (string | null)[]];
      ids.forEach((request_id, index) => {
        const existing = this.receipts.find(item => item.request_id === request_id);
        if (existing?.error === null) return;
        this.receipts = [...this.receipts.filter(item => item !== existing), { request_id, error: errors[index] }];
      });
      return { rows: [] };
    }
    const table = this.store.tables.find(({ name }) => text.includes(` ${name} `) || text.endsWith(` ${name}`));
    if (table && text.startsWith("INSERT INTO")) {
      const target = this.tables.get(table.name)!;
      for (const row of JSON.parse(values[0] as string) as Row[]) {
        if (table.name === "life_top3" || table.name === "life_daily_top3") {
          const slot = Number(row.slot);
          if (!Number.isInteger(slot) || slot < 1 || slot > 3) {
            throw new Error(`new row for relation "${table.name}" violates check constraint "${table.name}_slot_check"`);
          }
          if (typeof row.task_id !== "string" || !this.tables.get("life_tasks")?.has(row.task_id)) {
            throw new Error(`insert or update on table "${table.name}" violates foreign key constraint "${table.name}_task_id_fkey"`);
          }
          for (const [existingSlot, existingRow] of target) {
            if (existingSlot !== row[table.key] && existingRow.task_id === row.task_id) {
              throw new Error(`duplicate key value violates unique constraint "${table.name}_task_id_key"`);
            }
          }
        }
        target.set(row[table.key], row);
      }
    } else if (table && text.startsWith("DELETE FROM")) {
      const target = this.tables.get(table.name)!;
      if (values.length === 0) {
        target.clear();
      } else {
        for (const key of values[0] as unknown[]) {
          target.delete(key);
          if (table.name === "life_tasks") {
            for (const pinnedTable of ["life_top3", "life_daily_top3"]) {
              const pinned = this.tables.get(pinnedTable);
              if (pinned) {
                for (const [slot, entry] of [...pinned.entries()]) {
                  if (entry.task_id === key) pinned.delete(slot);
                }
              }
            }
          }
        }
      }
    } else if (!text.startsWith("SELECT pg_advisory_xact_lock")) {
      throw new Error(`Unexpected SQL: ${text}`);
    }
    return { rows: [] };
  }

  async transaction<T>(work: (tx: QueryExecutor) => Promise<T>): Promise<T> {
    const saved = structuredClone({ tables: this.tables, receipts: this.receipts });
    try {
      return await work(this);
    } catch (error) {
      Object.assign(this, saved);
      throw error;
    }
  }

  writes() {
    return this.log.filter(text => /^(INSERT|DELETE)/.test(text));
  }
}

const noSeed = async () => null;

function session(id: string, extra: Partial<FocusSession> = {}): FocusSession {
  return {
    id, date: "2027-01-04", started_at: "2027-01-04T17:00:00.000Z", ended_at: "2027-01-04T17:25:00.000Z",
    duration_minutes: 25, category: "Coding", preset: "25/5", note: "", source: "timer", ...extra
  };
}

const log = (request_id: string, item: FocusSession): FocusOp =>
  ({ request_id, action: "upsert_session", session: item });

test("connection settings verify TLS for remote hosts and stay plaintext for loopback", () => {
  const neon = poolConfig("postgresql://u:p%40ss@ep-x-pooler.us-west-2.aws.neon.tech/neondb?sslmode=require&channel_binding=require");
  assert.deepEqual(neon.ssl, { rejectUnauthorized: true });
  assert.doesNotMatch(neon.connectionString!, /sslmode/);
  assert.match(neon.connectionString!, /p%40ss/);
  assert.deepEqual(poolConfig("postgres://u@db.example.com/atlas").ssl, { rejectUnauthorized: true });
  assert.equal(poolConfig("postgres://u@localhost:5432/atlas").ssl, false);
  assert.throws(() => poolConfig("mysql://u:secret@host/db"), (error: Error) => !error.message.includes("secret"));
  assert.throws(() => poolConfig("u:secret@host"), (error: Error) => !error.message.includes("secret"));
});

test("transactions commit, roll back on error, and discard a connection that cannot roll back", async () => {
  const run = async (failing: string[]) => {
    const sent: string[] = [];
    let released: unknown = "never";
    const client = {
      query: async (text: string) => {
        sent.push(text);
        if (failing.includes(text)) throw new Error(`${text} failed`);
        return { rows: [] };
      },
      release: (error?: Error) => { released = error; }
    };
    const db = createDatabase({ query: client.query, connect: async () => client } as never);
    const outcome = await db.transaction(async tx => { await tx.query("WORK"); return "ok"; }).catch((e: Error) => e.message);
    return { sent, released, outcome };
  };
  assert.deepEqual(await run([]), { sent: ["BEGIN", "WORK", "COMMIT"], released: undefined, outcome: "ok" });
  assert.deepEqual(await run(["WORK"]), { sent: ["BEGIN", "WORK", "ROLLBACK"], released: undefined, outcome: "WORK failed" });
  const broken = await run(["WORK", "ROLLBACK"]);
  assert.equal(broken.outcome, "WORK failed");
  assert.ok(broken.released instanceof Error);
});

test("the schema is repeatable and defines every column the stores write", async () => {
  const ran: string[] = [];
  const executor: QueryExecutor = { query: async text => { ran.push(text); return { rows: [] }; } };
  await ensureSchema({ ...executor, transaction: work => work(executor) });
  assert.match(ran[0], /pg_advisory_xact_lock/);
  assert.equal(ran.length, SCHEMA_STATEMENTS.length + 1);
  for (const statement of SCHEMA_STATEMENTS) {
    assert.match(statement, /^(CREATE (TABLE|INDEX) IF NOT EXISTS|ALTER TABLE \w+ ADD COLUMN IF NOT EXISTS|DO \$\$)/);
  }
  assert.ok(SCHEMA_STATEMENTS.includes("ALTER TABLE life_roots ADD COLUMN IF NOT EXISTS rule TEXT NOT NULL DEFAULT ''"));

  const top3Ddl = SCHEMA_STATEMENTS.find(text => text.startsWith("CREATE TABLE IF NOT EXISTS life_top3 ("))!;
  assert.match(top3Ddl, /CHECK \(slot BETWEEN 1 AND 3\)/);
  assert.match(top3Ddl, /task_id TEXT NOT NULL UNIQUE REFERENCES life_tasks\(id\) ON DELETE CASCADE/);

  const dailyTop3Ddl = SCHEMA_STATEMENTS.find(text => text.startsWith("CREATE TABLE IF NOT EXISTS life_daily_top3 ("))!;
  assert.ok(dailyTop3Ddl);
  assert.match(dailyTop3Ddl, /CHECK \(slot BETWEEN 1 AND 3\)/);
  assert.match(dailyTop3Ddl, /task_id TEXT NOT NULL UNIQUE REFERENCES life_tasks\(id\) ON DELETE CASCADE/);

  const top3Migration = SCHEMA_STATEMENTS.find(text => text.startsWith("DO $$") && text.includes("life_top3_task_id_fkey"))!;
  assert.ok(top3Migration);
  assert.match(top3Migration, /DELETE FROM life_top3[\s\S]*NOT EXISTS \(SELECT 1 FROM life_tasks/);
  assert.match(top3Migration, /ALTER TABLE life_top3 ALTER COLUMN task_id SET NOT NULL/);
  assert.match(top3Migration, /life_top3_slot_check/);
  assert.match(top3Migration, /life_top3_task_id_key/);
  assert.match(top3Migration, /FOREIGN KEY \(task_id\) REFERENCES life_tasks\(id\) ON DELETE CASCADE/);
  for (const legacyCol of ["id", "title", "branch_id", "done"]) {
    assert.match(top3Migration, new RegExp(`DROP COLUMN IF EXISTS ${legacyCol}\\b`));
  }

  for (const store of [focusStore, lifeStore]) {
    for (const table of store.tables) {
      const ddl = SCHEMA_STATEMENTS.find(text => text.startsWith(`CREATE TABLE IF NOT EXISTS ${table.name} (`));
      assert.ok(ddl, table.name);
      const defined = [...ddl.matchAll(/^ {2}(\w+) /gm)].map(match => match[1]);
      assert.deepEqual(defined.sort(), Object.keys(table.columns).sort(), table.name);
    }
  }
});

test("stores map every state field to a declared column", () => {
  const life = applyLifeOps(emptyLifeData("2027-01-01T00:00:00.000Z"), [
    { request_id: "req-task", action: "upsert_task", task: {
      id: "task-1", branch_id: "branch-gym", title: "Squat", done: false, completed_date: null, due_date: null,
      is_milestone: false, order: 0, created_at: "2027-01-01T00:00:00.000Z" } },
    { request_id: "req-log1", action: "log_root", log: {
      id: "log-1", root_id: "root-sleep", date: "2027-01-01", note: "", created_at: "2027-01-01T00:00:00.000Z" } },
    { request_id: "req-pers", action: "upsert_person", person: {
      id: "person-1", name: "Sam", direction: "reach_out", branch_id: null, topic: "", follow_up_date: "2027-01-02",
      done: false, completed_date: null } },
    { request_id: "req-revw", action: "complete_review", review: {
      id: "review-1", date: "2027-01-03", week_of: "2026-12-28", wins: {}, top3_titles: ["Squat"], notes: "" },
      top3: [{ task_id: "task-1" }] },
    { request_id: "req-daily", action: "set_daily_top3", top3: [{ task_id: "task-1" }] }
  ]);
  assert.deepEqual(life.failures, []);
  const focus: FocusData = { ...emptyFocusData(), sessions: [session("sess-1")] };
  const mapped = { ...focusStore.toRows(focus), ...lifeStore.toRows(life) };
  for (const table of [...focusStore.tables, ...lifeStore.tables]) {
    assert.ok(mapped[table.name].length > 0, table.name);
    assert.deepEqual(Object.keys(mapped[table.name][0]).sort(), Object.keys(table.columns).sort(), table.name);
  }
});

test("a save stores the batch and returns the same state a later read does", async () => {
  const db = new FakeDatabase(focusStore);
  assert.equal(await readState(db, focusStore), null);
  const saved = await saveOps(db, focusStore, [
    log("req-0001", session("sess-1", { started_at: "2027-01-04T12:00:00-05:00", ended_at: "2027-01-04T12:25:00-05:00" })),
    log("req-0002", session("sess-2", { date: "2027-01-05" }))
  ], noSeed);
  assert.deepEqual(saved.receipts, ["req-0001", "req-0002"]);
  const stored = await readState(db, focusStore);
  assert.deepEqual(stored?.sessions.map(item => item.id), ["sess-2", "sess-1"]);
  assert.equal(stored?.sessions[1].started_at, "2027-01-04T17:00:00.000Z");
  assert.equal(stored?.updated_at, saved.updated_at);
});

test("later saves write only changed rows and always move updated_at forward", async () => {
  const db = new FakeDatabase(focusStore);
  const first = await saveOps(db, focusStore, [log("req-0001", session("sess-1")), log("req-0002", session("sess-2"))], noSeed);
  db.log = [];
  const second = await saveOps(db, focusStore, [{ request_id: "req-0003", action: "delete_session", id: "sess-1" }], noSeed);
  assert.deepEqual(db.writes().map(text => text.split(/[\s(]+/).slice(0, 3).join(" ")), [
    "INSERT INTO focus_settings", "DELETE FROM focus_sessions", "INSERT INTO focus_receipts"
  ]);
  assert.ok(Date.parse(second.updated_at) > Date.parse(first.updated_at));
  assert.deepEqual((await readState(db, focusStore))?.sessions.map(item => item.id), ["sess-2"]);
});

test("a retried request is applied once, and is confirmed even after its receipt ages out", async () => {
  const db = new FakeDatabase(focusStore);
  await saveOps(db, focusStore, [log("req-0001", session("sess-1", { note: "first" }))], noSeed);
  await saveOps(db, focusStore, [log("req-0002", session("sess-1", { note: "second" }))], noSeed);
  db.receipts.push(...Array.from({ length: focusStore.receiptLimit }, (_, i) => ({ request_id: `later-${i}`, error: null })));
  db.log = [];
  const retried = await saveOps(db, focusStore, [log("req-0001", session("sess-1", { note: "first" }))], noSeed);
  assert.equal(retried.sessions[0].note, "second");
  assert.ok(retried.receipts.includes("req-0001"));
  assert.deepEqual(db.writes(), []);
});

test("a rejected Life operation is reported, and a later valid retry clears it", async () => {
  const db = new FakeDatabase(lifeStore);
  const complete: LifeOp = { request_id: "req-done", action: "complete_task", id: "task-1", done: true, date: "2027-01-04" };
  const rejected = await saveOps(db, lifeStore, [complete], noSeed);
  assert.deepEqual(rejected.receipts, []);
  assert.equal(rejected.failures[0].request_id, "req-done");
  assert.equal((await readState(db, lifeStore))?.failures.length, 1);

  const task = {
    id: "task-1", branch_id: "branch-gym", title: "Squat", done: false, completed_date: null, due_date: null,
    is_milestone: false, order: 0, created_at: "2027-01-01T00:00:00.000Z"
  };
  await saveOps(db, lifeStore, [{ request_id: "req-task", action: "upsert_task", task }, complete], noSeed);
  const stored = await readState(db, lifeStore);
  assert.deepEqual(stored?.failures, []);
  assert.deepEqual(stored?.receipts, ["req-task", "req-done"]);
  assert.equal(stored?.tasks[0].completed_date, "2027-01-04");
  assert.equal(stored?.branches.find(branch => branch.id === "branch-gym")?.last_touched, "2027-01-04");
});

test("branch order survives storage", async () => {
  const db = new FakeDatabase(lifeStore);
  const ids = emptyLifeData().branches.map(branch => branch.id).reverse();
  await saveOps(db, lifeStore, [{ request_id: "req-sort", action: "reorder_branches", ids }], noSeed);
  assert.deepEqual((await readState(db, lifeStore))?.branches.map(branch => branch.id), ids);
});

test("life_top3 enforces FK ordering, handles UNIQUE slot shifts/swaps, and cascades on task delete", async () => {
  const db = new FakeDatabase(lifeStore);
  const makeTask = (id: string, title: string) => ({
    id, branch_id: "branch-gym", title, done: false, completed_date: null, due_date: null,
    is_milestone: false, order: 0, created_at: "2027-01-01T00:00:00.000Z"
  });

  // Create tasks and pin all 3 in a single batch (life_tasks must be written before life_top3).
  await saveOps(db, lifeStore, [
    { request_id: "req-t1", action: "upsert_task", task: makeTask("task-1", "Squat") },
    { request_id: "req-t2", action: "upsert_task", task: makeTask("task-2", "Bench") },
    { request_id: "req-t3", action: "upsert_task", task: makeTask("task-3", "Run") },
    { request_id: "req-pin", action: "set_top3", top3: [{ task_id: "task-1" }, { task_id: "task-2" }, { task_id: "task-3" }] }
  ], noSeed);
  assert.deepEqual(
    [...db.tables.get("life_top3")!.values()].sort((a, b) => Number(a.slot) - Number(b.slot)),
    [{ slot: 1, task_id: "task-1" }, { slot: 2, task_id: "task-2" }, { slot: 3, task_id: "task-3" }]
  );

  // Removing slot 1 shifts task-2 -> slot 1 and task-3 -> slot 2 without tripping UNIQUE(task_id).
  await saveOps(db, lifeStore, [
    { request_id: "req-shift", action: "set_top3", top3: [{ task_id: "task-2" }, { task_id: "task-3" }] }
  ], noSeed);
  assert.deepEqual((await readState(db, lifeStore))?.top3, [{ task_id: "task-2" }, { task_id: "task-3" }]);

  // Swapping slot 1 and slot 2 also avoids transient UNIQUE(task_id) collisions.
  await saveOps(db, lifeStore, [
    { request_id: "req-swap", action: "set_top3", top3: [{ task_id: "task-3" }, { task_id: "task-2" }] }
  ], noSeed);
  assert.deepEqual((await readState(db, lifeStore))?.top3, [{ task_id: "task-3" }, { task_id: "task-2" }]);

  // Deleting a pinned task cascades from life_top3 and compacts remaining slots cleanly.
  await saveOps(db, lifeStore, [
    { request_id: "req-del-t3", action: "delete_task", id: "task-3" }
  ], noSeed);
  assert.deepEqual(
    [...db.tables.get("life_top3")!.values()],
    [{ slot: 1, task_id: "task-2" }]
  );
  assert.deepEqual((await readState(db, lifeStore))?.top3, [{ task_id: "task-2" }]);

  // Deleting a pinned task and pinning a brand-new task in the same batch succeeds with FK + UNIQUE intact.
  await saveOps(db, lifeStore, [
    { request_id: "req-del-t2", action: "delete_task", id: "task-2" },
    { request_id: "req-t4", action: "upsert_task", task: makeTask("task-4", "Swim") },
    { request_id: "req-pin4", action: "set_top3", top3: [{ task_id: "task-4" }, { task_id: "task-1" }] }
  ], noSeed);
  assert.deepEqual((await readState(db, lifeStore))?.top3, [{ task_id: "task-4" }, { task_id: "task-1" }]);
});

test("life_daily_top3 enforces strict FK + UNIQUE slots and cascades alongside life_top3", async () => {
  const db = new FakeDatabase(lifeStore);
  const makeTask = (id: string, title: string) => ({
    id, branch_id: "branch-work", title, done: false, completed_date: null, due_date: null,
    is_milestone: false, order: 0, created_at: "2027-01-01T00:00:00.000Z"
  });

  // Same task (task-1) can be pinned in both Weekly Top 3 and Daily Top 3 simultaneously.
  await saveOps(db, lifeStore, [
    { request_id: "req-t1", action: "upsert_task", task: makeTask("task-1", "Weekly anchor") },
    { request_id: "req-t2", action: "upsert_task", task: makeTask("task-2", "Daily sprint") },
    { request_id: "req-t3", action: "upsert_task", task: makeTask("task-3", "Follow up") },
    { request_id: "req-weekly", action: "set_top3", top3: [{ task_id: "task-1" }] },
    { request_id: "req-daily", action: "set_daily_top3", top3: [{ task_id: "task-1" }, { task_id: "task-2" }, { task_id: "task-3" }] }
  ], noSeed);
  assert.deepEqual(
    [...db.tables.get("life_daily_top3")!.values()].sort((a, b) => Number(a.slot) - Number(b.slot)),
    [{ slot: 1, task_id: "task-1" }, { slot: 2, task_id: "task-2" }, { slot: 3, task_id: "task-3" }]
  );

  // Reordering daily slots avoids transient UNIQUE(task_id) collisions without touching weekly Top 3.
  await saveOps(db, lifeStore, [
    { request_id: "req-swap-daily", action: "set_daily_top3", top3: [{ task_id: "task-3" }, { task_id: "task-1" }] }
  ], noSeed);
  const afterSwap = await readState(db, lifeStore);
  assert.deepEqual(afterSwap?.daily_top3, [{ task_id: "task-3" }, { task_id: "task-1" }]);
  assert.deepEqual(afterSwap?.top3, [{ task_id: "task-1" }]);

  // Deleting task-1 cascades out of BOTH life_top3 and life_daily_top3 and compacts slots cleanly.
  await saveOps(db, lifeStore, [
    { request_id: "req-del-t1", action: "delete_task", id: "task-1" }
  ], noSeed);
  assert.deepEqual([...db.tables.get("life_top3")!.values()], []);
  assert.deepEqual([...db.tables.get("life_daily_top3")!.values()], [{ slot: 1, task_id: "task-3" }]);
  const afterDelete = await readState(db, lifeStore);
  assert.deepEqual(afterDelete?.top3, []);
  assert.deepEqual(afterDelete?.daily_top3, [{ task_id: "task-3" }]);
});

test("Muse root logs never replace a day that is already saved in Postgres", async () => {
  const db = new FakeDatabase(lifeStore);
  const logRoot = (id: string, note: string): LifeOp => ({
    request_id: `req-${id}`, action: "log_root",
    log: { id, root_id: "root-body", date: "2026-12-25", note, created_at: "2026-12-25T10:00:00.000Z" }
  });
  await saveOps(db, lifeStore, [logRoot("log-owner", "Leg day")], noSeed);
  const saved = await saveOps(db, { ...lifeStore, apply: applyMuseOps }, [logRoot("log-muse", "")], noSeed);
  assert.deepEqual(saved.root_logs.map(log => [log.id, log.note]), [["log-owner", "Leg day"]]);
  assert.deepEqual((await readState(db, lifeStore))?.root_logs, saved.root_logs);
});

test("root rule persists through Postgres storage and decodes legacy rows missing rule", async () => {
  const db = new FakeDatabase(lifeStore);
  const sleep = emptyLifeData().roots[0];
  await saveOps(db, lifeStore, [{
    request_id: "req-rule",
    action: "upsert_root",
    root: { ...sleep, rule: "In bed by 11pm · 7h+ sleep" }
  }], noSeed);
  assert.equal((await readState(db, lifeStore))?.roots[0].rule, "In bed by 11pm · 7h+ sleep");

  // Simulate an older Postgres row returned before the rule column was populated.
  const storedRow = db.tables.get("life_roots")!.get(sleep.id)!;
  delete storedRow.rule;
  assert.equal((await readState(db, lifeStore))?.roots[0].rule, "");
});

test("lifeStore.fromRows sanitizes out-of-band Postgres text anomalies while writes stay strict", async () => {
  const db = new FakeDatabase(lifeStore);
  const task = {
    id: "task-1", branch_id: "branch-gym", title: "Squat", done: false, completed_date: null, due_date: null,
    is_milestone: false, order: 0, created_at: "2027-01-01T00:00:00.000Z"
  };
  const person = {
    id: "person-1", name: "Sam", direction: "reach_out" as const, branch_id: "branch-gym", topic: "Check in",
    follow_up_date: "2027-01-05", done: false, completed_date: null
  };
  await saveOps(db, lifeStore, [
    { request_id: "req-init-task", action: "upsert_task", task },
    { request_id: "req-init-person", action: "upsert_person", person }
  ], noSeed);

  // Inject out-of-band SQL anomalies directly into persisted rows.
  const branchRow = db.tables.get("life_branches")!.get("branch-gym")!;
  branchRow.notes = `Line 1\r\nLine 2\x00\t${"x".repeat(2500)}`;
  const rootRow = db.tables.get("life_roots")!.get("root-sleep")!;
  rootRow.rule = `Rule line 1\nRule line 2\t${"r".repeat(200)}`;
  const taskRow = db.tables.get("life_tasks")!.get("task-1")!;
  taskRow.title = `Title\nwith newline\x07 ${"t".repeat(200)}`;
  const personRow = db.tables.get("life_people")!.get("person-1")!;
  personRow.topic = `Topic\r\nline 2 ${"p".repeat(250)}`;

  const state = await readState(db, lifeStore);
  assert.ok(state);
  const gym = state.branches.find(b => b.id === "branch-gym")!;
  assert.ok(gym.notes.startsWith("Line 1\nLine 2 "));
  assert.ok(!gym.notes.includes("\x00"));
  assert.ok(!gym.notes.includes("\t"));
  assert.equal([...gym.notes].length, 2000);
  const sleep = state.roots.find(r => r.id === "root-sleep")!;
  assert.ok(!sleep.rule.includes("\n"));
  assert.equal([...sleep.rule].length, 120);
  assert.equal([...state.tasks[0].title].length, 160);
  assert.ok(!state.tasks[0].title.includes("\n"));
  assert.equal([...state.people[0].topic].length, 200);
  assert.ok(!state.people[0].topic.includes("\n"));
  // The sanitized state passes strict parseLifeData (as the client does).
  assert.deepEqual(parseLifeData(JSON.parse(JSON.stringify(state))), state);

  // Subsequent normal writes still succeed against a DB with sanitized rows.
  await saveOps(db, lifeStore, [{
    request_id: "req-after-anomaly",
    action: "complete_task",
    id: "task-1",
    done: true,
    date: "2027-01-06"
  }], noSeed);
  assert.equal((await readState(db, lifeStore))?.tasks[0].done, true);

  // Incoming API writes remain strict and reject overlong / control-char payloads.
  assert.throws(() => validateLifeOp({
    request_id: "req-overlong",
    action: "upsert_branch",
    branch: { ...gym, notes: "x".repeat(2001) }
  }));
});

test("focusStore.fromRows sanitizes out-of-band text anomalies while focus writes stay strict", async () => {
  const db = new FakeDatabase(focusStore);
  await saveOps(db, focusStore, [log("req-0001", session("sess-1"))], noSeed);

  const settingsRow = db.tables.get("focus_settings")!.get(1)!;
  settingsRow.sprint_label = `Sprint\nLabel\x00 ${"s".repeat(100)}`;
  const sessionRow = db.tables.get("focus_sessions")!.get("sess-1")!;
  sessionRow.note = `Line 1\r\nLine 2\t\x07${"n".repeat(300)}`;

  const state = await readState(db, focusStore);
  assert.ok(state);
  assert.ok(!state.settings.sprint_label.includes("\n"));
  assert.ok(!state.settings.sprint_label.includes("\x00"));
  assert.equal(state.settings.sprint_label.length, 60);
  assert.ok(!state.sessions[0].note.includes("\n"));
  assert.equal(state.sessions[0].note.length, 200);
  assert.deepEqual(parseFocusData(JSON.parse(JSON.stringify(state))), state);

  assert.throws(() => validateFocusOp(log("req-bad-note", session("sess-2", { note: "n".repeat(201) }))));
});

test("a failed write rolls the whole batch back", async () => {
  const db = new FakeDatabase(focusStore);
  await saveOps(db, focusStore, [log("req-0001", session("sess-1"))], noSeed);
  const before = await readState(db, focusStore);
  db.failOn = /^INSERT INTO focus_receipts/;
  await assert.rejects(saveOps(db, focusStore, [log("req-0002", session("sess-2"))], noSeed), /connection lost/);
  db.failOn = null;
  assert.deepEqual(await readState(db, focusStore), before);
});

test("the first save keeps history from the existing publication, and only the first", async () => {
  const db = new FakeDatabase(focusStore);
  const published: FocusData = { ...emptyFocusData("2027-01-01T00:00:00.000Z"), sessions: [session("sess-old")], receipts: ["req-prev"] };
  let seeds = 0;
  const seed = async () => { seeds += 1; return published; };
  await saveOps(db, focusStore, [log("req-prev", session("sess-dup")), log("req-0001", session("sess-new"))], seed);
  await saveOps(db, focusStore, [log("req-0002", session("sess-third"))], seed);
  const stored = await readState(db, focusStore);
  assert.deepEqual(stored?.sessions.map(item => item.id).sort(), ["sess-new", "sess-old", "sess-third"]);
  assert.deepEqual(stored?.receipts, ["req-prev", "req-0001", "req-0002"]);
  assert.equal(seeds, 1);
});

test("imports are repeatable and overwrite stored data only when asked", async () => {
  const db = new FakeDatabase(focusStore);
  const file: FocusData = { ...emptyFocusData(), sessions: [session("sess-1"), session("sess-2")] };
  assert.equal(await importState(db, focusStore, file), "imported");
  await saveOps(db, focusStore, [log("req-0001", session("sess-3"))], noSeed);
  assert.equal(await importState(db, focusStore, file), "skipped");
  assert.equal((await readState(db, focusStore))?.sessions.length, 3);
  assert.equal(await importState(db, focusStore, file, true), "replaced");
  assert.deepEqual((await readState(db, focusStore))?.sessions.map(item => item.id).sort(), ["sess-1", "sess-2"]);
});

const originalEnv = { ...process.env };
afterEach(() => { process.env = { ...originalEnv }; });

test("without DATABASE_URL both save routes still use the local JSON files", async () => {
  // `server-only` throws outside a React server build; the routes under test are server code.
  const require = createRequire(__filename);
  const id = require.resolve("server-only");
  require.cache[id] = { id, filename: id, loaded: true, exports: {} } as never;
  const directory = await mkdtemp(path.join(tmpdir(), "atlas-dual-"));
  process.env.ATLAS_MODE = "local";
  process.env.ATLAS_PUBLICATION_DIR = directory;
  try {
    assert.equal(isPostgresEnabled({ DATABASE_URL: "postgres://localhost/atlas" }), true);
    for (const value of [undefined, "", "  "]) assert.equal(isPostgresEnabled({ DATABASE_URL: value }), false);
    delete process.env.DATABASE_URL;

    const batches = {
      focus: [log("req-0001", session("sess-1"))],
      life: [{ request_id: "req-0001", action: "delete_branch", id: "branch-trading" }]
    };
    const routes = { focus: await import("../app/focus/save/route"), life: await import("../app/life/save/route") };
    for (const name of ["focus", "life"] as const) {
      const response = await routes[name].POST(new Request(`http://localhost/${name}/save`, {
        method: "POST", headers: { host: "localhost", origin: "http://localhost" }, body: JSON.stringify({ ops: batches[name] })
      }));
      assert.equal(response.status, 200);
      assert.equal((await response.json()).status, "saved");
      const file = JSON.parse(await readFile(path.join(directory, `${name}.json`), "utf8"));
      assert.deepEqual(file.receipts, ["req-0001"]);
    }

    // Overlong branch notes are rejected with HTTP 400 at the POST /life/save boundary.
    const invalidNotes = await routes.life.POST(new Request("http://localhost/life/save", {
      method: "POST", headers: { host: "localhost", origin: "http://localhost" },
      body: JSON.stringify({
        ops: [{
          request_id: "req-overlong-notes",
          action: "upsert_branch",
          branch: { ...emptyLifeData().branches[0], notes: "x".repeat(2001) }
        }]
      })
    }));
    assert.equal(invalidNotes.status, 400);

    // An unreachable database reports an error and leaves the operation queued in the browser.
    process.env.DATABASE_URL = "postgres://atlas@127.0.0.1:1/atlas";
    const response = await routes.focus.POST(new Request("http://localhost/focus/save", {
      method: "POST", headers: { host: "localhost", origin: "http://localhost" },
      body: JSON.stringify({ ops: [log("req-0002", session("sess-2"))] })
    }));
    assert.equal(response.status, 503);
    const file = JSON.parse(await readFile(path.join(directory, "focus.json"), "utf8"));
    assert.deepEqual(file.receipts, ["req-0001"]);

    // Unreachable Postgres also surfaces errors for finance publications instead of silently serving stale files.
    await writeFile(path.join(directory, "link.json"), JSON.stringify({ status: "done" }));
    const { readPublished } = await import("../lib/publication");
    await assert.rejects(readPublished("link.json"));

    delete process.env.DATABASE_URL;
    assert.equal(await readPublished("link.json"), JSON.stringify({ status: "done" }));
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("schema declares all Finance Postgres tables and index", () => {
  for (const table of [
    "finance_metadata",
    "finance_connections",
    "finance_accounts",
    "finance_transactions",
    "finance_publications"
  ]) {
    assert.ok(SCHEMA_STATEMENTS.some(sql => sql.startsWith(`CREATE TABLE IF NOT EXISTS ${table} (`)), table);
  }
  assert.ok(SCHEMA_STATEMENTS.some(sql => sql.includes("finance_transactions_date_idx")));
});

test("readFinancePublication caches payloads by version and returns null before seeding", async () => {
  assert.equal(financePublicationName("finance.json"), "finance");
  assert.equal(financePublicationName("review.json"), "review");
  assert.equal(financePublicationName("link.json"), "link");
  assert.equal(financePublicationName("focus.json"), null);
  assert.equal(financePublicationName("life.json"), null);

  const rows = new Map<string, { version: string; payload: string }>();
  const queries: string[] = [];
  const db: QueryExecutor = {
    query: async (text, values = []) => {
      queries.push(text);
      const name = String(values[0]);
      const entry = rows.get(name);
      if (!entry) return { rows: [] };
      if (text.includes("payload::text")) return { rows: [{ version: entry.version, payload: entry.payload }] };
      return { rows: [{ version: entry.version }] };
    }
  };
  const cache = new BlobCache();

  // Not yet seeded -> returns null so caller falls back to Blob.
  assert.equal(await readFinancePublication(db, cache, "finance"), null);
  assert.equal(queries.length, 1);

  // Seeded -> version check + payload download.
  rows.set("finance", { version: "v1", payload: '{"version":2,"seq":1}' });
  const first = await readFinancePublication(db, cache, "finance");
  assert.deepEqual(first, { etag: "v1", text: '{"version":2,"seq":1}' });
  assert.equal(queries.length, 3);

  // Unchanged version -> only cheap version query runs, payload is served from cache.
  queries.length = 0;
  const cached = await readFinancePublication(db, cache, "finance");
  assert.deepEqual(cached, first);
  assert.deepEqual(queries, ["SELECT version FROM finance_publications WHERE name = $1"]);

  // Updated version -> re-fetches full payload.
  queries.length = 0;
  rows.set("finance", { version: "v2", payload: '{"version":2,"seq":2}' });
  const updated = await readFinancePublication(db, cache, "finance");
  assert.deepEqual(updated, { etag: "v2", text: '{"version":2,"seq":2}' });
  assert.equal(queries.length, 2);
});
