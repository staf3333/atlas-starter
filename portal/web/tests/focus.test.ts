import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  applyFocusOps,
  parseFocusData,
  validateFocusBatch,
  validateFocusSession,
  validateFocusSettings
} from "../lib/focus/decoder";
import {
  categoryBreakdown,
  categoryColor,
  computeOverdriveProgress,
  dailyGoalForTrack,
  dailyGoalStats,
  filterSessionsByTrack,
  heatmapGrid,
  hoursBarSeries,
  isWorkCategory,
  prepStreakStats,
  sessionsToCsv,
  sessionTrack,
  sprintStats,
  streakStats,
  studyEvStats,
  timeOfDayRhythm,
  trackDailyGoals
} from "../lib/focus/analytics";
import {
  DEFAULT_FOCUS_SETTINGS,
  FOCUS_CHIME_SOUNDS,
  emptyFocusData,
  type FocusChimeSound,
  type FocusSession,
  type TimerSnapshot
} from "../lib/focus/types";
import { CHIME_OPTIONS, chimeOptionFor, playCompletionChime, resolveChimeSound } from "../lib/focus/sound";
import {
  applyDailyRollover,
  completeTimerPhase,
  durationForMode,
  hydrateTimerSnapshot,
  parseTimerSnapshot,
  resetTimerCycle,
  shouldShowEndCycle
} from "../lib/focus/timer";
import { FocusApp } from "../components/focus/focus-app";
import { FocusHomeCard } from "../components/focus/focus-home-card";
import {
  LINKED_TASK_STORAGE_KEY,
  extractOpenFocusTasks,
  groupFocusLinkedTasks,
  readLinkedTaskId,
  resolveFocusShortcut,
  writeLinkedTaskId,
  type FocusLinkedTask
} from "../lib/focus/linked-tasks";
import { emptyLifeData } from "../lib/life/types";
import { SessionDialog } from "../components/focus/session-dialog";
import { SettingsView } from "../components/focus/settings-view";
import { EvRateCalculator } from "../components/focus/ev-rate-calculator";
import { careerEvRate, parseEvInput } from "../lib/focus/career-ev";
import { TimerCard } from "../components/focus/timer-card";
import { DailyGoalCard, SprintCard, StudyEvCard } from "../components/focus/visuals";
import { isStaleFocusSnapshot, selectDispatchableOps } from "../lib/focus/sync";
import { PrivacyProvider } from "../components/finance/shared/privacy";

function makeSession(overrides: Partial<FocusSession> = {}): FocusSession {
  return {
    id: "sess-1001",
    date: "2026-12-11",
    started_at: "2026-12-11T14:00:00Z",
    ended_at: "2026-12-11T14:25:00Z",
    duration_minutes: 25,
    category: "Coding",
    preset: "25/5",
    note: "Trees and DP",
    source: "timer",
    ...overrides
  };
}

test("focus decoder and applyFocusOps validate bounds and stay idempotent", () => {
  const initial = emptyFocusData("2026-12-11T12:00:00Z");
  const ops = validateFocusBatch({
    ops: [
      { request_id: "req-a001", action: "upsert_session", session: makeSession() },
      { request_id: "req-a002", action: "upsert_session", session: makeSession({ id: "sess-1002", date: "2026-12-10", duration_minutes: 50, category: "System Design", preset: "50/10" }) }
    ]
  });
  const after = applyFocusOps(initial, ops, "2026-12-11T15:00:00Z");
  assert.equal(after.sessions.length, 2);
  assert.equal(after.sessions[0]!.id, "sess-1001");
  assert.deepEqual(after.receipts, ["req-a001", "req-a002"]);

  // Replaying an already-confirmed request_id does not overwrite newer state
  const replayed = applyFocusOps(after, [
    { request_id: "req-a001", action: "upsert_session", session: makeSession({ note: "Should be ignored" }) }
  ]);
  assert.equal(replayed.sessions[0]!.note, "Trees and DP");

  // Delete and parse round-trip
  const afterDelete = applyFocusOps(replayed, [
    { request_id: "req-a003", action: "delete_session", id: "sess-1002" }
  ]);
  const parsed = parseFocusData(JSON.parse(JSON.stringify(afterDelete)));
  assert.equal(parsed.sessions.length, 1);

  assert.throws(() => validateFocusSession(makeSession({ duration_minutes: 0 })), /duration_minutes/);
  assert.throws(() => validateFocusSession(makeSession({ ended_at: "2026-12-11T13:00:00Z" })), /precede/);
  assert.equal(DEFAULT_FOCUS_SETTINGS.auto_start_next, false);
  assert.equal(DEFAULT_FOCUS_SETTINGS.work_daily_goal_minutes, 240);
  assert.deepEqual(DEFAULT_FOCUS_SETTINGS.work_categories, ["Work"]);
  const enabledAuto = validateFocusSettings({ ...DEFAULT_FOCUS_SETTINGS, auto_start_next: true });
  assert.equal(enabledAuto.auto_start_next, true);
  assert.throws(() => validateFocusSettings({ ...DEFAULT_FOCUS_SETTINGS, categories: ["Coding", "coding"] }), /Duplicate/);
  assert.throws(() => validateFocusBatch({ ops: [] }), /1 to 25/);

  // Legacy persisted focus.json without work_daily_goal_minutes / work_categories decodes cleanly
  const legacySettings: Record<string, unknown> = { ...DEFAULT_FOCUS_SETTINGS, categories: ["Coding", "Mocks"] };
  delete legacySettings.work_daily_goal_minutes;
  delete legacySettings.work_categories;
  const legacyDecoded = parseFocusData({
    version: 1,
    updated_at: "2026-12-11T12:00:00Z",
    settings: legacySettings,
    sessions: [makeSession({ id: "sess-legacy-1", category: "Work", duration_minutes: 60 })],
    receipts: [],
    failures: []
  });
  assert.equal(legacyDecoded.settings.daily_goal_minutes, 180);
  assert.equal(legacyDecoded.settings.work_daily_goal_minutes, 240);
  assert.deepEqual(legacyDecoded.settings.work_categories, ["Work"]);
  assert.equal(legacyDecoded.sessions.length, 1);

  // Strict validation of work_daily_goal_minutes and work_categories
  const allPrep = validateFocusSettings({ ...DEFAULT_FOCUS_SETTINGS, work_categories: [] });
  assert.deepEqual(allPrep.work_categories, []);
  for (const badGoal of [0, 14, 961, 240.5, null, "240"]) {
    assert.throws(
      () => validateFocusSettings({ ...DEFAULT_FOCUS_SETTINGS, work_daily_goal_minutes: badGoal }),
      /work_daily_goal_minutes/
    );
  }
  for (const badWorkCats of [null, "Work", [""], ["Work", "work"], ["Work\nBad"], Array.from({ length: 21 }, (_, i) => `W${i}`)]) {
    assert.throws(() => validateFocusSettings({ ...DEFAULT_FOCUS_SETTINGS, work_categories: badWorkCats }));
  }
});

test("Work sessions are excluded from Career EV, Sprint totals, and Prep streak while counting toward Work goal", () => {
  const settings = {
    ...DEFAULT_FOCUS_SETTINGS,
    daily_goal_minutes: 180,
    work_daily_goal_minutes: 240,
    sprint_start_date: "2026-12-11",
    sprint_end_date: "2027-01-12",
    sprint_target_hours: 80,
    ev_rate_per_hour: 675,
    categories: ["Coding", "System Design", "Work", "Client Ops"],
    work_categories: ["Work", "Client Ops"]
  };
  const today = "2026-12-12";
  const sessions: FocusSession[] = [
    // Dec 10: Prep session
    makeSession({ id: "p1", date: "2026-12-10", duration_minutes: 60, category: "Coding" }),
    // Dec 11: Work only (must NOT extend Prep streak!)
    makeSession({ id: "w1", date: "2026-12-11", duration_minutes: 120, category: "Work" }),
    // Dec 12 (today): 60m Prep + 90m Work + 30m Client Ops (custom Work category)
    makeSession({ id: "p2", date: "2026-12-12", duration_minutes: 60, category: "System Design" }),
    makeSession({ id: "w2", date: "2026-12-12", duration_minutes: 90, category: "Work" }),
    makeSession({ id: "w3", date: "2026-12-12", duration_minutes: 30, category: "Client Ops" })
  ];

  assert.equal(isWorkCategory("Work", settings), true);
  assert.equal(isWorkCategory("client ops", settings), true);
  assert.equal(sessionTrack("Coding", settings), "prep");
  assert.equal(sessionTrack("Work", settings), "work");
  assert.equal(filterSessionsByTrack(sessions, "prep", settings).length, 2);
  assert.equal(filterSessionsByTrack(sessions, "work", settings).length, 3);
  assert.equal(dailyGoalForTrack("prep", settings), 180);
  assert.equal(dailyGoalForTrack("work", settings), 240);
  assert.equal(dailyGoalForTrack("all", settings), 420);

  // Career EV counts ONLY Prep sessions (60m today = 1h = $675; 120m week/all-time = 2h = $1350; 60m sprint = $675)
  const ev = studyEvStats(sessions, today, settings, 0);
  assert.equal(Math.round(ev.todayEv), 675);
  assert.equal(Math.round(ev.sprintEv), 675);
  assert.equal(Math.round(ev.weekEv), 1350);
  assert.equal(Math.round(ev.allTimeEv), 1350);

  // Work-only sessions produce $0 Career EV
  const workOnlyEv = studyEvStats([sessions[1]!, sessions[3]!], today, settings, 0);
  assert.equal(workOnlyEv.todayEv, 0);
  assert.equal(workOnlyEv.sprintEv, 0);
  assert.equal(workOnlyEv.allTimeEv, 0);

  // Sprint progress counts ONLY Prep sessions inside sprint window (Dec 11 -> Jan 12, so only p2 = 60m = 1h)
  const sprint = sprintStats(sessions, today, settings, 0);
  assert.equal(sprint.loggedMinutes, 60);
  assert.equal(sprint.loggedHours, 1);
  assert.equal(sprint.sprintSessions, 1);

  // Daily goals track Prep (60m / 180m) and Work (120m / 240m) independently, plus independent live minutes
  const goals = trackDailyGoals(sessions, today, settings, 15, 30);
  assert.equal(goals.prep.todayMinutes, 75);
  assert.equal(goals.prep.goalMinutes, 180);
  assert.equal(goals.prep.todaySessions, 1);
  assert.equal(goals.work.todayMinutes, 150);
  assert.equal(goals.work.goalMinutes, 240);
  assert.equal(goals.work.todaySessions, 2);

  // Prep streak ignores Dec 11 Work-only day, so today's Prep streak is 1 (not 3)
  const prepStreak = prepStreakStats(sessions, today, settings);
  assert.equal(prepStreak.currentStreak, 1);
  assert.equal(prepStreak.longestStreak, 1);
});

