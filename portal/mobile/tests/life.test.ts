import { readFileSync } from "node:fs";
import test from "node:test";
import assert from "node:assert/strict";
import { applyLifeOps } from "atlas-life/decoder";
import { buildQuickTask, buildRootToggleAction, nextAction, peopleGroups, resolvedTop3, rootStatuses, todayTasks } from "atlas-life/analytics";
import { emptyLifeData, type LifeData, type LifeOp } from "atlas-life/types";
import { makeOp, project, rejection } from "../src/lib/life-engine";
import { enqueue, flush } from "../src/lib/pending";
import { HttpError, isRejection } from "../src/lib/http-errors";

const TODAY = "2026-12-26";
const NOW = "2026-12-26T10:00:00.000Z";
const base = (): LifeData => emptyLifeData(NOW);
let n = 0;
const id = (prefix: string) => `${prefix}-${++n}`;

function withTask(): { data: LifeData; taskId: string } {
  const task = buildQuickTask({ id: "task-a", title: "Ship the timer", branchId: "branch-coding", dueToday: true, today: TODAY, nowIso: NOW })!;
  return { data: applyLifeOps(base(), [makeOp({ action: "upsert_task", task }, id("req"))], NOW), taskId: task.id };
}

test("a quick task shows up as due today and as its branch's next action, and rejects empty input", () => {
  const { data } = withTask();
  assert.equal(todayTasks(data, TODAY).length, 1);
  assert.equal(nextAction(data, "branch-coding")?.title, "Ship the timer");
  assert.equal(buildQuickTask({ id: "x", title: "  ", branchId: "branch-coding", dueToday: false, today: TODAY, nowIso: NOW }), null);
});

test("completing a task is projected instantly from the pending queue, without touching server data", () => {
  const { data, taskId } = withTask();
  const op = makeOp({ action: "complete_task", id: taskId, done: true, date: TODAY }, "req-done");
  const view = project(data, [op]);
  assert.equal(view.tasks.find(t => t.id === taskId)?.done, true);
  assert.equal(data.tasks.find(t => t.id === taskId)?.done, false);
  assert.equal(project(data, []), data);
});

test("toggling a pinned Top 3 task checks it off; a deleted task is reported instead of queued", () => {
  const { data, taskId } = withTask();
  const pinned = applyLifeOps(data, [makeOp({ action: "set_daily_top3", top3: [{ task_id: taskId }] }, "req-pin")], NOW);
  assert.equal(resolvedTop3(pinned, "daily").length, 1);
  const toggle = makeOp({ action: "toggle_top3", id: taskId, done: true, date: TODAY }, "req-toggle");
  assert.equal(rejection(pinned, toggle), null);
  assert.equal(project(pinned, [toggle]).tasks[0].done, true);
  const gone = applyLifeOps(pinned, [makeOp({ action: "delete_task", id: taskId }, "req-del")], NOW);
  assert.match(rejection(gone, toggle) ?? "", /no longer/);
});

test("malformed actions fail validation before they can be queued", () => {
  assert.throws(() => makeOp({ action: "complete_task", id: "t", done: true, date: "yesterday" }, "req-bad"));
});

test("watering a root logs it, and tapping again unlogs it", () => {
  const data = base();
  const status = () => rootStatuses(project(data, pending), TODAY, null).find(s => s.root.id === "root-sleep")!;
  const pending: LifeOp[] = [];
  const first = buildRootToggleAction(status(), TODAY, "log-1", NOW)!;
  assert.equal(first.action.action, "log_root");
  pending.push(makeOp(first.action, "req-1"));
  assert.equal(status().wateredToday, true);
  const second = buildRootToggleAction(status(), TODAY, "log-2", NOW)!;
  assert.equal(second.action.action, "unlog_root");
  assert.equal(buildRootToggleAction(rootStatuses(data, TODAY, null).find(s => s.root.id === "root-focus")!, TODAY, "log-3", NOW)?.action.action ?? "none", "none", "auto-fed roots are not hand-watered");
});

