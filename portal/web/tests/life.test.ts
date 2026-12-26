import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { HomeLifeOverview } from "../components/life/home-life-overview";
import { LifeApp } from "../components/life/life-app";
import { ReviewView } from "../components/life/review-view";
import { ElevationTree, YearPoster, YearRings } from "../components/life/tree-canvas";
import {
  addTop3Slot, buildQuickTask, buildReview, buildRootToggleAction, buildSetTop3Action, buildTreeModel, clearDoneTop3,
  flipped, isStale, lastTouchedLabel, moved, movedTo, nextAction, openTasks, parseTop3Scope, peopleCounts, peopleGroups,
  removeTop3Slot, replaceTop3Slot, resolvedTop3, rootStatus, rootStatuses, snoozed, todayTasks, toggleTop3Pin,
  top3CandidateTasks, top3ForScope, weekStart, yearProgress
} from "../lib/life/analytics";
import {
  branchElementId, branchHref, expandBranchInCollapsed, readBranchParam, resolveDeepLinkedBranch,
  stripBranchParamFromUrl
} from "../lib/life/deep-link";
import { applyLifeOps, parseLifeData, validateLifeBatch, validateLifeOp } from "../lib/life/decoder";
import { previewYear, sampleYear } from "../lib/life/demo";
import {
  branchFocusStats, effectiveBranchLastTouched, effectiveRootLogs, formatBranchFocusLabel, summarizeFocusForLife
} from "../lib/life/focus-link";
import { isStaleLifeSnapshot, selectDispatchableOps } from "../lib/life/sync";
import {
  ELEVATION_COMPACT, ELEVATION_WIDE, RINGS, elevationBranches, elevationRoots, heading, ringSpines, twigs
} from "../lib/life/tree-geometry";
import {
  DEFAULT_ROOT_RULES, emptyLifeData, rootRule, type LifeAction, type LifeData, type LifeOp, type LifePerson, type LifeTask
} from "../lib/life/types";
import { emptyFocusData, type FocusSession } from "../lib/focus/types";

const TODAY = "2026-12-16"; // Wednesday
const NOW = "2026-12-16T12:00:00+00:00";
let sequence = 0;
const op = (action: LifeAction): LifeOp => ({ request_id: `req-${String(++sequence).padStart(4, "0")}`, ...action });
const run = (state: LifeData | null, ...actions: LifeAction[]) => applyLifeOps(state, actions.map(op), NOW);
const task = (id: string, branch_id: string, extra: Partial<LifeTask> = {}): LifeAction => ({
  action: "upsert_task",
  task: { id, branch_id, title: `Task ${id}`, done: false, completed_date: null, due_date: null, is_milestone: false,
    order: 0, created_at: NOW, ...extra }
});
const person = (id: string, follow_up_date: string, extra: Partial<LifePerson> = {}): LifePerson => ({
  id, name: id, direction: "reach_out", branch_id: null, topic: "", follow_up_date, done: false, completed_date: null, ...extra
});

test("the TypeScript reducer matches the Python worker on the shared fixture", () => {
  const fixture = JSON.parse(readFileSync(new URL("./fixtures/life-parity.json", import.meta.url), "utf8"));
  const actual = JSON.parse(JSON.stringify(applyLifeOps(null, fixture.ops, fixture.timestamp)));
  assert.deepEqual(actual, fixture.expected);
  assert.deepEqual(JSON.parse(JSON.stringify(parseLifeData(fixture.expected))), fixture.expected);
});

test("operations are validated strictly", () => {
  const valid = op(task("task-0001", "branch-gym"));
  assert.doesNotThrow(() => validateLifeOp(valid));
  assert.ok(!("extra" in validateLifeOp({ ...valid, extra: true })));
  assert.throws(() => validateLifeOp({ ...valid, action: "drop_table" }));
  assert.throws(() => validateLifeOp({ ...valid, request_id: "../x" }));
  assert.throws(() => validateLifeOp(op(task("task-0001", "branch-gym", { due_date: "2026-02-30" }))));
  assert.throws(() => validateLifeOp(op(task("task-0001", "branch-gym", { title: "x".repeat(161) }))));
  const branch = emptyLifeData(NOW).branches[0];
  for (const portal_href of ["javascript:alert(1)", "//evil.example", "http://plain.example"]) {
    assert.throws(() => validateLifeOp(op({ action: "upsert_branch", branch: { ...branch, portal_href } })), portal_href);
  }
  assert.throws(() => validateLifeBatch({ ops: [] }));
  assert.throws(() => validateLifeBatch({ ops: Array.from({ length: 26 }, () => op(task("task-0001", "branch-gym"))) }));
});

test("stored data with an unknown version or duplicate ids is refused", () => {
  const data = JSON.parse(JSON.stringify(emptyLifeData(NOW)));
  assert.throws(() => parseLifeData({ ...data, version: 2 }));
  assert.throws(() => parseLifeData({ ...data, branches: [...data.branches, data.branches[0]] }));
});

test("a replayed request is applied once and a rejected one does not block its batch", () => {
  const add = op(task("task-0001", "branch-gym"));
  const once = applyLifeOps(null, [add], NOW);
  const later = applyLifeOps(once, [op({ action: "delete_task", id: "task-0001" })], NOW);
  assert.equal(applyLifeOps(later, [add], NOW).tasks.length, 0);

  const bad = op(task("task-0002", "branch-missing"));
  const mixed = applyLifeOps(null, [bad, op(task("task-0003", "branch-gym"))], NOW);
  assert.deepEqual(mixed.tasks.map(item => item.id), ["task-0003"]);
  assert.deepEqual(mixed.failures.map(item => item.request_id), [bad.request_id]);
});

test("the first open task is the next action and follows reorder, completion, and undo", () => {
  let data = run(null, task("task-aaaa", "branch-gym"), task("task-bbbb", "branch-gym"), task("task-cccc", "branch-coding"));
  assert.equal(nextAction(data, "branch-gym")?.id, "task-aaaa");
  assert.equal(nextAction(data, "branch-trading"), null);

  data = run(data, { action: "reorder_tasks", branch_id: "branch-gym",
    ids: moved(openTasks(data, "branch-gym").map(item => item.id), "task-bbbb", -1) });
  assert.equal(nextAction(data, "branch-gym")?.id, "task-bbbb");
  assert.equal(nextAction(data, "branch-coding")?.id, "task-cccc");

  const done = run(data, { action: "complete_task", id: "task-bbbb", done: true, date: TODAY });
  assert.equal(nextAction(done, "branch-gym")?.id, "task-aaaa");
  assert.equal(done.branches.find(item => item.id === "branch-gym")?.last_touched, TODAY);

  const undone = run(done, { action: "complete_task", id: "task-bbbb", done: false, date: TODAY });
  assert.equal(nextAction(undone, "branch-gym")?.id, "task-bbbb");
  assert.equal(undone.branches.find(item => item.id === "branch-gym")?.last_touched, null);
});

