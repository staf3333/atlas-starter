import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, mock, test } from "node:test";
import { createMcpHandler } from "@modelcontextprotocol/server";
import { unstable_doesMiddlewareMatch } from "next/experimental/testing/server";
import { loadBundledDeck } from "../lib/drills/deck";
import { emptyStatsStore } from "../lib/drills/stats";
import { toCoreFinanceData } from "../lib/finance/state";
import { emptyFocusData } from "../lib/focus/types";
import { emptyLifeData, type LifeData, type LifeFocusSummary } from "../lib/life/types";
import { recordMuseAudit, type MuseAuditEntry } from "../lib/mcp/audit";
import { SlidingWindowLimiter, verifyMuseAuth, type MuseScope } from "../lib/mcp/auth";
import { applyMuseOps, createMuseServer, type MuseDependencies } from "../lib/mcp/tools";
import { config as middlewareConfig } from "../middleware";
import { financeFixture } from "./fixtures/finance";

const READ = "read-token-0123456789abcdef0123456789";
const WRITE = "write-token-0123456789abcdef012345678";
const FINANCE = "finance-token-0123456789abcdef0123456";
const ENV = {
  ATLAS_MUSE_ENABLED: "true", ATLAS_MUSE_READ_TOKEN: READ, ATLAS_MUSE_WRITE_TOKEN: WRITE, ATLAS_MUSE_FINANCE_TOKEN: FINANCE
};
// 9pm on Dec 25 in New York, already Dec 26 in UTC.
const NOW = new Date("2026-12-26T02:00:00.000Z");
const TODAY = "2026-12-25";

const originalEnv = { ...process.env };
afterEach(() => {
  process.env = { ...originalEnv };
  mock.restoreAll();
});

function sampleLife(): LifeData {
  const base = emptyLifeData();
  const [first, second] = base.branches;
  const task = {
    branch_id: first.id, title: "Ship review", notes: "", due_date: "2026-12-20", done: false, completed_date: null,
    is_milestone: false, order: 0, created_at: "2026-12-01T00:00:00.000Z"
  };
  const person = {
    name: "Ana", direction: "waiting_on" as const, topic: "Referral", branch_id: null, follow_up_date: "2026-12-24",
    done: false, completed_date: null
  };
  return {
    ...base,
    branches: [{ ...first, notes: "PRIVATE-NOTE" }, { ...second, archived: true }, ...base.branches.slice(2)],
    tasks: [
      { ...task, id: "task-open" },
      { ...task, id: "task-daily", title: "Daily move", due_date: TODAY },
      { ...task, id: "task-done", title: "DONE-TASK", done: true, completed_date: "2026-12-02" },
      { ...task, id: "task-archived", title: "ARCHIVED-TASK", branch_id: second.id }
    ],
    top3: [{ task_id: "task-open" }, { task_id: "task-archived" }],
    daily_top3: [{ task_id: "task-daily" }, { task_id: "task-archived" }],
    people: [
      { ...person, id: "person-open" },
      { ...person, id: "person-done", name: "DONE-PERSON", done: true, completed_date: "2026-12-02" },
      { ...person, id: "person-archived", name: "ARCHIVED-PERSON", branch_id: second.id }
    ],
    root_logs: [{ id: "log-1", root_id: "root-body", date: TODAY, note: "PRIVATE-LOG", created_at: "2026-12-25T10:00:00.000Z" }]
  };
}

function harness(overrides: Partial<MuseDependencies> = {}) {
  const state = { life: sampleLife(), focus: null as LifeFocusSummary | null, audit: [] as MuseAuditEntry[] };
  const deps: MuseDependencies = {
    now: () => NOW,
    readLife: async () => ({ data: state.life, focus: state.focus }),
    readPrep: async () => ({ focus: emptyFocusData(), drills: emptyStatsStore() }),
    readFinance: async () => toCoreFinanceData(financeFixture()),
    writeLife: async ops => (state.life = applyMuseOps(state.life, ops, NOW.toISOString())),
    audit: async entry => void state.audit.push(entry),
    ...overrides
  };
  return { state, deps };
}

type Reply = { result?: { isError?: boolean; content: { text: string }[]; tools?: { name: string; annotations: object }[] }; error?: { code: number } };

