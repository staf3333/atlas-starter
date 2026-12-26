"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import {
  formatDuration,
  localDateKey,
  prepStreakStats,
  shortDateLabel,
  sprintStats,
  trackDailyGoals
} from "../../lib/focus/analytics";
import type { FocusData } from "../../lib/focus/types";

export function FocusHomeCard({
  focus,
  initialToday
}: {
  focus: FocusData | null;
  initialToday: string;
}) {
  const [todayKey, setTodayKey] = useState(initialToday);

  useEffect(() => {
    setTodayKey(localDateKey());
  }, []);

  const settings = focus?.settings;
  const sessions = focus?.sessions ?? [];
  const goals = settings ? trackDailyGoals(sessions, todayKey, settings) : null;
  const streak = settings ? prepStreakStats(sessions, todayKey, settings) : null;
  const sprint = settings ? sprintStats(sessions, todayKey, settings) : null;

  const hasToday = Boolean(goals && (goals.prep.todayMinutes > 0 || goals.work.todayMinutes > 0));
  const badgeText = !goals
    ? "Ready to focus"
    : !hasToday
      ? "No sessions today"
      : goals.work.todayMinutes > 0
        ? `Prep: ${formatDuration(goals.prep.todayMinutes)} / ${formatDuration(goals.prep.goalMinutes)} · Work: ${formatDuration(goals.work.todayMinutes)} / ${formatDuration(goals.work.goalMinutes)}`
        : `Prep: ${formatDuration(goals.prep.todayMinutes)} / ${formatDuration(goals.prep.goalMinutes)}`;

  return <Link className="portal" href="/focus" prefetch={false}>
    <div className="portal-head">
      <div className="portal-title-wrap">
        <span className="portal-index" aria-hidden="true">02</span>
        <h2>Focus</h2>
      </div>
      <span className={`status ${hasToday ? "good" : ""}`}>
        <span className="status-dot" aria-hidden="true" />{badgeText}
      </span>
    </div>
    <p className="portal-desc">Pomodoro timer, study streaks, sprint pacing, and focus analytics.</p>
    {focus && settings && streak && sprint ? (
      <>
        <div className="portal-status-list" aria-label="Focus operational status">
          <div className="portal-status-row">
            <span>Streak</span>
            <strong>Prep streak: {streak.currentStreak} {streak.currentStreak === 1 ? "day" : "days"} (best {streak.longestStreak}d)</strong>
          </div>
          <div className="portal-status-row">
            <span>Sprint ({settings.sprint_label || "Target"})</span>
            <strong>
              {sprint.loggedHours.toFixed(1)}h / {sprint.targetHours}h ({sprint.pct}%)
              {" · "}
              {sprint.isPastEnd ? `Ended ${shortDateLabel(settings.sprint_end_date)}` : `${sprint.daysRemaining}d to ${shortDateLabel(settings.sprint_end_date)}`}
            </strong>
          </div>
        </div>
        <div className="portal-meter">
          <div className="portal-meter-track" aria-hidden="true">
            <div className="portal-meter-fill" style={{ width: `${Math.min(100, Math.max(0, sprint.pct))}%` }} />
            <div className="portal-meter-ticks"><span /><span /><span /><span /><span /></div>
          </div>
        </div>
      </>
    ) : (
      <p className="meta portal-empty">
        25/5 &amp; 50/10 Pomodoro cycles · 3h prep / 4h work targets · 80h sprint toward Jan 12, 2027.
      </p>
    )}
    <div className="portal-foot">
      <span className="portal-foot-meta">
        {focus ? `${sessions.length} total ${sessions.length === 1 ? "session" : "sessions"} logged.` : "Pomodoro & study telemetry"}
      </span>
      <span className="open">Open Focus →</span>
    </div>
  </Link>;
}
