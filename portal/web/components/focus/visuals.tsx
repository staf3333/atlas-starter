"use client";

import React, { useEffect, useId, useMemo, useRef, useState } from "react";
import {
  categoryBreakdown,
  categoryColor,
  compactDateLabel,
  computeOverdriveProgress,
  formatDuration,
  formatEvDollars,
  formatHours,
  heatmapGrid,
  hoursBarSeries,
  prepStreakStats,
  shortDateLabel,
  sprintStats,
  studyEvStats,
  timeOfDayRhythm,
  trackDailyGoals,
  type HeatmapCell
} from "../../lib/focus/analytics";
import {
  burstVaultEmbers,
  createBubblePool,
  createEmberPool,
  getOverdrivePalette,
  isLightTheme,
  prefersReducedMotion,
  renderRingOverdriveFrame,
  renderVaultOverdriveFrame,
  syncCanvasHiDpi,
  type BubbleParticle,
  type EmberParticle
} from "../../lib/focus/overdrive-fx";
import type { FocusRange, FocusSession, FocusSettings, FocusTrackFilter } from "../../lib/focus/types";
import { evTargets } from "../../lib/focus/career-ev";
import { usePrivacy } from "../finance/shared/privacy";
import { MASKED_AMOUNT } from "../../lib/hide-values";

export function DailyGoalCard({
  sessions,
  todayKey,
  settings,
  livePrepSeconds = 0,
  liveWorkSeconds = 0
}: {
  sessions: readonly FocusSession[];
  todayKey: string;
  settings: FocusSettings;
  livePrepSeconds?: number;
  liveWorkSeconds?: number;
}) {
  const { prep, work } = useMemo(
    () => trackDailyGoals(sessions, todayKey, settings, livePrepSeconds / 60, liveWorkSeconds / 60),
    [sessions, todayKey, settings, livePrepSeconds, liveWorkSeconds]
  );
  const streak = useMemo(() => prepStreakStats(sessions, todayKey, settings), [sessions, todayKey, settings]);
  const workColor = categoryColor(settings.work_categories[0] ?? "Work", settings.categories);
  const ringGradId = useId();
  const ringCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const ringEmbersRef = useRef<EmberParticle[] | null>(null);
  const ringStateRef = useRef({ overdrivePct: prep.overdrivePct, intensity: 0 });
  ringStateRef.current = {
    overdrivePct: prep.overdrivePct,
    intensity: prep.isOverdrive ? Math.min(1, Math.max(0.08, prep.overdrivePct / 100)) : 0
  };

  useEffect(() => {
    if (!prep.isOverdrive) return;
    const canvas = ringCanvasRef.current;
    if (!canvas) return;
    if (!ringEmbersRef.current) ringEmbersRef.current = createEmberPool(32);
    const embers = ringEmbersRef.current;
    const reduced = prefersReducedMotion();

    const drawStatic = () => {
      const { ctx, w, h } = syncCanvasHiDpi(canvas);
      if (!ctx) return;
      const { overdrivePct, intensity } = ringStateRef.current;
      renderRingOverdriveFrame({
        ctx,
        w,
        h,
        overdrivePct,
        intensity,
        t: 0,
        dt: 0,
        reducedMotion: true,
        embers,
        pal: getOverdrivePalette(isLightTheme())
      });
    };

    if (reduced) {
      drawStatic();
      return;
    }

    let rafId = 0;
    let lastTs = performance.now();
    const startTs = lastTs;
    const loop = (now: number) => {
      const dt = Math.min(0.05, Math.max(0.001, (now - lastTs) / 1000));
      lastTs = now;
      const { ctx, w, h } = syncCanvasHiDpi(canvas);
      if (ctx) {
        const { overdrivePct, intensity } = ringStateRef.current;
        renderRingOverdriveFrame({
          ctx,
          w,
          h,
          overdrivePct,
          intensity,
          t: (now - startTs) / 1000,
          dt,
          reducedMotion: false,
          embers,
          pal: getOverdrivePalette(isLightTheme())
        });
      }
      rafId = window.requestAnimationFrame(loop);
    };
    rafId = window.requestAnimationFrame(loop);
    return () => window.cancelAnimationFrame(rafId);
  }, [prep.isOverdrive]);

  const r = 44;
  const circ = 2 * Math.PI * r;
  const dashOffset = circ * (1 - prep.pct / 100);

  // Concentric second-lap molten arc (100% -> 200%) with leading-edge ember dot
  const outerR = 51;
  const outerCirc = 2 * Math.PI * outerR;
  const outerDashOffset = outerCirc * (1 - prep.overdrivePct / 100);
  const tipAngle = -Math.PI / 2 + (prep.overdrivePct / 100) * Math.PI * 2;
  const tipX = 56 + Math.cos(tipAngle) * outerR;
  const tipY = 56 + Math.sin(tipAngle) * outerR;

  const headingText = prep.isOverdrive
    ? "Prep overdrive"
    : prep.pct >= 100
      ? "Prep target hit"
      : `${formatDuration(prep.remainingMinutes)} prep left`;

  return <section className={`fc-card${prep.isOverdrive ? " fc-goal-overdrive" : ""}`} aria-label="Daily focus goals and prep streak">
    <div className="fc-card-head">
      <div>
        <div className="fc-eyebrow">Today&apos;s Progress</div>
        <h2>{headingText}</h2>
      </div>
      {prep.isOverdrive ? (
        <span className="fc-overdrive-pill">OVERDRIVE · {prep.displayPct}%</span>
      ) : (
        <span className="fc-muted">Prep {prep.pct}%</span>
      )}
    </div>
    <div className="fc-goal-body">
      <div className={`fc-ring-stage${prep.isOverdrive ? " is-overdrive" : ""}`}>
        {prep.isOverdrive && (
          <canvas ref={ringCanvasRef} className="fc-ring-overdrive-canvas" aria-hidden="true" />
        )}
        <svg className="fc-mini-ring" viewBox="0 0 112 112" role="img"
          aria-label={`Prep daily goal ${prep.displayPct} percent complete${prep.isOverdrive && prep.surplusMinutes > 0 ? ` (+${formatDuration(prep.surplusMinutes)} over)` : ""}`}>
          <defs>
            <linearGradient id={ringGradId} x1="0%" y1="0%" x2="100%" y2="100%">
              <stop offset="0%" stopColor="var(--warning)" />
              <stop offset="100%" stopColor="var(--signal)" />
            </linearGradient>
          </defs>
          <circle cx="56" cy="56" r={r} fill="none" stroke="var(--surface-input)" strokeWidth="10" />
          <circle cx="56" cy="56" r={r} fill="none" stroke="var(--border)" strokeWidth="10" opacity="0.45" />
          <circle cx="56" cy="56" r={r} fill="none" stroke="var(--positive)" strokeWidth="10"
            strokeLinecap="round" strokeDasharray={circ} strokeDashoffset={dashOffset}
            transform="rotate(-90 56 56)" />
          {prep.isOverdrive && (
            <g className="fc-ring-second-lap">
              <circle cx="56" cy="56" r={outerR} fill="none" stroke="var(--signal)" strokeWidth="3.5" opacity="0.16" />
              <circle cx="56" cy="56" r={outerR} fill="none" stroke={`url(#${ringGradId})`} strokeWidth="4.2"
                strokeLinecap="round" strokeDasharray={outerCirc} strokeDashoffset={outerDashOffset}
                transform="rotate(-90 56 56)" />
              <circle className="fc-ring-ember-dot" cx={tipX.toFixed(2)} cy={tipY.toFixed(2)} r="3.4" />
            </g>
          )}
          <text x="56" y="53" textAnchor="middle" fill={prep.isOverdrive ? "var(--signal)" : "var(--ink)"} fontSize="18" fontWeight="700">
            {prep.displayPct}%
          </text>
          <text x="56" y="70" textAnchor="middle" fill="var(--ink-muted)" fontSize="11">
            of {formatDuration(prep.goalMinutes)}
          </text>
        </svg>
      </div>
      <div className="fc-goal-stats">
        <div>
          <span className="fc-track-kicker">Prep</span>
          <div className="fc-big-metric">
            {formatDuration(prep.todayMinutes)}
            <small>/ {formatDuration(prep.goalMinutes)}</small>
          </div>
          {prep.isOverdrive && prep.surplusMinutes > 0 && (
            <div className="fc-surplus-tag">+{formatDuration(prep.surplusMinutes)} over</div>
          )}
        </div>
        <div className="fc-streak-row">
          <div className="fc-stat-box">
            <span>Prep Streak</span>
            <strong>{streak.currentStreak}d</strong>
          </div>
          <div className="fc-stat-box">
            <span>Best</span>
            <strong>{streak.longestStreak}d</strong>
          </div>
          <div className="fc-stat-box">
            <span>Today</span>
            <strong>{prep.todaySessions}</strong>
          </div>
        </div>
      </div>
    </div>

    <div className="fc-work-goal" aria-label="Work daily target">
      <div className="fc-work-goal-head">
        <span className="fc-work-label">
          <span className="fc-cat-dot" style={{ background: workColor }} />
          <span>Work</span>
        </span>
        <span className="fc-work-metric">
          <strong>{formatDuration(work.todayMinutes)}</strong>
          <small>/ {formatDuration(work.goalMinutes)} ({work.pct}%)</small>
        </span>
      </div>
      <div className="fc-work-track" role="progressbar" aria-label="Work daily goal"
        aria-valuenow={work.pct} aria-valuemin={0} aria-valuemax={100}>
        <div className="fc-work-fill" style={{ width: `${work.pct}%`, background: workColor }} />
      </div>
      <div className="fc-work-meta">
        <span>{work.pct >= 100 ? "Work target hit" : `${formatDuration(work.remainingMinutes)} left`}</span>
        <span>{work.todaySessions} {work.todaySessions === 1 ? "session" : "sessions"}</span>
      </div>
    </div>
  </section>;
}