test("daily goal, streak, sprint target, and live study EV calculations", () => {
  const sessions: FocusSession[] = [
    makeSession({ id: "s1", date: "2026-12-09", duration_minutes: 60, category: "Coding" }),
    makeSession({ id: "s2", date: "2026-12-10", duration_minutes: 90, category: "System Design" }),
    makeSession({ id: "s3", date: "2026-12-11", duration_minutes: 50, category: "Coding" }),
    makeSession({ id: "s4", date: "2026-12-11", duration_minutes: 40, category: "Core Values" })
  ];
  const today = "2026-12-11";

  const goal = dailyGoalStats(sessions, today, 180, 10);
  assert.equal(goal.todayMinutes, 100);
  assert.equal(goal.pct, 56);
  assert.equal(goal.todaySessions, 2);

  const streak = streakStats(sessions, today);
  assert.equal(streak.currentStreak, 3);
  assert.equal(streak.longestStreak, 3);

  // Streak stays alive through yesterday even before today's first session
  const nextDayStreak = streakStats(sessions, "2026-12-12");
  assert.equal(nextDayStreak.currentStreak, 3);
  // Breaks after missing a full day
  assert.equal(streakStats(sessions, "2026-12-13").currentStreak, 0);

  const testSettings = {
    ...DEFAULT_FOCUS_SETTINGS,
    sprint_start_date: "2026-12-11",
    sprint_end_date: "2027-01-12",
    sprint_target_hours: 80,
    ev_rate_per_hour: 675
  };

  const sprint = sprintStats(sessions, today, testSettings, 30);
  assert.equal(sprint.loggedMinutes, 120); // Dec 11 sessions (90m) + 30m live
  assert.equal(sprint.loggedHours, 2);
  assert.equal(sprint.targetHours, 80);
  assert.equal(sprint.daysRemaining, 32); // Dec 11 -> Jan 12, 2027
  assert.ok(sprint.dailyPaceNeeded > 2.3 && sprint.dailyPaceNeeded < 2.4);

  // Live elapsed minutes must not add to sprint when today is outside the sprint window
  const outOfSprint = sprintStats(sessions, "2027-01-20", testSettings, 30);
  assert.equal(outOfSprint.loggedMinutes, 90);
  assert.equal(outOfSprint.isPastEnd, true);

  const ev = studyEvStats(sessions, today, testSettings, 1800); // +0.5h live
  assert.equal(Math.round(ev.todayEv), Math.round(2 * 675)); // 90m logged + 30m live = 2h * $675
  assert.equal(Math.round(ev.weekEv), Math.round(4.5 * 675)); // 240m logged + 30m live = 4.5h * $675
});

test("heatmap, weekly/daily bars, category donut, time-of-day rhythm, and CSV export", () => {
  const sessions: FocusSession[] = [
    makeSession({ id: "s1", date: "2026-12-11", started_at: "2026-12-11T15:00:00Z", ended_at: "2026-12-11T15:50:00Z", duration_minutes: 50, category: "Coding", note: "=SUM(A1), \"quoted\"" }),
    makeSession({ id: "s2", date: "2026-12-11", started_at: "2026-12-11T16:00:00Z", ended_at: "2026-12-11T16:25:00Z", duration_minutes: 25, category: "System Design", note: "Sharding" }),
    makeSession({ id: "s3", date: "2026-12-04", started_at: "2026-12-04T15:00:00Z", ended_at: "2026-12-04T15:50:00Z", duration_minutes: 50, category: "Coding", note: "" })
  ];

  const heat = heatmapGrid(sessions, "2026-12-11", 180, 16);
  assert.equal(heat.weeks.length, 16);
  assert.equal(heat.activeDays, 2);
  const todayCell = heat.weeks.flat().find(c => c.date === "2026-12-11");
  assert.ok(todayCell && todayCell.minutes === 75 && todayCell.level === 2);

  const bars7d = hoursBarSeries(sessions, "7d", "2026-12-11", DEFAULT_FOCUS_SETTINGS);
  assert.equal(bars7d.mode, "daily");
  assert.equal(bars7d.points.length, 7);
  assert.equal(bars7d.points[6]!.minutes, 75);

  const bars30d = hoursBarSeries(sessions, "30d", "2026-12-11", DEFAULT_FOCUS_SETTINGS);
  assert.equal(bars30d.mode, "weekly");
  assert.ok(bars30d.points.length >= 5);

  // Monday 30D edge case: 29 days prior is a Sunday in week -5 and must not be dropped
  const mondaySessions = [makeSession({ id: "mon-edge", date: "2026-11-15", duration_minutes: 45 })];
  const mondayBars = hoursBarSeries(mondaySessions, "30d", "2026-12-14", DEFAULT_FOCUS_SETTINGS);
  assert.equal(mondayBars.points.reduce((sum, p) => sum + p.minutes, 0), 45);

  const breakdown = categoryBreakdown(sessions, DEFAULT_FOCUS_SETTINGS.categories);
  assert.equal(breakdown[0]!.category, "Coding");
  assert.equal(breakdown[0]!.minutes, 100);
  assert.equal(breakdown[1]!.category, "System Design");

  const rhythm = timeOfDayRhythm(sessions, iso => new Date(iso).getUTCHours());
  assert.equal(rhythm.peakHour, 15);
  assert.equal(rhythm.peakWindowLabel, "3p – 4p");

  const csv = sessionsToCsv(sessions);
  const lines = csv.trim().split("\r\n");
  assert.equal(lines[0], "id,date,started_at,ended_at,duration_minutes,category,preset,note");
  assert.match(lines[1]!, /"'=SUM\(A1\), ""quoted"""$/);
});

