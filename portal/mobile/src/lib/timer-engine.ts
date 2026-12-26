/** Timer transitions the web app keeps inline in `timer-card.tsx`; the phase logic itself is shared from `atlas-focus/timer`. */
import { completeTimerPhase, durationForMode, type CompletePhaseResult } from "atlas-focus/timer";
import type { FocusMode, FocusSettings, TimerSnapshot } from "atlas-focus/types";

export const remainingMs = (snap: TimerSnapshot, now: number) =>
  snap.status === "running" && snap.targetEndAt !== null ? Math.max(0, snap.targetEndAt - now) : snap.remainingMs;

export function startOrPause(snap: TimerSnapshot, now: number): TimerSnapshot {
  if (snap.status === "running") return { ...snap, status: "paused", remainingMs: remainingMs(snap, now), targetEndAt: null };
  const rem = snap.status === "paused" ? snap.remainingMs : snap.totalDurationMs;
  return { ...snap, status: "running", startedAt: snap.startedAt ?? now, targetEndAt: now + rem, remainingMs: rem };
}

/** Back to the start of the current phase. */
export function resetPhase(snap: TimerSnapshot, settings: FocusSettings): TimerSnapshot {
  const duration = durationForMode(snap.mode, settings);
  return { ...snap, status: "idle", startedAt: null, targetEndAt: null, remainingMs: duration, totalDurationMs: duration };
}

/** Ends the phase now; a focus phase is saved with the time actually spent. */
export function finishEarly(snap: TimerSnapshot, settings: FocusSettings, now: number, makeId: () => string): CompletePhaseResult {
  const current = { ...snap, remainingMs: remainingMs(snap, now) };
  return completeTimerPhase(current, settings, { endedAtMs: now, nowMs: now, manualEarly: true, makeId });
}

export function setCategory(snap: TimerSnapshot, category: string): TimerSnapshot {
  return snap.status === "idle" ? { ...snap, category } : snap;
}

export const modeLabel = (mode: FocusMode) => (mode === "focus" ? "Focus" : mode === "short_break" ? "Short break" : "Long break");

export function formatClock(ms: number): string {
  const total = Math.ceil(ms / 1000);
  return `${String(Math.floor(total / 60)).padStart(2, "0")}:${String(total % 60).padStart(2, "0")}`;
}