test("moving stops at the ends and dropping takes the target's slot", () => {
  assert.deepEqual(moved(["a", "b", "c"], "a", -1), ["a", "b", "c"]);
  assert.deepEqual(moved(["a", "b", "c"], "a", 1), ["b", "a", "c"]);
  assert.deepEqual(movedTo(["a", "b", "c"], "a", "c"), ["b", "c", "a"]);
  assert.deepEqual(movedTo(["a", "b", "c"], "c", "a"), ["c", "a", "b"]);
});

test("last touched turns stale at five days", () => {
  assert.equal(lastTouchedLabel(null, TODAY), "Not yet");
  assert.equal(lastTouchedLabel(TODAY, TODAY), "Today");
  assert.equal(lastTouchedLabel("2026-12-14", TODAY), "2d ago");
  assert.deepEqual([isStale(null, TODAY), isStale("2026-12-12", TODAY), isStale("2026-12-11", TODAY)], [false, false, true]);
});

test("root hydration counts the trailing week and separates daily from weekly dryness", () => {
  const [sleep, , , review] = emptyLifeData(NOW).roots;
  const log = (root_id: string, date: string) => ({ id: `log-${root_id}-${date}`, root_id, date, note: "", created_at: NOW });
  const daily = { ...sleep, target_per_week: 4 };
  const status = rootStatus(daily, [log(sleep.id, TODAY), log(sleep.id, "2026-12-10"), log(sleep.id, "2026-12-09")], TODAY);
  assert.equal(status.hydration, 0.5);
  assert.equal(status.days.length, 7);
  assert.ok(status.wateredToday && !status.dry);

  assert.equal(rootStatus(daily, [log(sleep.id, "2026-12-14")], TODAY).dry, false);
  assert.equal(rootStatus(daily, [log(sleep.id, "2026-12-13")], TODAY).dry, true);
  assert.equal(rootStatus(daily, [], TODAY).dry, true);
  assert.equal(rootStatus(review, [log(review.id, "2026-12-13")], TODAY).dry, false);
  assert.equal(rootStatus(review, [log(review.id, "2026-12-06")], TODAY).dry, true);
  assert.equal(rootStatus(review, [log(review.id, "2026-12-09")], TODAY).hydration, 1);
});

test("people group by due date, filter by direction, and count overdue separately", () => {
  const people = [person("later", "2026-12-24"), person("week", "2026-12-23", { direction: "waiting_on" }),
    person("today", TODAY), person("overdue", "2026-12-15"), person("closed", "2026-12-01", { done: true })];
  const ids = (filter: "all" | "waiting_on") =>
    peopleGroups(people, filter, TODAY).map(group => group.people.map(item => item.id));
  assert.deepEqual(ids("all"), [["overdue"], ["today"], ["week"], ["later"]]);
  assert.deepEqual(ids("waiting_on"), [[], [], ["week"], []]);
  assert.deepEqual(peopleCounts(people, TODAY), { overdue: 1, soon: 2 });
});

test("snoozing counts from today when overdue and flip reverses direction", () => {
  assert.equal(snoozed(person("late", "2026-11-01"), 3, TODAY).follow_up_date, "2026-12-19");
  assert.equal(snoozed(person("soon", "2026-12-20"), 7, TODAY).follow_up_date, "2026-12-27");
  assert.equal(flipped(person("late", TODAY)).direction, "waiting_on");
  assert.equal(flipped(flipped(person("late", TODAY))).direction, "reach_out");
});

test("completing a review creates real tasks for new priorities, pins Top 3 via task_id, and preserves history", () => {
  const data = run(null, task("task-aaaa", "branch-gym"));
  const built = buildReview({
    id: "review-0001", today: TODAY, now: NOW, data,
    wins: { "branch-gym": "  Four sessions ", "branch-work": " " }, notes: "",
    slots: [
      { title: "Task task-aaaa", branch_id: "branch-gym", task_id: "task-aaaa" },
      { title: "  ", branch_id: null, task_id: null },
      { title: "Call mom", branch_id: "branch-relationships", task_id: null }
    ]
  });
  assert.equal(built.createdTasks.length, 1);
  assert.equal(built.createdTasks[0].branch_id, "branch-relationships");
  assert.equal(built.createdTasks[0].title, "Call mom");

  const published = run(
    data,
    ...built.createdTasks.map((item): LifeAction => ({ action: "upsert_task", task: item })),
    { action: "complete_review", review: built.review, top3: built.top3 }
  );
  assert.deepEqual(resolvedTop3(published).map(item => item.task.title), ["Task task-aaaa", "Call mom"]);
  assert.deepEqual(published.reviews[0].top3_titles, ["Task task-aaaa", "Call mom"]);
  assert.deepEqual(published.reviews[0].wins, { "branch-gym": "Four sessions" });
  assert.equal(published.reviews[0].week_of, weekStart(TODAY));

  // Completing via toggle_top3 or complete_task updates the single LifeTask row and resolves live on Top 3.
  const toggled = run(published, { action: "toggle_top3", id: "task-aaaa", done: true, date: TODAY });
  assert.equal(toggled.tasks.find(t => t.id === "task-aaaa")?.done, true);
  assert.equal(resolvedTop3(toggled)[0].task.done, true);

  // Renaming or moving a pinned task immediately reflects in resolvedTop3 without touching review.top3_titles.
  const movedTask = toggled.tasks.find(t => t.id === "task-aaaa")!;
  const renamed = run(toggled, {
    action: "upsert_task",
    task: { ...movedTask, title: "Heavy squats", branch_id: "branch-work" }
  });
  assert.equal(resolvedTop3(renamed)[0].task.title, "Heavy squats");
  assert.equal(resolvedTop3(renamed)[0].branch?.id, "branch-work");
  assert.deepEqual(renamed.reviews[0].top3_titles, ["Task task-aaaa", "Call mom"]);

  // Deleting a pinned task removes it from Top 3 (cascade) while preserving past review snapshots.
  const afterDelete = run(renamed, { action: "delete_task", id: "task-aaaa" });
  assert.deepEqual(afterDelete.top3.map(item => item.task_id), [built.createdTasks[0].id]);
  assert.deepEqual(afterDelete.reviews[0].top3_titles, ["Task task-aaaa", "Call mom"]);
});