export function SprintCard({
  sessions,
  todayKey,
  settings,
  liveElapsedSeconds
}: {
  sessions: readonly FocusSession[];
  todayKey: string;
  settings: FocusSettings;
  liveElapsedSeconds: number;
}) {
  const sprint = useMemo(
    () => sprintStats(sessions, todayKey, settings, liveElapsedSeconds / 60),
    [sessions, todayKey, settings, liveElapsedSeconds]
  );

  const fillPct = Math.min(100, Math.max(0, (sprint.loggedHours / sprint.targetHours) * 100));
  const endOfDayBuffer = sprint.loggedHours - sprint.expectedHoursThroughToday;

  const countdownLabel = sprint.isBeforeStart
    ? `${sprint.totalDays}d sprint`
    : sprint.isPastEnd
      ? "Ended"
      : sprint.daysRemaining === 0
        ? "Final day"
        : `${sprint.daysRemaining}d left`;

  let pacePillTone = "";
  let pacePillLabel = "";
  let pacePillTitle = "";

  if (sprint.isBeforeStart) {
    pacePillLabel = `Starts in ${sprint.daysUntilStart}d`;
    pacePillTitle = `Sprint starts ${shortDateLabel(settings.sprint_start_date)} (${sprint.plannedDailyHours.toFixed(1)}h/day planned pace)`;
  } else if (sprint.isPastEnd) {
    if (sprint.paceStatus === "behind") {
      pacePillTone = "warning";
      pacePillLabel = `−${Math.abs(sprint.paceDeltaHours).toFixed(1)}h behind`;
      pacePillTitle = `Finished ${Math.abs(sprint.paceDeltaHours).toFixed(1)}h short of the ${sprint.targetHours}h sprint target`;
    } else if (sprint.paceStatus === "ahead") {
      pacePillTone = "good";
      pacePillLabel = `+${sprint.paceDeltaHours.toFixed(1)}h ahead`;
      pacePillTitle = `Finished ${sprint.paceDeltaHours.toFixed(1)}h above the ${sprint.targetHours}h sprint target`;
    } else {
      pacePillTone = "good";
      pacePillLabel = "Target hit";
      pacePillTitle = `Finished on target (${sprint.loggedHours.toFixed(1)}h / ${sprint.targetHours}h)`;
    }
  } else if (sprint.paceStatus === "behind") {
    pacePillTone = "warning";
    pacePillLabel = `−${Math.abs(sprint.paceDeltaHours).toFixed(1)}h behind`;
    pacePillTitle = `${Math.abs(sprint.paceDeltaHours).toFixed(1)}h behind entering today's ${sprint.expectedHoursBeforeToday.toFixed(1)}h pace benchmark`;
  } else if (sprint.paceStatus === "ahead") {
    pacePillTone = "good";
    pacePillLabel = `+${sprint.paceDeltaHours.toFixed(1)}h ahead`;
    pacePillTitle = `${sprint.paceDeltaHours.toFixed(1)}h ahead of entering today's ${sprint.expectedHoursBeforeToday.toFixed(1)}h pace benchmark`;
  } else {
    pacePillTone = "good";
    pacePillLabel = "On pace";
    pacePillTitle = `On pace entering today (${sprint.expectedHoursBeforeToday.toFixed(1)}h benchmark at ${sprint.plannedDailyHours.toFixed(1)}h/day)`;
  }

  let thirdLabel = "Pull even today";
  let thirdValue = `${sprint.hoursToPullEvenToday.toFixed(1)}h`;
  let thirdTone: "" | "is-warning" | "is-good" = "";

  if (sprint.isBeforeStart) {
    thirdLabel = "Starts";
    thirdValue = compactDateLabel(settings.sprint_start_date);
  } else if (sprint.isPastEnd) {
    if (sprint.loggedHours >= sprint.targetHours) {
      const surplus = sprint.loggedHours - sprint.targetHours;
      thirdLabel = surplus >= 0.05 ? "Buffer" : "Target";
      thirdValue = surplus >= 0.05 ? `+${surplus.toFixed(1)}h` : "Met";
      thirdTone = "is-good";
    } else {
      thirdLabel = "Shortfall";
      thirdValue = `−${sprint.remainingHours.toFixed(1)}h`;
      thirdTone = "is-warning";
    }
  } else if (sprint.hoursToPullEvenToday >= 0.05) {
    thirdLabel = "Pull even today";
    thirdValue = `${sprint.hoursToPullEvenToday.toFixed(1)}h`;
    thirdTone = sprint.paceStatus === "behind" ? "is-warning" : "";
  } else if (endOfDayBuffer >= 0.05) {
    thirdLabel = "Buffer";
    thirdValue = `+${endOfDayBuffer.toFixed(1)}h`;
    thirdTone = "is-good";
  } else {
    thirdLabel = "Today pace";
    thirdValue = "Even";
    thirdTone = "is-good";
  }

  const paceCaption = sprint.isBeforeStart
    ? `${sprint.totalDays}-day sprint · Planned pace: ${sprint.plannedDailyHours.toFixed(1)}h/day`
    : sprint.isPastEnd
      ? `Sprint ended · Planned pace: ${sprint.plannedDailyHours.toFixed(1)}h/day`
      : `Day ${sprint.elapsedDaysThroughToday}/${sprint.totalDays} · Pace mark: ${sprint.expectedHoursThroughToday.toFixed(1)}h (${sprint.plannedDailyHours.toFixed(1)}h/d)`;

  const showMarker = !sprint.isBeforeStart && sprint.expectedPct > 0;
  const markerLeft = sprint.expectedPct >= 99.5
    ? "calc(100% - 1px)"
    : `${sprint.expectedPct.toFixed(2)}%`;

  return <section className="fc-card" aria-label="Sprint countdown and target">
    <div className="fc-card-head">
      <div>
        <div className="fc-eyebrow">Sprint Target · {shortDateLabel(settings.sprint_end_date)}</div>
        <h2>{settings.sprint_label || "Focus Sprint"}</h2>
        <div className="fc-track-note">Prep only · excludes Work</div>
      </div>
      <span className="status">{countdownLabel}</span>
    </div>
    <div className="fc-sprint-headline">
      <div className="fc-big-metric">
        {sprint.loggedHours.toFixed(1)}h
        <small>/ {sprint.targetHours}h ({sprint.pct}%)</small>
      </div>
      <span
        className={`status fc-pace-pill${pacePillTone ? ` ${pacePillTone}` : ""}`}
        title={pacePillTitle}
      >
        <span className="status-dot" aria-hidden="true" />
        {pacePillLabel}
      </span>
    </div>
    <div className="fc-progress-wrap">
      <div
        className="fc-progress-track"
        role="progressbar"
        aria-label={`Sprint progress: ${sprint.loggedHours.toFixed(1)}h of ${sprint.targetHours}h${showMarker ? `, expected pace through today ${sprint.expectedHoursThroughToday.toFixed(1)}h` : ""}`}
        aria-valuenow={sprint.pct}
        aria-valuemin={0}
        aria-valuemax={100}
      >
        <div
          className="fc-progress-fill"
          style={{ transform: `scaleX(${(fillPct / 100).toFixed(4)})` }}
        />
      </div>
      {showMarker && (
        <span
          className="fc-progress-marker"
          style={{ left: markerLeft }}
          title={`Expected pace through today: ${sprint.expectedHoursThroughToday.toFixed(1)}h (${Math.round(sprint.expectedPct)}%)`}
          aria-label={`Expected pace through today: ${sprint.expectedHoursThroughToday.toFixed(1)}h (${Math.round(sprint.expectedPct)}%)`}
        />
      )}
    </div>
    <div className="fc-sprint-pace-note">{paceCaption}</div>
    <div className="fc-sprint-meta">
      <div className="fc-sprint-stat">
        <span>Remaining</span>
        <strong>{sprint.remainingHours.toFixed(1)}h</strong>
      </div>
      <div className="fc-sprint-stat">
        <span>Pace needed</span>
        <strong>{sprint.dailyPaceNeeded.toFixed(1)}h/day</strong>
      </div>
      <div className="fc-sprint-stat">
        <span>{thirdLabel}</span>
        <strong className={thirdTone || undefined}>{thirdValue}</strong>
      </div>
    </div>
  </section>;
}