test("people follow-ups group by urgency and complete", () => {
  const person = { id: "person-1", name: "Ada", direction: "reach_out" as const, branch_id: null, topic: "intro", follow_up_date: "2026-12-20", done: false, completed_date: null };
  const data = applyLifeOps(base(), [makeOp({ action: "upsert_person", person }, "req-p")], NOW);
  assert.equal(peopleGroups(data.people, "all", TODAY)[0].people.length, 1, "overdue");
  const done = project(data, [makeOp({ action: "complete_person", id: "person-1", date: TODAY }, "req-pc")]);
  assert.equal(peopleGroups(done.people, "all", TODAY).every(g => g.people.length === 0), true);
});

test("the queue keeps order, dedupes, and drops only batches the server will never accept", async () => {
  const mk = (rid: string): LifeOp => makeOp({ action: "delete_task", id: `task-${rid}` }, rid);
  const q = enqueue([mk("req-a")], mk("req-a"), mk("req-b"));
  assert.deepEqual(q.map(o => o.request_id), ["req-a", "req-b"]);
  assert.equal(isRejection(new HttpError(400)), true);
  assert.equal(isRejection(new HttpError(429)), false);
  assert.equal(isRejection(new HttpError(503)), false);
  const dropped = await flush(q, async () => { throw new HttpError(400); }, isRejection);
  assert.deepEqual([dropped.pending.length, dropped.dropped], [0, 2]);
  const kept = await flush(q, async () => { throw new HttpError(503); }, isRejection);
  assert.deepEqual([kept.pending.length, kept.dropped], [2, 0]);
});

test("drain keeps an op added mid-send and sends it on the next pass", async () => {
  const { drain } = await import("../src/lib/drain");
  const mk = (rid: string): LifeOp => makeOp({ action: "delete_task", id: `task-${rid}` }, rid);
  let queue = [mk("req-one")];
  const sentBatches: string[][] = [];
  const result = await drain({
    read: () => queue,
    write: async ops => { queue = ops; },
    send: async batch => {
      sentBatches.push(batch.map(o => o.request_id));
      if (sentBatches.length === 1) queue = [...queue, mk("req-two")]; // the user acts while the first send is in flight
      return batch.length;
    },
    onResult: () => undefined
  });
  assert.deepEqual(sentBatches, [["req-one"], ["req-two"]]);
  assert.deepEqual(queue, []);
  assert.deepEqual(result, { stalled: false, signedOut: false });
});

test("drain stops on failure, keeps the failed ops, and reports a 401 as signed out", async () => {
  const { drain } = await import("../src/lib/drain");
  const { AuthError } = await import("../src/lib/http-errors");
  const mk = (rid: string): LifeOp => makeOp({ action: "delete_task", id: `task-${rid}` }, rid);
  let queue = [mk("req-one"), mk("req-two")];
  const base = { read: () => queue, write: async (ops: LifeOp[]) => { queue = ops; }, onResult: () => undefined };
  const offline = await drain({ ...base, send: async () => { throw new HttpError(503); } });
  assert.deepEqual([offline, queue.length], [{ stalled: true, signedOut: false }, 2]);
  const out = await drain({ ...base, send: async () => { throw new AuthError("no"); } });
  assert.deepEqual([out, queue.length], [{ stalled: true, signedOut: true }, 2]);
});

// ---- The tree -------------------------------------------------------------------------------------------------------
const demoData = JSON.parse(readFileSync(new URL("../../web/demo-data/life.json", import.meta.url), "utf8"));

test("the tree palette is identical to the web app's TREE_PALETTE", async () => {
  const { TREE_PALETTE } = await import("../src/lib/life-tree");
  const source = readFileSync(new URL("../../web/components/life/tree-canvas.tsx", import.meta.url), "utf8");
  const block = /export const TREE_PALETTE = \{([\s\S]*?)\} as const;/.exec(source)![1];
  for (const mode of ["dark", "light"] as const) {
    const web = Object.fromEntries([...new RegExp(`${mode}: \\{([^}]*)\\}`).exec(block)![1].matchAll(/(\w+): "(#[0-9a-f]+)"/gi)].map(m => [m[1], m[2]]));
    assert.deepEqual({ ...TREE_PALETTE[mode] }, web, mode);
  }
});