test("parseLifeData backward-compatibly decodes legacy Top 3 rows and drops unlinked or orphan entries", () => {
  const base = run(null, task("task-valid", "branch-gym", { title: "Valid task" }));
  const legacyPayload = {
    ...JSON.parse(JSON.stringify(base)),
    top3: [
      { id: "top-1", title: "Stale title", branch_id: "branch-work", task_id: "task-valid", done: true },
      { id: "top-2", title: "Unlinked legacy", branch_id: null, task_id: null, done: false },
      { id: "top-3", title: "Orphan legacy", branch_id: "branch-gym", task_id: "task-deleted", done: false }
    ]
  };
  const decoded = parseLifeData(legacyPayload);
  assert.deepEqual(decoded.top3, [{ task_id: "task-valid" }]);
  assert.equal(resolvedTop3(decoded)[0].task.title, "Valid task");
  assert.equal(resolvedTop3(decoded)[0].task.done, false);

  // Incoming set_top3 strictly requires non-null unique task_id.
  assert.throws(() => validateLifeOp(op({
    action: "set_top3",
    top3: [{ task_id: null as unknown as string }]
  })));
  assert.throws(() => validateLifeOp(op({
    action: "set_top3",
    top3: [{ task_id: "task-valid" }, { task_id: "task-valid" }]
  })));
});

test("the sample year loads through the normal operation and clears without touching real entries", () => {
  const real = run(null, task("task-real", "branch-gym"));
  const sampled = run(real, { action: "load_sample", ...sampleYear(real, 2026, TODAY) });
  assert.deepEqual(sampled.failures, []);
  assert.ok(sampled.tasks.length > 100);
  assert.ok(sampled.tasks.every(item => item.completed_date === null || item.completed_date <= TODAY));
  assert.ok(sampled.tasks.some(item => item.id === sampled.top3[0].task_id && !item.done));
  const cleared = run(sampled, { action: "clear_slate", scope: "sample", active_year: 2027 });
  assert.deepEqual(cleared.tasks.map(item => item.id), ["task-real"]);
  assert.equal(cleared.root_logs.length + cleared.people.length + cleared.reviews.length + cleared.top3.length, 0);
  assert.deepEqual(cleared.branches.map(item => item.id), real.branches.map(item => item.id));
});

test("nothing is dispatched while an operation is unconfirmed, and batches stay bounded", () => {
  const queue = Array.from({ length: 30 }, (_, index) => op(task(`task-${1000 + index}`, "branch-gym")));
  assert.equal(selectDispatchableOps(queue, new Set()).length, 25);
  assert.deepEqual(selectDispatchableOps(queue, new Set([queue[0].request_id])), []);
});

test("a poll older than confirmed work is stale", () => {
  const next = { ...emptyLifeData(NOW), receipts: ["req-a"] };
  assert.equal(isStaleLifeSnapshot(next, [], "2026-12-16T12:00:01+00:00"), true);
  assert.equal(isStaleLifeSnapshot(next, ["req-a", "req-b"], NOW), true);
  assert.equal(isStaleLifeSnapshot(next, ["req-a"], NOW), false);
  assert.equal(isStaleLifeSnapshot(next, ["req-b"], "2026-12-16T11:59:59+00:00"), false);
});

test("elevation boughs mirror across the trunk, stay on canvas, and curve", () => {
  for (const layout of [ELEVATION_WIDE, ELEVATION_COMPACT]) {
    for (let count = 2; count <= 12; count += 1) {
      const strands = elevationBranches(count, layout);
      assert.equal(strands.length, count);
      strands.forEach((strand, index) => {
        const tip = strand.year[strand.year.length - 1];
        const twin = strands[count - 1 - index].year[strand.year.length - 1];
        assert.ok(tip.x > 0 && tip.x < layout.width && tip.y > 0 && tip.y < layout.ground, `${count}/${index}`);
        if (index !== count - 1 - index) assert.ok(Math.abs(tip.x + twin.x - 2 * layout.cx) < 1, `${count}/${index}`);
        const turn = Math.max(...[0.2, 0.4, 0.6, 0.8, 1]
          .map(at => Math.abs(heading(strand.year, at) - heading(strand.year, 0))));
        assert.ok(turn > 0.05, `bough ${index} of ${count} is straight`);
      });
    }
    for (const root of elevationRoots(4, layout)) assert.ok(root.year[root.year.length - 1].y > layout.ground);
  }
});

test("year-ring twigs alternate evenly left and right of every spine", () => {
  const spines = ringSpines(6, RINGS);
  const model = buildTreeModel(previewYear(emptyLifeData(NOW), 2026), 2026, "2026-12-31");
  model.branches.forEach((item, index) => {
    const grown = twigs(item.events, spines[index], { min: 15, max: 74 });
    assert.ok(grown.length > 4);
    grown.slice(1).forEach((twig, position) => assert.equal(twig.side, -grown[position].side));
  });
});

test("every view renders finite geometry from an untouched year to a full one", () => {
  const empty = emptyLifeData(NOW);
  const lone = { ...empty, branches: empty.branches.slice(0, 1), roots: [] };
  for (const data of [empty, lone, previewYear(empty, 2026)]) {
    const model = buildTreeModel(data, 2026, "2026-12-31");
    const levels = Object.fromEntries(data.roots.map(root => [root.id, { level: 0, dry: true, flowing: false }]));
    for (const progress of [0, 0.5, 1]) {
      const scene = { model, levels, progress, mode: "dark" as const };
      const markup = [
        React.createElement(ElevationTree, scene), React.createElement(ElevationTree, { ...scene, compact: true }),
        React.createElement(YearRings, scene), React.createElement(YearPoster, { ...scene, view: "year_rings" })
      ].map(element => renderToStaticMarkup(element)).join("");
      assert.doesNotMatch(markup, /NaN|Infinity|undefined/);
    }
  }
  assert.equal(yearProgress(2027, TODAY), 0);
  assert.equal(yearProgress(2025, TODAY), 1);
});

const focusSession = (id: string, date: string, duration_minutes: number, category: string): FocusSession => ({
  id, date, started_at: `${date}T14:00:00.000Z`, ended_at: `${date}T15:00:00.000Z`,
  duration_minutes, category, preset: "50/10", note: "", source: "timer"
});