const rpcRequest = (method: string, params: object = {}, headers: Record<string, string> = {}) =>
  new Request("http://localhost/api/mcp", {
    method: "POST",
    headers: { host: "localhost", "content-type": "application/json", accept: "application/json, text/event-stream", ...headers },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params })
  });

async function reply(response: Response): Promise<Reply> {
  const text = await response.text();
  return JSON.parse(/^data: (.*)$/m.exec(text)?.[1] ?? text) as Reply;
}

const send = async (deps: MuseDependencies, scope: MuseScope, method: string, params?: object) =>
  reply(await createMcpHandler(() => createMuseServer(scope, deps)).fetch(rpcRequest(method, params)));

/** Calls a tool and returns its JSON, or its message when it reports an error. */
async function call(deps: MuseDependencies, name: string, args: object = {}, scope: MuseScope = "write") {
  const { result } = await send(deps, scope, "tools/call", { name, arguments: args });
  assert.ok(result, `${name} returned a protocol error`);
  const { text } = result.content[0];
  return result.isError ? { error: text } : JSON.parse(text);
}

test("Muse tokens fail closed and map to separate scopes", () => {
  const check = (token: string | null, env: Record<string, string | undefined> = ENV) => {
    const result = verifyMuseAuth(new Headers(token === null ? {} : { authorization: token }), env);
    return result.ok ? result.scope : result.status;
  };
  assert.equal(check(`Bearer ${READ}`), "read");
  assert.equal(check(`bearer ${WRITE}`), "write");
  assert.equal(check(`Bearer ${FINANCE}`), "finance");
  for (const bad of [null, "", READ, `Basic ${READ}`, "Bearer ", `Bearer ${READ}x`, `Bearer ${READ} ${WRITE}`, `Bearer ${"x".repeat(2000)}`]) {
    assert.equal(check(bad), 401);
  }
  const off = [
    {}, { ...ENV, ATLAS_MUSE_ENABLED: undefined }, { ...ENV, ATLAS_MUSE_ENABLED: "false" }, { ATLAS_MUSE_ENABLED: "true" },
    { ATLAS_MUSE_ENABLED: "true", ATLAS_MUSE_READ_TOKEN: "short" }, { ...ENV, ATLAS_MUSE_READ_TOKEN: WRITE },
    { ...ENV, ATLAS_MUSE_FINANCE_TOKEN: READ }, { ...ENV, ATLAS_MUSE_FINANCE_TOKEN: WRITE }
  ];
  for (const env of off) assert.equal(check(`Bearer ${WRITE}`, env), 503);
  assert.equal(check(`Bearer ${WRITE}`, { ...ENV, ATLAS_MUSE_WRITE_TOKEN: undefined }), 401);
  assert.equal(check("Bearer short", { ...ENV, ATLAS_MUSE_WRITE_TOKEN: "short" }), 401);
});

test("the limiter frees a slot once the oldest request leaves the window", () => {
  const limiter = new SlidingWindowLimiter(2, 60_000);
  assert.deepEqual([limiter.retryAfter(0), limiter.retryAfter(10_000), limiter.retryAfter(20_000)], [0, 0, 40]);
  assert.equal(limiter.retryAfter(60_000), 0);
});

test("each token lists and can call only its own tools", async () => {
  const { state, deps } = harness();
  const names = async (scope: MuseScope) => (await send(deps, scope, "tools/list")).result?.tools?.map(tool => tool.name);
  const reads = ["life_get_overview", "prep_get_today"];
  const writes = ["life_add_task", "life_add_person", "life_log_root", "life_complete_task", "life_complete_person"];
  assert.deepEqual(await names("read"), reads);
  assert.deepEqual(await names("write"), [...reads, ...writes]);
  assert.deepEqual(await names("finance"), ["finance_get_spending_pace"]);
  const before = structuredClone(state.life);
  const refused: [MuseScope, string[]][] =
    [["read", [...writes, "finance_get_spending_pace"]], ["write", ["finance_get_spending_pace"]], ["finance", [...reads, ...writes]]];
  for (const [scope, tools] of refused) for (const name of tools) {
    const args = name === "life_complete_task" ? { task_id: "task-open" } : name === "life_log_root" ? { root_id: "root-sleep" } : {};
    assert.equal((await send(deps, scope, "tools/call", { name, arguments: args })).error?.code, -32602, `${scope} ${name}`);
  }
  assert.deepEqual(state.life, before);
});