test("the tree model, levels and years are consistent for the demo life data", async () => {
  const { treeSetup, rootLevels, treeYears, related, sameNode } = await import("../src/lib/life-tree");
  const { parseLifeData } = await import("atlas-life/decoder");
  const data = parseLifeData(demoData.data ?? demoData);
  const today = "2026-12-26";
  const setup = treeSetup(data, 2026, today, null, false);
  assert.ok(setup.model.branches.length > 0 && setup.model.roots.length > 0);
  assert.equal(setup.demo, false);
  assert.ok(setup.end > 0.9 && setup.end <= 1, "late December is nearly the end of the year");
  const levels = rootLevels(setup, 2026, setup.end, null);
  assert.equal(Object.keys(levels).length, setup.model.roots.length);
  assert.ok(Object.values(levels).every(l => l.level >= 0 && l.level <= 1));
  const before = rootLevels(setup, 2026, 0, null);
  assert.ok(Object.values(before).every(l => l.level === 0 && l.dry), "before the year starts every root is dry");
  const years = treeYears(data, null, today, 2026);
  assert.deepEqual(years, [...years].sort());
  assert.ok(years.includes(2026) && years.includes(2027));
  // selecting a root dims branches it does not feed, and a branch dims unrelated roots
  const branch = setup.model.branches[0].branch;
  const root = setup.model.roots[0].root;
  assert.equal(related(setup.model, null, "branch", branch.id), true);
  assert.equal(related(setup.model, { kind: "branch", id: branch.id }, "branch", branch.id), true);
  assert.equal(related(setup.model, { kind: "root", id: root.id }, "root", root.id), true);
  assert.equal(sameNode({ kind: "root", id: "a" }, { kind: "root", id: "a" }), true);
  assert.equal(sameNode({ kind: "root", id: "a" }, { kind: "branch", id: "a" }), false);
});

test("an empty year can preview the web app's demo year without changing the data", async () => {
  const { treeSetup } = await import("../src/lib/life-tree");
  const { parseLifeData } = await import("atlas-life/decoder");
  const data = parseLifeData(demoData.data ?? demoData);
  const empty = treeSetup(data, 2031, "2026-12-26", null, false);
  assert.equal(empty.empty, true);
  const preview = treeSetup(data, 2031, "2026-12-26", null, true);
  assert.equal(preview.demo, true);
  assert.ok(preview.model.branches.some(b => b.events.length > 0), "the demo year has leaves");
  assert.equal(data.tasks.filter(t => t.completed_date?.startsWith("2031")).length, 0, "nothing is saved");
});

test("tree geometry produces drawable paths for every demo branch and root", async () => {
  const { treeSetup } = await import("../src/lib/life-tree");
  const { parseLifeData } = await import("atlas-life/decoder");
  const { ELEVATION_COMPACT, RINGS, elevationBranches, elevationRoots, ringSpines, smoothPath, twigs } = await import("atlas-life/tree-geometry");
  const data = parseLifeData(demoData.data ?? demoData);
  const { model } = treeSetup(data, 2026, "2026-12-26", null, false);
  const strands = elevationBranches(model.branches.length, ELEVATION_COMPACT);
  assert.equal(strands.length, model.branches.length);
  assert.equal(elevationRoots(model.roots.length, ELEVATION_COMPACT).length, model.roots.length);
  assert.equal(ringSpines(model.branches.length, RINGS).length, model.branches.length);
  for (const [i, item] of model.branches.entries()) {
    assert.match(smoothPath(strands[i].year), /^M[\d. -]+/);
    const leaves = twigs(item.events, strands[i], { min: 17, max: 48 });
    assert.ok(leaves.every(t => /^M/.test(t.path) && t.leaves.length >= 1));
    assert.ok(leaves.flatMap(t => t.leaves).every(l => Number.isFinite(l.point.x) && Number.isFinite(l.point.y)));
  }
});