test("Focus sessions auto-water root-focus without duplicating manual logs and hydrate historical tree years", () => {
  const focus = summarizeFocusForLife({
    ...emptyFocusData(NOW),
    sessions: [
      focusSession("sess-1", TODAY, 50, "Coding"),
      focusSession("sess-2", TODAY, 25, "Work"),
      focusSession("sess-3", "2026-12-15", 60, "System Design"),
      focusSession("sess-4", "2025-11-10", 45, "Coding")
    ]
  });
  const manualToday = { id: "log-manual", root_id: "root-focus", date: TODAY, note: "manual", created_at: NOW };
  const data = run(null, { action: "log_root", log: manualToday });

  const merged = effectiveRootLogs(data, focus).filter(item => item.root_id === "root-focus");
  assert.deepEqual(merged.map(item => item.date).sort(), ["2025-11-10", "2026-12-15", TODAY]);

  const status = rootStatuses(data, TODAY, focus).find(item => item.root.id === "root-focus")!;
  assert.equal(status.autoSource, "focus");
  assert.equal(status.autoWateredToday, true);
  assert.equal(status.wateredToday, true);
  assert.equal(status.covered, true);
  // Two distinct dates in trailing 7 days (Dec 15 + Dec 16) over target 5 -> 0.4, never double-counted.
  assert.equal(status.hydration, 0.4);

  const tree2026 = buildTreeModel(data, 2026, TODAY, focus);
  assert.equal(tree2026.roots.find(item => item.root.id === "root-focus")?.total, 2);
  const tree2025 = buildTreeModel(data, 2025, TODAY, focus);
  assert.equal(tree2025.roots.find(item => item.root.id === "root-focus")?.total, 1);

  const withoutToday = summarizeFocusForLife({
    ...emptyFocusData(NOW),
    sessions: [focusSession("sess-prev", "2026-12-15", 50, "Coding")]
  });
  const prevStatus = rootStatuses(emptyLifeData(NOW), TODAY, withoutToday).find(item => item.root.id === "root-focus")!;
  assert.equal(prevStatus.autoWateredToday, false);
  assert.equal(prevStatus.wateredToday, false);
});

test("saved Weekly Reviews auto-hydrate root-review without duplicating manual logs", () => {
  const built = buildReview({
    id: "review-0001", today: TODAY, now: NOW, data: emptyLifeData(NOW), wins: {}, notes: "",
    slots: [{ title: "Ship Option B", branch_id: "branch-coding", task_id: null }]
  });
  let data = run(
    null,
    ...built.createdTasks.map((item): LifeAction => ({ action: "upsert_task", task: item })),
    { action: "complete_review", review: built.review, top3: built.top3 }
  );
  const status = rootStatuses(data, TODAY, null).find(item => item.root.id === "root-review")!;
  assert.equal(status.autoSource, "review");
  assert.equal(status.autoWateredToday, true);
  assert.equal(status.wateredToday, true);
  assert.equal(status.covered, true);
  assert.equal(status.hydration, 1);

  // Manual log on the same day does not double-count in the tree model.
  data = run(data, {
    action: "log_root",
    log: { id: "log-rev", root_id: "root-review", date: TODAY, note: "", created_at: NOW }
  });
  assert.equal(buildTreeModel(data, 2026, TODAY, null).roots.find(item => item.root.id === "root-review")?.total, 1);
});

test("Focus prep and work tracks map to branch-coding and branch-work hours and freshness", () => {
  const baseFocus = emptyFocusData(NOW);
  const focus = summarizeFocusForLife({
    ...baseFocus,
    settings: { ...baseFocus.settings, work_categories: ["Work", "Meetings"] },
    sessions: [
      focusSession("s-1", TODAY, 120, "Coding"),
      focusSession("s-2", "2026-12-01", 2970, "System Design"), // 49.5h -> 51.5h total prep
      focusSession("s-3", "2026-12-14", 45, "Work"),            // Monday of TODAY's week
      focusSession("s-4", "2026-12-02", 300, "Meetings")        // 5h -> 5.8h total work
    ]
  });

  const codingStats = branchFocusStats("branch-coding", focus, TODAY)!;
  assert.equal(codingStats.track, "prep");
  assert.equal(codingStats.todayMinutes, 120);
  assert.equal(codingStats.weekMinutes, 120);
  assert.equal(codingStats.totalMinutes, 3090);
  assert.equal(codingStats.latestDate, TODAY);
  assert.equal(formatBranchFocusLabel(codingStats), "2h today · 51.5h total");

  const workStats = branchFocusStats("branch-work", focus, TODAY)!;
  assert.equal(workStats.track, "work");
  assert.equal(workStats.todayMinutes, 0);
  assert.equal(workStats.weekMinutes, 45);
  assert.equal(workStats.totalMinutes, 345);
  assert.equal(workStats.latestDate, "2026-12-14");
  assert.equal(formatBranchFocusLabel(workStats), "45m this week · 5.8h total");

  assert.equal(branchFocusStats("branch-gym", focus, TODAY), null);
  assert.equal(formatBranchFocusLabel(null), null);

  const staleCoding = { id: "branch-coding", last_touched: "2026-12-01" };
  const effectiveCoding = effectiveBranchLastTouched(staleCoding, focus);
  assert.equal(effectiveCoding, TODAY);
  assert.equal(isStale(effectiveCoding, TODAY), false);

  const fresherTaskWork = { id: "branch-work", last_touched: "2026-12-15" };
  assert.equal(effectiveBranchLastTouched(fresherTaskWork, focus), "2026-12-15");

  const olderTaskWork = { id: "branch-work", last_touched: "2026-12-05" };
  assert.equal(effectiveBranchLastTouched(olderTaskWork, focus), "2026-12-14");
  assert.equal(isStale(effectiveBranchLastTouched(olderTaskWork, focus), TODAY), false);
});

test("LifeRoot rule defaults cleanly when omitted, validates length, and resolves fallback copy", () => {
  const legacy = JSON.parse(JSON.stringify(emptyLifeData(NOW)));
  for (const root of legacy.roots) delete root.rule;
  const parsed = parseLifeData(legacy);
  assert.ok(parsed.roots.every(root => root.rule === ""));
  assert.equal(rootRule(parsed.roots[0]), DEFAULT_ROOT_RULES["root-sleep"]);
  assert.equal(rootRule(parsed.roots[2]), DEFAULT_ROOT_RULES["root-focus"]);

  const custom = run(parsed, {
    action: "upsert_root",
    root: { ...parsed.roots[0], rule: "  8h sleep · phone outside bedroom  " }
  });
  assert.equal(custom.roots[0].rule, "8h sleep · phone outside bedroom");
  assert.equal(rootRule(custom.roots[0]), "8h sleep · phone outside bedroom");

  assert.throws(() => validateLifeOp(op({
    action: "upsert_root",
    root: { ...parsed.roots[0], rule: "x".repeat(121) }
  })));
});

