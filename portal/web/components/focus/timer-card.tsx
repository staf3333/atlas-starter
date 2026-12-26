"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { categoryColor, formatClock, isWorkCategory, localDateKey } from "../../lib/focus/analytics";
import {
  CHIME_OPTIONS,
  chimeOptionFor,
  notificationsSupported,
  playCompletionChime,
  playSoftTick,
  requestNotificationPermission,
  resolveChimeSound,
  sendFocusNotification
} from "../../lib/focus/sound";
import {
  applyDailyRollover,
  completeTimerPhase,
  createInitialTimerSnapshot,
  durationForMode,
  hydrateTimerSnapshot,
  parseTimerSnapshot,
  resetTimerCycle,
  shouldShowEndCycle,
  type CompletePhaseResult
} from "../../lib/focus/timer";
import {
  groupFocusLinkedTasks,
  readLinkedTaskId,
  resolveFocusShortcut,
  writeLinkedTaskId,
  type FocusLinkedTask
} from "../../lib/focus/linked-tasks";
import type { FocusMode, FocusPreset, FocusSession, FocusSettings, TimerSnapshot } from "../../lib/focus/types";

type CompletionBanner = {
  message: string;
  nextActionLabel: string | null;
  linkedTaskId: string | null;
  linkedTaskTitle: string | null;
  taskStatus: "open" | "saving" | "done" | "error";
  taskError?: string;
};

const TIMER_STORAGE_KEY = "atlas.focus.timer.v1";
const EMPTY_TASKS: FocusLinkedTask[] = [];

function modeLabel(mode: FocusMode): string {
  if (mode === "focus") return "Focus";
  if (mode === "short_break") return "Short Break";
  return "Long Break";
}

function loadTimerSnapshot(): TimerSnapshot | null {
  if (typeof window === "undefined") return null;
  try {
    return parseTimerSnapshot(window.localStorage.getItem(TIMER_STORAGE_KEY));
  } catch {
    return null;
  }
}

function saveTimerSnapshot(snap: TimerSnapshot): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(TIMER_STORAGE_KEY, JSON.stringify(snap));
  } catch {
    // Ignore private mode / storage quota errors.
  }
}