function formatEvWithCents(amount: number): string {
  return `$${amount.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export function StudyEvCard({
  sessions,
  todayKey,
  settings,
  liveElapsedSeconds,
  isFocusRunning = false,
  onOpenSettings
}: {
  sessions: readonly FocusSession[];
  todayKey: string;
  settings: FocusSettings;
  liveElapsedSeconds: number;
  isFocusRunning?: boolean;
  onOpenSettings: () => void;
}) {
  const [vaultScope, setVaultScope] = useState<"today" | "sprint">("today");
  const [depositBurst, setDepositBurst] = useState<{ key: number; amount: number } | null>(null);
  const privacy = usePrivacy();
  const hidden = Boolean(privacy?.hidden);
  const clipId = useId();
  const gradId = useId();
  const backGradId = useId();
  const lavaGradId = useId();

  const ev = useMemo(
    () => studyEvStats(sessions, todayKey, settings, liveElapsedSeconds),
    [sessions, todayKey, settings, liveElapsedSeconds]
  );
  const loggedEv = useMemo(
    () => studyEvStats(sessions, todayKey, settings, 0),
    [sessions, todayKey, settings]
  );

  const targets = evTargets(settings);
  const todayTargetEv = Math.max(1, targets.daily);
  const sprintTargetEv = Math.max(1, targets.sprint);
  const rateLabel = hidden ? `${MASKED_AMOUNT}/hr` : `$${settings.ev_rate_per_hour.toLocaleString("en-US")}/hr`;
  const activeValue = vaultScope === "today" ? ev.todayEv : ev.sprintEv;
  const activeTarget = vaultScope === "today" ? todayTargetEv : sprintTargetEv;
  const progress = computeOverdriveProgress(activeValue, activeTarget);

  const vaultCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const bubblesRef = useRef<BubbleParticle[] | null>(null);
  const embersRef = useRef<EmberParticle[] | null>(null);
  const surgeRef = useRef(0);
  const vaultFxStateRef = useRef({
    rawPct: progress.rawPct,
    overdrivePct: progress.overdrivePct,
    intensity: progress.intensity,
    isLive: isFocusRunning
  });
  vaultFxStateRef.current = {
    rawPct: progress.rawPct,
    overdrivePct: progress.overdrivePct,
    intensity: progress.intensity,
    isLive: isFocusRunning
  };

  const prevLoggedAllRef = useRef<number | null>(null);
  useEffect(() => {
    const prev = prevLoggedAllRef.current;
    prevLoggedAllRef.current = loggedEv.allTimeEv;
    if (prev !== null && loggedEv.allTimeEv > prev + 0.5) {
      const delta = loggedEv.allTimeEv - prev;
      setDepositBurst({ key: Date.now(), amount: delta });
      if (vaultFxStateRef.current.rawPct > 100 && !prefersReducedMotion()) {
        surgeRef.current = 1.0;
        const canvas = vaultCanvasRef.current;
        if (canvas && embersRef.current) {
          const rect = canvas.getBoundingClientRect();
          const lapFrac = Math.min(1, Math.max(0.14, vaultFxStateRef.current.overdrivePct / 100));
          burstVaultEmbers(
            embersRef.current,
            rect.width || 340,
            rect.height || 118,
            Math.max(0.2, 1 - lapFrac),
            24
          );
        }
      }
      const timer = window.setTimeout(() => setDepositBurst(null), 1900);
      return () => window.clearTimeout(timer);
    }
  }, [loggedEv.allTimeEv]);

  useEffect(() => {
    if (!settings.ev_enabled || !progress.isOverdrive) return;
    const canvas = vaultCanvasRef.current;
    if (!canvas) return;
    if (!bubblesRef.current) bubblesRef.current = createBubblePool(16);
    if (!embersRef.current) embersRef.current = createEmberPool(56);
    const bubbles = bubblesRef.current;
    const embers = embersRef.current;
    const reduced = prefersReducedMotion();

    if (reduced) {
      const { ctx, w, h } = syncCanvasHiDpi(canvas);
      if (ctx) {
        const fx = vaultFxStateRef.current;
        renderVaultOverdriveFrame({
          ctx,
          w,
          h,
          rawPct: fx.rawPct,
          overdrivePct: fx.overdrivePct,
          intensity: fx.intensity,
          isLive: fx.isLive,
          surge: 0,
          t: 0,
          dt: 0,
          reducedMotion: true,
          bubbles,
          embers,
          pal: getOverdrivePalette(isLightTheme())
        });
      }
      return;
    }

    let rafId = 0;
    let lastTs = performance.now();
    const startTs = lastTs;
    const loop = (now: number) => {
      const dt = Math.min(0.05, Math.max(0.001, (now - lastTs) / 1000));
      lastTs = now;
      if (surgeRef.current > 0.005) {
        surgeRef.current *= Math.exp(-dt * 2.8);
      } else {
        surgeRef.current = 0;
      }
      const { ctx, w, h } = syncCanvasHiDpi(canvas);
      if (ctx) {
        const fx = vaultFxStateRef.current;
        renderVaultOverdriveFrame({
          ctx,
          w,
          h,
          rawPct: fx.rawPct,
          overdrivePct: fx.overdrivePct,
          intensity: fx.intensity,
          isLive: fx.isLive,
          surge: surgeRef.current,
          t: (now - startTs) / 1000,
          dt,
          reducedMotion: false,
          bubbles,
          embers,
          pal: getOverdrivePalette(isLightTheme())
        });
      }
      rafId = window.requestAnimationFrame(loop);
    };
    rafId = window.requestAnimationFrame(loop);
    return () => window.cancelAnimationFrame(rafId);
  }, [settings.ev_enabled, progress.isOverdrive]);

  if (!settings.ev_enabled) return null;

  const fillPct = progress.basePct;
  const perMinute = settings.ev_rate_per_hour / 60;

  // Vault tank SVG coordinates: height 116, liquid rises from y=116 up to y=8
  const tankH = 116;
  const fillVisualPct = activeValue > 0 ? Math.max(8, fillPct) : 0;
  const liquidTopY = tankH - (fillVisualPct / 100) * (tankH - 10);
  const lavaVisualPct = progress.isOverdrive ? Math.max(14, progress.overdrivePct) : 0;
  const lavaTopY = tankH - (lavaVisualPct / 100) * (tankH - 14);
  const showActiveMotion = isFocusRunning || depositBurst !== null;
  const cardClasses = [
    "fc-card",
    "fc-ev-card",
    isFocusRunning ? "is-filling" : "",
    progress.isOverdrive ? "is-overdrive" : "",
    depositBurst ? "is-burst" : ""
  ].filter(Boolean).join(" ");

  return <section className={cardClasses}
    aria-label="Estimated study expected value">
    <div className="fc-card-head">
      <div>
        <div className="fc-eyebrow">Study EV Vault · {rateLabel}</div>
        <h2>Estimated Career EV</h2>
        <div className="fc-track-note">Prep only · excludes Work</div>
      </div>
      <div className="fc-ev-head-actions">
        <div className="fc-pill-group fc-ev-scope" role="group" aria-label="Vault target">
          <button type="button" aria-pressed={vaultScope === "today"}
            className={vaultScope === "today" ? "active" : undefined}
            onClick={() => setVaultScope("today")}>Today</button>
          <button type="button" aria-pressed={vaultScope === "sprint"}
            className={vaultScope === "sprint" ? "active" : undefined}
            onClick={() => setVaultScope("sprint")}>Sprint</button>
        </div>
        <button type="button" className="fc-header-btn" onClick={onOpenSettings}>Rate</button>
      </div>
    </div>

    <div className={`fc-vault-shell${progress.isOverdrive ? " is-overdrive" : ""}${depositBurst ? " is-burst" : ""}`}>
      <div className="fc-vault-slot" aria-hidden="true">
        <span className="fc-vault-slot-bar" />
      </div>

      {depositBurst && (
        <div key={depositBurst.key} className={`fc-vault-deposit-pill${progress.isOverdrive ? " is-overdrive" : ""}`} role="status">
          +{hidden ? MASKED_AMOUNT : formatEvDollars(depositBurst.amount)} banked!
        </div>
      )}

      {showActiveMotion && (
        <div className="fc-vault-coins" aria-hidden="true">
          <span className="fc-coin fc-coin-1">$</span>
          <span className="fc-coin fc-coin-2">$</span>
          <span className="fc-coin fc-coin-3">$</span>
          {depositBurst && <>
            <span className="fc-coin fc-coin-4">$</span>
            <span className="fc-coin fc-coin-5">$</span>
          </>}
        </div>
      )}

      {progress.isOverdrive && (
        <>
          <canvas ref={vaultCanvasRef} className="fc-vault-overdrive-canvas" aria-hidden="true" />
          <div className={`fc-vault-sheen${depositBurst ? " force-sweep" : ""}`} aria-hidden="true">
            <span className="fc-vault-sheen-bar" />
          </div>
        </>
      )}

      <svg className="fc-vault-svg" viewBox="0 0 360 116" preserveAspectRatio="none"
        role="img" aria-label={hidden
          ? `Study EV vault ${progress.displayPct} percent full (values hidden)`
          : `Study EV vault ${progress.displayPct} percent full: ${formatEvDollars(activeValue)} of ${formatEvDollars(activeTarget)}${progress.isOverdrive ? `, +${formatEvDollars(progress.surplus)} surplus` : ""}`}>
        <defs>
          <clipPath id={clipId}>
            <rect x="0" y="0" width="360" height="116" rx="4" />
          </clipPath>
          <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="var(--positive)" stopOpacity={progress.isOverdrive ? "0.42" : "0.82"} />
            <stop offset="100%" stopColor="var(--positive)" stopOpacity="0.30" />
          </linearGradient>
          <linearGradient id={backGradId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="var(--warning)" stopOpacity="0.35" />
            <stop offset="100%" stopColor="var(--positive)" stopOpacity="0.22" />
          </linearGradient>
          <linearGradient id={lavaGradId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="var(--signal)" stopOpacity="0.68" />
            <stop offset="55%" stopColor="var(--warning)" stopOpacity="0.46" />
            <stop offset="100%" stopColor="var(--signal)" stopOpacity="0.24" />
          </linearGradient>
        </defs>

        {/* Calibrated gauge ticks along right wall */}
        {[0.25, 0.5, 0.75].map(frac => (
          <line key={frac} x1="344" x2="356" y1={tankH * (1 - frac)} y2={tankH * (1 - frac)}
            stroke="var(--border-strong)" strokeWidth="1" opacity="0.7" />
        ))}

        <g clipPath={`url(#${clipId})`}>
          <g className="fc-vault-liquid" style={{ transform: `translateY(${liquidTopY}px)` }}>
            {/* Back shimmer wave */}
            <path className={`fc-vault-wave-back${showActiveMotion && !progress.isOverdrive ? " animate" : ""}`}
              d="M -360 8 Q -270 -4 -180 8 T 0 8 T 180 8 T 360 8 T 540 8 T 720 8 L 720 140 L -360 140 Z"
              fill={`url(#${backGradId})`} />
            {/* Front primary liquid wave */}
            <path className={`fc-vault-wave-front${showActiveMotion && !progress.isOverdrive ? " animate" : ""}`}
              d="M -360 10 Q -270 20 -180 10 T 0 10 T 180 10 T 360 10 T 540 10 T 720 10 L 720 140 L -360 140 Z"
              fill={`url(#${gradId})`} />
            {/* Rising micro-bubbles inside the liquid when filling */}
            {showActiveMotion && !progress.isOverdrive && (
              <g className="fc-vault-bubbles">
                <circle className="fc-bubble b1" cx="68" cy="48" r="2.6" />
                <circle className="fc-bubble b2" cx="155" cy="56" r="2.1" />
                <circle className="fc-bubble b3" cx="228" cy="44" r="3" />
                <circle className="fc-bubble b4" cx="294" cy="58" r="2.2" />
              </g>
            )}
          </g>
          {progress.isOverdrive && (
            <g className="fc-vault-liquid fc-vault-lava-fallback" style={{ transform: `translateY(${lavaTopY}px)` }}>
              <path
                d="M -360 10 Q -270 20 -180 10 T 0 10 T 180 10 T 360 10 T 540 10 T 720 10 L 720 140 L -360 140 Z"
                fill={`url(#${lavaGradId})`} />
            </g>
          )}
        </g>
      </svg>

      <div className="fc-vault-overlay">
        <div className="fc-vault-top-row">
          <span className="fc-vault-label">
            {vaultScope === "today" ? "Today's Bank" : "Sprint Vault"}
          </span>
          {progress.isOverdrive ? (
            <span className="fc-overdrive-pill">
              {isFocusRunning && <span className="fc-overdrive-dot" aria-hidden="true" />}
              OVERDRIVE · {progress.displayPct}%
            </span>
          ) : isFocusRunning ? (
            <span className="fc-vault-live-badge">
              <span className="fc-vault-live-dot" aria-hidden="true" />
              Filling +{hidden ? `${MASKED_AMOUNT}/min` : `$${perMinute.toFixed(2)}/min`}
            </span>
          ) : (
            <span className="fc-vault-pct">{progress.displayPct}%</span>
          )}
        </div>
        <div className="fc-vault-bottom-row">
          <div className="fc-vault-amount">
            <span>{hidden ? MASKED_AMOUNT : isFocusRunning ? formatEvWithCents(activeValue) : formatEvDollars(activeValue)}</span>
            <small>/ {hidden ? MASKED_AMOUNT : formatEvDollars(activeTarget)}</small>
          </div>
          {progress.isOverdrive && (
            <span className="fc-vault-surplus-chip">
              +{hidden ? MASKED_AMOUNT : formatEvDollars(progress.surplus)} surplus
            </span>
          )}
        </div>
      </div>
    </div>

    <div className="fc-ev-grid">
      <div className="fc-ev-cell">
        <span>Today</span>
        <strong>{hidden ? MASKED_AMOUNT : formatEvDollars(ev.todayEv)}</strong>
      </div>
      <div className="fc-ev-cell">
        <span>Last 7D</span>
        <strong>{hidden ? MASKED_AMOUNT : formatEvDollars(ev.weekEv)}</strong>
      </div>
      <div className="fc-ev-cell">
        <span>Sprint</span>
        <strong>{hidden ? MASKED_AMOUNT : formatEvDollars(ev.sprintEv)}</strong>
      </div>
    </div>
    <details className="fc-ev-how">
      <summary>How this rate works</summary>
      <dl>
        <div><dt>Active rate</dt><dd>{rateLabel}</dd></div>
        <div><dt>Counts</dt><dd>Prep hours only, Work excluded</dd></div>
        <div>
          <dt>Daily target</dt>
          <dd>{Number(targets.dailyHours.toFixed(2))}h × {rateLabel} = {hidden ? MASKED_AMOUNT : formatEvDollars(targets.daily)}</dd>
        </div>
        <div>
          <dt>Sprint target</dt>
          <dd>{settings.sprint_target_hours}h × {rateLabel} = {hidden ? MASKED_AMOUNT : formatEvDollars(targets.sprint)}</dd>
        </div>
      </dl>
      <p className="fc-ev-formula">Rate = annual after-tax comp lift × years × pass-odds lift ÷ total prep hours</p>
      <p className="fc-ev-disclaimer">The rate is an estimate you set. Atlas does not store the assumptions behind it.</p>
      <button type="button" className="fc-header-btn" onClick={onOpenSettings}>Calculate a rate in Settings</button>
    </details>
    <p className="fc-ev-disclaimer">
      Estimated career expected value only — kept completely separate from Finance net worth.
    </p>
  </section>;
}

export function ConsistencyHeatmap({
  sessions,
  todayKey,
  goalMinutes,
  trackFilter,
  onTrackChange
}: {
  sessions: readonly FocusSession[];
  todayKey: string;
  goalMinutes: number;
  trackFilter?: FocusTrackFilter;
  onTrackChange?: (next: FocusTrackFilter) => void;
}) {
  const grid = useMemo(() => heatmapGrid(sessions, todayKey, goalMinutes, 16), [sessions, todayKey, goalMinutes]);
  const [selected, setSelected] = useState<HeatmapCell | null>(null);

  const cellSize = 16;
  const gap = 4;
  const leftPad = 32;
  const topPad = 20;
  const svgWidth = leftPad + grid.weeks.length * (cellSize + gap) + 6;
  const svgHeight = topPad + 7 * (cellSize + gap) + 4;
  const dayNames = ["", "Mon", "", "Wed", "", "Fri", ""];

  const activeCell = selected ?? grid.weeks.flat().find(c => c.isToday) ?? null;

  return <section className="fc-card" aria-label="Consistency heatmap">
    <div className="fc-card-head">
      <div>
        <div className="fc-eyebrow">Last 16 Weeks</div>
        <h2>Consistency Heatmap</h2>
      </div>
      <div className="fc-ev-head-actions">
        {trackFilter && onTrackChange && (
          <div className="fc-pill-group fc-ev-scope" role="group" aria-label="Heatmap track">
            {([
              ["all", "All"],
              ["prep", "Prep"],
              ["work", "Work"]
            ] as const).map(([key, label]) => (
              <button key={key} type="button" aria-pressed={trackFilter === key}
                className={trackFilter === key ? "active" : undefined}
                onClick={() => onTrackChange(key)}>
                {label}
              </button>
            ))}
          </div>
        )}
        <span className="fc-muted">
          {formatHours(grid.totalMinutes)} across {grid.activeDays} active {grid.activeDays === 1 ? "day" : "days"}
        </span>
      </div>
    </div>
    <div className="fc-heatmap-scroll">
      <svg className="fc-heatmap-svg" viewBox={`0 0 ${svgWidth} ${svgHeight}`} role="img"
        aria-label="Daily focus consistency heatmap">
        {grid.monthLabels.map(m => (
          <text key={`${m.weekIndex}-${m.label}`} x={leftPad + m.weekIndex * (cellSize + gap)} y={12}
            fill="var(--ink-muted)" fontSize="11">
            {m.label}
          </text>
        ))}
        {dayNames.map((name, idx) => name ? (
          <text key={idx} x={0} y={topPad + idx * (cellSize + gap) + 12} fill="var(--ink-muted)" fontSize="10">
            {name}
          </text>
        ) : null)}
        {grid.weeks.map((week, wIdx) => week.map((cell, dIdx) => {
          const x = leftPad + wIdx * (cellSize + gap);
          const y = topPad + dIdx * (cellSize + gap);
          const isSelected = activeCell?.date === cell.date;
          const label = `${shortDateLabel(cell.date)}: ${formatDuration(cell.minutes)} (${cell.count} ${cell.count === 1 ? "session" : "sessions"})`;
          return <rect key={cell.date} x={x} y={y} width={cellSize} height={cellSize} rx="3.5"
            className={`fc-heat-${cell.level} fc-heat-cell${cell.isFuture ? " future" : ""}${cell.isToday ? " today" : ""}${isSelected ? " selected" : ""}`}
            tabIndex={cell.isFuture ? undefined : 0}
            role={cell.isFuture ? undefined : "button"}
            aria-label={label}
            onPointerEnter={() => { if (!cell.isFuture) setSelected(cell); }}
            onFocus={() => { if (!cell.isFuture) setSelected(cell); }}
            onClick={() => { if (!cell.isFuture) setSelected(cell); }}>
            <title>{label}</title>
          </rect>;
        }))}
      </svg>
    </div>
    <div className="fc-heatmap-footer">
      <span>
        {activeCell ? (
          <>
            <strong>{shortDateLabel(activeCell.date)}</strong>
            {" · "}
            {activeCell.minutes > 0
              ? `${formatDuration(activeCell.minutes)} (${activeCell.count} ${activeCell.count === 1 ? "session" : "sessions"})`
              : "No focus logged"}
          </>
        ) : "Hover or tap any day to inspect"}
      </span>
      <span className="fc-heat-legend">
        <span>Less</span>
        {[0, 1, 2, 3, 4].map(lvl => (
          <span key={lvl} className={`fc-heat-swatch fc-heat-${lvl}`} />
        ))}
        <span>More</span>
      </span>
    </div>
  </section>;
}

export function HoursBarChart({
  sessions,
  range,
  todayKey,
  settings,
  goalMinutes
}: {
  sessions: readonly FocusSession[];
  range: FocusRange;
  todayKey: string;
  settings: FocusSettings;
  goalMinutes?: number;
}) {
  const { mode, points } = useMemo(
    () => hoursBarSeries(sessions, range, todayKey, settings),
    [sessions, range, todayKey, settings]
  );
  const [hovered, setHovered] = useState<number | null>(null);

  const width = 560;
  const height = 220;
  const left = 12;
  const right = 44;
  const top = 16;
  const bottom = 32;
  const effectiveDailyGoal = goalMinutes ?? settings.daily_goal_minutes;
  const goalHours = mode === "daily" ? effectiveDailyGoal / 60 : (effectiveDailyGoal * 7) / 60;
  const maxVal = Math.max(1, mode === "daily" ? goalHours : 0, ...points.map(p => p.hours));
  const plotW = width - left - right;
  const plotH = height - top - bottom;
  const slot = plotW / Math.max(1, points.length);
  const yOf = (h: number) => top + (1 - h / maxVal) * plotH;

  const activePoint = hovered !== null ? points[hovered] : null;
  const totalMinutes = points.reduce((sum, p) => sum + p.minutes, 0);

  return <section className="fc-card" aria-label="Focus hours bar chart">
    <div className="fc-card-head">
      <div>
        <div className="fc-eyebrow">{mode === "daily" ? "Daily Hours" : "Weekly Hours"}</div>
        <h2>{formatHours(totalMinutes)} logged</h2>
      </div>
      <span className="fc-muted">
        {activePoint ? `${activePoint.detail}: ${formatDuration(activePoint.minutes)}` : "Hover bars for details"}
      </span>
    </div>
    <svg className="fc-chart-svg" viewBox={`0 0 ${width} ${height}`} role="img"
      aria-label={`${mode === "daily" ? "Daily" : "Weekly"} focus hours bar chart`}>
      {[0, 0.25, 0.5, 0.75, 1].map((frac, idx) => {
        const val = maxVal * frac;
        const y = yOf(val);
        return <g key={frac}>
          <line x1={left} x2={width - right} y1={y} y2={y}
            stroke={idx === 0 ? "var(--border-strong)" : "var(--chart-grid)"}
            strokeDasharray={idx === 0 ? undefined : "3 4"} />
          <text x={width - right + 6} y={y + 4}>{val.toFixed(val >= 10 ? 0 : 1)}h</text>
        </g>;
      })}
      {mode === "daily" && (
        <line x1={left} x2={width - right} y1={yOf(goalHours)} y2={yOf(goalHours)}
          stroke="var(--chart-4)" strokeDasharray="5 4" />
      )}
      {points.map((pt, idx) => {
        const barW = Math.max(10, Math.min(36, slot * 0.58));
        const x = left + slot * idx + (slot - barW) / 2;
        const barH = Math.max(pt.hours > 0 ? 3 : 0, top + plotH - yOf(pt.hours));
        const y = top + plotH - barH;
        const isHover = hovered === idx;
        return <g key={pt.key}
          onPointerEnter={() => setHovered(idx)}
          onPointerLeave={() => setHovered(null)}
          style={{ cursor: "pointer" }}>
          <title>{`${pt.detail}: ${formatDuration(pt.minutes)} (${pt.sessions} sessions)`}</title>
          <rect x={left + slot * idx} y={top} width={slot} height={plotH} fill="transparent" />
          <rect x={x} y={y} width={barW} height={barH} rx="1.5"
            fill={isHover ? "var(--signal)" : "var(--positive)"}
            opacity={hovered !== null && !isHover ? 0.5 : 1} />
          <text x={left + slot * idx + slot / 2} y={height - 10} textAnchor="middle">
            {pt.label}
          </text>
        </g>;
      })}
    </svg>
  </section>;
}

export function CategoryDonutChart({
  sessions,
  categories
}: {
  sessions: readonly FocusSession[];
  categories: readonly string[];
}) {
  const rows = useMemo(() => categoryBreakdown(sessions, categories), [sessions, categories]);
  const [selected, setSelected] = useState<string | null>(null);
  const totalMinutes = rows.reduce((sum, r) => sum + r.minutes, 0);
  const active = rows.find(r => r.category === selected) ?? null;

  const r = 74;
  const circ = 2 * Math.PI * r;
  let offset = 0;

  return <section className="fc-card" aria-label="Category breakdown donut chart">
    <div className="fc-card-head">
      <div>
        <div className="fc-eyebrow">Category Mix</div>
        <h2>Breakdown by Topic</h2>
      </div>
      <span className="fc-muted">{rows.length} {rows.length === 1 ? "category" : "categories"}</span>
    </div>

    {rows.length === 0 ? (
      <p className="fc-muted">Complete or log a focus session to see your topic distribution.</p>
    ) : (
      <div className="fc-donut-wrap">
        <svg className="fc-donut-svg" viewBox="0 0 200 200" role="img" aria-label="Focus time by category">
          <circle cx="100" cy="100" r={r} fill="none" stroke="var(--border)" strokeWidth="26" />
          {rows.map(row => {
            const segLen = totalMinutes > 0 ? (row.minutes / totalMinutes) * circ : 0;
            const start = offset;
            offset += segLen;
            const isSelected = selected === row.category;
            return <circle key={row.category} cx="100" cy="100" r={r} fill="none"
              stroke={row.color}
              strokeWidth={isSelected ? 31 : 26}
              opacity={selected && !isSelected ? 0.4 : 1}
              strokeDasharray={`${Math.max(0, segLen - 1.5)} ${circ - Math.max(0, segLen - 1.5)}`}
              strokeDashoffset={-start}
              transform="rotate(-90 100 100)"
              style={{ cursor: "pointer" }}
              onPointerEnter={() => setSelected(row.category)}
              onPointerLeave={() => setSelected(null)}
              onClick={() => setSelected(prev => prev === row.category ? null : row.category)}>
              <title>{`${row.category}: ${formatDuration(row.minutes)} (${row.pct}%)`}</title>
            </circle>;
          })}
          <text x="100" y="94" textAnchor="middle" fill="var(--ink-muted)" fontSize="11">
            {active ? active.category.slice(0, 18) : "Total"}
          </text>
          <text x="100" y="116" textAnchor="middle" fill="var(--ink)" fontSize="18" fontWeight="700">
            {formatDuration(active ? active.minutes : totalMinutes)}
          </text>
        </svg>
        <div className="fc-donut-legend">
          {rows.map(row => (
            <button key={row.category} type="button"
              className={`fc-donut-row${selected === row.category ? " active" : ""}`}
              onPointerEnter={() => setSelected(row.category)}
              onPointerLeave={() => setSelected(null)}
              onClick={() => setSelected(prev => prev === row.category ? null : row.category)}>
              <span className="fc-cat-dot" style={{ background: row.color }} />
              <span>{row.category}</span>
              <small>{row.pct}%</small>
              <strong>{formatDuration(row.minutes)}</strong>
            </button>
          ))}
        </div>
      </div>
    )}
  </section>;
}

const nyHourFormatter = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/New_York",
  hour: "numeric",
  hourCycle: "h23"
});

