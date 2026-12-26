import type { FocusRange, FocusSession, FocusSettings, FocusTrack, FocusTrackFilter } from "./types";

const MS_PER_DAY = 86_400_000;
const MONTHS_SHORT = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const WEEKDAYS_SHORT = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

export function localDateKey(date = new Date()): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function addDays(dateKey: string, delta: number): string {
  const base = Date.parse(`${dateKey}T12:00:00Z`);
  return new Date(base + delta * MS_PER_DAY).toISOString().slice(0, 10);
}

export function daysBetween(startDate: string, endDate: string): number {
  const a = Date.parse(`${startDate}T12:00:00Z`);
  const b = Date.parse(`${endDate}T12:00:00Z`);
  return Math.round((b - a) / MS_PER_DAY);
}

export function weekdayIndex(dateKey: string): number {
  return new Date(`${dateKey}T12:00:00Z`).getUTCDay();
}

export function shortDateLabel(dateKey: string): string {
  const [y, m, d] = dateKey.split("-").map(Number);
  return `${MONTHS_SHORT[(m ?? 1) - 1]} ${d ?? 1}, ${y}`;
}

export function compactDateLabel(dateKey: string): string {
  const [, m, d] = dateKey.split("-").map(Number);
  return `${MONTHS_SHORT[(m ?? 1) - 1]} ${d ?? 1}`;
}

export function formatDuration(totalMinutes: number): string {
  const mins = Math.max(0, Math.round(totalMinutes));
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  if (h === 0) return `${m}m`;
  if (m === 0) return `${h}h`;
  return `${h}h ${m}m`;
}

export function formatHours(totalMinutes: number): string {
  const hours = totalMinutes / 60;
  return hours >= 100 ? `${hours.toFixed(0)}h` : `${hours.toFixed(1)}h`;
}