test("FocusApp, SettingsView, and FocusHomeCard render SSR cleanly with Prep and Work tracks", () => {
  const data = applyFocusOps(emptyFocusData("2026-12-11T12:00:00Z"), [
    { request_id: "req-ui-1", action: "upsert_session", session: makeSession({ duration_minutes: 50, category: "Coding" }) }
  ]);
  const appHtml = renderToStaticMarkup(
    React.createElement(FocusApp, {
      initial: { data, version: "v1", persisted: true },
      local: true,
      initialToday: "2026-12-11"
    })
  );
  assert.match(appHtml, /Atlas Focus|Focus/);
  assert.match(appHtml, /aria-label="Settings"[^>]*title="Settings"/);
  const focusNav = appHtml.match(/<nav\b[^>]*aria-label="Focus sections"[^>]*>[\s\S]*?<\/nav>/)?.[0];
  assert.ok(focusNav);
  assert.match(focusNav, /Timer &amp; Progress/);
  assert.match(focusNav, /History/);
  assert.doesNotMatch(focusNav, /Settings/);
  assert.match(appHtml, /Consistency Heatmap/);
  assert.match(appHtml, /Estimated Career EV/);
  assert.match(appHtml, /Prep only · excludes Work/);
  assert.match(appHtml, /aria-label="Work daily target"/);
  assert.match(appHtml, /aria-label="Analytics track"/);
  assert.match(appHtml, /Today&#x27;s Bank/);
  assert.match(appHtml, /fc-vault-svg/);
  assert.match(appHtml, /separate from Finance net worth/);
  assert.match(appHtml, /Time-of-Day Focus Rhythm/);
  assert.match(appHtml, /Deep Work Sprint/);
  assert.match(appHtml, /Timer options/);
  assert.match(appHtml, /aria-expanded="false"/);
  assert.match(appHtml, /Auto-start next phase/);
  assert.match(appHtml, /<kbd>Space<\/kbd>/);
  assert.match(appHtml, /<kbd>R<\/kbd>/);
  assert.doesNotMatch(appHtml, /Auto-Start Off|Chime On/);
  assert.match(appHtml, /Export .*CSV/);
  assert.match(appHtml, /class="fc-header-btn fc-header-btn-quiet"[^>]*aria-label="Log manual session"[^>]*title="Add an offline session manually — timed sessions log automatically"[^>]*>\+ Manual<\/button>/);
  const topbarHtml = appHtml.match(/<div class="fc-topbar">[\s\S]*?<\/div>\s*<nav/)?.[0];
  assert.ok(topbarHtml);
  assert.doesNotMatch(topbarHtml, /fc-header-btn primary/);
  assert.doesNotMatch(appHtml, /Reset cycle/);
  assert.doesNotMatch(appHtml, /End cycle/);
  assert.equal(categoryColor("Study", DEFAULT_FOCUS_SETTINGS.categories), "var(--chart-1)");
  const focusCss = readFileSync(new URL("../components/focus/focus.css", import.meta.url), "utf8");
  assert.match(focusCss, /\.fc-header\s*\{[^}]*align-items:\s*stretch/);

  const settingsHtml = renderToStaticMarkup(
    React.createElement(SettingsView, { settings: data.settings, onSave: () => {} })
  );
  assert.match(settingsHtml, /Prep daily goal \(minutes\)/);
  assert.match(settingsHtml, /Work daily goal \(minutes\)/);
  assert.match(settingsHtml, /Prep \(Sprint \+ EV\)/);
  assert.match(settingsHtml, /aria-label="Track for Work"/);

  // Home card with only Prep logged today
  const homeHtml = renderToStaticMarkup(
    React.createElement(FocusHomeCard, { focus: data, initialToday: "2026-12-11" })
  );
  assert.match(homeHtml, /href="\/focus"/);
  assert.doesNotMatch(homeHtml, /Your second portal|class="eyebrow"/);
  assert.match(homeHtml, /Prep: 50m \/ 3h/);
  assert.doesNotMatch(homeHtml, /Work:/);
  assert.match(homeHtml, /Prep streak: 1 day/);
  assert.match(homeHtml, /0\.8h \/ 60h/);

  // Home card with both Prep and Work logged today — Sprint hours still reflect Prep only (0.8h, not 2.3h)
  const dataWithWork = applyFocusOps(data, [
    { request_id: "req-ui-2", action: "upsert_session", session: makeSession({ id: "sess-work-ui", duration_minutes: 90, category: "Work" }) }
  ]);
  const homeWithWorkHtml = renderToStaticMarkup(
    React.createElement(FocusHomeCard, { focus: dataWithWork, initialToday: "2026-12-11" })
  );
  assert.match(homeWithWorkHtml, /Prep: 50m \/ 3h · Work: 1h 30m \/ 4h/);
  assert.match(homeWithWorkHtml, /0\.8h \/ 60h/);
});

test("Focus respects global Privacy Lock by masking Study EV dollars while keeping minutes and streaks visible", () => {
  const data = applyFocusOps(emptyFocusData("2026-12-11T12:00:00Z"), [
    { request_id: "req-priv-1", action: "upsert_session", session: makeSession({ duration_minutes: 60, category: "Coding" }) }
  ]);
  const lockedHtml = renderToStaticMarkup(
    React.createElement(PrivacyProvider, {
      initial: true,
      children: React.createElement(FocusApp, {
        initial: { data, version: "v1", persisted: true },
        local: true,
        initialToday: "2026-12-11"
      })
    })
  );
  // Study EV dollar values & hourly rate are masked
  assert.doesNotMatch(lockedHtml, /\$675|\$2,025|\$54,000/);
  assert.match(lockedHtml, /\$•••\/hr/);
  assert.match(lockedHtml, /values hidden/);
  assert.match(lockedHtml, /\$•••/);
  // Non-sensitive Focus metrics & Swiss dial stay visible
  assert.match(lockedHtml, /1h 0m|1h/);
  assert.match(lockedHtml, /1d/);
  assert.match(lockedHtml, /1\.0h/);
  assert.match(lockedHtml, /stroke-linecap="butt"/);
  assert.match(lockedHtml, /fc-phase-led/);
});

const utcDateKey = (date: Date): string => date.toISOString().slice(0, 10);

function makeSnapshot(overrides: Partial<TimerSnapshot> = {}): TimerSnapshot {
  const focusMs = durationForMode("focus", DEFAULT_FOCUS_SETTINGS);
  return {
    mode: "focus",
    status: "idle",
    startedAt: null,
    targetEndAt: null,
    remainingMs: focusMs,
    totalDurationMs: focusMs,
    round: 0,
    category: "Coding",
    preset: "25/5",
    note: "",
    savedDate: "2026-12-14",
    ...overrides
  };
}

test("timer daily auto-reset clears previous-day idle and paused snapshots while preserving preset and category", () => {
  const settings = { ...DEFAULT_FOCUS_SETTINGS, focus_minutes: 50, short_break_minutes: 10, active_preset: "50/10" as const };
  const expectedFocusMs = durationForMode("focus", settings);
  const morningNow = Date.parse("2026-12-15T14:00:00Z");

  // Ended yesterday idle on a short break at round 2 -> fresh Focus 0/4 today
  const yesterdayBreak = makeSnapshot({
    mode: "short_break",
    status: "idle",
    round: 2,
    remainingMs: 10 * 60_000,
    totalDurationMs: 10 * 60_000,
    preset: "50/10",
    category: "System Design",
    note: "Cache invalidation",
    savedDate: "2026-12-14"
  });
  const hydratedBreak = hydrateTimerSnapshot(yesterdayBreak, settings, morningNow, { dateKeyFn: utcDateKey });
  assert.equal(hydratedBreak.kind, "active");
  assert.equal(hydratedBreak.didDailyReset, true);
  assert.equal(hydratedBreak.shouldPersist, true);
  assert.deepEqual(hydratedBreak.snapshot, {
    mode: "focus",
    status: "idle",
    startedAt: null,
    targetEndAt: null,
    remainingMs: expectedFocusMs,
    totalDurationMs: expectedFocusMs,
    round: 0,
    category: "System Design",
    preset: "50/10",
    note: "",
    savedDate: "2026-12-15"
  });

  // Paused focus session from yesterday -> fresh Focus 0/4 today
  const yesterdayPaused = makeSnapshot({
    mode: "focus",
    status: "paused",
    startedAt: Date.parse("2026-12-14T20:00:00Z"),
    targetEndAt: null,
    remainingMs: 18 * 60_000,
    totalDurationMs: expectedFocusMs,
    round: 1,
    preset: "50/10",
    category: "Work",
    note: "Finish PR review",
    savedDate: "2026-12-14"
  });
  const rolloverPaused = applyDailyRollover(yesterdayPaused, settings, "2026-12-15", morningNow, utcDateKey);
  assert.equal(rolloverPaused.didReset, true);
  assert.equal(rolloverPaused.snapshot.mode, "focus");
  assert.equal(rolloverPaused.snapshot.status, "idle");
  assert.equal(rolloverPaused.snapshot.round, 0);
  assert.equal(rolloverPaused.snapshot.remainingMs, expectedFocusMs);
  assert.equal(rolloverPaused.snapshot.startedAt, null);
  assert.equal(rolloverPaused.snapshot.targetEndAt, null);
  assert.equal(rolloverPaused.snapshot.note, "");
  assert.equal(rolloverPaused.snapshot.savedDate, "2026-12-15");
  assert.equal(rolloverPaused.snapshot.preset, "50/10");
  assert.equal(rolloverPaused.snapshot.category, "Work");

  // Same-day paused snapshot is untouched
  const sameDayPaused = makeSnapshot({
    mode: "focus",
    status: "paused",
    startedAt: Date.parse("2026-12-15T13:00:00Z"),
    remainingMs: 12 * 60_000,
    totalDurationMs: expectedFocusMs,
    round: 2,
    savedDate: "2026-12-15"
  });
  const sameDay = applyDailyRollover(sameDayPaused, settings, "2026-12-15", morningNow, utcDateKey);
  assert.equal(sameDay.didReset, false);
  assert.deepEqual(sameDay.snapshot, sameDayPaused);
});

test("timer daily rollover never interrupts a live session running across midnight", () => {
  const startedAt = Date.parse("2026-12-14T23:50:00Z");
  const targetEndAt = Date.parse("2026-12-15T00:15:00Z");
  const afterMidnight = Date.parse("2026-12-15T00:05:00Z");

  const running = makeSnapshot({
    mode: "focus",
    status: "running",
    startedAt,
    targetEndAt,
    remainingMs: 25 * 60_000,
    totalDurationMs: 25 * 60_000,
    round: 2,
    savedDate: "2026-12-14"
  });

  const liveRollover = applyDailyRollover(running, DEFAULT_FOCUS_SETTINGS, "2026-12-15", afterMidnight, utcDateKey);
  assert.equal(liveRollover.didReset, false);
  assert.equal(liveRollover.snapshot.status, "running");
  assert.equal(liveRollover.snapshot.targetEndAt, targetEndAt);

  const hydrated = hydrateTimerSnapshot(running, DEFAULT_FOCUS_SETTINGS, afterMidnight, { dateKeyFn: utcDateKey });
  assert.equal(hydrated.kind, "active");
  assert.equal(hydrated.didDailyReset, false);
  assert.equal(hydrated.snapshot.status, "running");
  assert.equal(hydrated.snapshot.remainingMs, 10 * 60_000);
});

test("timer recovery logs completed focus block from yesterday before landing on fresh today state", () => {
  const settings = { ...DEFAULT_FOCUS_SETTINGS, auto_start_next: true };
  const startedAt = Date.parse("2026-12-14T22:00:00Z");
  const targetEndAt = Date.parse("2026-12-14T22:25:00Z");
  const nextMorning = Date.parse("2026-12-15T09:00:00Z");

  const overdueFocus = makeSnapshot({
    mode: "focus",
    status: "running",
    startedAt,
    targetEndAt,
    remainingMs: 10 * 60_000,
    totalDurationMs: 25 * 60_000,
    round: 2,
    category: "System Design",
    preset: "25/5",
    note: "Rate limiter",
    savedDate: "2026-12-14"
  });

  const recovered = hydrateTimerSnapshot(overdueFocus, settings, nextMorning, {
    dateKeyFn: utcDateKey,
    makeId: () => "sess-recovered-1"
  });
  assert.equal(recovered.kind, "recovered");
  assert.equal(recovered.completion.didDailyReset, true);
  assert.equal(recovered.completion.autoStarted, false);
  assert.ok(recovered.completion.completedSession);
  assert.equal(recovered.completion.completedSession.id, "sess-recovered-1");
  assert.equal(recovered.completion.completedSession.date, "2026-12-14");
  assert.equal(recovered.completion.completedSession.duration_minutes, 25);
  assert.equal(recovered.completion.completedSession.category, "System Design");
  assert.equal(recovered.completion.completedSession.note, "Rate limiter");
  assert.equal(recovered.completion.completedSession.source, "timer");

  // Lands cleanly on today's fresh Focus 0/4 idle state
  assert.equal(recovered.completion.snapshot.mode, "focus");
  assert.equal(recovered.completion.snapshot.status, "idle");
  assert.equal(recovered.completion.snapshot.round, 0);
  assert.equal(recovered.completion.snapshot.remainingMs, 25 * 60_000);
  assert.equal(recovered.completion.snapshot.savedDate, "2026-12-15");
  assert.equal(recovered.completion.snapshot.category, "System Design");
  assert.equal(recovered.completion.snapshot.preset, "25/5");
  assert.equal(recovered.completion.snapshot.note, "");

  // Same-day offline focus completion still logs and advances to short_break
  const sameDayLater = Date.parse("2026-12-14T22:30:00Z");
  const sameDayRecovered = hydrateTimerSnapshot(overdueFocus, settings, sameDayLater, {
    dateKeyFn: utcDateKey,
    makeId: () => "sess-recovered-2"
  });
  assert.equal(sameDayRecovered.kind, "recovered");
  assert.equal(sameDayRecovered.completion.didDailyReset, false);
  assert.equal(sameDayRecovered.completion.completedSession?.id, "sess-recovered-2");
  assert.equal(sameDayRecovered.completion.snapshot.mode, "short_break");
  assert.equal(sameDayRecovered.completion.snapshot.round, 3);
  assert.equal(sameDayRecovered.completion.snapshot.savedDate, "2026-12-14");

  // Break from yesterday that finished across midnight lands on fresh Focus 0/4 today
  const yesterdayBreakRunning = makeSnapshot({
    mode: "short_break",
    status: "running",
    startedAt: Date.parse("2026-12-14T23:57:00Z"),
    targetEndAt: Date.parse("2026-12-15T00:02:00Z"),
    remainingMs: 5 * 60_000,
    totalDurationMs: 5 * 60_000,
    round: 3,
    category: "Coding",
    preset: "25/5",
    savedDate: "2026-12-14"
  });
  const breakRecovered = hydrateTimerSnapshot(yesterdayBreakRunning, settings, nextMorning, {
    dateKeyFn: utcDateKey
  });
  assert.equal(breakRecovered.kind, "recovered");
  assert.equal(breakRecovered.completion.completedSession, null);
  assert.equal(breakRecovered.completion.didDailyReset, true);
  assert.equal(breakRecovered.completion.snapshot.mode, "focus");
  assert.equal(breakRecovered.completion.snapshot.status, "idle");
  assert.equal(breakRecovered.completion.snapshot.round, 0);
  assert.equal(breakRecovered.completion.snapshot.savedDate, "2026-12-15");

  // Live completion of a same-day break advances to Focus keeping current round
  const liveBreak = makeSnapshot({
    mode: "short_break",
    status: "running",
    startedAt: Date.parse("2026-12-15T10:00:00Z"),
    targetEndAt: Date.parse("2026-12-15T10:05:00Z"),
    remainingMs: 5 * 60_000,
    totalDurationMs: 5 * 60_000,
    round: 2,
    savedDate: "2026-12-15"
  });
  const liveBreakDone = completeTimerPhase(liveBreak, DEFAULT_FOCUS_SETTINGS, {
    endedAtMs: Date.parse("2026-12-15T10:05:00Z"),
    nowMs: Date.parse("2026-12-15T10:05:00Z"),
    dateKeyFn: utcDateKey
  });
  assert.equal(liveBreakDone.didDailyReset, false);
  assert.equal(liveBreakDone.snapshot.mode, "focus");
  assert.equal(liveBreakDone.snapshot.round, 2);
});

test("legacy snapshots without savedDate parse and hydrate safely without losing running sessions", () => {
  const now = Date.parse("2026-12-15T10:00:00Z");

  // Legacy running snapshot without savedDate keeps running
  const legacyRunningRaw = JSON.stringify({
    mode: "focus",
    status: "running",
    startedAt: now - 5 * 60_000,
    targetEndAt: now + 20 * 60_000,
    remainingMs: 25 * 60_000,
    totalDurationMs: 25 * 60_000,
    round: 1,
    category: "Coding",
    preset: "25/5",
    note: ""
  });
  const parsedRunning = parseTimerSnapshot(legacyRunningRaw);
  assert.ok(parsedRunning);
  assert.equal(parsedRunning.savedDate, undefined);
  const hydratedRunning = hydrateTimerSnapshot(parsedRunning, DEFAULT_FOCUS_SETTINGS, now, { dateKeyFn: utcDateKey });
  assert.equal(hydratedRunning.kind, "active");
  assert.equal(hydratedRunning.didDailyReset, false);
  assert.equal(hydratedRunning.snapshot.status, "running");
  assert.equal(hydratedRunning.snapshot.remainingMs, 20 * 60_000);

  // Legacy idle snapshot without savedDate is preserved safely and stamped with today's savedDate
  const legacyIdleRaw = JSON.stringify({
    mode: "short_break",
    status: "idle",
    startedAt: null,
    targetEndAt: null,
    remainingMs: 5 * 60_000,
    totalDurationMs: 5 * 60_000,
    round: 1,
    category: "Coding",
    preset: "25/5",
    note: "",
    savedDate: "not-a-date"
  });
  const parsedIdle = parseTimerSnapshot(legacyIdleRaw);
  assert.ok(parsedIdle);
  assert.equal(parsedIdle.savedDate, undefined);
  const hydratedIdle = hydrateTimerSnapshot(parsedIdle, DEFAULT_FOCUS_SETTINGS, now, { dateKeyFn: utcDateKey });
  assert.equal(hydratedIdle.kind, "active");
  assert.equal(hydratedIdle.didDailyReset, false);
  assert.equal(hydratedIdle.shouldPersist, true);
  assert.equal(hydratedIdle.snapshot.mode, "short_break");
  assert.equal(hydratedIdle.snapshot.round, 1);
  assert.equal(hydratedIdle.snapshot.savedDate, "2026-12-15");

  // Legacy paused snapshot without savedDate but with yesterday's startedAt resets cleanly
  const legacyPaused = makeSnapshot({
    status: "paused",
    startedAt: Date.parse("2026-12-14T18:00:00Z"),
    remainingMs: 10 * 60_000,
    round: 2,
    savedDate: undefined
  });
  const hydratedPaused = hydrateTimerSnapshot(legacyPaused, DEFAULT_FOCUS_SETTINGS, now, { dateKeyFn: utcDateKey });
  assert.equal(hydratedPaused.kind, "active");
  assert.equal(hydratedPaused.didDailyReset, true);
  assert.equal(hydratedPaused.snapshot.round, 0);
  assert.equal(hydratedPaused.snapshot.status, "idle");
  assert.equal(hydratedPaused.snapshot.savedDate, "2026-12-15");
});

test("End cycle visibility and resetTimerCycle return cleanly to Focus 0/N idle state", () => {
  assert.equal(shouldShowEndCycle({ mode: "focus", round: 0 }, 4), false);
  assert.equal(shouldShowEndCycle({ mode: "focus", round: 1 }, 4), true);
  assert.equal(shouldShowEndCycle({ mode: "short_break", round: 0 }, 4), true);
  assert.equal(shouldShowEndCycle({ mode: "long_break", round: 4 }, 4), true);

  const midCycle = makeSnapshot({
    mode: "short_break",
    status: "running",
    startedAt: Date.parse("2026-12-15T11:00:00Z"),
    targetEndAt: Date.parse("2026-12-15T11:05:00Z"),
    remainingMs: 3 * 60_000,
    totalDurationMs: 5 * 60_000,
    round: 3,
    category: "Core Values",
    preset: "50/10",
    note: "Leadership stories",
    savedDate: "2026-12-15"
  });
  const reset = resetTimerCycle(midCycle, DEFAULT_FOCUS_SETTINGS, "2026-12-15");
  assert.deepEqual(reset, {
    mode: "focus",
    status: "idle",
    startedAt: null,
    targetEndAt: null,
    remainingMs: 25 * 60_000,
    totalDurationMs: 25 * 60_000,
    round: 0,
    category: "Core Values",
    preset: "50/10",
    note: "",
    savedDate: "2026-12-15"
  });
});

test("chime_sound decoder defaults, strict validation, metadata, Web Audio synthesis, and SSR UI", () => {
  assert.equal(DEFAULT_FOCUS_SETTINGS.chime_sound, "classic");

  // Legacy settings without chime_sound decode seamlessly to "classic"
  const legacySettings: Record<string, unknown> = { ...DEFAULT_FOCUS_SETTINGS };
  delete legacySettings.chime_sound;
  assert.equal(validateFocusSettings(legacySettings).chime_sound, "classic");
  const legacyDecoded = parseFocusData({
    version: 1,
    updated_at: "2026-12-15T12:00:00Z",
    settings: legacySettings,
    sessions: [makeSession({ id: "sess-chime-legacy" })],
    receipts: [],
    failures: []
  });
  assert.equal(legacyDecoded.settings.chime_sound, "classic");
  assert.equal(legacyDecoded.sessions.length, 1);

  // Every valid chime validates and persists cleanly
  for (const chime of FOCUS_CHIME_SOUNDS) {
    const updated = applyFocusOps(emptyFocusData("2026-12-15T12:00:00Z"), [{
      request_id: `req-chime-${chime}`,
      action: "update_settings",
      settings: { ...DEFAULT_FOCUS_SETTINGS, chime_sound: chime }
    }]);
    assert.equal(parseFocusData(JSON.parse(JSON.stringify(updated))).settings.chime_sound, chime);
  }

  // Invalid chime_sound values are strictly rejected
  for (const badChime of [null, "", "siren", "BELL", 123, true, {}]) {
    assert.throws(
      () => validateFocusSettings({ ...DEFAULT_FOCUS_SETTINGS, chime_sound: badChime }),
      /chime_sound/
    );
  }

  // Metadata list covers all 6 chimes cleanly
  assert.equal(CHIME_OPTIONS.length, 6);
  assert.deepEqual(CHIME_OPTIONS.map(o => o.id), [...FOCUS_CHIME_SOUNDS]);
  for (const opt of CHIME_OPTIONS) {
    assert.ok(opt.label.length > 0);
    assert.ok(opt.description.length > 0);
    assert.equal(resolveChimeSound(opt.id), opt.id);
    assert.equal(chimeOptionFor(opt.id).label, opt.label);
  }
  assert.equal(resolveChimeSound(undefined), "classic");
  assert.equal(resolveChimeSound(null), "classic");
  assert.equal(resolveChimeSound("unknown"), "classic");
  assert.equal(chimeOptionFor("unknown").id, "classic");

  // Web Audio synthesis schedules distinct oscillator envelopes per chime and focus vs break
  type RecordedOsc = { type: string; freqs: number[]; start: number; stop: number };
  const recorded: RecordedOsc[] = [];
  class FakeAudioParam {
    value = 1;
    setValueAtTime(v: number) { this.value = v; }
    exponentialRampToValueAtTime(v: number) { this.value = v; }
    cancelScheduledValues() {}
  }
  class FakeAudioContext {
    currentTime = 10;
    state: AudioContextState = "running";
    destination = {};
    resume() { return Promise.resolve(); }
    createGain() {
      return { gain: new FakeAudioParam(), connect() {} };
    }
    createBiquadFilter() {
      return { type: "lowpass", frequency: new FakeAudioParam(), Q: new FakeAudioParam(), connect() {} };
    }
    createOscillator() {
      const entry: RecordedOsc = { type: "sine", freqs: [], start: 0, stop: 0 };
      recorded.push(entry);
      return {
        get type() { return entry.type; },
        set type(val: string) { entry.type = val; },
        frequency: {
          setValueAtTime(v: number) { entry.freqs.push(v); },
          exponentialRampToValueAtTime(v: number) { entry.freqs.push(v); }
        },
        connect() {},
        start(t: number) { entry.start = t; },
        stop(t: number) { entry.stop = t; }
      };
    }
  }

  const prevWindow = (globalThis as { window?: unknown }).window;
  (globalThis as { window?: unknown }).window = { AudioContext: FakeAudioContext };
  try {
    const focusSignatures = new Map<FocusChimeSound, string>();
    for (const chime of FOCUS_CHIME_SOUNDS) {
      recorded.length = 0;
      playCompletionChime("focus", chime);
      assert.ok(recorded.length > 0, `${chime} focus chime should schedule oscillators`);
      const focusDuration = Math.max(...recorded.map(r => r.stop - 10));
      focusSignatures.set(
        chime,
        recorded.map(r => `${r.type}:${Math.round(r.freqs[0] ?? 0)}@${(r.start - 10).toFixed(2)}`).join("|")
      );
      if (chime === "gong") {
        assert.ok(focusDuration >= 2.2, "Zen Gong focus chime should have a long (~2.2s+) decay");
      }

      const focusCount = recorded.length;
      recorded.length = 0;
      playCompletionChime("break", chime);
      assert.ok(recorded.length > 0, `${chime} break chime should schedule oscillators`);
      assert.ok(recorded.length < focusCount, `${chime} break cue should be shorter/gentler than focus chime`);
    }
    // All 6 chimes must produce distinct acoustic signatures
    assert.equal(new Set(focusSignatures.values()).size, 6);

    // Invalid runtime value falls back gracefully to classic
    recorded.length = 0;
    playCompletionChime("focus", "nonexistent" as FocusChimeSound);
    assert.equal(recorded.length, 3);
  } finally {
    if (prevWindow === undefined) {
      delete (globalThis as { window?: unknown }).window;
    } else {
      (globalThis as { window?: unknown }).window = prevWindow;
    }
  }

  // SSR renders chime picker in SettingsView and compact selector + Test button in Timer options
  const data = applyFocusOps(emptyFocusData("2026-12-15T12:00:00Z"), [{
    request_id: "req-ui-chime",
    action: "update_settings",
    settings: { ...DEFAULT_FOCUS_SETTINGS, chime_sound: "bell" }
  }]);
  const settingsHtml = renderToStaticMarkup(
    React.createElement(SettingsView, { settings: data.settings, onSave: () => {} })
  );
  assert.match(settingsHtml, /role="radiogroup"[^>]*aria-label="Completion chime sound"/);
  for (const opt of CHIME_OPTIONS) {
    assert.match(settingsHtml, new RegExp(opt.label));
    assert.match(settingsHtml, new RegExp(`aria-label="Preview ${opt.label}"`));
  }
  assert.match(settingsHtml, /fc-chime-option active[\s\S]*?aria-checked="true"[\s\S]*?Brass Bell/);

  const appHtml = renderToStaticMarkup(
    React.createElement(FocusApp, {
      initial: { data, version: "v1", persisted: true },
      local: true,
      initialToday: "2026-12-15"
    })
  );
  assert.match(appHtml, /id="fc-timer-chime-select"/);
  assert.match(appHtml, /<option value="bell" selected="">Brass Bell/);
  assert.match(appHtml, /aria-label="Test Brass Bell chime"/);
});

type HookSlot =
  | { kind: "state"; value: unknown }
  | { kind: "ref"; ref: { current: unknown } }
  | { kind: "effect"; deps: readonly unknown[] | undefined; cleanup?: (() => void) | void }
  | { kind: "memo"; deps: readonly unknown[] | undefined; value: unknown };

function depsEqual(prev: readonly unknown[] | undefined, next: readonly unknown[] | undefined): boolean {
  if (!prev || !next || prev.length !== next.length) return false;
  for (let i = 0; i < prev.length; i += 1) {
    if (!Object.is(prev[i], next[i])) return false;
  }
  return true;
}

function findReactElements(
  node: React.ReactNode,
  predicate: (el: React.ReactElement<Record<string, unknown>>) => boolean,
  out: React.ReactElement<Record<string, unknown>>[] = []
): React.ReactElement<Record<string, unknown>>[] {
  if (Array.isArray(node)) {
    for (const child of node) findReactElements(child, predicate, out);
    return out;
  }
  if (!React.isValidElement(node)) return out;
  const el = node as React.ReactElement<Record<string, unknown>>;
  if (predicate(el)) out.push(el);
  if ("children" in el.props) findReactElements(el.props.children as React.ReactNode, predicate, out);
  return out;
}

function mountHookComponent<P>(
  Component: (props: P) => React.ReactElement | null,
  initialProps: P,
  onTree?: (tree: React.ReactElement | null) => void
) {
  const internals = (React as unknown as {
    __CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE: { H: unknown };
  }).__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE;

  const hooks: HookSlot[] = [];
  let currentProps = initialProps;
  let dirty = false;
  let latestTree: React.ReactElement | null = null;

  function renderCycle(): React.ReactElement | null {
    for (let pass = 0; pass < 25; pass += 1) {
      dirty = false;
      let cursor = 0;
      const queuedEffects: Array<{ slot: Extract<HookSlot, { kind: "effect" }>; create: () => (() => void) | void }> = [];

      const dispatcher = {
        useState<S>(initial: S | (() => S)): [S, (next: S | ((prev: S) => S)) => void] {
          const idx = cursor++;
          if (!hooks[idx]) {
            const value = typeof initial === "function" ? (initial as () => S)() : initial;
            hooks[idx] = { kind: "state", value };
          }
          const slot = hooks[idx] as Extract<HookSlot, { kind: "state" }>;
          const setState = (next: S | ((prev: S) => S)) => {
            const resolved = typeof next === "function"
              ? (next as (prev: S) => S)(slot.value as S)
              : next;
            if (!Object.is(slot.value, resolved)) {
              slot.value = resolved;
              dirty = true;
            }
          };
          return [slot.value as S, setState];
        },
        useRef<T>(initial: T): { current: T } {
          const idx = cursor++;
          if (!hooks[idx]) hooks[idx] = { kind: "ref", ref: { current: initial } };
          return (hooks[idx] as Extract<HookSlot, { kind: "ref" }>).ref as { current: T };
        },
        useEffect(create: () => (() => void) | void, deps?: readonly unknown[]) {
          const idx = cursor++;
          const prev = hooks[idx] as Extract<HookSlot, { kind: "effect" }> | undefined;
          if (!prev) {
            const slot: Extract<HookSlot, { kind: "effect" }> = { kind: "effect", deps };
            hooks[idx] = slot;
            queuedEffects.push({ slot, create });
          } else if (!depsEqual(prev.deps, deps)) {
            prev.deps = deps;
            queuedEffects.push({ slot: prev, create });
          }
        },
        useCallback<T>(fn: T, deps: readonly unknown[]): T {
          const idx = cursor++;
          const prev = hooks[idx] as Extract<HookSlot, { kind: "memo" }> | undefined;
          if (!prev || !depsEqual(prev.deps, deps)) {
            hooks[idx] = { kind: "memo", deps, value: fn };
          }
          return (hooks[idx] as Extract<HookSlot, { kind: "memo" }>).value as T;
        },
        useMemo<T>(factory: () => T, deps: readonly unknown[]): T {
          const idx = cursor++;
          const prev = hooks[idx] as Extract<HookSlot, { kind: "memo" }> | undefined;
          if (!prev || !depsEqual(prev.deps, deps)) {
            hooks[idx] = { kind: "memo", deps, value: factory() };
          }
          return (hooks[idx] as Extract<HookSlot, { kind: "memo" }>).value as T;
        },
        useId(): string {
          const idx = cursor++;
          if (!hooks[idx]) hooks[idx] = { kind: "ref", ref: { current: `:test-id-${idx}:` } };
          return (hooks[idx] as Extract<HookSlot, { kind: "ref" }>).ref.current as string;
        },
        useContext<T>(ctx: { _currentValue: T }): T {
          return ctx._currentValue;
        }
      };

      const previousDispatcher = internals.H;
      internals.H = dispatcher;
      try {
        latestTree = Component(currentProps);
      } finally {
        internals.H = previousDispatcher;
      }

      onTree?.(latestTree);

      for (const { slot, create } of queuedEffects) {
        if (typeof slot.cleanup === "function") slot.cleanup();
        slot.cleanup = create();
      }

      if (!dirty) return latestTree;
    }
    throw new Error("Component did not settle after 25 render passes");
  }

  renderCycle();

  return {
    get tree() {
      return latestTree;
    },
    rerender(nextProps: P) {
      currentProps = nextProps;
      return renderCycle();
    },
    act(fn: () => void) {
      fn();
      return renderCycle();
    },
    unmount() {
      for (const slot of hooks) {
        if (slot.kind === "effect" && typeof slot.cleanup === "function") {
          slot.cleanup();
        }
      }
    }
  };
}

test("SessionDialog preserves user edits across background-poll categories re-renders and reloads on reopen or session switch", () => {
  const sessionA = makeSession({
    id: "sess-a",
    date: "2026-12-11",
    started_at: new Date(2026, 11, 11, 9, 15, 0, 0).toISOString(),
    ended_at: new Date(2026, 11, 11, 9, 40, 0, 0).toISOString(),
    duration_minutes: 25,
    category: "Coding",
    note: "Initial coding note"
  });
  const sessionB = makeSession({
    id: "sess-b",
    date: "2026-12-12",
    started_at: new Date(2026, 11, 12, 14, 30, 0, 0).toISOString(),
    ended_at: new Date(2026, 11, 12, 15, 20, 0, 0).toISOString(),
    duration_minutes: 50,
    category: "System Design",
    note: "Cache design"
  });

  const saved: FocusSession[] = [];
  let closeCalls = 0;
  let showModalCalls = 0;
  let dialogCloseCalls = 0;
  const mockDialog = {
    open: false,
    showModal() {
      showModalCalls += 1;
      this.open = true;
    },
    close() {
      dialogCloseCalls += 1;
      this.open = false;
    }
  };

  const baseProps = {
    open: false,
    editing: null as FocusSession | null,
    categories: ["Coding", "System Design", "Work"],
    workCategories: ["Work"],
    defaultCategory: "Coding",
    initialToday: "2026-12-11",
    onClose: () => { closeCalls += 1; },
    onSave: (session: FocusSession) => { saved.push(session); }
  };

  const mounted = mountHookComponent(SessionDialog, baseProps, tree => {
    const dialogEl = findReactElements(tree, el => el.type === "dialog")[0];
    const ref = dialogEl?.props.ref as { current: unknown } | undefined;
    if (ref && ref.current === null) ref.current = mockDialog;
  });

  const getFields = () => {
    const dateInput = findReactElements(mounted.tree, el => el.type === "input" && el.props.type === "date")[0]!;
    const timeInput = findReactElements(mounted.tree, el => el.type === "input" && el.props.type === "time")[0]!;
    const durationInput = findReactElements(mounted.tree, el => el.type === "input" && el.props.type === "number")[0]!;
    const categorySelect = findReactElements(mounted.tree, el => el.type === "select")[0]!;
    const noteInput = findReactElements(mounted.tree, el => el.type === "input" && el.props.type === "text")[0]!;
    const form = findReactElements(mounted.tree, el => el.type === "form")[0]!;
    return { dateInput, timeInput, durationInput, categorySelect, noteInput, form };
  };

  // 1. Open dialog for sessionA
  mounted.rerender({ ...baseProps, open: true, editing: sessionA });
  assert.equal(mockDialog.open, true);
  assert.equal(showModalCalls, 1);
  let fields = getFields();
  assert.equal(fields.dateInput.props.value, "2026-12-11");
  assert.equal(fields.timeInput.props.value, "09:15");
  assert.equal(fields.durationInput.props.value, "25");
  assert.equal(fields.categorySelect.props.value, "Coding");
  assert.equal(fields.noteInput.props.value, "Initial coding note");

  // 2. User edits every field in the open dialog
  mounted.act(() => {
    (getFields().dateInput.props.onChange as (e: { target: { value: string } }) => void)({ target: { value: "2026-12-13" } });
    (getFields().timeInput.props.onChange as (e: { target: { value: string } }) => void)({ target: { value: "11:45" } });
    (getFields().durationInput.props.onChange as (e: { target: { value: string } }) => void)({ target: { value: "60" } });
    (getFields().categorySelect.props.onChange as (e: { target: { value: string } }) => void)({ target: { value: "System Design" } });
    (getFields().noteInput.props.onChange as (e: { target: { value: string } }) => void)({ target: { value: "Distributed lock study" } });
  });

  // 3. Simulate /focus/data background poll returning brand-new array/object references while open
  mounted.rerender({
    ...baseProps,
    open: true,
    editing: { ...sessionA },
    categories: ["Coding", "System Design", "Work"],
    workCategories: ["Work"],
    defaultCategory: "Work"
  });

  fields = getFields();
  assert.equal(fields.dateInput.props.value, "2026-12-13");
  assert.equal(fields.timeInput.props.value, "11:45");
  assert.equal(fields.durationInput.props.value, "60");
  assert.equal(fields.categorySelect.props.value, "System Design");
  assert.equal(fields.noteInput.props.value, "Distributed lock study");
  assert.equal(showModalCalls, 1);

  // Submitting saves the user's edited values
  mounted.act(() => {
    (getFields().form.props.onSubmit as (e: { preventDefault: () => void }) => void)({ preventDefault() {} });
  });
  assert.equal(saved.length, 1);
  assert.equal(saved[0]!.id, "sess-a");
  assert.equal(saved[0]!.date, "2026-12-13");
  assert.equal(saved[0]!.duration_minutes, 60);
  assert.equal(saved[0]!.category, "System Design");
  assert.equal(saved[0]!.note, "Distributed lock study");
  assert.equal(closeCalls, 1);

  // 4. Closing and reopening reloads the session's values cleanly
  mounted.rerender({ ...baseProps, open: false, editing: sessionA });
  assert.equal(mockDialog.open, false);
  assert.equal(dialogCloseCalls, 1);

  const updatedSessionA = { ...sessionA, duration_minutes: 45, note: "Reloaded note" };
  mounted.rerender({ ...baseProps, open: true, editing: updatedSessionA });
  assert.equal(mockDialog.open, true);
  assert.equal(showModalCalls, 2);
  fields = getFields();
  assert.equal(fields.durationInput.props.value, "45");
  assert.equal(fields.noteInput.props.value, "Reloaded note");

  // 5. Switching to a different editing.id while open loads the new session's values
  mounted.rerender({ ...baseProps, open: true, editing: sessionB });
  fields = getFields();
  assert.equal(fields.dateInput.props.value, "2026-12-12");
  assert.equal(fields.timeInput.props.value, "14:30");
  assert.equal(fields.durationInput.props.value, "50");
  assert.equal(fields.categorySelect.props.value, "System Design");
  assert.equal(fields.noteInput.props.value, "Cache design");

  // 6. Opening a new session dialog preserves category fallback and user edits across polls
  mounted.rerender({ ...baseProps, open: false, editing: null });
  mounted.rerender({
    ...baseProps,
    open: true,
    editing: null,
    categories: ["System Design", "Work"],
    defaultCategory: "MissingCategory"
  });
  fields = getFields();
  assert.equal(fields.categorySelect.props.value, "System Design");
  assert.equal(fields.durationInput.props.value, "25");
  assert.equal(fields.noteInput.props.value, "");

  mounted.act(() => {
    (getFields().noteInput.props.onChange as (e: { target: { value: string } }) => void)({ target: { value: "Offline whiteboard" } });
    (getFields().categorySelect.props.onChange as (e: { target: { value: string } }) => void)({ target: { value: "Work" } });
  });
  mounted.rerender({
    ...baseProps,
    open: true,
    editing: null,
    categories: ["System Design", "Work"],
    defaultCategory: "System Design"
  });
  fields = getFields();
  assert.equal(fields.noteInput.props.value, "Offline whiteboard");
  assert.equal(fields.categorySelect.props.value, "Work");

  mounted.unmount();
});

test("TimerCard preserves unsaved custom duration inputs across background-poll categories re-renders", () => {
  const prevWindow = (globalThis as Record<string, unknown>).window;
  const prevDocument = (globalThis as Record<string, unknown>).document;
  (globalThis as Record<string, unknown>).window = {
    localStorage: { getItem: () => null, setItem: () => {} },
    addEventListener: () => {},
    removeEventListener: () => {},
    setInterval: () => 0,
    clearInterval: () => {}
  };
  (globalThis as Record<string, unknown>).document = {
    title: "",
    visibilityState: "visible",
    addEventListener: () => {},
    removeEventListener: () => {}
  };

  try {
    const customSettings = {
      ...DEFAULT_FOCUS_SETTINGS,
      active_preset: "custom" as const,
      focus_minutes: 25,
      short_break_minutes: 5,
      long_break_minutes: 15,
      categories: ["Coding", "System Design", "Work"]
    };
    const mounted = mountHookComponent(TimerCard, {
      settings: customSettings,
      todayKey: "2026-12-11",
      active: false,
      onCompleteSession: () => {},
      onUpdateSettings: () => {},
      onLiveFocusChange: () => {}
    });

    const getCustomInputs = () =>
      findReactElements(mounted.tree, el => el.type === "input" && el.props.type === "number");

    let inputs = getCustomInputs();
    assert.equal(inputs.length, 3);
    assert.deepEqual(inputs.map(el => el.props.value), ["25", "5", "15"]);

    mounted.act(() => {
      (getCustomInputs()[0]!.props.onChange as (e: { target: { value: string } }) => void)({ target: { value: "45" } });
      (getCustomInputs()[1]!.props.onChange as (e: { target: { value: string } }) => void)({ target: { value: "10" } });
      (getCustomInputs()[2]!.props.onChange as (e: { target: { value: string } }) => void)({ target: { value: "20" } });
    });

    // Simulate background /focus/data poll returning fresh settings + categories references
    mounted.rerender({
      settings: {
        ...customSettings,
        categories: [...customSettings.categories]
      },
      todayKey: "2026-12-11",
      active: false,
      onCompleteSession: () => {},
      onUpdateSettings: () => {},
      onLiveFocusChange: () => {}
    });
    inputs = getCustomInputs();
    assert.deepEqual(inputs.map(el => el.props.value), ["45", "10", "20"]);

    // Genuine external change to focus_minutes updates only focus_minutes
    mounted.rerender({
      settings: {
        ...customSettings,
        focus_minutes: 50,
        categories: [...customSettings.categories]
      },
      todayKey: "2026-12-11",
      active: false,
      onCompleteSession: () => {},
      onUpdateSettings: () => {},
      onLiveFocusChange: () => {}
    });
    inputs = getCustomInputs();
    assert.deepEqual(inputs.map(el => el.props.value), ["50", "10", "20"]);

    mounted.unmount();
  } finally {
    if (prevWindow === undefined) delete (globalThis as Record<string, unknown>).window;
    else (globalThis as Record<string, unknown>).window = prevWindow;
    if (prevDocument === undefined) delete (globalThis as Record<string, unknown>).document;
    else (globalThis as Record<string, unknown>).document = prevDocument;
  }
});

test("focus sync helpers serialize conflicting rapid edits and reject stale poll snapshots", () => {
  const edit1 = { request_id: "req-1", action: "upsert_session" as const, session: makeSession({ id: "sess-1", note: "v1" }) };
  const edit2Other = { request_id: "req-2", action: "upsert_session" as const, session: makeSession({ id: "sess-2", note: "other" }) };
  const edit3Same = { request_id: "req-3", action: "upsert_session" as const, session: makeSession({ id: "sess-1", note: "v2" }) };
  const deleteSame = { request_id: "req-4", action: "delete_session" as const, id: "sess-1" };
  const settings1 = { request_id: "req-5", action: "update_settings" as const, settings: DEFAULT_FOCUS_SETTINGS };
  const settings2 = { request_id: "req-6", action: "update_settings" as const, settings: { ...DEFAULT_FOCUS_SETTINGS, focus_minutes: 50 } };

  // With nothing in flight, multiple edits to the same session batch together in order
  assert.deepEqual(
    selectDispatchableOps([edit1, edit3Same], new Set()).map(op => op.request_id),
    ["req-1", "req-3"]
  );

  // While edit1 on sess-1 is submitted, edits to sess-2 dispatch immediately,
  // while follow-up edits/deletes on sess-1 wait for edit1 to confirm.
  const submitted = new Set(["req-1", "req-5"]);
  assert.deepEqual(
    selectDispatchableOps([edit1, edit2Other, edit3Same, deleteSame, settings1, settings2], submitted).map(op => op.request_id),
    ["req-2"]
  );

  // Once req-1 confirms, queued sess-1 edits become immediately dispatchable in order
  submitted.delete("req-1");
  assert.deepEqual(
    selectDispatchableOps([edit2Other, edit3Same, deleteSame, settings1, settings2], submitted).map(op => op.request_id),
    ["req-2", "req-3", "req-4"]
  );

  // Stale server snapshot missing a receipt already confirmed at an equal/newer timestamp is rejected
  const confirmedData = applyFocusOps(emptyFocusData("2026-12-11T12:00:00Z"), [edit1], "2026-12-11T12:00:10Z");
  const staleData = emptyFocusData("2026-12-11T12:00:05Z");
  const newerData = emptyFocusData("2026-12-11T12:05:00Z");

  assert.equal(isStaleFocusSnapshot(staleData, ["req-1"], confirmedData.updated_at), true);
  assert.equal(isStaleFocusSnapshot(confirmedData, ["req-1"], confirmedData.updated_at), false);
  assert.equal(isStaleFocusSnapshot(newerData, ["req-1"], confirmedData.updated_at), false);
});

test("computeOverdriveProgress and dailyGoalStats compute uncapped overdrive, second-lap progress, and surplus cleanly", () => {
  // Below and exactly at 100% stay out of overdrive
  const under = computeOverdriveProgress(90, 180);
  assert.equal(under.isOverdrive, false);
  assert.equal(under.displayPct, 50);
  assert.equal(under.basePct, 50);
  assert.equal(under.overdrivePct, 0);
  assert.equal(under.surplus, 0);
  assert.equal(under.intensity, 0);

  const exact = computeOverdriveProgress(180, 180);
  assert.equal(exact.isOverdrive, false);
  assert.equal(exact.displayPct, 100);
  assert.equal(exact.basePct, 100);
  assert.equal(exact.overdrivePct, 0);
  assert.equal(exact.surplus, 0);

  // 128% overdrive (230m / 180m = 127.78%, $2,587.50 / $2,025 = +$562.50 surplus)
  const over128 = computeOverdriveProgress(230, 180);
  assert.equal(over128.isOverdrive, true);
  assert.equal(over128.displayPct, 128);
  assert.equal(over128.basePct, 100);
  assert.equal(over128.surplus, 50);
  assert.ok(over128.overdrivePct > 27.7 && over128.overdrivePct < 27.8);
  assert.ok(over128.intensity > 0.27 && over128.intensity < 0.28);

  const ev128 = computeOverdriveProgress(2587.5, 2025);
  assert.equal(ev128.isOverdrive, true);
  assert.equal(ev128.displayPct, 128);
  assert.equal(ev128.surplus, 562.5);

  // >200% overdrive clamps second-lap progress at 100 while keeping uncapped displayPct and surplus
  const over222 = computeOverdriveProgress(400, 180);
  assert.equal(over222.isOverdrive, true);
  assert.equal(over222.displayPct, 222);
  assert.equal(over222.basePct, 100);
  assert.equal(over222.overdrivePct, 100);
  assert.equal(over222.surplus, 220);
  assert.equal(over222.intensity, 1);

  // dailyGoalStats keeps clamped pct for base progress while exposing uncapped overdrive metrics
  const goalOver = dailyGoalStats(
    [makeSession({ id: "od-1", date: "2026-12-11", duration_minutes: 230, category: "Coding" })],
    "2026-12-11",
    180
  );
  assert.equal(goalOver.pct, 100);
  assert.equal(goalOver.displayPct, 128);
  assert.equal(goalOver.isOverdrive, true);
  assert.equal(goalOver.surplusMinutes, 50);
  assert.equal(goalOver.remainingMinutes, 0);
});

test("DailyGoalCard and StudyEvCard render Forge Fire + Molten Core overdrive, exclude Work, and mask dollars under Privacy Lock", () => {
  const today = "2026-12-11";
  const settings = { ...DEFAULT_FOCUS_SETTINGS, daily_goal_minutes: 180, ev_rate_per_hour: 675, sprint_target_hours: 4 };
  const overdriveSessions: FocusSession[] = [
    makeSession({ id: "prep-1", date: today, duration_minutes: 180, category: "Coding" }),
    makeSession({ id: "prep-2", date: today, duration_minutes: 50, category: "System Design" }),
    // Work session must NOT contribute to Prep ring overdrive or Career EV
    makeSession({ id: "work-1", date: today, duration_minutes: 120, category: "Work" })
  ];

  // 230m Prep / 180m = 128%, $2,588 / $2,025, +$563 surplus (Work 120m excluded)
  const goalHtml = renderToStaticMarkup(
    React.createElement(DailyGoalCard, { sessions: overdriveSessions, todayKey: today, settings })
  );
  assert.match(goalHtml, /Prep overdrive/);
  assert.match(goalHtml, /OVERDRIVE · 128%/);
  assert.match(goalHtml, /\+50m over/);
  assert.match(goalHtml, /fc-ring-second-lap/);
  assert.match(goalHtml, /fc-ring-ember-dot/);
  assert.match(goalHtml, /fc-ring-overdrive-canvas/);
  assert.match(goalHtml, />128%<\/text>/);

  const evHtml = renderToStaticMarkup(
    React.createElement(StudyEvCard, {
      sessions: overdriveSessions,
      todayKey: today,
      settings,
      liveElapsedSeconds: 0,
      onOpenSettings: () => {}
    })
  );
  assert.match(evHtml, /is-overdrive/);
  assert.match(evHtml, /OVERDRIVE · 128%/);
  assert.match(evHtml, /\$2,588/);
  assert.match(evHtml, /\/ \$2,025/);
  assert.match(evHtml, /\+\$563 surplus/);
  assert.match(evHtml, /fc-vault-overdrive-canvas/);
  assert.match(evHtml, /fc-vault-sheen/);

  // Work-only heavy day must NOT trigger Prep overdrive or Career EV overdrive
  const workHeavySessions: FocusSession[] = [
    makeSession({ id: "prep-small", date: today, duration_minutes: 60, category: "Coding" }),
    makeSession({ id: "work-huge", date: today, duration_minutes: 300, category: "Work" })
  ];
  const workHeavyGoalHtml = renderToStaticMarkup(
    React.createElement(DailyGoalCard, { sessions: workHeavySessions, todayKey: today, settings })
  );
  assert.doesNotMatch(workHeavyGoalHtml, /OVERDRIVE|fc-ring-ember-dot|fc-ring-overdrive-canvas/);
  const workHeavyEvHtml = renderToStaticMarkup(
    React.createElement(StudyEvCard, {
      sessions: workHeavySessions,
      todayKey: today,
      settings,
      liveElapsedSeconds: 0,
      onOpenSettings: () => {}
    })
  );
  assert.doesNotMatch(workHeavyEvHtml, /OVERDRIVE|fc-vault-overdrive-canvas|surplus/);

  // Sprint scope overdrive (300m = 5h vs 4h target = 125%, +$675 surplus)
  const sprintOverSessions: FocusSession[] = [
    makeSession({ id: "sp-1", date: "2026-12-11", duration_minutes: 300, category: "Coding" })
  ];
  const mountedEv = mountHookComponent(StudyEvCard, {
    sessions: sprintOverSessions,
    todayKey: today,
    settings,
    liveElapsedSeconds: 0,
    onOpenSettings: () => {}
  });
  const sprintBtn = findReactElements(mountedEv.tree, el => el.type === "button" && el.props.children === "Sprint")[0]!;
  mountedEv.act(() => {
    (sprintBtn.props.onClick as () => void)();
  });
  const sprintScopeHtml = renderToStaticMarkup(mountedEv.tree);
  assert.match(sprintScopeHtml, /Sprint Vault/);
  assert.match(sprintScopeHtml, /OVERDRIVE · 125%/);
  assert.match(sprintScopeHtml, /\+\$675 surplus/);
  mountedEv.unmount();

  // Privacy Lock masks all overdrive dollar amounts (including surplus) while keeping overdrive visual state
  const lockedEvHtml = renderToStaticMarkup(
    React.createElement(PrivacyProvider, {
      initial: true,
      children: React.createElement(StudyEvCard, {
        sessions: overdriveSessions,
        todayKey: today,
        settings,
        liveElapsedSeconds: 0,
        onOpenSettings: () => {}
      })
    })
  );
  assert.doesNotMatch(lockedEvHtml, /\$2,588|\$2,025|\$563|\$675/);
  assert.match(lockedEvHtml, /OVERDRIVE · 128%/);
  assert.match(lockedEvHtml, /\+\$••• surplus/);
  assert.match(lockedEvHtml, /values hidden/);
  assert.match(lockedEvHtml, /fc-vault-overdrive-canvas/);
});

test("sprintStats computes sprint pace, deficit, catch-up, live ticking, boundaries, and excludes Work", () => {
  // Explicit sprint: 2026-12-11 -> 2027-01-12 (33 inclusive days), 80h target (~2.424h/day)
  const settings = {
    ...DEFAULT_FOCUS_SETTINGS,
    sprint_start_date: "2026-12-11",
    sprint_end_date: "2027-01-12",
    sprint_target_hours: 80
  };

  // 1. Entering Day 11 of 33 (2026-12-21) with 23.1h (1386m) Prep + 5h Work (excluded)
  const behindSessions: FocusSession[] = [
    makeSession({ id: "sp-b1", date: "2026-12-15", duration_minutes: 1386, category: "Coding" }),
    makeSession({ id: "sp-w1", date: "2026-12-20", duration_minutes: 300, category: "Work" })
  ];
  const behind = sprintStats(behindSessions, "2026-12-21", settings, 0);
  assert.equal(behind.totalDays, 33);
  assert.ok(Math.abs(behind.plannedDailyHours - 80 / 33) < 1e-6);
  assert.equal(behind.completedDaysBeforeToday, 10);
  assert.equal(behind.elapsedDaysThroughToday, 11);
  assert.ok(Math.abs(behind.expectedHoursBeforeToday - (80 / 33) * 10) < 1e-6);
  assert.ok(Math.abs(behind.expectedHoursThroughToday - (80 / 33) * 11) < 1e-6);
  assert.ok(Math.abs(behind.expectedPct - (11 / 33) * 100) < 1e-6);
  assert.equal(behind.loggedHours, 23.1);
  assert.ok(Math.abs(behind.paceDeltaHours - (23.1 - (80 / 33) * 10)) < 1e-6);
  assert.ok(behind.paceDeltaHours < -1.1 && behind.paceDeltaHours > -1.2);
  assert.ok(Math.abs(behind.hoursToPullEvenToday - ((80 / 33) * 11 - 23.1)) < 1e-6);
  assert.ok(behind.hoursToPullEvenToday > 3.5 && behind.hoursToPullEvenToday < 3.65);
  assert.equal(behind.paceStatus, "behind");
  assert.equal(behind.isBeforeStart, false);
  assert.equal(behind.isPastEnd, false);
  assert.equal(behind.daysRemaining, 22);
  assert.ok(Math.abs(behind.dailyPaceNeeded - (80 - 23.1) / 23) < 1e-6);

  // 2. Live elapsed minutes tick the deficit down and flip status to on_pace once within ±0.1h
  const ticking = sprintStats(behindSessions, "2026-12-21", settings, 66); // +1.1h live -> 24.2h total
  assert.ok(Math.abs(ticking.loggedHours - 24.2) < 1e-6);
  assert.ok(Math.abs(ticking.paceDeltaHours) <= 0.1);
  assert.equal(ticking.paceStatus, "on_pace");
  assert.ok(ticking.hoursToPullEvenToday < behind.hoursToPullEvenToday);

  // 3. Ahead of pace with end-of-today buffer
  const aheadSessions: FocusSession[] = [
    makeSession({ id: "sp-a1", date: "2026-12-18", duration_minutes: 1800, category: "System Design" }) // 30h
  ];
  const ahead = sprintStats(aheadSessions, "2026-12-21", settings, 0);
  assert.equal(ahead.paceStatus, "ahead");
  assert.ok(ahead.paceDeltaHours > 5.7 && ahead.paceDeltaHours < 5.8);
  assert.equal(ahead.hoursToPullEvenToday, 0);

  // 4. Start day at 0h logged is on_pace (does not start morning artificially behind)
  const dayOneMorning = sprintStats([], "2026-12-11", settings, 0);
  assert.equal(dayOneMorning.completedDaysBeforeToday, 0);
  assert.equal(dayOneMorning.elapsedDaysThroughToday, 1);
  assert.equal(dayOneMorning.expectedHoursBeforeToday, 0);
  assert.ok(Math.abs(dayOneMorning.expectedHoursThroughToday - 80 / 33) < 1e-6);
  assert.equal(dayOneMorning.paceDeltaHours, 0);
  assert.equal(dayOneMorning.paceStatus, "on_pace");
  assert.ok(Math.abs(dayOneMorning.hoursToPullEvenToday - 80 / 33) < 1e-6);

  // 5. Pre-start boundary: 3 days before start (live elapsed minutes excluded)
  const preStart = sprintStats(behindSessions, "2026-12-08", settings, 45);
  assert.equal(preStart.isBeforeStart, true);
  assert.equal(preStart.daysUntilStart, 3);
  assert.equal(preStart.completedDaysBeforeToday, 0);
  assert.equal(preStart.elapsedDaysThroughToday, 0);
  assert.equal(preStart.expectedHoursBeforeToday, 0);
  assert.equal(preStart.expectedHoursThroughToday, 0);
  assert.equal(preStart.expectedPct, 0);
  assert.equal(preStart.hoursToPullEvenToday, 0);
  assert.equal(preStart.loggedHours, 23.1); // live 45m not added outside sprint window
  assert.ok(Math.abs(preStart.dailyPaceNeeded - (80 - 23.1) / 33) < 1e-6);

  // 6. Final day boundary (2027-01-12): elapsed = totalDays, expectedPct = 100
  const finalDaySessions: FocusSession[] = [
    makeSession({ id: "sp-f1", date: "2027-01-10", duration_minutes: 76 * 60, category: "Coding" })
  ];
  const finalDay = sprintStats(finalDaySessions, "2027-01-12", settings, 0);
  assert.equal(finalDay.daysRemaining, 0);
  assert.equal(finalDay.isPastEnd, false);
  assert.equal(finalDay.completedDaysBeforeToday, 32);
  assert.equal(finalDay.elapsedDaysThroughToday, 33);
  assert.ok(Math.abs(finalDay.expectedHoursThroughToday - 80) < 1e-6);
  assert.equal(finalDay.expectedPct, 100);
  assert.equal(finalDay.hoursToPullEvenToday, 4);
  assert.equal(finalDay.dailyPaceNeeded, 4);
  assert.equal(finalDay.paceStatus, "behind");

  // 7. Past-end boundary: final variance computed against full targetHours, Work excluded
  const pastEndShort = sprintStats(
    [
      makeSession({ id: "sp-e1", date: "2027-01-10", duration_minutes: 76 * 60, category: "Coding" }),
      makeSession({ id: "sp-e2", date: "2027-01-11", duration_minutes: 600, category: "Work" })
    ],
    "2027-01-15",
    settings,
    30
  );
  assert.equal(pastEndShort.isPastEnd, true);
  assert.equal(pastEndShort.completedDaysBeforeToday, 33);
  assert.equal(pastEndShort.elapsedDaysThroughToday, 33);
  assert.equal(pastEndShort.expectedHoursBeforeToday, 80);
  assert.equal(pastEndShort.expectedHoursThroughToday, 80);
  assert.equal(pastEndShort.expectedPct, 100);
  assert.equal(pastEndShort.paceDeltaHours, -4);
  assert.equal(pastEndShort.paceStatus, "behind");
  assert.equal(pastEndShort.dailyPaceNeeded, 0);

  const pastEndSurplus = sprintStats(
    [makeSession({ id: "sp-e3", date: "2027-01-10", duration_minutes: 82.5 * 60, category: "Coding" })],
    "2027-01-15",
    settings,
    0
  );
  assert.equal(pastEndSurplus.paceDeltaHours, 2.5);
  assert.equal(pastEndSurplus.paceStatus, "ahead");
  assert.equal(pastEndSurplus.hoursToPullEvenToday, 0);
});

test("SprintCard renders expected-pace marker, status pill, and catch-up/buffer readouts across sprint states", () => {
  const settings = {
    ...DEFAULT_FOCUS_SETTINGS,
    sprint_start_date: "2026-12-11",
    sprint_end_date: "2027-01-12",
    sprint_target_hours: 80
  };

  // Behind pace on Day 11: amber status pill, pace marker at 33.33%, Pull even today: 3.6h
  const behindHtml = renderToStaticMarkup(
    React.createElement(SprintCard, {
      sessions: [makeSession({ id: "sc-1", date: "2026-12-15", duration_minutes: 1386, category: "Coding" })],
      todayKey: "2026-12-21",
      settings,
      liveElapsedSeconds: 0
    })
  );
  assert.match(behindHtml, /status fc-pace-pill warning/);
  assert.match(behindHtml, /−1\.1h behind/);
  assert.match(behindHtml, /fc-progress-marker/);
  assert.match(behindHtml, /left:33\.33%/);
  assert.match(behindHtml, /Pull even today/);
  assert.match(behindHtml, /3\.6h/);
  assert.match(behindHtml, /Day 11\/33/);

  // Ahead of end-of-today pace: green status pill and Buffer readout
  const aheadHtml = renderToStaticMarkup(
    React.createElement(SprintCard, {
      sessions: [makeSession({ id: "sc-2", date: "2026-12-18", duration_minutes: 1800, category: "Coding" })],
      todayKey: "2026-12-21",
      settings,
      liveElapsedSeconds: 0
    })
  );
  assert.match(aheadHtml, /status fc-pace-pill good/);
  assert.match(aheadHtml, /\+5\.8h ahead/);
  assert.match(aheadHtml, /Buffer/);
  assert.match(aheadHtml, /\+3\.3h/);

  // Pre-start state: Starts in 3d pill, no progress marker
  const preStartHtml = renderToStaticMarkup(
    React.createElement(SprintCard, {
      sessions: [],
      todayKey: "2026-12-08",
      settings,
      liveElapsedSeconds: 0
    })
  );
  assert.match(preStartHtml, /Starts in 3d/);
  assert.doesNotMatch(preStartHtml, /fc-progress-marker/);

  // Past-end state: Ended badge + final variance pill and Shortfall readout
  const pastEndHtml = renderToStaticMarkup(
    React.createElement(SprintCard, {
      sessions: [makeSession({ id: "sc-3", date: "2027-01-10", duration_minutes: 76 * 60, category: "Coding" })],
      todayKey: "2027-01-15",
      settings,
      liveElapsedSeconds: 0
    })
  );
  assert.match(pastEndHtml, /Ended/);
  assert.match(pastEndHtml, /−4\.0h behind/);
  assert.match(pastEndHtml, /Shortfall/);
  assert.match(pastEndHtml, /−4\.0h/);
});

test("career EV formula derives an hourly rate and rejects incomplete or impossible inputs", () => {
  const inputs = { annualLift: 90000, years: 4, passOddsLiftPct: 15, prepHours: 80 };
  assert.equal(careerEvRate(inputs), 675);
  assert.equal(careerEvRate({ ...inputs, prepHours: 0 }), null);
  assert.equal(careerEvRate({ ...inputs, annualLift: null }), null);
  assert.equal(careerEvRate({ ...inputs, passOddsLiftPct: 101 }), null);
  assert.equal(parseEvInput("$90,000"), 90000);
  assert.equal(parseEvInput("12.5%"), 12.5);
  for (const bad of ["", "-5", "1e5", "1.2.3", "abc"]) assert.equal(parseEvInput(bad), null);
});

test("EV rate calculator applies the derived rate once and rejects rates above the saved limit", () => {
  const applied: number[] = [];
  const mounted = mountHookComponent(EvRateCalculator, {
    currentRate: 500, defaultPrepHours: 80, onApply: (rate: number) => { applied.push(rate); }
  });
  const button = () => findReactElements(mounted.tree, el => el.type === "button")[0]!;
  const type = (index: number, value: string) => mounted.act(() => {
    const input = findReactElements(mounted.tree, el => el.type === "input")[index]!;
    (input.props.onChange as (e: { target: { value: string } }) => void)({ target: { value } });
  });
  assert.equal(button().props.disabled, true);
  type(0, "$90,000"); type(1, "4"); type(2, "15");
  assert.match(renderToStaticMarkup(mounted.tree), /\$675\/hr/);
  mounted.act(() => (button().props.onClick as () => void)());
  assert.deepEqual(applied, [675]);
  type(3, "0.1");
  assert.equal(button().props.disabled, true);
  mounted.unmount();
});

test("EV rate breakdown and Settings mask every dollar value under Privacy Lock", () => {
  const settings = { ...DEFAULT_FOCUS_SETTINGS, daily_goal_minutes: 90, ev_rate_per_hour: 640, sprint_target_hours: 50 };
  const card = React.createElement(StudyEvCard, {
    sessions: [], todayKey: "2026-12-11", settings, liveElapsedSeconds: 0, onOpenSettings: () => {}
  });
  const settingsView = React.createElement(SettingsView, { settings, onSave: () => {} });
  const render = (initial: boolean, children: React.ReactElement) =>
    renderToStaticMarkup(React.createElement(PrivacyProvider, { initial, children }));

  const open = render(false, card);
  assert.match(open, /How this rate works/);
  assert.match(open, /1\.5h × \$640\/hr = \$960/);
  assert.match(open, /50h × \$640\/hr = \$32,000/);
  assert.match(render(false, settingsView), /value="640"/);

  const locked = render(true, card);
  assert.match(locked, /1\.5h × \$•••\/hr = \$•••/);
  assert.doesNotMatch(locked, /\$\d/);
  assert.doesNotMatch(render(true, settingsView), /640/);
});

test("Focus keyboard shortcut resolver handles Space/R and ignores interactive elements and modifiers", () => {
  assert.equal(resolveFocusShortcut({ code: "Space", key: " " }), "toggle");
  assert.equal(resolveFocusShortcut({ key: " " }), "toggle");
  assert.equal(resolveFocusShortcut({ key: "r" }), "reset");
  assert.equal(resolveFocusShortcut({ key: "R" }), "reset");
  assert.equal(resolveFocusShortcut({ code: "Space", repeat: true }), null);
  assert.equal(resolveFocusShortcut({ code: "Space", metaKey: true }), null);
  assert.equal(resolveFocusShortcut({ code: "Space", ctrlKey: true }), null);
  assert.equal(resolveFocusShortcut({ code: "Space", altKey: true }), null);

  for (const tagName of ["INPUT", "TEXTAREA", "SELECT", "BUTTON", "A", "SUMMARY"]) {
    assert.equal(resolveFocusShortcut({ code: "Space", target: { tagName } }), null);
  }
  assert.equal(resolveFocusShortcut({ code: "Space", target: { tagName: "DIV", isContentEditable: true } }), null);
  assert.equal(
    resolveFocusShortcut({ code: "Space", target: { tagName: "SPAN", closest: () => ({ tagName: "BUTTON" }) } }),
    null
  );
  assert.equal(resolveFocusShortcut({ code: "Space", target: { tagName: "BODY" } }), "toggle");
});

test("extractOpenFocusTasks prioritizes Top 3, Interview Prep, and Work/Career and persists linked task selection", () => {
  const life = emptyLifeData("2026-12-20T12:00:00Z");
  life.branches = [
    { id: "b-gym", name: "Gym", color: "moss", portal_href: null, last_touched: null, notes: "", archived: false },
    { id: "b-work", name: "Work / Career", color: "ember", portal_href: null, last_touched: null, notes: "", archived: false },
    { id: "b-prep", name: "Interview Prep", color: "cyan", portal_href: "/focus", last_touched: null, notes: "", archived: false },
    { id: "b-old", name: "Archived", color: "steel", portal_href: null, last_touched: null, notes: "", archived: true }
  ];
  life.tasks = [
    { id: "t-gym", branch_id: "b-gym", title: "Mobility", done: false, completed_date: null, due_date: null, is_milestone: false, order: 0, created_at: "2026-12-20T00:00:00Z" },
    { id: "t-work", branch_id: "b-work", title: "Finish RFC", done: false, completed_date: null, due_date: null, is_milestone: false, order: 0, created_at: "2026-12-20T00:00:00Z" },
    { id: "t-prep", branch_id: "b-prep", title: "System design mock", done: false, completed_date: null, due_date: null, is_milestone: false, order: 0, created_at: "2026-12-20T00:00:00Z" },
    { id: "t-done", branch_id: "b-prep", title: "Already completed", done: true, completed_date: "2026-12-19", due_date: null, is_milestone: false, order: 1, created_at: "2026-12-19T00:00:00Z" },
    { id: "t-arch", branch_id: "b-old", title: "Archived task", done: false, completed_date: null, due_date: null, is_milestone: false, order: 0, created_at: "2026-12-19T00:00:00Z" }
  ];
  life.top3 = [{ task_id: "t-gym" }];

  const extracted = extractOpenFocusTasks(life);
  assert.deepEqual(extracted.map(t => t.id), ["t-gym", "t-prep", "t-work"]);
  const groups = groupFocusLinkedTasks(extracted);
  assert.deepEqual(groups.map(g => g.label), ["Top 3", "Interview Prep", "Work / Career"]);

  const store = new Map<string, string>();
  const storage = {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => { store.set(key, value); },
    removeItem: (key: string) => { store.delete(key); }
  };
  assert.equal(readLinkedTaskId(storage), null);
  writeLinkedTaskId("t-prep", storage);
  assert.equal(store.get(LINKED_TASK_STORAGE_KEY), "t-prep");
  assert.equal(readLinkedTaskId(storage), "t-prep");
  writeLinkedTaskId(null, storage);
  assert.equal(readLinkedTaskId(storage), null);
});

test("TimerCard Spacebar toggle and linked task 1-click completion banner call POST /life/save with Undo", async () => {
  const storageMap = new Map<string, string>();
  const listeners = new Map<string, Set<(event: unknown) => void>>();
  const prevWindow = (globalThis as { window?: unknown }).window;
  const prevDocument = (globalThis as { document?: unknown }).document;
  const prevFetch = globalThis.fetch;

  const fetchCalls: Array<{ url: string; body: { ops: Array<Record<string, unknown>> } }> = [];
  (globalThis as { window?: unknown }).window = {
    localStorage: {
      getItem: (key: string) => storageMap.get(key) ?? null,
      setItem: (key: string, value: string) => { storageMap.set(key, value); },
      removeItem: (key: string) => { storageMap.delete(key); }
    },
    setInterval: () => 1,
    clearInterval: () => {},
    addEventListener: (type: string, fn: (event: unknown) => void) => {
      const set = listeners.get(type) ?? new Set();
      set.add(fn);
      listeners.set(type, set);
    },
    removeEventListener: (type: string, fn: (event: unknown) => void) => {
      listeners.get(type)?.delete(fn);
    }
  };
  (globalThis as { document?: unknown }).document = {
    title: "",
    visibilityState: "visible",
    addEventListener: () => {},
    removeEventListener: () => {}
  };
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    fetchCalls.push({
      url: String(input),
      body: JSON.parse(String(init?.body ?? "{}")) as { ops: Array<Record<string, unknown>> }
    });
    return new Response(JSON.stringify({ status: "saved" }), {
      status: 200,
      headers: { "Content-Type": "application/json" }
    });
  }) as typeof fetch;

  const lifeTasks: FocusLinkedTask[] = [
    {
      id: "task-prep-1",
      title: "Practice PostgreSQL indexing",
      branchId: "branch-prep",
      branchName: "Interview Prep",
      dueDate: null,
      isTop3: true,
      done: false
    }
  ];

  try {
    const completedSessions: FocusSession[] = [];
    const mounted = mountHookComponent(TimerCard, {
      settings: { ...DEFAULT_FOCUS_SETTINGS, sound_enabled: false, notifications_enabled: false },
      todayKey: "2026-12-24",
      active: true,
      lifeTasks,
      onCompleteSession: (session: FocusSession) => { completedSessions.push(session); },
      onUpdateSettings: () => {},
      onLiveFocusChange: () => {}
    });

    // Renders linked task selector and Space keycap hint
    const initialHtml = renderToStaticMarkup(mounted.tree);
    assert.match(initialHtml, /id="fc-linked-task"/);
    assert.match(initialHtml, /Practice PostgreSQL indexing/);
    assert.match(initialHtml, /<kbd class="fc-start-keycap"[^>]*>Space<\/kbd>/);

    // Select linked task -> persisted to localStorage
    mounted.act(() => {
      const select = findReactElements(mounted.tree, el => el.type === "select" && el.props.id === "fc-linked-task")[0]!;
      (select.props.onChange as (e: { target: { value: string } }) => void)({ target: { value: "task-prep-1" } });
    });
    assert.equal(storageMap.get(LINKED_TASK_STORAGE_KEY), "task-prep-1");

    // Spacebar while focused in an input does NOT start the timer
    let prevented = false;
    mounted.act(() => {
      for (const fn of listeners.get("keydown") ?? []) {
        fn({
          code: "Space",
          key: " ",
          target: { tagName: "INPUT" },
          preventDefault: () => { prevented = true; }
        });
      }
    });
    assert.equal(prevented, false);
    assert.match(renderToStaticMarkup(mounted.tree), /READY/);

    // Spacebar on body starts timer and prevents page scroll
    mounted.act(() => {
      for (const fn of listeners.get("keydown") ?? []) {
        fn({
          code: "Space",
          key: " ",
          target: { tagName: "BODY" },
          preventDefault: () => { prevented = true; }
        });
      }
    });
    assert.equal(prevented, true);
    assert.match(renderToStaticMarkup(mounted.tree), /ACTIVE/);

    // Spacebar again pauses timer
    mounted.act(() => {
      for (const fn of listeners.get("keydown") ?? []) {
        fn({
          code: "Space",
          key: " ",
          target: { tagName: "BODY" },
          preventDefault: () => {}
        });
      }
    });
    assert.match(renderToStaticMarkup(mounted.tree), /PAUSED/);

    // Complete Now -> completion banner shows 1-click "Mark task done" for linked task
    mounted.act(() => {
      const completeBtn = findReactElements(
        mounted.tree,
        el => el.type === "button" && el.props.children === "Complete Now"
      )[0]!;
      (completeBtn.props.onClick as () => void)();
    });
    assert.equal(completedSessions.length, 1);
    const bannerHtml = renderToStaticMarkup(mounted.tree);
    assert.match(bannerHtml, /Mark task done/);
    assert.match(bannerHtml, /Practice PostgreSQL indexing/);

    // Click "Mark task done" -> calls POST /life/save complete_task done:true
    const markBtn = findReactElements(
      mounted.tree,
      el => el.type === "button" && el.props.className === "fc-banner-task-btn"
    )[0]!;
    await (markBtn.props.onClick as () => Promise<void>)();
    mounted.act(() => {});

    assert.equal(fetchCalls.length, 1);
    assert.equal(fetchCalls[0]!.url, "/life/save");
    assert.equal(fetchCalls[0]!.body.ops[0]!.action, "complete_task");
    assert.equal(fetchCalls[0]!.body.ops[0]!.id, "task-prep-1");
    assert.equal(fetchCalls[0]!.body.ops[0]!.done, true);
    assert.equal(fetchCalls[0]!.body.ops[0]!.date, "2026-12-24");
    assert.equal(storageMap.get(LINKED_TASK_STORAGE_KEY), undefined);

    const doneHtml = renderToStaticMarkup(mounted.tree);
    assert.match(doneHtml, /Done: Practice PostgreSQL indexing/);
    assert.match(doneHtml, />Undo<\/button>/);

    // Click "Undo" -> calls POST /life/save complete_task done:false and restores linked task
    const undoBtn = findReactElements(
      mounted.tree,
      el => el.type === "button" && el.props.className === "fc-banner-undo"
    )[0]!;
    await (undoBtn.props.onClick as () => Promise<void>)();
    mounted.act(() => {});

    assert.equal(fetchCalls.length, 2);
    assert.equal(fetchCalls[1]!.body.ops[0]!.done, false);
    assert.equal(storageMap.get(LINKED_TASK_STORAGE_KEY), "task-prep-1");
    assert.match(renderToStaticMarkup(mounted.tree), /Mark task done/);

    mounted.unmount();
  } finally {
    globalThis.fetch = prevFetch;
    if (prevWindow === undefined) delete (globalThis as { window?: unknown }).window;
    else (globalThis as { window?: unknown }).window = prevWindow;
    if (prevDocument === undefined) delete (globalThis as { document?: unknown }).document;
    else (globalThis as { document?: unknown }).document = prevDocument;
  }
});