test("tool annotations describe what each tool really does", async () => {
  const list = async (scope: MuseScope) => (await send(harness().deps, scope, "tools/list")).result?.tools ?? [];
  const tools = [...await list("write"), ...await list("finance")];
  const hints = (readOnlyHint: boolean, idempotentHint: boolean) =>
    ({ readOnlyHint, destructiveHint: false, idempotentHint, openWorldHint: false });
  assert.deepEqual(Object.fromEntries(tools.map(tool => [tool.name, tool.annotations])), {
    life_get_overview: hints(true, true), life_add_task: hints(false, false),
    life_add_person: hints(false, false), life_log_root: hints(false, true),
    life_complete_task: hints(false, true), life_complete_person: hints(false, true),
    prep_get_today: hints(true, true), finance_get_spending_pace: hints(true, true)
  });
});

test("the overview uses the Eastern date and leaves out private, completed, and archived records", async () => {
  const { state, deps } = harness();
  const overview = await call(deps, "life_get_overview");
  assert.equal(overview.today, TODAY);
  assert.deepEqual(overview.daily_top3.map((item: { task_id: string }) => item.task_id), ["task-daily"]);
  assert.deepEqual(overview.weekly_top3.map((item: { task_id: string }) => item.task_id), ["task-open"]);
  assert.deepEqual(overview.top3.map((item: { task_id: string }) => item.task_id), ["task-open"]);
  assert.deepEqual(
    overview.tasks.map((item: { id: string; overdue: boolean }) => [item.id, item.overdue]),
    [["task-open", true], ["task-daily", false]]
  );
  assert.deepEqual(overview.people.map((item: { id: string; due: string }) => [item.id, item.due]), [["person-open", "overdue"]]);
  assert.equal(overview.branches.some((branch: { id: string }) => branch.id === state.life.branches[1].id), false);
  assert.doesNotMatch(JSON.stringify(overview), /PRIVATE|DONE-|ARCHIVED-/);
  assert.match((await call(deps, "life_get_overview", { include_completed: true })).error, /include_completed/);
});

test("the overview counts Focus sessions and weekly reviews toward their automatic roots", async () => {
  const { state, deps } = harness();
  const auto = async () => {
    const overview = await call(deps, "life_get_overview");
    return ["root-focus", "root-review"].map(id => overview.roots.find((root: { id: string }) => root.id === id).logged_today);
  };
  assert.deepEqual(await auto(), [false, false]);
  state.focus = { days: [{ date: TODAY, sessions: 1, prep_minutes: 25, work_minutes: 0 }] };
  state.life.reviews = [{ id: "review-1", date: TODAY, week_of: TODAY, wins: {}, top3_titles: [], notes: "" }];
  assert.deepEqual(await auto(), [true, true]);
  assert.equal((await call(deps, "life_log_root", { root_id: "root-focus" })).already_logged, true);
  assert.match((await call(deps, "life_log_root", { root_id: "root-focus", date: "2026-12-24" })).error, /automatically/);
  assert.equal(state.life.root_logs.length, 1);
});

test("life_add_task adds a dated task and rejects archived branches and unknown fields", async () => {
  const { state, deps } = harness();
  const [active, archived] = state.life.branches;
  const { task_id } = await call(deps, "life_add_task", { branch_id: active.id, title: "  Call bank ", due_date: "2026-12-30" });
  const added = state.life.tasks.find(task => task.id === task_id);
  assert.deepEqual([added?.title, added?.due_date, added?.is_milestone, added?.done], ["Call bank", "2026-12-30", false, false]);
  const count = state.life.tasks.length;
  for (const args of [
    { branch_id: archived.id, title: "x" }, { branch_id: "nope", title: "x" }, { branch_id: active.id, title: "  " },
    { branch_id: active.id, title: "x", due_date: "2026-02-30" }, { branch_id: active.id, title: "x", request_id: "req-0001" },
    { branch_id: active.id, title: "line\nbreak" }
  ]) assert.ok((await call(deps, "life_add_task", args)).error, JSON.stringify(args));
  assert.equal(state.life.tasks.length, count);
});