export function TimerCard({
  settings,
  todayKey,
  active = true,
  lifeTasks = EMPTY_TASKS,
  onCompleteSession,
  onUpdateSettings,
  onLiveFocusChange
}: {
  settings: FocusSettings;
  todayKey?: string;
  active?: boolean;
  lifeTasks?: FocusLinkedTask[];
  onCompleteSession: (session: FocusSession) => void;
  onUpdateSettings: (next: FocusSettings) => void;
  onLiveFocusChange: (elapsedSeconds: number, running: boolean, category: string) => void;
}) {
  const [snap, setSnap] = useState<TimerSnapshot>(() =>
    createInitialTimerSnapshot(settings, todayKey ?? localDateKey())
  );

  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const [mounted, setMounted] = useState(false);
  const [banner, setBanner] = useState<CompletionBanner | null>(null);
  const [tasks, setTasks] = useState<FocusLinkedTask[]>(lifeTasks);
  const [linkedTaskId, setLinkedTaskId] = useState<string | null>(null);
  const [showCustom, setShowCustom] = useState(settings.active_preset === "custom");
  const [prefsOpen, setPrefsOpen] = useState(false);
  const [customFocus, setCustomFocus] = useState(String(settings.focus_minutes));
  const [customShort, setCustomShort] = useState(String(settings.short_break_minutes));
  const [customLong, setCustomLong] = useState(String(settings.long_break_minutes));
  const [notifDenied, setNotifDenied] = useState(false);

  const hydratedRef = useRef(false);
  const completedEndRef = useRef<number | null>(null);
  const snapRef = useRef(snap);
  snapRef.current = snap;
  const lastWholeSecondRef = useRef<number | null>(null);
  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const tasksRef = useRef(tasks);
  tasksRef.current = tasks;
  const linkedTaskIdRef = useRef(linkedTaskId);
  linkedTaskIdRef.current = linkedTaskId;

  useEffect(() => {
    setTasks(lifeTasks);
  }, [lifeTasks]);

  useEffect(() => {
    const saved = readLinkedTaskId();
    if (!saved) return;
    if (tasksRef.current.some(task => task.id === saved && !task.done)) {
      linkedTaskIdRef.current = saved;
      setLinkedTaskId(saved);
    } else if (tasksRef.current.length > 0) {
      writeLinkedTaskId(null);
    }
  }, []);

  const handleSelectLinkedTask = useCallback((nextId: string) => {
    const normalized = nextId.trim() || null;
    linkedTaskIdRef.current = normalized;
    setLinkedTaskId(normalized);
    writeLinkedTaskId(normalized);
  }, []);

  const handleToggleBannerTask = useCallback(async (taskId: string, done: boolean) => {
    setBanner(current => current && current.linkedTaskId === taskId
      ? { ...current, taskStatus: "saving", taskError: undefined }
      : current);
    const requestId = typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
      ? crypto.randomUUID()
      : `focus-task-${Date.now()}`;
    try {
      const response = await fetch("/life/save", {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({
          ops: [{
            request_id: requestId,
            action: "complete_task",
            id: taskId,
            done,
            date: todayKey ?? localDateKey()
          }]
        })
      });
      if (!response.ok) {
        let errorMessage = "Could not update task.";
        try {
          const payload = await response.json() as { error?: string };
          if (payload?.error) errorMessage = payload.error;
        } catch {
          // Keep generic error message when response body is not JSON.
        }
        throw new Error(errorMessage);
      }
      setTasks(current => current.map(task => task.id === taskId ? { ...task, done } : task));
      if (done) {
        if (linkedTaskIdRef.current === taskId) {
          linkedTaskIdRef.current = null;
          setLinkedTaskId(null);
          writeLinkedTaskId(null);
        }
      } else {
        linkedTaskIdRef.current = taskId;
        setLinkedTaskId(taskId);
        writeLinkedTaskId(taskId);
      }
      setBanner(current => current && current.linkedTaskId === taskId
        ? { ...current, taskStatus: done ? "done" : "open", taskError: undefined }
        : current);
    } catch (caught) {
      const message = caught instanceof Error ? caught.message : "Could not update task.";
      setBanner(current => current && current.linkedTaskId === taskId
        ? { ...current, taskStatus: "error", taskError: message }
        : current);
    }
  }, [todayKey]);

  const applyCompletion = useCallback((result: CompletePhaseResult) => {
    const cfg = settingsRef.current;
    if (result.completedSession) {
      const session = result.completedSession;
      onCompleteSession(session);
      const loggedToWork = isWorkCategory(session.category, cfg);
      const trackSuffix = loggedToWork ? " to Work" : "";
      const activeTask = linkedTaskIdRef.current
        ? tasksRef.current.find(task => task.id === linkedTaskIdRef.current && !task.done) ?? null
        : null;
      const taskFields = {
        linkedTaskId: activeTask?.id ?? null,
        linkedTaskTitle: activeTask?.title ?? null,
        taskStatus: "open" as const
      };

      if (result.didDailyReset) {
        setBanner({
          message: `${session.duration_minutes}m ${session.category} logged${trackSuffix} — timer reset for today.`,
          nextActionLabel: null,
          ...taskFields
        });
      } else {
        const isLongBreak = result.completedRounds >= cfg.rounds_per_cycle;
        const nextMode: FocusMode = result.snapshot.mode;
        if (cfg.sound_enabled) playCompletionChime("focus", cfg.chime_sound);
        if (cfg.notifications_enabled) {
          sendFocusNotification(
            `Focus complete — ${session.duration_minutes}m ${session.category}`,
            isLongBreak
              ? `Cycle ${cfg.rounds_per_cycle}/${cfg.rounds_per_cycle} done! Take a ${cfg.long_break_minutes}m long break.`
              : `Round ${result.completedRounds}/${cfg.rounds_per_cycle} logged. Time for a ${cfg.short_break_minutes}m break.`
          );
        }
        setBanner({
          message: result.autoStarted
            ? `${session.duration_minutes}m ${session.category} logged${trackSuffix} (${result.completedRounds}/${cfg.rounds_per_cycle}) — ${modeLabel(nextMode)} started.`
            : `${session.duration_minutes}m ${session.category} logged${trackSuffix} (${result.completedRounds}/${cfg.rounds_per_cycle}).`,
          nextActionLabel: result.autoStarted
            ? null
            : isLongBreak ? `Start ${cfg.long_break_minutes}m Long Break` : `Start ${cfg.short_break_minutes}m Break`,
          ...taskFields
        });
      }
    } else if (result.didDailyReset) {
      setBanner(null);
    } else {
      if (cfg.sound_enabled) playCompletionChime("break", cfg.chime_sound);
      if (cfg.notifications_enabled) {
        sendFocusNotification(
          "Break complete",
          `Ready for round ${result.completedRounds + 1}/${cfg.rounds_per_cycle} on ${result.snapshot.category}.`
        );
      }
      setBanner({
        message: result.autoStarted
          ? `${modeLabel(result.completedMode)} finished — Focus started automatically.`
          : `${modeLabel(result.completedMode)} finished — ready for Focus.`,
        nextActionLabel: result.autoStarted ? null : `Start ${cfg.focus_minutes}m Focus`,
        linkedTaskId: null,
        linkedTaskTitle: null,
        taskStatus: "open"
      });
    }

    saveTimerSnapshot(result.snapshot);
    return result.snapshot;
  }, [onCompleteSession]);

  const completePhase = useCallback((current: TimerSnapshot, endedAtMs: number, manualEarly = false, fromRecovery = false) => {
    const result = completeTimerPhase(current, settingsRef.current, {
      endedAtMs,
      nowMs: Date.now(),
      manualEarly,
      fromRecovery
    });
    return applyCompletion(result);
  }, [applyCompletion]);

  // Hydrate timer snapshot from localStorage once on mount (handles reloads, mobile sleep & daily rollover).
  useEffect(() => {
    setMounted(true);
    if (hydratedRef.current) return;
    hydratedRef.current = true;
    const stored = loadTimerSnapshot();
    const now = Date.now();
    if (!stored) {
      const fresh = createInitialTimerSnapshot(settingsRef.current, localDateKey(new Date(now)));
      snapRef.current = fresh;
      setSnap(fresh);
      setNowMs(now);
      return;
    }
    const hydrated = hydrateTimerSnapshot(stored, settingsRef.current, now);
    if (hydrated.kind === "recovered") {
      completedEndRef.current = stored.targetEndAt;
      const next = applyCompletion(hydrated.completion);
      snapRef.current = next;
      setSnap(next);
      setNowMs(now);
      return;
    }
    if (hydrated.didDailyReset) {
      setBanner(null);
    }
    if (hydrated.shouldPersist) {
      saveTimerSnapshot(hydrated.snapshot);
    }
    snapRef.current = hydrated.snapshot;
    setSnap(hydrated.snapshot);
    setNowMs(now);
  }, [applyCompletion]);

  // Auto-reset idle/paused timers when the local calendar day rolls over while the page stays open.
  useEffect(() => {
    if (!hydratedRef.current) return;
    const now = Date.now();
    const currentDay = localDateKey(new Date(now));
    const current = snapRef.current;
    const rollover = applyDailyRollover(current, settingsRef.current, currentDay, now);
    if (rollover.didReset) {
      setBanner(null);
      saveTimerSnapshot(rollover.snapshot);
      snapRef.current = rollover.snapshot;
      setSnap(rollover.snapshot);
    } else if (rollover.snapshot !== current) {
      saveTimerSnapshot(rollover.snapshot);
      snapRef.current = rollover.snapshot;
      setSnap(rollover.snapshot);
    }
  }, [todayKey]);

  const prevCustomDurationsRef = useRef({
    focus: settings.focus_minutes,
    short: settings.short_break_minutes,
    long: settings.long_break_minutes
  });

  // Sync each custom duration input only when its committed value actually changes,
  // so background polls (new `categories` array references) or mode/status updates
  // never overwrite unsaved custom inputs.
  useEffect(() => {
    const prev = prevCustomDurationsRef.current;
    if (prev.focus !== settings.focus_minutes) {
      prev.focus = settings.focus_minutes;
      setCustomFocus(String(settings.focus_minutes));
    }
    if (prev.short !== settings.short_break_minutes) {
      prev.short = settings.short_break_minutes;
      setCustomShort(String(settings.short_break_minutes));
    }
    if (prev.long !== settings.long_break_minutes) {
      prev.long = settings.long_break_minutes;
      setCustomLong(String(settings.long_break_minutes));
    }
  }, [settings.focus_minutes, settings.short_break_minutes, settings.long_break_minutes]);

  // Keep idle timer duration, preset, and category aligned with committed settings.
  useEffect(() => {
    if (snap.status !== "idle") return;
    const cfg = settingsRef.current;
    const targetDur = durationForMode(snap.mode, cfg);
    setSnap(prev => {
      if (prev.status !== "idle") return prev;
      const validCat = cfg.categories.includes(prev.category) ? prev.category : (cfg.categories[0] ?? prev.category);
      if (prev.totalDurationMs === targetDur && prev.remainingMs === targetDur &&
          prev.preset === cfg.active_preset && prev.category === validCat) {
        return prev;
      }
      const next: TimerSnapshot = {
        ...prev,
        remainingMs: targetDur,
        totalDurationMs: targetDur,
        preset: cfg.active_preset,
        category: validCat
      };
      saveTimerSnapshot(next);
      return next;
    });
  }, [
    settings.focus_minutes,
    settings.short_break_minutes,
    settings.long_break_minutes,
    settings.active_preset,
    settings.categories,
    snap.mode,
    snap.status
  ]);

  // Wall-clock tick loop + visibilitychange resync.
  useEffect(() => {
    if (snap.status !== "running" || snap.targetEndAt === null) {
      lastWholeSecondRef.current = null;
      return;
    }

    const tick = () => {
      const now = Date.now();
      setNowMs(now);
      const remaining = Math.max(0, (snap.targetEndAt ?? now) - now);
      const wholeSec = Math.ceil(remaining / 1000);
      if (lastWholeSecondRef.current !== null && wholeSec !== lastWholeSecondRef.current && wholeSec > 0) {
        if (settingsRef.current.tick_enabled && snap.mode === "focus") playSoftTick();
      }
      lastWholeSecondRef.current = wholeSec;

      if (remaining <= 0) {
        const current = snapRef.current;
        if (current.status === "running" && current.targetEndAt !== null && completedEndRef.current !== current.targetEndAt) {
          completedEndRef.current = current.targetEndAt;
          const nextSnap = completePhase(current, current.targetEndAt, false);
          snapRef.current = nextSnap;
          setSnap(nextSnap);
        }
      }
    };

    tick();
    const id = window.setInterval(tick, 250);
    const onVisible = () => {
      if (document.visibilityState === "visible") tick();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.clearInterval(id);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [snap.status, snap.targetEndAt, snap.mode, completePhase]);

  const remainingMs = snap.status === "running" && snap.targetEndAt !== null
    ? Math.max(0, snap.targetEndAt - nowMs)
    : snap.remainingMs;

  const elapsedMs = Math.max(0, snap.totalDurationMs - remainingMs);
  const remainingSeconds = Math.ceil(remainingMs / 1000);

  // Report live elapsed focus seconds, running state, and category to parent for Daily Goal / Sprint / EV vault.
  const wholeElapsedSeconds = Math.floor(elapsedMs / 1000);
  useEffect(() => {
    if (snap.mode === "focus" && snap.status !== "idle") {
      onLiveFocusChange(wholeElapsedSeconds, snap.status === "running", snap.category);
    } else {
      onLiveFocusChange(0, false, snap.category);
    }
  }, [snap.mode, snap.status, wholeElapsedSeconds, snap.category, onLiveFocusChange]);

  // Live document title while running.
  useEffect(() => {
    if (snap.status === "running") {
      const label = snap.mode === "focus" ? snap.category : modeLabel(snap.mode);
      document.title = `${formatClock(remainingSeconds)} · ${label} — Atlas Focus`;
    } else {
      document.title = "Atlas Focus | Atlas";
    }
    return () => {
      document.title = "Atlas Focus | Atlas";
    };
  }, [snap.status, snap.mode, snap.category, remainingSeconds]);

  const updateSnap = useCallback((updater: (prev: TimerSnapshot) => TimerSnapshot) => {
    setSnap(prev => {
      const updated = updater(prev);
      const next: TimerSnapshot = { ...updated, savedDate: localDateKey() };
      saveTimerSnapshot(next);
      return next;
    });
  }, []);

  const handleEndCycle = useCallback(() => {
    setBanner(null);
    updateSnap(prev => resetTimerCycle(prev, settingsRef.current, localDateKey()));
  }, [updateSnap]);

  const handleStartOrPause = useCallback(() => {
    setBanner(null);
    const now = Date.now();
    const current = snapRef.current;
    if (current.status === "running") {
      const rem = Math.max(0, (current.targetEndAt ?? now) - now);
      updateSnap(prev => ({ ...prev, status: "paused", remainingMs: rem, targetEndAt: null }));
    } else {
      const rem = current.status === "paused" ? current.remainingMs : current.totalDurationMs;
      setNowMs(now);
      updateSnap(prev => ({
        ...prev,
        status: "running",
        startedAt: prev.startedAt ?? now,
        targetEndAt: now + rem,
        remainingMs: rem
      }));
    }
  }, [updateSnap]);

  const handleReset = useCallback(() => {
    setBanner(null);
    const current = snapRef.current;
    const dur = durationForMode(current.mode, settingsRef.current);
    updateSnap(prev => ({
      ...prev,
      status: "idle",
      startedAt: null,
      targetEndAt: null,
      remainingMs: dur,
      totalDurationMs: dur
    }));
  }, [updateSnap]);

  // Power-user keyboard shortcuts: Space to start/pause, R to reset when not typing or on a control.
  useEffect(() => {
    if (!active) return;
    const onKeyDown = (event: KeyboardEvent) => {
      const action = resolveFocusShortcut(event);
      if (action === "toggle") {
        event.preventDefault();
        handleStartOrPause();
      } else if (action === "reset" && snapRef.current.status !== "idle") {
        event.preventDefault();
        handleReset();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [active, handleStartOrPause, handleReset]);

  function handleCompleteNow() {
    const now = Date.now();
    const currentSnapshot: TimerSnapshot = snap.status === "running" && snap.targetEndAt !== null
      ? { ...snap, remainingMs: Math.max(0, snap.targetEndAt - now) }
      : snap;
    const next = completePhase(currentSnapshot, now, true);
    setSnap(next);
  }

  function selectMode(mode: FocusMode) {
    setBanner(null);
    const dur = durationForMode(mode, settings);
    updateSnap(prev => ({
      ...prev,
      mode,
      status: "idle",
      startedAt: null,
      targetEndAt: null,
      remainingMs: dur,
      totalDurationMs: dur
    }));
  }

  function selectPreset(preset: FocusPreset) {
    setBanner(null);
    if (preset === "custom") {
      setShowCustom(true);
      onUpdateSettings({ ...settings, active_preset: "custom" });
      return;
    }
    setShowCustom(false);
    const nextSettings: FocusSettings = preset === "25/5"
      ? { ...settings, active_preset: "25/5", focus_minutes: 25, short_break_minutes: 5 }
      : { ...settings, active_preset: "50/10", focus_minutes: 50, short_break_minutes: 10 };
    onUpdateSettings(nextSettings);
    if (snap.status === "idle") {
      const dur = durationForMode(snap.mode, nextSettings);
      updateSnap(prev => ({ ...prev, preset, remainingMs: dur, totalDurationMs: dur }));
    } else {
      updateSnap(prev => ({ ...prev, preset }));
    }
  }

  function applyCustomMinutes(event: React.FormEvent) {
    event.preventDefault();
    const f = Math.max(1, Math.min(180, Math.round(Number(customFocus) || 25)));
    const sb = Math.max(1, Math.min(60, Math.round(Number(customShort) || 5)));
    const lb = Math.max(1, Math.min(90, Math.round(Number(customLong) || 15)));
    const nextSettings: FocusSettings = {
      ...settings,
      active_preset: "custom",
      focus_minutes: f,
      short_break_minutes: sb,
      long_break_minutes: lb
    };
    onUpdateSettings(nextSettings);
    if (snap.status === "idle") {
      const dur = durationForMode(snap.mode, nextSettings);
      updateSnap(prev => ({ ...prev, preset: "custom", remainingMs: dur, totalDurationMs: dur }));
    }
  }

  async function toggleNotifications() {
    if (settings.notifications_enabled) {
      onUpdateSettings({ ...settings, notifications_enabled: false });
      return;
    }
    const perm = await requestNotificationPermission();
    if (perm === "granted") {
      setNotifDenied(false);
      onUpdateSettings({ ...settings, notifications_enabled: true });
    } else {
      setNotifDenied(true);
    }
  }

  const progress = snap.totalDurationMs > 0
    ? Math.max(0, Math.min(1, remainingMs / snap.totalDurationMs))
    : 1;
  const radius = 113;
  const circumference = 2 * Math.PI * radius;
  const strokeDashoffset = circumference * (1 - progress);
  const isWorkTrack = isWorkCategory(snap.category, settings);
  const ringColor = snap.mode === "focus"
    ? isWorkTrack ? "var(--chart-2)" : "var(--signal)"
    : snap.mode === "short_break" ? "var(--positive)" : "var(--chart-5)";

  const dialTicks = useMemo(() => Array.from({ length: 60 }, (_, i) => {
    const angle = (i / 60) * Math.PI * 2 - Math.PI / 2;
    const major = i % 5 === 0;
    const r1 = major ? 121 : 125;
    const r2 = 131;
    return {
      key: i,
      major,
      x1: 140 + Math.cos(angle) * r1,
      y1: 140 + Math.sin(angle) * r1,
      x2: 140 + Math.cos(angle) * r2,
      y2: 140 + Math.sin(angle) * r2
    };
  }), []);

  const canCompleteNow = snap.mode !== "focus" || elapsedMs >= 60_000;
  const displayRounds = Math.min(snap.round, settings.rounds_per_cycle);
  const showEndCycle = shouldShowEndCycle(snap, settings.rounds_per_cycle);
  const statusWord = snap.status === "running" ? "ACTIVE" : snap.status === "paused" ? "PAUSED" : "READY";
  const taskGroups = useMemo(() => groupFocusLinkedTasks(tasks), [tasks]);
  const selectedTask = linkedTaskId ? tasks.find(task => task.id === linkedTaskId && !task.done) ?? null : null;

  return <section className="fc-card fc-timer-card" aria-label="Focus timer">
    <div className="fc-timer-top">
      <div className="fc-pill-group" role="tablist" aria-label="Timer mode">
        {(["focus", "short_break", "long_break"] as const).map(mode => (
          <button key={mode} type="button" role="tab" aria-selected={snap.mode === mode}
            className={snap.mode === mode ? "active" : undefined} onClick={() => selectMode(mode)}>
            {modeLabel(mode)}
          </button>
        ))}
      </div>
      <div className="fc-pill-group" role="group" aria-label="Timer preset">
        {(["25/5", "50/10", "custom"] as const).map(preset => (
          <button key={preset} type="button" aria-pressed={settings.active_preset === preset}
            className={settings.active_preset === preset ? "active" : undefined} onClick={() => selectPreset(preset)}>
            {preset === "custom" ? "Custom" : preset}
          </button>
        ))}
      </div>
    </div>

    {showCustom && (
      <form className="fc-custom-bar" onSubmit={applyCustomMinutes}>
        <label>Focus
          <input type="number" min={1} max={180} value={customFocus} onChange={e => setCustomFocus(e.target.value)} />m
        </label>
        <label>Short
          <input type="number" min={1} max={60} value={customShort} onChange={e => setCustomShort(e.target.value)} />m
        </label>
        <label>Long
          <input type="number" min={1} max={90} value={customLong} onChange={e => setCustomLong(e.target.value)} />m
        </label>
        <button type="submit" className="fc-header-btn">Apply</button>
      </form>
    )}

    <div className="fc-ring-wrap">
      <svg className="fc-ring-svg" viewBox="0 0 280 280" role="img"
        aria-label={`${modeLabel(snap.mode)} timer: ${formatClock(remainingSeconds)} remaining`}>
        <circle cx="140" cy="140" r="134" fill="var(--surface-input)" stroke="var(--border)" strokeWidth="1" />
        <circle cx="140" cy="140" r="103" fill="var(--surface)" stroke="var(--border)" strokeWidth="1" />
        <g aria-hidden="true">
          {dialTicks.map(t => (
            <line key={t.key} x1={t.x1.toFixed(2)} y1={t.y1.toFixed(2)} x2={t.x2.toFixed(2)} y2={t.y2.toFixed(2)}
              stroke={t.major ? "var(--tick-major)" : "var(--tick-minor)"} strokeWidth={t.major ? 1.6 : 1} />
          ))}
        </g>
        <circle cx="140" cy="140" r={radius} fill="none" stroke="var(--dial-track)" strokeWidth="6.5" />
        <circle cx="140" cy="140" r={radius} fill="none" stroke={ringColor} strokeWidth="6.5"
          strokeLinecap="butt" strokeDasharray={circumference} strokeDashoffset={strokeDashoffset}
          transform="rotate(-90 140 140)"
          style={{ transition: snap.status === "running" ? "stroke-dashoffset 0.25s linear" : "stroke-dashoffset 0.25s ease" }} />
      </svg>
      <div className="fc-ring-center">
        <span className="fc-ring-mode">
          <span className={`fc-phase-led${snap.status === "running" && snap.mode === "focus" ? " is-running" : snap.mode !== "focus" ? " is-break" : ""}`} aria-hidden="true" />
          <span>{modeLabel(snap.mode)} · {statusWord}</span>
        </span>
        <div className="fc-ring-clock">{formatClock(remainingSeconds)}</div>
        <div className="fc-ring-cat">
          <span className="fc-cat-dot" style={{ background: categoryColor(snap.category, settings.categories) }} />
          <span>{snap.mode === "focus" ? `${snap.category} · ${isWorkTrack ? "Work" : "Prep"}` : `${settings.focus_minutes}m next`}</span>
        </div>
      </div>
    </div>

    <div className="fc-rounds-row" aria-label={`Cycle round ${displayRounds} of ${settings.rounds_per_cycle}`}>
      <div className="fc-round-dots">
        {Array.from({ length: settings.rounds_per_cycle }, (_, idx) => {
          const done = idx < displayRounds;
          const current = idx === displayRounds && snap.mode === "focus";
          return <span key={idx} className={`fc-round-dot${done ? " done" : ""}${current ? " current" : ""}`} />;
        })}
      </div>
      <span>{displayRounds} / {settings.rounds_per_cycle} rounds</span>
    </div>

    <div className="fc-controls">
      <button type="button" className={`fc-start-btn${snap.status === "running" ? " pause" : ""}`}
        title={snap.status === "running" ? "Pause timer (Space)" : "Start timer (Space)"}
        onClick={handleStartOrPause}>
        <span>{snap.status === "running" ? "Pause" : snap.status === "paused" ? "Resume" : `Start ${modeLabel(snap.mode)}`}</span>
        <kbd className="fc-start-keycap" aria-hidden="true">Space</kbd>
      </button>
      {snap.status !== "idle" && (
        <button type="button" className="fc-ctrl-btn" onClick={handleReset}>Reset</button>
      )}
      {(snap.status !== "idle" || snap.mode !== "focus") && (
        <button type="button" className="fc-ctrl-btn" disabled={!canCompleteNow}
          title={canCompleteNow ? undefined : "Focus for at least 1 minute before completing early"}
          onClick={handleCompleteNow}>
          {snap.mode === "focus" ? "Complete Now" : "Skip Break"}
        </button>
      )}
      {showEndCycle && (
        <button
          type="button"
          className="fc-ctrl-btn fc-end-cycle-btn"
          title={`End this cycle and return to Focus 0 / ${settings.rounds_per_cycle} (logged sessions stay saved)`}
          onClick={handleEndCycle}>
          End cycle
        </button>
      )}
    </div>

    {banner && (
      <div className="fc-banner" role="status">
        <div className="fc-banner-main">
          <span>{banner.message}</span>
          {banner.linkedTaskId && banner.linkedTaskTitle && (
            <div className="fc-banner-task">
              {banner.taskStatus === "done" ? (
                <>
                  <span className="fc-banner-task-done">✓ Done: {banner.linkedTaskTitle}</span>
                  <button
                    type="button"
                    className="fc-banner-undo"
                    onClick={() => void handleToggleBannerTask(banner.linkedTaskId!, false)}
                  >
                    Undo
                  </button>
                </>
              ) : (
                <>
                  <span className="fc-banner-task-name">{banner.linkedTaskTitle}</span>
                  <button
                    type="button"
                    className="fc-banner-task-btn"
                    disabled={banner.taskStatus === "saving"}
                    onClick={() => void handleToggleBannerTask(banner.linkedTaskId!, true)}
                  >
                    {banner.taskStatus === "saving" ? "Marking done…" : "Mark task done"}
                  </button>
                </>
              )}
              {banner.taskStatus === "error" && banner.taskError && (
                <span className="fc-banner-task-error" role="alert">{banner.taskError}</span>
              )}
            </div>
          )}
        </div>
        {banner.nextActionLabel && (
          <button type="button" className="primary" onClick={handleStartOrPause}>{banner.nextActionLabel}</button>
        )}
      </div>
    )}

    {tasks.length > 0 && (
      <div className="fc-task-link-row">
        <label className="fc-task-link-label" htmlFor="fc-linked-task">Task</label>
        <select
          id="fc-linked-task"
          className="fc-task-select"
          aria-label="Linked Life task"
          value={selectedTask?.id ?? ""}
          onChange={e => handleSelectLinkedTask(e.target.value)}
        >
          <option value="">No linked task</option>
          {taskGroups.map(group => (
            <optgroup key={group.label} label={group.label}>
              {group.tasks.map(task => (
                <option key={task.id} value={task.id}>
                  {task.title}{task.isTop3 ? ` · ${task.branchName}` : ""}
                </option>
              ))}
            </optgroup>
          ))}
        </select>
        {selectedTask && (
          <button
            type="button"
            className="fc-task-clear"
            aria-label="Clear linked task"
            title="Clear linked task"
            onClick={() => handleSelectLinkedTask("")}
          >
            ×
          </button>
        )}
      </div>
    )}

    <div className="fc-section-block">
      <div className="fc-cat-header">
        <span className="fc-eyebrow">Category</span>
        <span className={`fc-track-hint${isWorkTrack ? " work" : ""}`}>
          {isWorkTrack
            ? "Work target · excludes Career EV & Sprint"
            : "Prep target · counts toward Sprint & Career EV"}
        </span>
      </div>
      <div className="fc-chips" role="group" aria-label="Focus category">
        {settings.categories.map(cat => {
          const active = snap.category === cat;
          return <button key={cat} type="button" aria-pressed={active}
            className={`fc-chip${active ? " active" : ""}`}
            onClick={() => updateSnap(prev => ({ ...prev, category: cat }))}>
            <span className="fc-cat-dot" style={{ background: categoryColor(cat, settings.categories) }} />
            <span>{cat}</span>
          </button>;
        })}
      </div>
    </div>

    <div className="fc-section-block">
      <label className="sr-only" htmlFor="fc-session-note">Session note</label>
      <input id="fc-session-note" className="fc-note-input" type="text" maxLength={200}
        placeholder="Optional 1-line note — what are you working on?"
        value={snap.note}
        onChange={e => updateSnap(prev => ({ ...prev, note: e.target.value.replace(/[\x00-\x1f\x7f]+/g, " ").slice(0, 200) }))} />
    </div>

    <div className="fc-timer-footer">
      <div className="fc-timer-footer-row">
        <span className="fc-shortcut-hint" aria-label="Keyboard shortcuts: Space to start or pause, R to reset">
          <kbd>Space</kbd> Start/Pause <span aria-hidden="true">·</span> <kbd>R</kbd> Reset
        </span>
        <button type="button" className={`fc-timer-prefs-trigger${prefsOpen ? " open" : ""}`}
          aria-expanded={prefsOpen} aria-controls="fc-timer-prefs-panel"
          onClick={() => setPrefsOpen(open => !open)}>
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d="M4 7h10 M18 7h2 M4 17h2 M10 17h10" />
            <circle cx="16" cy="7" r="2" />
            <circle cx="8" cy="17" r="2" />
          </svg>
          <span>Timer options{settings.auto_start_next ? " · Auto-start" : ""}</span>
        </button>
      </div>
      <div id="fc-timer-prefs-panel" className="fc-timer-prefs-panel" hidden={!prefsOpen}>
        <label className="fc-pref-toggle">
          <input type="checkbox" checked={settings.sound_enabled}
            onChange={e => onUpdateSettings({ ...settings, sound_enabled: e.target.checked })} />
          <span>Completion chime</span>
        </label>
        <label className="fc-pref-toggle">
          <input type="checkbox" checked={settings.tick_enabled}
            onChange={e => onUpdateSettings({ ...settings, tick_enabled: e.target.checked })} />
          <span>Tick sound</span>
        </label>
        <label className="fc-pref-toggle">
          <input type="checkbox" checked={settings.auto_start_next}
            onChange={e => onUpdateSettings({ ...settings, auto_start_next: e.target.checked })} />
          <span>Auto-start next phase</span>
        </label>
        {mounted && notificationsSupported() && (
          <label className="fc-pref-toggle">
            <input type="checkbox" checked={settings.notifications_enabled}
              onChange={() => void toggleNotifications()} />
            <span>Browser alerts</span>
          </label>
        )}
        <div className="fc-pref-chime-row">
          <label className="fc-pref-chime-label" htmlFor="fc-timer-chime-select">Chime sound</label>
          <div className="fc-pref-chime-controls">
            <select
              id="fc-timer-chime-select"
              className="fc-pref-chime-select"
              aria-label="Completion chime sound"
              value={settings.chime_sound}
              onChange={e => {
                const next = resolveChimeSound(e.target.value);
                onUpdateSettings({ ...settings, chime_sound: next });
                if (settings.sound_enabled) playCompletionChime("focus", next);
              }}
            >
              {CHIME_OPTIONS.map(option => (
                <option key={option.id} value={option.id}>
                  {option.label} — {option.description}
                </option>
              ))}
            </select>
            <button
              type="button"
              className="fc-pref-preview-btn"
              aria-label={`Test ${chimeOptionFor(settings.chime_sound).label} chime`}
              onClick={() => playCompletionChime("focus", settings.chime_sound)}
            >
              <svg viewBox="0 0 16 16" aria-hidden="true">
                <path d="M5 3.2 12.5 8 5 12.8V3.2Z" />
              </svg>
              <span>Test</span>
            </button>
          </div>
        </div>
        {notifDenied && <span className="fc-muted">Browser notifications blocked</span>}
      </div>
    </div>
  </section>;
}