export function formatClock(totalSeconds: number): string {
  const clamped = Math.max(0, Math.ceil(totalSeconds));
  const mins = Math.floor(clamped / 60);
  const secs = clamped % 60;
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

export function formatEvDollars(amount: number): string {
  const rounded = Math.round(amount);
  return `$${rounded.toLocaleString("en-US")}`;
}

export function isWorkCategory(
  category: string,
  settings: Pick<FocusSettings, "work_categories">
): boolean {
  const needle = category.trim().toLowerCase();
  return settings.work_categories.some(c => c.trim().toLowerCase() === needle);
}

export function sessionTrack(
  category: string,
  settings: Pick<FocusSettings, "work_categories">
): FocusTrack {
  return isWorkCategory(category, settings) ? "work" : "prep";
}

export function filterSessionsByTrack(
  sessions: readonly FocusSession[],
  track: FocusTrackFilter,
  settings: Pick<FocusSettings, "work_categories">
): FocusSession[] {
  if (track === "all") return [...sessions];
  return sessions.filter(s => sessionTrack(s.category, settings) === track);
}

export function dailyGoalForTrack(
  track: FocusTrackFilter,
  settings: Pick<FocusSettings, "daily_goal_minutes" | "work_daily_goal_minutes">
): number {
  if (track === "work") return settings.work_daily_goal_minutes;
  if (track === "prep") return settings.daily_goal_minutes;
  return settings.daily_goal_minutes + settings.work_daily_goal_minutes;
}

export function filterSessionsByRange(
  sessions: readonly FocusSession[],
  range: FocusRange,
  todayKey: string,
  settings: FocusSettings
): FocusSession[] {
  if (range === "all") return [...sessions];
  if (range === "7d") {
    const start = addDays(todayKey, -6);
    return sessions.filter(s => s.date >= start && s.date <= todayKey);
  }
  if (range === "30d") {
    const start = addDays(todayKey, -29);
    return sessions.filter(s => s.date >= start && s.date <= todayKey);
  }
  return sessions.filter(s => s.date >= settings.sprint_start_date && s.date <= settings.sprint_end_date);
}

export type OverdriveProgress = {
  /** Exact uncapped percentage (e.g. 127.78 for 230m / 180m). */
  rawPct: number;
  /** Rounded uncapped display percentage (e.g. 128). */
  displayPct: number;
  /** Clamped base-lap percentage in [0, 100]. */
  basePct: number;
  /** True strictly above 100% quota. */
  isOverdrive: boolean;
  /** Uncapped surplus above target (>= 0). */
  surplus: number;
  /** Second-lap progress in [0, 100] representing 100% -> 200%. */
  overdrivePct: number;
  /** Visual intensity in [0, 1] scaled smoothly from 100% -> 200%+. */
  intensity: number;
};

export function computeOverdriveProgress(value: number, target: number): OverdriveProgress {
  const safeValue = Number.isFinite(value) ? Math.max(0, value) : 0;
  const safeTarget = Number.isFinite(target) && target > 0 ? target : 1;
  const rawPct = (safeValue / safeTarget) * 100;
  const displayPct = Math.round(rawPct);
  const basePct = Math.min(100, Math.max(0, rawPct));
  const isOverdrive = rawPct > 100;
  const surplus = Math.max(0, safeValue - safeTarget);
  const overdrivePct = Math.min(100, Math.max(0, rawPct - 100));
  const intensity = isOverdrive ? Math.min(1, Math.max(0.08, overdrivePct / 100)) : 0;
  return {
    rawPct,
    displayPct,
    basePct,
    isOverdrive,
    surplus,
    overdrivePct,
    intensity
  };
}

export type DailyGoalStats = {
  todayMinutes: number;
  goalMinutes: number;
  pct: number;
  rawPct: number;
  displayPct: number;
  isOverdrive: boolean;
  overdrivePct: number;
  surplusMinutes: number;
  remainingMinutes: number;
  todaySessions: number;
};

export function dailyGoalStats(
  sessions: readonly FocusSession[],
  todayKey: string,
  goalMinutes: number,
  liveElapsedMinutes = 0
): DailyGoalStats {
  const todayList = sessions.filter(s => s.date === todayKey);
  const logged = todayList.reduce((sum, s) => sum + s.duration_minutes, 0);
  const total = logged + Math.max(0, liveElapsedMinutes);
  const safeGoal = Math.max(1, goalMinutes);
  const progress = computeOverdriveProgress(total, safeGoal);
  return {
    todayMinutes: total,
    goalMinutes: safeGoal,
    pct: Math.min(100, progress.displayPct),
    rawPct: progress.rawPct,
    displayPct: progress.displayPct,
    isOverdrive: progress.isOverdrive,
    overdrivePct: progress.overdrivePct,
    surplusMinutes: Math.max(0, Math.round(progress.surplus)),
    remainingMinutes: Math.max(0, Math.round(safeGoal - total)),
    todaySessions: todayList.length
  };
}

export type TrackDailyGoalStats = {
  prep: DailyGoalStats;
  work: DailyGoalStats;
};

export function trackDailyGoals(
  sessions: readonly FocusSession[],
  todayKey: string,
  settings: Pick<FocusSettings, "daily_goal_minutes" | "work_daily_goal_minutes" | "work_categories">,
  livePrepMinutes = 0,
  liveWorkMinutes = 0
): TrackDailyGoalStats {
  const prepSessions = filterSessionsByTrack(sessions, "prep", settings);
  const workSessions = filterSessionsByTrack(sessions, "work", settings);
  return {
    prep: dailyGoalStats(prepSessions, todayKey, settings.daily_goal_minutes, livePrepMinutes),
    work: dailyGoalStats(workSessions, todayKey, settings.work_daily_goal_minutes, liveWorkMinutes)
  };
}

export type StreakStats = {
  currentStreak: number;
  longestStreak: number;
  activeDays: number;
};

export function streakStats(sessions: readonly FocusSession[], todayKey: string): StreakStats {
  const daySet = new Set<string>();
  for (const s of sessions) {
    if (s.duration_minutes > 0) daySet.add(s.date);
  }
  const activeDays = daySet.size;
  if (activeDays === 0) return { currentStreak: 0, longestStreak: 0, activeDays: 0 };

  const sorted = [...daySet].sort();
  let longest = 1;
  let run = 1;
  for (let i = 1; i < sorted.length; i++) {
    if (daysBetween(sorted[i - 1]!, sorted[i]!) === 1) {
      run += 1;
      if (run > longest) longest = run;
    } else {
      run = 1;
    }
  }

  let current = 0;
  let cursor = daySet.has(todayKey) ? todayKey : addDays(todayKey, -1);
  while (daySet.has(cursor)) {
    current += 1;
    cursor = addDays(cursor, -1);
  }

  return { currentStreak: current, longestStreak: longest, activeDays };
}

export function prepStreakStats(
  sessions: readonly FocusSession[],
  todayKey: string,
  settings: Pick<FocusSettings, "work_categories">
): StreakStats {
  return streakStats(filterSessionsByTrack(sessions, "prep", settings), todayKey);
}

export type SprintPaceStatus = "ahead" | "on_pace" | "behind";

const SPRINT_PACE_TOLERANCE_HOURS = 0.1;

export type SprintStats = {
  loggedMinutes: number;
  loggedHours: number;
  targetHours: number;
  remainingHours: number;
  pct: number;
  daysRemaining: number;
  dailyPaceNeeded: number;
  sprintSessions: number;
  isPastEnd: boolean;
  isBeforeStart: boolean;
  daysUntilStart: number;
  totalDays: number;
  plannedDailyHours: number;
  completedDaysBeforeToday: number;
  elapsedDaysThroughToday: number;
  expectedHoursBeforeToday: number;
  expectedHoursThroughToday: number;
  expectedPct: number;
  paceDeltaHours: number;
  hoursToPullEvenToday: number;
  paceStatus: SprintPaceStatus;
};

export function sprintStats(
  sessions: readonly FocusSession[],
  todayKey: string,
  settings: FocusSettings,
  liveElapsedMinutes = 0
): SprintStats {
  const inSprint = sessions.filter(
    s => !isWorkCategory(s.category, settings) &&
      s.date >= settings.sprint_start_date &&
      s.date <= settings.sprint_end_date
  );
  const inSprintToday = todayKey >= settings.sprint_start_date && todayKey <= settings.sprint_end_date;
  const loggedMinutes = inSprint.reduce((sum, s) => sum + s.duration_minutes, 0) +
    (inSprintToday ? Math.max(0, liveElapsedMinutes) : 0);
  const loggedHours = loggedMinutes / 60;
  const targetHours = Math.max(1, settings.sprint_target_hours);
  const remainingHours = Math.max(0, targetHours - loggedHours);

  const totalDays = Math.max(1, daysBetween(settings.sprint_start_date, settings.sprint_end_date) + 1);
  const daysSinceStart = daysBetween(settings.sprint_start_date, todayKey);
  const isBeforeStart = daysSinceStart < 0;
  const daysUntilStart = isBeforeStart ? -daysSinceStart : 0;

  const rawDays = daysBetween(todayKey, settings.sprint_end_date);
  const isPastEnd = rawDays < 0;
  const daysRemaining = Math.max(0, rawDays);
  const inclusiveDaysLeft = isBeforeStart ? totalDays : Math.max(1, daysRemaining + 1);
  const dailyPaceNeeded = isPastEnd ? 0 : remainingHours / inclusiveDaysLeft;

  const plannedDailyHours = targetHours / totalDays;
  const completedDaysBeforeToday = Math.min(totalDays, Math.max(0, daysSinceStart));
  const elapsedDaysThroughToday = Math.min(totalDays, Math.max(0, daysSinceStart + 1));
  const expectedHoursBeforeToday = plannedDailyHours * completedDaysBeforeToday;
  const expectedHoursThroughToday = plannedDailyHours * elapsedDaysThroughToday;
  const expectedPct = Math.min(100, Math.max(0, (expectedHoursThroughToday / targetHours) * 100));
  const paceDeltaHours = loggedHours - expectedHoursBeforeToday;
  const hoursToPullEvenToday = Math.max(0, expectedHoursThroughToday - loggedHours);

  const paceStatus: SprintPaceStatus =
    paceDeltaHours > SPRINT_PACE_TOLERANCE_HOURS + 1e-9
      ? "ahead"
      : paceDeltaHours < -(SPRINT_PACE_TOLERANCE_HOURS + 1e-9)
        ? "behind"
        : "on_pace";

  return {
    loggedMinutes,
    loggedHours,
    targetHours,
    remainingHours,
    pct: Math.min(100, Math.round((loggedHours / targetHours) * 100)),
    daysRemaining,
    dailyPaceNeeded,
    sprintSessions: inSprint.length,
    isPastEnd,
    isBeforeStart,
    daysUntilStart,
    totalDays,
    plannedDailyHours,
    completedDaysBeforeToday,
    elapsedDaysThroughToday,
    expectedHoursBeforeToday,
    expectedHoursThroughToday,
    expectedPct,
    paceDeltaHours,
    hoursToPullEvenToday,
    paceStatus
  };
}

export type HeatmapCell = {
  date: string;
  minutes: number;
  count: number;
  level: 0 | 1 | 2 | 3 | 4;
  isFuture: boolean;
  isToday: boolean;
};

export type HeatmapData = {
  weeks: HeatmapCell[][];
  monthLabels: { weekIndex: number; label: string }[];
  totalMinutes: number;
  activeDays: number;
};

function heatLevel(minutes: number, goalMinutes: number): 0 | 1 | 2 | 3 | 4 {
  if (minutes <= 0) return 0;
  const ratio = minutes / Math.max(30, goalMinutes);
  if (ratio < 0.35) return 1;
  if (ratio < 0.7) return 2;
  if (ratio < 1.0) return 3;
  return 4;
}

export function heatmapGrid(
  sessions: readonly FocusSession[],
  todayKey: string,
  goalMinutes: number,
  weekCount = 16
): HeatmapData {
  const totals = new Map<string, { minutes: number; count: number }>();
  for (const s of sessions) {
    const prev = totals.get(s.date) ?? { minutes: 0, count: 0 };
    prev.minutes += s.duration_minutes;
    prev.count += 1;
    totals.set(s.date, prev);
  }

  const todayDow = weekdayIndex(todayKey);
  const endSaturday = addDays(todayKey, 6 - todayDow);
  const startSunday = addDays(endSaturday, -(weekCount * 7 - 1));

  const weeks: HeatmapCell[][] = [];
  const monthLabels: { weekIndex: number; label: string }[] = [];
  let lastMonth = "";
  let totalMinutes = 0;
  let activeDays = 0;

  for (let w = 0; w < weekCount; w++) {
    const column: HeatmapCell[] = [];
    for (let d = 0; d < 7; d++) {
      const date = addDays(startSunday, w * 7 + d);
      const isFuture = date > todayKey;
      const entry = totals.get(date);
      const minutes = entry?.minutes ?? 0;
      const count = entry?.count ?? 0;
      if (!isFuture && minutes > 0) {
        totalMinutes += minutes;
        activeDays += 1;
      }
      column.push({
        date,
        minutes,
        count,
        level: isFuture ? 0 : heatLevel(minutes, goalMinutes),
        isFuture,
        isToday: date === todayKey
      });
    }
    const monthKey = column[0]!.date.slice(0, 7);
    if (monthKey !== lastMonth) {
      const monthIdx = Number(monthKey.slice(5, 7)) - 1;
      monthLabels.push({ weekIndex: w, label: MONTHS_SHORT[monthIdx] ?? "" });
      lastMonth = monthKey;
    }
    weeks.push(column);
  }

  return { weeks, monthLabels, totalMinutes, activeDays };
}

export type HoursBarPoint = {
  key: string;
  label: string;
  detail: string;
  hours: number;
  minutes: number;
  sessions: number;
};

export function hoursBarSeries(
  sessions: readonly FocusSession[],
  range: FocusRange,
  todayKey: string,
  settings: FocusSettings
): { mode: "daily" | "weekly"; points: HoursBarPoint[] } {
  const filtered = filterSessionsByRange(sessions, range, todayKey, settings);

  if (range === "7d") {
    const byDay = new Map<string, { minutes: number; count: number }>();
    for (const s of filtered) {
      const prev = byDay.get(s.date) ?? { minutes: 0, count: 0 };
      prev.minutes += s.duration_minutes;
      prev.count += 1;
      byDay.set(s.date, prev);
    }
    const points: HoursBarPoint[] = [];
    for (let i = -6; i <= 0; i++) {
      const key = addDays(todayKey, i);
      const entry = byDay.get(key) ?? { minutes: 0, count: 0 };
      points.push({
        key,
        label: WEEKDAYS_SHORT[weekdayIndex(key)] ?? key.slice(5),
        detail: compactDateLabel(key),
        minutes: entry.minutes,
        hours: Math.round((entry.minutes / 60) * 100) / 100,
        sessions: entry.count
      });
    }
    return { mode: "daily", points };
  }

  const weekStartOf = (dateKey: string) => {
    const dow = weekdayIndex(dateKey);
    const offset = dow === 0 ? -6 : 1 - dow;
    return addDays(dateKey, offset);
  };

  const byWeek = new Map<string, { minutes: number; count: number }>();
  for (const s of filtered) {
    const wk = weekStartOf(s.date);
    const prev = byWeek.get(wk) ?? { minutes: 0, count: 0 };
    prev.minutes += s.duration_minutes;
    prev.count += 1;
    byWeek.set(wk, prev);
  }

  const currentWeek = weekStartOf(todayKey);
  let weekKeys: string[] = [];
  if (range === "30d") {
    const first = weekStartOf(addDays(todayKey, -29));
    const span = Math.max(0, Math.floor(daysBetween(first, currentWeek) / 7));
    for (let w = 0; w <= span; w++) weekKeys.push(addDays(first, w * 7));
  } else if (range === "sprint") {
    const first = weekStartOf(settings.sprint_start_date);
    const last = weekStartOf(settings.sprint_end_date < todayKey ? settings.sprint_end_date : todayKey);
    const span = Math.min(16, Math.max(0, Math.floor(daysBetween(first, last) / 7)));
    for (let w = 0; w <= span; w++) weekKeys.push(addDays(first, w * 7));
  } else {
    const keys = [...byWeek.keys()].sort();
    if (keys.length === 0) {
      for (let w = -5; w <= 0; w++) weekKeys.push(addDays(currentWeek, w * 7));
    } else {
      const start = keys[0]!;
      const end = keys[keys.length - 1]! > currentWeek ? keys[keys.length - 1]! : currentWeek;
      const totalWeeks = Math.floor(daysBetween(start, end) / 7);
      const clampedStart = totalWeeks > 11 ? addDays(end, -11 * 7) : start;
      const count = Math.min(12, Math.floor(daysBetween(clampedStart, end) / 7) + 1);
      for (let w = 0; w < count; w++) weekKeys.push(addDays(clampedStart, w * 7));
    }
  }

  weekKeys = [...new Set(weekKeys)].sort();
  return {
    mode: "weekly",
    points: weekKeys.map(wk => {
      const entry = byWeek.get(wk) ?? { minutes: 0, count: 0 };
      return {
        key: wk,
        label: compactDateLabel(wk),
        detail: `Week of ${shortDateLabel(wk)}`,
        minutes: entry.minutes,
        hours: Math.round((entry.minutes / 60) * 100) / 100,
        sessions: entry.count
      };
    })
  };
}

export type CategoryBreakdownRow = {
  category: string;
  minutes: number;
  hours: number;
  pct: number;
  count: number;
  color: string;
};

const CATEGORY_COLORS = [
  "var(--chart-1)",
  "var(--chart-5)",
  "var(--chart-4)",
  "var(--chart-8)",
  "var(--chart-7)",
  "var(--chart-6)",
  "var(--chart-3)",
  "var(--chart-9)",
  "var(--chart-2)"
];

export function categoryColor(category: string, configuredCategories: readonly string[]): string {
  const idx = configuredCategories.findIndex(c => c.toLowerCase() === category.toLowerCase());
  if (idx >= 0) return CATEGORY_COLORS[idx % CATEGORY_COLORS.length]!;
  let hash = 0;
  for (let i = 0; i < category.length; i++) hash = (hash * 31 + category.charCodeAt(i)) >>> 0;
  return CATEGORY_COLORS[hash % CATEGORY_COLORS.length]!;
}

export function categoryBreakdown(
  sessions: readonly FocusSession[],
  configuredCategories: readonly string[]
): CategoryBreakdownRow[] {
  const totals = new Map<string, { minutes: number; count: number }>();
  let grandTotal = 0;
  for (const s of sessions) {
    grandTotal += s.duration_minutes;
    const prev = totals.get(s.category) ?? { minutes: 0, count: 0 };
    prev.minutes += s.duration_minutes;
    prev.count += 1;
    totals.set(s.category, prev);
  }
  return [...totals.entries()]
    .map(([category, { minutes, count }]) => ({
      category,
      minutes,
      hours: Math.round((minutes / 60) * 100) / 100,
      pct: grandTotal > 0 ? Math.round((minutes / grandTotal) * 100) : 0,
      count,
      color: categoryColor(category, configuredCategories)
    }))
    .sort((a, b) => b.minutes - a.minutes || a.category.localeCompare(b.category));
}

export type RhythmBlock = {
  id: string;
  label: string;
  hoursRange: string;
  minutes: number;
  pct: number;
};

export type TimeOfDayRhythm = {
  hours: { hour: number; label: string; minutes: number; count: number }[];
  blocks: RhythmBlock[];
  peakHour: number | null;
  peakWindowLabel: string;
};

export function hourLabel(hour: number): string {
  const h = ((hour % 24) + 24) % 24;
  if (h === 0) return "12a";
  if (h < 12) return `${h}a`;
  if (h === 12) return "12p";
  return `${h - 12}p`;
}

export function timeOfDayRhythm(
  sessions: readonly FocusSession[],
  getHour: (iso: string) => number = iso => new Date(iso).getHours()
): TimeOfDayRhythm {
  const hours = Array.from({ length: 24 }, (_, hour) => ({
    hour,
    label: hourLabel(hour),
    minutes: 0,
    count: 0
  }));

  let total = 0;
  for (const s of sessions) {
    const rawHour = getHour(s.started_at);
    const hour = Number.isFinite(rawHour) ? ((Math.floor(rawHour) % 24) + 24) % 24 : 9;
    hours[hour]!.minutes += s.duration_minutes;
    hours[hour]!.count += 1;
    total += s.duration_minutes;
  }

  let peakHour: number | null = null;
  let peakMinutes = 0;
  for (const bucket of hours) {
    if (bucket.minutes > peakMinutes) {
      peakMinutes = bucket.minutes;
      peakHour = bucket.hour;
    }
  }

  const blockDefs = [
    { id: "early", label: "Early", hoursRange: "5a–9a", test: (h: number) => h >= 5 && h < 9 },
    { id: "morning", label: "Morning", hoursRange: "9a–12p", test: (h: number) => h >= 9 && h < 12 },
    { id: "afternoon", label: "Afternoon", hoursRange: "12p–5p", test: (h: number) => h >= 12 && h < 17 },
    { id: "evening", label: "Evening", hoursRange: "5p–10p", test: (h: number) => h >= 17 && h < 22 },
    { id: "night", label: "Late Night", hoursRange: "10p–5a", test: (h: number) => h >= 22 || h < 5 }
  ];

  const blocks: RhythmBlock[] = blockDefs.map(def => {
    const mins = hours.filter(h => def.test(h.hour)).reduce((sum, h) => sum + h.minutes, 0);
    return {
      id: def.id,
      label: def.label,
      hoursRange: def.hoursRange,
      minutes: mins,
      pct: total > 0 ? Math.round((mins / total) * 100) : 0
    };
  });

  const peakWindowLabel = peakHour === null
    ? "No sessions yet"
    : `${hourLabel(peakHour)} – ${hourLabel((peakHour + 1) % 24)}`;

  return { hours, blocks, peakHour, peakWindowLabel };
}

export type StudyEvStats = {
  todayEv: number;
  weekEv: number;
  sprintEv: number;
  allTimeEv: number;
};

export function studyEvStats(
  sessions: readonly FocusSession[],
  todayKey: string,
  settings: FocusSettings,
  liveElapsedSeconds = 0
): StudyEvStats {
  const rate = Math.max(0, settings.ev_rate_per_hour);
  const liveHours = Math.max(0, liveElapsedSeconds) / 3600;
  const weekStart = addDays(todayKey, -6);
  let todayMins = 0;
  let weekMins = 0;
  let sprintMins = 0;
  let allMins = 0;

  for (const s of sessions) {
    if (isWorkCategory(s.category, settings)) continue;
    allMins += s.duration_minutes;
    if (s.date === todayKey) todayMins += s.duration_minutes;
    if (s.date >= weekStart && s.date <= todayKey) weekMins += s.duration_minutes;
    if (s.date >= settings.sprint_start_date && s.date <= settings.sprint_end_date) {
      sprintMins += s.duration_minutes;
    }
  }

  const inSprintToday = todayKey >= settings.sprint_start_date && todayKey <= settings.sprint_end_date;
  return {
    todayEv: (todayMins / 60 + liveHours) * rate,
    weekEv: (weekMins / 60 + liveHours) * rate,
    sprintEv: (sprintMins / 60 + (inSprintToday ? liveHours : 0)) * rate,
    allTimeEv: (allMins / 60 + liveHours) * rate
  };
}

function escapeCsvCell(value: string | number): string {
  const raw = String(value);
  // Neutralize spreadsheet formula triggers on text cells.
  const safe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  if (/[",\r\n]/.test(safe)) return `"${safe.replaceAll('"', '""')}"`;
  return safe;
}

export function sessionsToCsv(sessions: readonly FocusSession[]): string {
  const header = "id,date,started_at,ended_at,duration_minutes,category,preset,note";
  const rows = sessions.map(s => [
    escapeCsvCell(s.id),
    escapeCsvCell(s.date),
    escapeCsvCell(s.started_at),
    escapeCsvCell(s.ended_at),
    String(s.duration_minutes),
    escapeCsvCell(s.category),
    escapeCsvCell(s.preset),
    escapeCsvCell(s.note)
  ].join(","));
  return [header, ...rows].join("\r\n") + "\r\n";
}