// ---- Tree motion ----------------------------------------------------------------------------------------------------
test("growth between two snapshots names the branches that finished tasks, the roots that were watered, and the new leaves", async () => {
  const { growthOf, growthSince, hasGrowth } = await import("../src/lib/tree-motion");
  const { parseLifeData } = await import("atlas-life/decoder");
  const data = parseLifeData(demoData.data ?? demoData);
  const before = growthOf(data);
  assert.equal(hasGrowth(growthSince(before, data)), false, "an unchanged snapshot has no growth");
  const open = data.tasks.find(t => !t.done)!;
  const root = data.roots[0];
  const next = applyLifeOps(data, [
    makeOp({ action: "complete_task", id: open.id, done: true, date: "2026-12-26" }, "req-grow-1"),
    makeOp({ action: "log_root", log: { id: "log-grow-1", root_id: root.id, date: "2026-12-25", note: "", created_at: "2026-12-26T10:00:00.000Z" } }, "req-grow-2")
  ], NOW);
  const grown = growthSince(before, next);
  assert.deepEqual(grown.branchIds, [open.branch_id]);
  assert.deepEqual(grown.taskIds, [open.id]);
  assert.ok(grown.rootIds.includes(root.id));
  assert.equal(hasGrowth(grown), true);
  // finishing a task that was already done is not growth; un-completing then re-completing is
  const undone = applyLifeOps(next, [makeOp({ action: "complete_task", id: open.id, done: false, date: "2026-12-26" }, "req-grow-3")], NOW);
  assert.deepEqual(growthSince(growthOf(next), undone).taskIds, []);
});

test("the pulse path runs root tip to trunk to bough, with a measurable length", async () => {
  const { flowPoints, pathLength } = await import("../src/lib/tree-motion");
  const { treeSetup } = await import("../src/lib/life-tree");
  const { parseLifeData } = await import("atlas-life/decoder");
  const { ELEVATION_COMPACT, elevationBranches, elevationRoots } = await import("atlas-life/tree-geometry");
  const data = parseLifeData(demoData.data ?? demoData);
  const { model } = treeSetup(data, 2026, "2026-12-26", null, false);
  const branches = elevationBranches(model.branches.length, ELEVATION_COMPACT);
  const roots = elevationRoots(model.roots.length, ELEVATION_COMPACT);
  const viaRoot = flowPoints(roots[0], branches[0], 1);
  const direct = flowPoints(null, branches[0], 1);
  assert.ok(viaRoot.length > direct.length, "going through a root is longer than starting at the trunk");
  assert.ok(pathLength(viaRoot) > pathLength(direct) && pathLength(direct) > 100);
  const rootTip = roots[0].year.at(-1)!;
  assert.deepEqual(viaRoot[0], rootTip, "it starts at the root tip");
  assert.ok(viaRoot[0].y > ELEVATION_COMPACT.ground, "the root tip is underground");
  assert.ok(viaRoot.at(-1)!.y < ELEVATION_COMPACT.ground, "and it ends above the soil, on the bough");
  assert.ok(pathLength(flowPoints(null, branches[0], 0.3)) < pathLength(direct), "a branch that has grown less is a shorter path");
  assert.equal(pathLength([]), 0);
});

test("pulse and sprout timing match the web's keyframes", async () => {
  const { pulseOpacity, pulseDash, shouldAnimate, PULSE_MS, SPROUT_MS } = await import("../src/lib/tree-motion");
  const near = (a: number[], b: number[]) => a.forEach((v, i) => assert.ok(Math.abs(v - b[i]) < 1e-9, `${v} vs ${b[i]}`));
  near([0, 0.06, 0.12, 0.5, 0.85, 0.925, 1].map(pulseOpacity), [0, 0.5, 1, 1, 1, 0.5, 0]);
  assert.equal(pulseOpacity(-1), 0); assert.equal(pulseOpacity(2), 0);
  const dash = pulseDash(1000);
  assert.deepEqual([dash.dash, dash.gap, dash.from, dash.to], [120, 1200, 130, -1000]);
  assert.ok(dash.gap > 1000, "only one dash is ever visible");
  assert.deepEqual([PULSE_MS, SPROUT_MS], [1250, 320]);
  const on = { visible: true, live: true, scrubbing: false, reduceMotion: false };
  assert.equal(shouldAnimate(on), true);
  for (const off of [{ visible: false }, { live: false }, { scrubbing: true }, { reduceMotion: true }]) assert.equal(shouldAnimate({ ...on, ...off }), false);
});