test("branch notes allow multi-line text up to 2000 chars and still reject overlong or control chars", () => {
  const base = emptyLifeData(NOW);
  const longMultiline = `${"Line one\r\nLine two\n"}${"a".repeat(1980)}`;
  const updated = run(base, {
    action: "upsert_branch",
    branch: { ...base.branches[0], notes: `  ${longMultiline}  ` }
  });
  const savedNotes = updated.branches[0].notes;
  assert.ok(savedNotes.includes("\n"));
  assert.ok(!savedNotes.includes("\r"));
  assert.equal([...savedNotes].length, 1998);
  assert.equal(parseLifeData(JSON.parse(JSON.stringify(updated))).branches[0].notes, savedNotes);

  assert.throws(() => validateLifeOp(op({
    action: "upsert_branch",
    branch: { ...base.branches[0], notes: "a".repeat(2001) }
  })));
  assert.throws(() => validateLifeOp(op({
    action: "upsert_branch",
    branch: { ...base.branches[0], notes: "ok\x00bad" }
  })));
});

test("todayTasks filters active branches for overdue and due-today open tasks and orders them cleanly", () => {
  const base = emptyLifeData(NOW);
  const archivedBranch = { ...base.branches[5], archived: true };
  let data = run(base, { action: "upsert_branch", branch: archivedBranch });
  data = run(
    data,
    task("task-future", "branch-work", { title: "Future task", due_date: "2026-12-17" }),
    task("task-nodue", "branch-work", { title: "No due date", due_date: null }),
    task("task-done", "branch-work", { title: "Done today", done: true, completed_date: TODAY, due_date: TODAY }),
    task("task-archived", archivedBranch.id, { title: "Archived overdue", due_date: "2026-12-10" }),
    task("task-today-coding", "branch-coding", { title: "Coding due today", due_date: TODAY }),
    task("task-today-work-2", "branch-work", { title: "Work due today 2", due_date: TODAY }),
    task("task-today-work-1", "branch-work", { title: "Work due today 1", due_date: TODAY }),
    task("task-over-late", "branch-gym", { title: "Overdue 1d", due_date: "2026-12-15" }),
    task("task-over-old", "branch-finance", { title: "Overdue 4d", due_date: "2026-12-12" }),
    task("task-over-same-work", "branch-work", { title: "Overdue 1d work", due_date: "2026-12-15" })
  );
  // Put task-today-work-1 ahead of task-today-work-2 within branch-work.
  data = run(data, {
    action: "reorder_tasks",
    branch_id: "branch-work",
    ids: ["task-today-work-1", "task-today-work-2"]
  });

  const queue = todayTasks(data, TODAY);
  assert.deepEqual(
    queue.map(item => [item.task.id, item.overdue]),
    [
      ["task-over-old", true],
      ["task-over-same-work", true],
      ["task-over-late", true],
      ["task-today-work-1", false],
      ["task-today-work-2", false],
      ["task-today-coding", false]
    ]
  );

  // Completing an overdue task removes it immediately; undo restores it to the same spot.
  const afterDone = run(data, { action: "complete_task", id: "task-over-old", done: true, date: TODAY });
  assert.equal(todayTasks(afterDone, TODAY).some(item => item.task.id === "task-over-old"), false);
  const afterUndo = run(afterDone, { action: "complete_task", id: "task-over-old", done: false, date: TODAY });
  assert.equal(todayTasks(afterUndo, TODAY)[0]?.task.id, "task-over-old");
});

test("Top 3 inline swap, add, remove, and clear-done helpers preserve slot order and MAX_TOP3 cap", () => {
  const base = emptyLifeData(NOW);
  const archivedBranch = { ...base.branches[5], archived: true };
  let data = run(
    base,
    { action: "upsert_branch", branch: archivedBranch },
    task("task-work-1", "branch-work", { title: "Ship design doc" }),
    task("task-done-1", "branch-work", { title: "Finished priority", done: true, completed_date: TODAY }),
    task("task-gym-1", "branch-gym", { title: "Leg day" }),
    task("task-code-1", "branch-coding", { title: "Refactor queue" }),
    task("task-extra-1", "branch-finance", { title: "Overflow task" }),
    task("task-arch-1", archivedBranch.id, { title: "Hidden archived task" }),
    {
      action: "set_top3",
      top3: [{ task_id: "task-work-1" }, { task_id: "task-done-1" }]
    }
  );

  // Candidates exclude already-pinned tasks, completed tasks, and archived branches.
  assert.deepEqual(
    top3CandidateTasks(data).map(item => item.task.id),
    ["task-gym-1", "task-extra-1", "task-code-1"]
  );

  // Replace completed slot in-place (index 1) with an open task.
  const replaced = replaceTop3Slot(data.top3, "task-done-1", "task-gym-1");
  assert.deepEqual(replaced, [{ task_id: "task-work-1" }, { task_id: "task-gym-1" }]);
  // Blank or duplicate pinned task is a no-op.
  assert.deepEqual(replaceTop3Slot(replaced, "task-gym-1", "task-work-1"), replaced);
  assert.deepEqual(replaceTop3Slot(replaced, "task-gym-1", "   "), replaced);

  // Add fills slot 3 and stops at MAX_TOP3 (3).
  const full = addTop3Slot(replaced, "task-code-1");
  assert.equal(full.length, 3);
  assert.equal(addTop3Slot(full, "task-extra-1").length, 3);

  // Commit through reducer, complete two tasks directly, then clear done & remove single item cleanly.
  data = run(data, { action: "set_top3", top3: full });
  data = run(
    data,
    { action: "complete_task", id: "task-work-1", done: true, date: TODAY },
    { action: "complete_task", id: "task-code-1", done: true, date: TODAY }
  );
  assert.equal(resolvedTop3(data).filter(item => item.task.done).length, 2);
  assert.deepEqual(removeTop3Slot(data.top3, "task-work-1"), [{ task_id: "task-gym-1" }, { task_id: "task-code-1" }]);
  const cleared = clearDoneTop3(data);
  assert.deepEqual(cleared, [{ task_id: "task-gym-1" }]);

  const afterClear = run(data, { action: "set_top3", top3: cleared });
  assert.deepEqual(afterClear.top3, [{ task_id: "task-gym-1" }]);
  // Undo via set_top3 restores the previous snapshot cleanly.
  const undone = run(afterClear, { action: "set_top3", top3: data.top3 });
  assert.equal(undone.top3.length, 3);
});