test("life_add_person always creates and can never overwrite someone", async () => {
  const { state, deps } = harness();
  const before = structuredClone(state.life.people);
  const input = { name: "Ana", direction: "reach_out", follow_up_date: "2026-12-30" };
  assert.match((await call(deps, "life_add_person", { ...input, id: "person-open" })).error, /id/);
  const first = await call(deps, "life_add_person", input);
  const second = await call(deps, "life_add_person", input);
  assert.notEqual(first.person_id, second.person_id);
  assert.equal(state.life.people.length, before.length + 2);
  for (const person of before) assert.deepEqual(state.life.people.find(item => item.id === person.id), person);
  assert.ok((await call(deps, "life_add_person", { ...input, branch_id: state.life.branches[1].id })).error);
});

test("life_log_root logs once, keeps an existing note, and refuses future dates", async () => {
  const { state, deps } = harness();
  assert.equal((await call(deps, "life_log_root", { root_id: "root-body", note: "overwrite" })).already_logged, true);
  assert.equal((await call(deps, "life_log_root", { root_id: "root-sleep" })).logged, true);
  assert.equal((await call(deps, "life_log_root", { root_id: "root-sleep" })).already_logged, true);
  // Dec 26 is today in UTC but tomorrow for the owner.
  assert.match((await call(deps, "life_log_root", { root_id: "root-sleep", date: "2026-12-26" })).error, /future/);
  assert.match((await call(deps, "life_log_root", { root_id: "nope" })).error, /Unknown root_id/);
  assert.deepEqual(state.life.root_logs.map(log => [log.root_id, log.date, log.note]),
    [["root-body", TODAY, "PRIVATE-LOG"], ["root-sleep", TODAY, ""]]);
});

test("a root logged between Muse's read and write keeps its note", async () => {
  const { state, deps } = harness();
  const stale = { ...sampleLife(), root_logs: [] };
  const result = await call({ ...deps, readLife: async () => ({ data: stale, focus: null }) }, "life_log_root", { root_id: "root-body" });
  assert.equal(result.already_logged, true);
  assert.deepEqual(state.life.root_logs.map(log => log.note), ["PRIVATE-LOG"]);
});

test("completing marks open items done today and leaves finished ones alone", async () => {
  const { state, deps } = harness();
  const before = structuredClone(state.life);
  assert.deepEqual(await call(deps, "life_complete_task", { task_id: "task-open" }),
    { saved: true, already_done: false, task_id: "task-open", completed_date: TODAY });
  assert.deepEqual(await call(deps, "life_complete_person", { person_id: "person-open" }),
    { saved: true, already_done: false, person_id: "person-open", completed_date: TODAY });
  assert.deepEqual(await call(deps, "life_complete_task", { task_id: "task-done" }),
    { saved: true, already_done: true, task_id: "task-done", completed_date: "2026-12-02" });
  assert.deepEqual(await call(deps, "life_complete_person", { person_id: "person-done" }),
    { saved: true, already_done: true, person_id: "person-done", completed_date: "2026-12-02" });
  assert.match((await call(deps, "life_complete_task", { task_id: "nope" })).error, /Unknown task_id/);
  assert.match((await call(deps, "life_complete_person", { person_id: "nope" })).error, /Unknown person_id/);
  assert.match((await call(deps, "life_complete_task", { task_id: "task-open", done: false })).error, /done/);

  const byId = (life: LifeData) => Object.fromEntries([...life.tasks, ...life.people].map(item => [item.id, item]));
  const done = { done: true, completed_date: TODAY }, was = byId(before);
  assert.deepEqual(byId(state.life), {
    ...was, "task-open": { ...was["task-open"], ...done }, "person-open": { ...was["person-open"], ...done }
  });
  assert.deepEqual(state.life.failures, []);
  assert.deepEqual(state.audit.map(entry => [entry.outcome, entry.entity_ids]), [
    ["ok", ["task-open"]], ["ok", ["person-open"]], ["ok", []], ["ok", []], ["rejected", []], ["rejected", []]
  ]);
});

