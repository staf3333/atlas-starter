/** What each Home card says, computed from the shared stores' data. Pure, so it can be tested, and every card fails on its own. */
import { formatDuration, prepStreakStats, shortDateLabel, sprintStats, trackDailyGoals } from "atlas-focus/analytics";
import { activeBranches, buildTreeModel, lastTouchedLabel, rootStatuses } from "atlas-life/analytics";
import type { LifeData, LifeFocusSummary } from "atlas-life/types";
import type { DrillCard } from "atlas-drills/deck";
import { summarizeStats, type DrillStatsStore } from "atlas-drills/stats";
import type { FinanceData } from "atlas-finance/data";
import type { LearningItem } from "atlas-learn/types";
import type { FocusState } from "./focus";
import { initialMonth, paceFor } from "./finance-view";
import { syncMessage } from "./sync-message";

export type Tone = "neutral" | "good" | "warning" | "bad";
export type Stat = { label: string; value: string };
/** `loading` while a workspace has nothing yet, `unavailable` if it failed with nothing to show; otherwise the card has data. */
export type CardStatus = "loading" | "unavailable" | "ready";

export const cardStatus = (hasData: boolean, loading: boolean): CardStatus => (hasData ? "ready" : loading ? "loading" : "unavailable");

export type FocusCard = { badge: { label: string; tone: Tone }; stats: Stat[]; sprintPct: number };

export function focusCard(state: FocusState, today: string): FocusCard {
  const { sessions, settings } = state.data;
  const goals = trackDailyGoals(sessions, today, settings);
  const streak = prepStreakStats(sessions, today, settings);
  const sprint = sprintStats(sessions, today, settings);
  const hasToday = goals.prep.todayMinutes > 0 || goals.work.todayMinutes > 0;
  const prep = `Prep ${formatDuration(goals.prep.todayMinutes)} / ${formatDuration(goals.prep.goalMinutes)}`;
  const work = `Work ${formatDuration(goals.work.todayMinutes)} / ${formatDuration(goals.work.goalMinutes)}`;
  return {
    badge: !hasToday ? { label: "No sessions today", tone: "neutral" } : { label: goals.work.todayMinutes > 0 ? `${prep} · ${work}` : prep, tone: "good" },
    stats: [
      { label: "Streak", value: `${streak.currentStreak} ${streak.currentStreak === 1 ? "day" : "days"} (best ${streak.longestStreak}d)` },
      { label: `Sprint · ${settings.sprint_label || "Target"}`, value: `${sprint.loggedHours.toFixed(1)}h / ${sprint.targetHours}h (${sprint.pct}%) · ${sprint.isPastEnd ? `ended ${shortDateLabel(settings.sprint_end_date)}` : `${sprint.daysRemaining}d left`}` }
    ],
    sprintPct: Math.min(100, Math.max(0, sprint.pct))
  };
}

export type LifeCard = { badge: string; stats: Stat[] };

export function lifeCard(data: LifeData, focus: LifeFocusSummary | null, today: string): LifeCard {
  const year = Number(today.slice(0, 4));
  const events = buildTreeModel(data, year, today).branches.flatMap(item => item.events);
  const blossoms = events.filter(event => event.milestone).length;
  const reviewed = data.reviews.map(review => review.date).sort().at(-1) ?? null;
  const roots = rootStatuses(data, today, focus);
  const watered = roots.filter(status => status.covered).length;
  const branches = activeBranches(data).length;
  return {
    badge: `${branches} ${branches === 1 ? "branch" : "branches"}`,
    stats: [
      { label: `Grown in ${year}`, value: `${events.length} ${events.length === 1 ? "leaf" : "leaves"} · ${blossoms} ${blossoms === 1 ? "blossom" : "blossoms"}` },
      { label: "Roots today", value: `${watered} of ${roots.length} watered` },
      { label: "Last weekly review", value: reviewed ? lastTouchedLabel(reviewed, today) : "Not yet" }
    ]
  };
}

export type DrillsCard = { badge: string; stats: Stat[] };

export function drillsCard(stats: DrillStatsStore, deck: readonly DrillCard[]): DrillsCard {
  const summary = summarizeStats(deck, stats);
  return {
    badge: summary.accuracyPct === null ? "Not started" : `${summary.accuracyPct}% accuracy`,
    stats: [
      { label: "Progress", value: `${summary.seenCards} of ${summary.totalCards} seen` },
      { label: "Mastered", value: `${summary.masteredCards} of ${summary.totalCards}` }
    ]
  };
}

export type LearnCard = { badge: string; upNext: string | null; stats: Stat[] };

export function learnCard(items: readonly LearningItem[]): LearnCard {
  const queued = items.filter(item => item.status === "queued");
  const now = queued.filter(item => item.priority === "now");
  const next = now[0] ?? queued[0] ?? null;
  return {
    badge: queued.length === 0 ? "Queue empty" : `${now.length} Now · ${queued.length} queued`,
    upNext: next?.title ?? null,
    stats: [{ label: "Up next", value: next?.title ?? "Nothing queued" }]
  };
}

export type FinanceCard = {
  month: string; postedCents: number | null; targetCents: number | null; tone: "on_track" | "ahead" | "over" | null;
  netWorthCents: number; reviewCount: number;
};

/** Raw numbers, not text: the card formats money through the privacy setting, so hidden amounts never reach the screen. */
export function financeCard(data: FinanceData): FinanceCard {
  const month = initialMonth(data);
  const pace = paceFor(data, month);
  return {
    month, postedCents: pace?.postedCents ?? null, targetCents: pace?.targetCents ?? null, tone: pace?.tone ?? null,
    netWorthCents: data.snapshot.net_worth_cents, reviewCount: data.review_inbox.total
  };
}

export { syncMessage };