test("HomeLifeOverview and ReviewView render Daily & Weekly Top 3 split, branch selectors, and open-task pickers", () => {
  const data = run(
    null,
    task("task-done1", "branch-work", { title: "Finished priority", done: true, completed_date: TODAY }),
    task("task-w1", "branch-work", { title: "Review Q4 roadmap", due_date: "2026-12-14" }),
    task("task-w2", "branch-work", { title: "Draft memo", due_date: TODAY }),
    task("task-w3", "branch-work", { title: "Sync with team" }),
    task("task-g1", "branch-gym", { title: "Ankle mobility", due_date: TODAY }),
    {
      action: "set_daily_top3",
      top3: [{ task_id: "task-done1" }, { task_id: "task-g1" }]
    },
    {
      action: "set_top3",
      top3: [{ task_id: "task-w1" }]
    }
  );
  const initial = { data, version: "v1", persisted: true, focus: null };

  // Default Home view: Today Top 3 is active (1/3), This week shows 0/3, plus 1-click checkboxes & +2 pill.
  const branchesHtml = renderToStaticMarkup(
    React.createElement(HomeLifeOverview, { initial, local: true, initialToday: TODAY })
  );
  assert.match(branchesHtml, /aria-label="Top 3 scope"/);
  assert.match(branchesHtml, /role="tab"[^>]*aria-selected="true"[^>]*>Today<span class="hl-seg-count due">1\/3<\/span>/);
  assert.match(branchesHtml, /role="tab"[^>]*aria-selected="false"[^>]*>This week<span class="hl-seg-count">0\/3<\/span>/);
  assert.match(branchesHtml, /aria-label="Complete &quot;Review Q4 roadmap&quot;"/);
  assert.match(branchesHtml, />\+2</);
  assert.match(branchesHtml, /Clear done/);
  assert.match(branchesHtml, /Replace/);
  assert.match(branchesHtml, /\+ Pick/);
  assert.match(branchesHtml, /role="tab"[^>]*aria-selected="true"[^>]*>Branches/);
  assert.match(branchesHtml, />Today<span class="hl-seg-count late">3<\/span>/);
  // Checkbox buttons must never be nested inside any <a> link.
  for (const [, inner] of branchesHtml.matchAll(/<a\b[^>]*>([\s\S]*?)<\/a>/g)) {
    assert.doesNotMatch(inner, /<button\b/);
  }

  // Open inline Replace picker on Today scope: excludes task-g1 (already in Today), includes weekly anchor task-w1 with "This week" tag.
  const pickerHtml = renderToStaticMarkup(
    React.createElement(HomeLifeOverview, {
      initial, local: true, initialToday: TODAY, initialPickerTarget: "task-done1"
    })
  );
  assert.match(pickerHtml, /Replace today&#x27;s priority/);
  assert.match(pickerHtml, /Or add a new task/);
  assert.match(pickerHtml, /aria-label="Branch for new task"/);
  const pickerList = pickerHtml.match(/<ul class="hl-picker-list"[^>]*>([\s\S]*?)<\/ul>/)?.[1] ?? "";
  assert.match(pickerList, /Review Q4 roadmap/);
  assert.match(pickerList, /class="hl-picker-week">This week<\/span>/);
  assert.match(pickerList, /Draft memo/);
  assert.doesNotMatch(pickerList, /Ankle mobility/);

  // Weekly Top 3 scope: shows task-w1, and its picker allows picking task-g1 (pinned in Today, not Weekly).
  const weeklyHtml = renderToStaticMarkup(
    React.createElement(HomeLifeOverview, {
      initial, local: true, initialToday: TODAY, initialTop3Scope: "weekly", initialPickerTarget: "add"
    })
  );
  assert.match(weeklyHtml, /role="tab"[^>]*aria-selected="true"[^>]*>This week<span class="hl-seg-count">0\/3<\/span>/);
  assert.match(weeklyHtml, /Add to this week&#x27;s Top 3/);
  const weeklyPickerList = weeklyHtml.match(/<ul class="hl-picker-list"[^>]*>([\s\S]*?)<\/ul>/)?.[1] ?? "";
  assert.match(weeklyPickerList, /Ankle mobility/);
  assert.doesNotMatch(weeklyPickerList, /Review Q4 roadmap/);

  // Today queue view: shows overdue badge + Today badge + 1-click checkboxes.
  const todayHtml = renderToStaticMarkup(
    React.createElement(HomeLifeOverview, {
      initial, local: true, initialToday: TODAY, initialQueueTab: "today"
    })
  );
  assert.match(todayHtml, /role="tab"[^>]*aria-selected="true"[^>]*>Today/);
  assert.match(todayHtml, /2d overdue/);
  assert.match(todayHtml, /aria-label="Complete &quot;Draft memo&quot;"/);
  assert.ok(todayHtml.indexOf("Review Q4 roadmap") < todayHtml.indexOf("Draft memo"));

  // Weekly Review view: shows branch selectors per slot and grouped open-task picker across branches.
  const reviewHtml = renderToStaticMarkup(
    React.createElement(ReviewView, {
      data, focus: null, today: TODAY, act: () => true, actBatch: () => true, notify: () => {}
    })
  );
  assert.match(reviewHtml, /aria-label="Priority 1 branch"/);
  assert.match(reviewHtml, /aria-label="Pick an open task for Top 3"/);
  assert.match(reviewHtml, /Draft memo/);
  assert.match(reviewHtml, /Ankle mobility/);

  // Today empty state when all due tasks are cleared.
  const emptyInitial = { data: emptyLifeData(NOW), version: "v1", persisted: true, focus: null };
  const emptyTodayHtml = renderToStaticMarkup(
    React.createElement(HomeLifeOverview, {
      initial: emptyInitial, local: true, initialToday: TODAY, initialQueueTab: "today"
    })
  );
  assert.match(emptyTodayHtml, /All clear for today/);
  assert.match(emptyTodayHtml, /View all open tasks in Life/);
});

test("branch deep-link helpers build URLs, parse search params, resolve active branches, and expand collapsed state", () => {
  assert.equal(branchHref("branch-work"), "/life?branch=branch-work#branches");
  assert.equal(branchHref("branch/a b"), "/life?branch=branch%2Fa%20b#branches");
  assert.equal(branchHref("   "), "/life#branches");
  assert.equal(branchElementId("branch-gym"), "life-branch-branch-gym");

  assert.equal(readBranchParam("?branch=branch-gym"), "branch-gym");
  assert.equal(readBranchParam("foo=1&branch=branch-work"), "branch-work");
  assert.equal(readBranchParam("?branch=%20%20"), null);
  assert.equal(readBranchParam({ branch: "branch-coding" }), "branch-coding");
  assert.equal(readBranchParam({ branch: ["", "branch-finance"] }), "branch-finance");
  assert.equal(readBranchParam({}), null);
  assert.equal(readBranchParam(null), null);

  const base = emptyLifeData(NOW);
  const archived = { ...base.branches[5], archived: true };
  const data = run(base, { action: "upsert_branch", branch: archived });
  assert.equal(resolveDeepLinkedBranch(data, "branch-work")?.id, "branch-work");
  assert.equal(resolveDeepLinkedBranch(data, "  branch-gym  ")?.id, "branch-gym");
  assert.equal(resolveDeepLinkedBranch(data, archived.id), null);
  assert.equal(resolveDeepLinkedBranch(data, "branch-missing"), null);
  assert.equal(resolveDeepLinkedBranch(data, null), null);

  const collapsed = ["branch-work", "branch-gym"];
  assert.deepEqual(expandBranchInCollapsed(collapsed, "branch-work"), ["branch-gym"]);
  assert.equal(expandBranchInCollapsed(collapsed, "branch-coding"), collapsed);

  assert.equal(
    stripBranchParamFromUrl({ pathname: "/life", search: "?branch=branch-gym", hash: "#branches" }, "#branches"),
    "/life#branches"
  );
  assert.equal(
    stripBranchParamFromUrl({ pathname: "/life", search: "?branch=branch-gym&view=1", hash: "" }, "#tree"),
    "/life?view=1#tree"
  );
});

test("Home branch/Today/Top 3 links deep-link to specific /life branches and LifeApp opens Branches for valid targets", () => {
  const base = emptyLifeData(NOW);
  const archived = { ...base.branches[5], archived: true };
  const data = run(
    base,
    { action: "upsert_branch", branch: archived },
    task("task-w1", "branch-work", { title: "Review roadmap", due_date: TODAY }),
    task("task-c1", "branch-coding", { title: "Ship parser", due_date: "2026-12-15" }),
    { action: "set_daily_top3", top3: [{ task_id: "task-w1" }] },
    { action: "set_top3", top3: [{ task_id: "task-w1" }] }
  );
  const initial = { data, version: "v1", persisted: true, focus: null };

  // Home Branches view deep-links branch cards while keeping portal_href arrows intact.
  const homeBranchesHtml = renderToStaticMarkup(
    React.createElement(HomeLifeOverview, { initial, local: true, initialToday: TODAY })
  );
  assert.match(homeBranchesHtml, /class="hl-branch-link" href="\/life\?branch=branch-work#branches"/);
  assert.match(homeBranchesHtml, /class="hl-next" href="\/life\?branch=branch-work#branches"/);
  assert.match(homeBranchesHtml, /class="hl-branch-foot" href="\/life\?branch=branch-work#branches"/);
  assert.match(homeBranchesHtml, /class="hl-top-branch"[^>]*href="\/life\?branch=branch-work#branches"/);
  assert.match(homeBranchesHtml, /class="hl-portal"[^>]*href="\/focus"/);
  assert.match(homeBranchesHtml, /class="hl-portal"[^>]*href="\/finance"/);

  // Home Today view deep-links each due task to its branch.
  const homeTodayHtml = renderToStaticMarkup(
    React.createElement(HomeLifeOverview, { initial, local: true, initialToday: TODAY, initialQueueTab: "today" })
  );
  assert.match(homeTodayHtml, /class="hl-today-main" href="\/life\?branch=branch-coding#branches"/);
  assert.match(homeTodayHtml, /class="hl-today-main" href="\/life\?branch=branch-work#branches"/);

  // LifeApp with a valid active initialBranch activates the Branches tab and renders stable branch IDs.
  const deepLinkedLifeHtml = renderToStaticMarkup(
    React.createElement(LifeApp, { initial, local: true, initialToday: TODAY, initialBranch: "branch-work" })
  );
  assert.match(deepLinkedLifeHtml, /class="active" aria-current="page"[^>]*>[\s\S]*?<span>Branches<\/span>/);
  assert.match(deepLinkedLifeHtml, /<section id="life-branch-branch-work" class="lf-branch"/);

  // LifeApp with an archived or unknown initialBranch stays on the default Tree tab.
  const invalidLifeHtml = renderToStaticMarkup(
    React.createElement(LifeApp, { initial, local: true, initialToday: TODAY, initialBranch: archived.id })
  );
  assert.match(invalidLifeHtml, /class="active" aria-current="page"[^>]*>[\s\S]*?<span>Tree<\/span>/);
});

test("toggleTop3Pin handles empty slots, done-slot replacement, unpinning, and full open slots", () => {
  let data = run(
    null,
    task("task-1", "branch-work", { title: "First" }),
    task("task-2", "branch-gym", { title: "Second", done: true, completed_date: TODAY }),
    task("task-3", "branch-coding", { title: "Third" }),
    task("task-4", "branch-finance", { title: "Fourth" }),
    { action: "set_top3", top3: [{ task_id: "task-1" }] }
  );

  // Appends into open slot when < 3.
  const pinned = toggleTop3Pin(data, "task-2");
  assert.equal(pinned.status, "pinned");
  assert.deepEqual(pinned.top3, [{ task_id: "task-1" }, { task_id: "task-2" }]);

  // Unpins when already pinned.
  data = run(data, { action: "set_top3", top3: [{ task_id: "task-1" }, { task_id: "task-2" }, { task_id: "task-3" }] });
  const unpinned = toggleTop3Pin(data, "task-1");
  assert.equal(unpinned.status, "unpinned");
  assert.deepEqual(unpinned.top3, [{ task_id: "task-2" }, { task_id: "task-3" }]);

  // Replaces first completed slot in-place when all 3 slots are full.
  const replaced = toggleTop3Pin(data, "task-4");
  assert.equal(replaced.status, "replaced_done");
  assert.equal(replaced.replacedTask?.id, "task-2");
  assert.deepEqual(replaced.top3, [{ task_id: "task-1" }, { task_id: "task-4" }, { task_id: "task-3" }]);

  // Refuses to silently drop an open task when all 3 slots are open.
  const allOpen = run(data, { action: "set_top3", top3: replaced.top3 }, task("task-5", "branch-work", { title: "Fifth" }));
  const full = toggleTop3Pin(allOpen, "task-5");
  assert.equal(full.status, "full");
  assert.deepEqual(full.top3, allOpen.top3);
});

test("Home root watering pill helper, quick-add helper, and Life Today/Pin UI controls work cleanly", () => {
  const focus = summarizeFocusForLife({
    ...emptyFocusData(NOW),
    sessions: [focusSession("sess-today", TODAY, 45, "Coding")]
  });
  let data = run(
    null,
    task("task-open", "branch-work", { title: "Write spec" }),
    task("task-pinned", "branch-work", { title: "Ship feature" }),
    { action: "set_daily_top3", top3: [{ task_id: "task-pinned" }] },
    { action: "set_top3", top3: [{ task_id: "task-open" }] }
  );

  // Manual root toggles log_root <-> unlog_root with Undo inverse; auto-watered root returns null.
  const statuses = rootStatuses(data, TODAY, focus);
  const sleepStatus = statuses.find(item => item.root.id === "root-sleep")!;
  const focusStatus = statuses.find(item => item.root.id === "root-focus")!;
  const reviewStatus = statuses.find(item => item.root.id === "root-review")!;

  const waterPlan = buildRootToggleAction(sleepStatus, TODAY, "log-sleep-1", NOW)!;
  assert.equal(waterPlan.wateredNext, true);
  assert.equal(waterPlan.action.action, "log_root");
  assert.equal(waterPlan.undo.action, "unlog_root");

  data = run(data, waterPlan.action);
  const wateredSleep = rootStatuses(data, TODAY, focus).find(item => item.root.id === "root-sleep")!;
  const unwaterPlan = buildRootToggleAction(wateredSleep, TODAY, "log-sleep-2", NOW)!;
  assert.equal(unwaterPlan.wateredNext, false);
  assert.equal(unwaterPlan.action.action, "unlog_root");
  assert.equal(unwaterPlan.undo.action, "log_root");

  assert.equal(buildRootToggleAction(focusStatus, TODAY, "log-focus-1", NOW), null);
  assert.equal(buildRootToggleAction(reviewStatus, TODAY, "log-review-1", NOW), null);

  // Quick-add helper trims title, applies optional Today due date, and rejects empty input.
  assert.equal(buildQuickTask({ id: "task-q0", title: "   ", branchId: "branch-work", dueToday: true, today: TODAY, nowIso: NOW }), null);
  const quickToday = buildQuickTask({ id: "task-q1", title: "  Book dentist  ", branchId: "branch-gym", dueToday: true, today: TODAY, nowIso: NOW })!;
  assert.equal(quickToday.title, "Book dentist");
  assert.equal(quickToday.due_date, TODAY);
  const quickNoDue = buildQuickTask({ id: "task-q2", title: "Read paper", branchId: "branch-coding", dueToday: false, today: TODAY, nowIso: NOW })!;
  assert.equal(quickNoDue.due_date, null);

  // HomeLifeOverview renders 1-tap manual root pills, auto-root status pill, and inline Quick task form.
  const initial = { data, version: "v1", persisted: true, focus };
  const homeHtml = renderToStaticMarkup(
    React.createElement(HomeLifeOverview, { initial, local: true, initialToday: TODAY })
  );
  assert.match(homeHtml, /aria-pressed="true"[^>]*aria-label="Unwater Sleep &amp; Recovery today"/);
  assert.match(homeHtml, /aria-pressed="false"[^>]*aria-label="Water Body &amp; Durability today"/);
  assert.match(homeHtml, /class="hl-root-pill on auto"/);
  assert.match(homeHtml, /placeholder="\+ Quick task…"/);
  assert.match(homeHtml, /aria-label="Branch for quick task"/);
  assert.match(homeHtml, /class="hl-quick-today"[^>]*>Today<\/button>/);

  // LifeApp BranchesView renders Today due-date shortcut in AddTask, Week tag for weekly anchors, and Today Top 3 pin buttons.
  const lifeHtml = renderToStaticMarkup(
    React.createElement(LifeApp, { initial, local: true, initialToday: TODAY, initialBranch: "branch-work" })
  );
  assert.match(lifeHtml, /class="lf-today-toggle"[^>]*>Today<\/button>/);
  assert.match(lifeHtml, /class="lf-tag week"[^>]*>Week<\/span>/);
  assert.match(lifeHtml, /aria-label="Pin to Today&#x27;s Top 3: Write spec"/);
  assert.match(lifeHtml, /aria-label="Unpin from Today&#x27;s Top 3: Ship feature"[^>]*aria-pressed="true"/);
});

test("Daily and Weekly Top 3 stay independent, share single-task completion state, and decode legacy snapshots", () => {
  assert.equal(parseTop3Scope(null), "daily");
  assert.equal(parseTop3Scope("invalid"), "daily");
  assert.equal(parseTop3Scope("daily"), "daily");
  assert.equal(parseTop3Scope("weekly"), "weekly");
  assert.deepEqual(buildSetTop3Action("daily", [{ task_id: "task-1" }]), { action: "set_daily_top3", top3: [{ task_id: "task-1" }] });
  assert.deepEqual(buildSetTop3Action("weekly", [{ task_id: "task-1" }]), { action: "set_top3", top3: [{ task_id: "task-1" }] });

  let data = run(
    null,
    task("task-anchor", "branch-work", { title: "Ship migration" }),
    task("task-daily", "branch-gym", { title: "Ankle rehab" }),
    task("task-other", "branch-coding", { title: "Review PR" }),
    { action: "set_top3", top3: [{ task_id: "task-anchor" }] },
    { action: "set_daily_top3", top3: [{ task_id: "task-anchor" }, { task_id: "task-daily" }] }
  );

  // Scopes resolve independently and candidates only exclude tasks already in the active scope.
  assert.deepEqual(top3ForScope(data, "daily").map(item => item.task_id), ["task-anchor", "task-daily"]);
  assert.deepEqual(top3ForScope(data, "weekly").map(item => item.task_id), ["task-anchor"]);
  assert.deepEqual(top3CandidateTasks(data, "daily").map(item => item.task.id), ["task-other"]);
  assert.deepEqual(top3CandidateTasks(data, "weekly").map(item => item.task.id), ["task-daily", "task-other"]);

  // Completing the shared task syncs both Daily and Weekly resolved Top 3 immediately.
  data = run(data, { action: "complete_task", id: "task-anchor", done: true, date: TODAY });
  assert.equal(resolvedTop3(data, "daily").find(item => item.task_id === "task-anchor")?.task.done, true);
  assert.equal(resolvedTop3(data, "weekly").find(item => item.task_id === "task-anchor")?.task.done, true);

  // Clearing done on daily leaves weekly untouched.
  const dailyCleared = clearDoneTop3(data, "daily");
  assert.deepEqual(dailyCleared, [{ task_id: "task-daily" }]);
  data = run(data, { action: "set_daily_top3", top3: dailyCleared });
  assert.deepEqual(data.top3, [{ task_id: "task-anchor" }]);

  // toggleTop3Pin with scope="daily" pins into daily_top3 without mutating weekly top3.
  const pinnedDaily = toggleTop3Pin(data, "task-other", "daily");
  assert.equal(pinnedDaily.status, "pinned");
  assert.deepEqual(pinnedDaily.top3, [{ task_id: "task-daily" }, { task_id: "task-other" }]);

  // Deleting a task removes it from both scopes.
  const afterDelete = run(
    run(data, { action: "set_daily_top3", top3: [{ task_id: "task-anchor" }, { task_id: "task-daily" }] }),
    { action: "delete_task", id: "task-anchor" }
  );
  assert.deepEqual(afterDelete.top3, []);
  assert.deepEqual(afterDelete.daily_top3, [{ task_id: "task-daily" }]);

  // Older snapshots omitting daily_top3 decode cleanly to [].
  const legacy = JSON.parse(JSON.stringify(data));
  delete legacy.daily_top3;
  assert.deepEqual(parseLifeData(legacy).daily_top3, []);
});