test("changes made between Muse's read and its completion survive", async () => {
  const { state, deps } = harness();
  const stale = { ...deps, readLife: async () => ({ data: sampleLife(), focus: null }) };
  const edit = { topic: "Edited meanwhile", follow_up_date: "2027-01-05", branch_id: state.life.branches[0].id };
  const person = () => state.life.people.find(item => item.id === "person-open")!;
  const task = () => state.life.tasks.find(item => item.id === "task-open")!;
  Object.assign(person(), edit);
  assert.equal((await call(stale, "life_complete_person", { person_id: "person-open" })).already_done, false);
  assert.deepEqual(person(), { ...person(), ...edit, done: true, completed_date: TODAY });

  Object.assign(task(), { done: true, completed_date: "2026-12-24" });
  person().completed_date = "2026-12-24";
  for (const [name, args] of [["life_complete_task", { task_id: "task-open" }], ["life_complete_person", { person_id: "person-open" }]] as const) {
    const result = await call(stale, name, args);
    assert.deepEqual([result.already_done, result.completed_date], [true, "2026-12-24"], name);
  }
  assert.equal(task().completed_date, "2026-12-24");

  state.life.tasks = [];
  assert.match((await call(stale, "life_complete_task", { task_id: "task-open" })).error, /no longer exists/);
});

test("prep_get_today totals today's Focus and suggests the weakest drill categories", async () => {
  const focus = emptyFocusData();
  Object.assign(focus.settings, { sprint_label: "Interview sprint", sprint_end_date: "2026-12-30" });
  const session = (id: string, date: string, category: string, minutes: number) => ({
    id, category, note: "PRIVATE-NOTE", date, started_at: `${date}T15:00:00.000Z`, ended_at: `${date}T16:00:00.000Z`,
    duration_minutes: minutes, preset: "Manual", source: "manual" as const
  });
  const prep = focus.settings.categories.find(name => !focus.settings.work_categories.includes(name))!;
  focus.sessions = [session("s-1", TODAY, prep, 30), session("s-2", "2026-12-24", prep, 600),
    session("s-3", TODAY, focus.settings.work_categories[0], 45)];

  // Master everything except three categories, each a different kind of weak.
  const drills = emptyStatsStore();
  const deck = loadBundledDeck();
  const stats = (gotIt: number, missed: number, streak: number) =>
    ({ seen: gotIt + missed, gotIt, missed, streak, lastSeenAt: null, lastMissedAt: null });
  for (const card of deck) {
    if (card.category === "system-design") continue;
    drills.cards[card.id] = card.category === "python-fundamentals" ? stats(1, 3, 0) : stats(2, 0, 2);
  }
  const algo = deck.find(card => card.category === "algorithms")!;
  drills.cards[algo.id] = stats(1, 1, 0);

  const { deps } = harness({ readPrep: async () => ({ focus, drills }) });
  const result = await call(deps, "prep_get_today", {}, "read");
  const goal = focus.settings.daily_goal_minutes;
  assert.equal(result.date, TODAY);
  assert.deepEqual(result.focus.prep, { today_minutes: 30, goal_minutes: goal, remaining_minutes: goal - 30, goal_met: false });
  assert.equal(result.focus.work.today_minutes, 45);
  assert.deepEqual([result.focus.sprint.label, result.focus.sprint.end_date], ["Interview sprint", "2026-12-30"]);
  const size = (category: string) => deck.filter(card => card.category === category).length;
  assert.deepEqual([result.drills.total_cards, result.drills.seen_cards, result.drills.mastered_cards],
    [deck.length, deck.length - size("system-design"), deck.length - size("system-design") - size("python-fundamentals") - 1]);
  assert.deepEqual(result.drills.suggested_categories.map((item: { category: string; unseen_cards: number; weak_cards: number }) =>
    [item.category, item.unseen_cards, item.weak_cards]),
  [["Python Fundamentals", 0, size("python-fundamentals")], ["System Design", size("system-design"), 0], ["Algorithms", 0, 1]]);
  assert.equal(result.drills.suggested_categories[0].accuracy_pct, 25);
  assert.doesNotMatch(JSON.stringify(result), /PRIVATE/);
});