function serverSafeHour(iso: string): number {
  const dt = new Date(iso);
  if (!Number.isFinite(dt.getTime())) return 9;
  return Number(nyHourFormatter.format(dt)) % 24;
}

export function TimeOfDayChart({ sessions }: { sessions: readonly FocusSession[] }) {
  const [useLocalHour, setUseLocalHour] = useState(false);
  useEffect(() => { setUseLocalHour(true); }, []);
  const rhythm = useMemo(
    () => timeOfDayRhythm(sessions, useLocalHour ? iso => new Date(iso).getHours() : serverSafeHour),
    [sessions, useLocalHour]
  );
  const [hoveredHour, setHoveredHour] = useState<number | null>(null);

  const width = 760;
  const height = 185;
  const left = 10;
  const right = 42;
  const top = 14;
  const bottom = 28;
  const plotW = width - left - right;
  const plotH = height - top - bottom;
  const maxMins = Math.max(30, ...rhythm.hours.map(h => h.minutes));
  const slot = plotW / 24;
  const yOf = (m: number) => top + (1 - m / maxMins) * plotH;
  const activeHour = hoveredHour !== null ? rhythm.hours[hoveredHour] : null;

  return <section className="fc-card" aria-label="Time of day focus rhythm chart">
    <div className="fc-card-head">
      <div>
        <div className="fc-eyebrow">Circadian Pattern</div>
        <h2>Time-of-Day Focus Rhythm</h2>
      </div>
      <span className="fc-muted">
        {activeHour
          ? `${activeHour.label}: ${formatDuration(activeHour.minutes)} (${activeHour.count} sessions)`
          : `Peak window: ${rhythm.peakWindowLabel}`}
      </span>
    </div>
    <svg className="fc-chart-svg" viewBox={`0 0 ${width} ${height}`} role="img"
      aria-label="Focus minutes by hour of day">
      {[0, 0.5, 1].map((frac, idx) => {
        const val = Math.round(maxMins * frac);
        const y = yOf(val);
        return <g key={frac}>
          <line x1={left} x2={width - right} y1={y} y2={y}
            stroke={idx === 0 ? "var(--border-strong)" : "var(--chart-grid)"}
            strokeDasharray={idx === 0 ? undefined : "3 4"} />
          <text x={width - right + 6} y={y + 4}>{formatDuration(val)}</text>
        </g>;
      })}
      {rhythm.hours.map((bucket, idx) => {
        const barW = Math.max(6, slot * 0.66);
        const x = left + idx * slot + (slot - barW) / 2;
        const barH = Math.max(bucket.minutes > 0 ? 3 : 0, top + plotH - yOf(bucket.minutes));
        const y = top + plotH - barH;
        const isPeak = rhythm.peakHour === bucket.hour && bucket.minutes > 0;
        const isHover = hoveredHour === idx;
        return <g key={bucket.hour}
          onPointerEnter={() => setHoveredHour(idx)}
          onPointerLeave={() => setHoveredHour(null)}
          style={{ cursor: "pointer" }}>
          <title>{`${bucket.label}: ${formatDuration(bucket.minutes)} (${bucket.count} sessions)`}</title>
          <rect x={left + idx * slot} y={top} width={slot} height={plotH} fill="transparent" />
          <rect x={x} y={y} width={barW} height={barH} rx="1.5"
            fill={isHover ? "var(--signal)" : isPeak ? "var(--positive)" : "var(--chart-5)"}
            opacity={hoveredHour !== null && !isHover ? 0.5 : 1} />
          {idx % 3 === 0 && (
            <text x={left + idx * slot + slot / 2} y={height - 8} textAnchor="middle">
              {bucket.label}
            </text>
          )}
        </g>;
      })}
    </svg>
    <div className="fc-rhythm-blocks">
      {rhythm.blocks.map(block => (
        <div key={block.id} className="fc-rhythm-block">
          <span>{block.label}</span>
          <strong>{formatDuration(block.minutes)}</strong>
          <small>{block.hoursRange} · {block.pct}%</small>
        </div>
      ))}
    </div>
  </section>;
}
