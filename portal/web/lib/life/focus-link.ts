import { formatDuration, formatHours, sessionTrack } from "../focus/analytics";
import type { FocusData, FocusTrack } from "../focus/types";
import type {
  LifeBranch,
  LifeData,
  LifeFocusDay,
  LifeFocusSummary,
  RootLog
} from "./types";

const DAY_MS = 86_400_000;

function mondayOf(dateKey: string): string {
  const ms = Date.parse(`${dateKey}T00:00:00Z`);
  const offset = (new Date(ms).getUTCDay() + 6) % 7;
  return new Date(ms - offset * DAY_MS).toISOString().slice(0, 10);
}

export const AUTO_ROOT_FOCUS_ID = "root-focus";
export const AUTO_ROOT_REVIEW_ID = "root-review";

export type AutoRootSource = "focus" | "review";

const BRANCH_FOCUS_TRACK: Partial<Record<string, FocusTrack>> = {
  "branch-coding": "prep",
  "branch-work": "work"
};

export function autoRootSource(rootId: string): AutoRootSource | null {
  if (rootId === AUTO_ROOT_FOCUS_ID) return "focus";
  if (rootId === AUTO_ROOT_REVIEW_ID) return "review";
  return null;
}

export function branchFocusTrack(branchId: string): FocusTrack | null {
  return BRANCH_FOCUS_TRACK[branchId] ?? null;
}

/** Distills Focus sessions into compact per-day Prep/Work totals for read-time Life linking. */
export function summarizeFocusForLife(focus: FocusData | null): LifeFocusSummary | null {
  if (!focus) return null;
  const byDate = new Map<string, LifeFocusDay>();
  for (const session of focus.sessions) {
    const existing = byDate.get(session.date) ?? {
      date: session.date,
      prep_minutes: 0,
      work_minutes: 0,
      sessions: 0
    };
    const track = sessionTrack(session.category, focus.settings);
    if (track === "work") existing.work_minutes += session.duration_minutes;
    else existing.prep_minutes += session.duration_minutes;
    existing.sessions += 1;
    byDate.set(session.date, existing);
  }
  const days = [...byDate.values()].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  return { days };
}

/**
 * Merges manual root logs with live auto-waterings from Focus sessions (`root-focus`)
 * and saved Weekly Reviews (`root-review`), deduplicated per (root_id, date).
 */
export function effectiveRootLogs(
  data: Pick<LifeData, "roots" | "root_logs" | "reviews">,
  focus?: LifeFocusSummary | null
): RootLog[] {
  const rootIds = new Set(data.roots.map(root => root.id));
  const seen = new Set(data.root_logs.map(log => `${log.root_id}|${log.date}`));
  const merged = [...data.root_logs];

  if (rootIds.has(AUTO_ROOT_FOCUS_ID) && focus) {
    for (const day of focus.days) {
      if (day.sessions <= 0 && day.prep_minutes + day.work_minutes <= 0) continue;
      const key = `${AUTO_ROOT_FOCUS_ID}|${day.date}`;
      if (seen.has(key)) continue;
      seen.add(key);
      merged.push({
        id: `auto-focus-${day.date}`,
        root_id: AUTO_ROOT_FOCUS_ID,
        date: day.date,
        note: "Auto · Focus",
        created_at: `${day.date}T00:00:00.000Z`
      });
    }
  }

  if (rootIds.has(AUTO_ROOT_REVIEW_ID)) {
    for (const review of data.reviews) {
      const key = `${AUTO_ROOT_REVIEW_ID}|${review.date}`;
      if (seen.has(key)) continue;
      seen.add(key);
      merged.push({
        id: `auto-review-${review.date}`,
        root_id: AUTO_ROOT_REVIEW_ID,
        date: review.date,
        note: "Auto · Review",
        created_at: `${review.date}T00:00:00.000Z`
      });
    }
  }

  return merged;
}

export function isAutoWateredOnDate(
  rootId: string,
  date: string,
  data: Pick<LifeData, "reviews">,
  focus?: LifeFocusSummary | null
): boolean {
  if (rootId === AUTO_ROOT_FOCUS_ID) {
    return Boolean(
      focus?.days.some(day => day.date === date && (day.sessions > 0 || day.prep_minutes + day.work_minutes > 0))
    );
  }
  if (rootId === AUTO_ROOT_REVIEW_ID) {
    return data.reviews.some(review => review.date === date);
  }
  return false;
}

export type BranchFocusStats = {
  track: FocusTrack;
  todayMinutes: number;
  weekMinutes: number;
  totalMinutes: number;
  latestDate: string | null;
};

export function branchFocusStats(
  branchId: string,
  focus: LifeFocusSummary | null | undefined,
  today: string
): BranchFocusStats | null {
  const track = branchFocusTrack(branchId);
  if (!track || !focus) return null;
  const monday = mondayOf(today);
  let todayMinutes = 0;
  let weekMinutes = 0;
  let totalMinutes = 0;
  let latestDate: string | null = null;

  for (const day of focus.days) {
    const minutes = track === "work" ? day.work_minutes : day.prep_minutes;
    if (minutes <= 0) continue;
    totalMinutes += minutes;
    if (day.date === today) todayMinutes += minutes;
    if (day.date >= monday && day.date <= today) weekMinutes += minutes;
    if (latestDate === null || day.date > latestDate) latestDate = day.date;
  }

  return { track, todayMinutes, weekMinutes, totalMinutes, latestDate };
}

/** Latest activity date across completed Life tasks and mapped Focus sessions for this branch. */
export function effectiveBranchLastTouched(
  branch: Pick<LifeBranch, "id" | "last_touched">,
  focus?: LifeFocusSummary | null
): string | null {
  const track = branchFocusTrack(branch.id);
  let latest = branch.last_touched;
  if (track && focus) {
    for (const day of focus.days) {
      const minutes = track === "work" ? day.work_minutes : day.prep_minutes;
      if (minutes > 0 && (latest === null || day.date > latest)) {
        latest = day.date;
      }
    }
  }
  return latest;
}

/** Concise scannable Focus stats string for branch cards, or null when no Focus hours exist. */
export function formatBranchFocusLabel(stats: BranchFocusStats | null): string | null {
  if (!stats || stats.totalMinutes <= 0) return null;
  const total = `${formatHours(stats.totalMinutes)} total`;
  if (stats.todayMinutes > 0) return `${formatDuration(stats.todayMinutes)} today · ${total}`;
  if (stats.weekMinutes > 0) return `${formatDuration(stats.weekMinutes)} this week · ${total}`;
  return total;
}