test("finance_get_spending_pace returns only coarse totals from the core snapshot", async () => {
  const full = financeFixture();
  Object.assign(full.spending, { as_of: "2026-09-15" });
  full.spending.monthly[1].payroll_cents = 777700;
  full.review_inbox = { categories: 2, matches: 1, claims: 0, connections: 0, total: 3 };
  const core = toCoreFinanceData(full);
  assert.equal(core.transactions.some(row => row.date.startsWith("2026-08")), false);
  const pace = (now: string, data: typeof core | null = core) =>
    call(harness({ now: () => new Date(now), readFinance: async () => data }).deps, "finance_get_spending_pace", {}, "finance");
  const expected = {
    month: "2026-09", as_of_date: "2026-09-15", day_of_month: 15, days_in_month: 30, posted_spending_usd: 50,
    prior_closed_monthly_avg_usd: 300, expected_pace_to_date_usd: 150, delta_vs_pace_usd: -100, pace_pct: 33,
    review_inbox_count: 3, generated_at: core.generated_at
  };
  assert.deepEqual(await pace("2026-09-16T16:00:00Z"), expected);

  // 9pm on Sep 30 in New York: the sync already stamped October, but September is not over.
  const evening = { ...core, spending: { ...core.spending, as_of: "2026-10-01" } };
  const { month, as_of_date, posted_spending_usd } = await pace("2026-10-01T01:00:00Z", evening);
  assert.deepEqual([month, as_of_date, posted_spending_usd], ["2026-09", "2026-09-30", 50]);

  // With no closed month to average, the app compares with net pay. Muse must not see it.
  const noAverage = { ...core, spending: { ...core.spending, monthly: core.spending.monthly.slice(1) } };
  assert.deepEqual(await pace("2026-09-16T16:00:00Z", noAverage), {
    ...expected, prior_closed_monthly_avg_usd: null, expected_pace_to_date_usd: null, delta_vs_pace_usd: null, pace_pct: null
  });
  assert.match((await pace("2026-09-16T16:00:00Z", null)).error, /no Finance data/);
});

test("the audit log records outcomes and new IDs, never what was typed", async () => {
  const { state, deps } = harness();
  const branch_id = state.life.branches[0].id;
  const { task_id } = await call(deps, "life_add_task", { branch_id, title: "SECRET-TITLE" });
  await call(deps, "life_add_task", { branch_id: "SECRET-BRANCH", title: "SECRET-TITLE" });
  assert.deepEqual(state.audit, [
    { tool: "life_add_task", scope: "write", outcome: "ok", entity_ids: [task_id] },
    { tool: "life_add_task", scope: "write", outcome: "rejected", entity_ids: [] }
  ]);

  const queries: { text: string; values?: unknown[] }[] = [];
  await recordMuseAudit({ query: async (text, values) => (queries.push({ text, values }), { rows: [] }) }, state.audit[0]);
  assert.deepEqual(queries.map(query => query.values), [["life_add_task", "write", "ok", [task_id]]]);
  assert.match(queries[0].text, /DELETE FROM mcp_audit_log WHERE created_at < now\(\) - INTERVAL '90 days'/);
});

test("database errors are masked, and a failed audit does not undo a finished write", async () => {
  const errors = mock.method(console, "error", () => undefined);
  const broken = harness({ readLife: async () => { throw new Error("SECRET db.neon.tech refused"); } });
  assert.match((await call(broken.deps, "life_get_overview")).error, /could not complete/);
  assert.equal(broken.state.audit[0].outcome, "error");
  const unaudited = harness({ audit: async () => { throw new Error("SECRET audit down"); } });
  assert.equal((await call(unaudited.deps, "life_log_root", { root_id: "root-sleep" })).logged, true);
  assert.doesNotMatch(JSON.stringify(errors.mock.calls.map(item => item.arguments)), /SECRET/);
});

test("the middleware skips only the exact MCP and webhook paths", () => {
  const guarded = (url: string) => unstable_doesMiddlewareMatch({ config: middlewareConfig, url });
  for (const url of ["/api/mcp", "/api/mcp?x=1", "/finance/webhook"]) assert.equal(guarded(url), false, url);
  for (const url of [
    "/api/mcp/x", "/api/mcpx", "/api/mcp.json", "/api", "/finance/webhook/x", "/finance/webhooks",
    "/life/data", "/focus/data", "/drills/data", "/finance/data", "/api/mcp/../../life/data"
  ]) assert.equal(guarded(url), true, url);
});

test("the /api/mcp route enforces auth, origin, size, batching, and rate limits", async () => {
  const require = createRequire(__filename);
  const id = require.resolve("server-only");
  require.cache[id] = { id, filename: id, loaded: true, exports: {} } as never;
  const directory = await mkdtemp(path.join(tmpdir(), "atlas-mcp-"));
  Object.assign(process.env, ENV, { ATLAS_MODE: "local", ATLAS_PUBLICATION_DIR: directory });
  delete process.env.DATABASE_URL;
  const warnings = mock.method(console, "warn", () => undefined);
  try {
    const route = await import("../app/api/mcp/route");
    const bearer = (token: string, extra: Record<string, string> = {}) => ({ authorization: `Bearer ${token}`, ...extra });
    const raw = (body: string) => new Request("http://localhost/api/mcp", { method: "POST", headers: { host: "localhost", ...bearer(WRITE) }, body });

    // More refusals than the limit allows: strangers cannot use up Muse's quota.
    for (let index = 0; index < 35; index += 1) {
      assert.equal((await route.POST(rpcRequest("ping", {}, bearer("SECRET-WRONG-TOKEN")))).status, 401);
    }
    const anonymous = await route.POST(rpcRequest("ping"));
    assert.equal(anonymous.status, 401);
    assert.match(anonymous.headers.get("www-authenticate") ?? "", /^Bearer/);
    assert.equal(warnings.mock.calls.length, 36);
    assert.doesNotMatch(JSON.stringify(warnings.mock.calls.map(item => item.arguments)), /SECRET/);

    for (const origin of ["https://evil.example", "null"]) {
      assert.equal((await route.POST(rpcRequest("ping", {}, bearer(WRITE, { origin })))).status, 403);
    }
    for (const method of [route.GET, route.DELETE]) {
      const response = method();
      assert.deepEqual([response.status, response.headers.get("allow")], [405, "POST"]);
    }
    assert.equal((await route.POST(raw(`"${"x".repeat(64 * 1024)}"`))).status, 413);
    assert.equal((await route.POST(raw("{"))).status, 400);
    assert.equal((await route.POST(raw('[{"jsonrpc":"2.0","id":1,"method":"ping"}]'))).status, 400);

    await writeFile(path.join(directory, "life.json"), JSON.stringify(sampleLife()));
    const add = (token: string) => route.POST(rpcRequest("tools/call", {
      name: "life_add_task", arguments: { branch_id: sampleLife().branches[0].id, title: "From Muse" }
    }, bearer(token, { origin: "http://localhost" })));
    assert.equal((await reply(await add(READ))).error?.code, -32602);
    const saved = await add(WRITE);
    assert.equal(saved.status, 200);
    assert.match(saved.headers.get("cache-control") ?? "", /no-store/);
    assert.equal((await reply(saved)).result?.isError, undefined);
    const file = JSON.parse(await readFile(path.join(directory, "life.json"), "utf8")) as LifeData;
    assert.deepEqual(file.tasks.map(task => task.title).filter(title => title === "From Muse"), ["From Muse"]);

    // The real Finance and prep readers, against whatever an unpublished Atlas has.
    const tool = async (token: string, name: string) =>
      (await reply(await route.POST(rpcRequest("tools/call", { name, arguments: {} }, bearer(token))))).result;
    assert.match((await tool(FINANCE, "finance_get_spending_pace"))?.content[0].text ?? "", /no Finance data/);
    assert.equal((await tool(READ, "prep_get_today"))?.isError, undefined);

    // Ping must work while the database is unreachable, so it never wakes Neon.
    process.env.DATABASE_URL = "postgres://atlas@127.0.0.1:1/atlas";
    assert.deepEqual((await reply(await route.POST(rpcRequest("ping", {}, bearer(READ))))).result, {});

    let limited = await route.POST(rpcRequest("ping", {}, bearer(READ)));
    for (let index = 0; index < 30 && limited.status === 200; index += 1) limited = await route.POST(rpcRequest("ping", {}, bearer(READ)));
    assert.equal(limited.status, 429);
    assert.ok(Number(limited.headers.get("retry-after")) > 0);

    process.env.ATLAS_MUSE_ENABLED = "false";
    assert.equal((await route.POST(rpcRequest("ping", {}, bearer(WRITE)))).status, 503);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
