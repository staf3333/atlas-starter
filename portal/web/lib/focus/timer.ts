import { localDateKey } from "./analytics";
import type { FocusMode, FocusPreset, FocusSession, FocusSettings, TimerSnapshot } from "./types";

const DATE_KEY_RE = /^\d{4}-\d{2}-\d{2}$/;

export type DateKeyFn = (date: Date) => string;

export function durationForMode(
  mode: FocusMode,
  settings: Pick<FocusSettings, "focus_minutes" | "short_break_minutes" | "long_break_minutes">
): number {
  if (mode === "focus") return settings.focus_minutes * 60_000;
  if (mode === "short_break") return settings.short_break_minutes * 60_000;
  return settings.long_break_minutes * 60_000;
}

export function sanitizeTimerNote(value: string): string {
  return value.replace(/[\x00-\x1f\x7f]+/g, " ").trim().slice(0, 200);
}

export function isValidDateKey(value: unknown): value is string {
  return typeof value === "string" && DATE_KEY_RE.test(value);
}

export function makeSessionId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return `sess-${crypto.randomUUID().slice(0, 12)}`;
  }
  return `sess-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

export function parseTimerSnapshot(raw: string | null): TimerSnapshot | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<TimerSnapshot>;
    if (!parsed || typeof parsed !== "object") return null;
    if (!["focus", "short_break", "long_break"].includes(String(parsed.mode))) return null;
    if (!["idle", "running", "paused"].includes(String(parsed.status))) return null;
    if (
      typeof parsed.remainingMs !== "number" ||
      !Number.isFinite(parsed.remainingMs) ||
      typeof parsed.totalDurationMs !== "number" ||
      !Number.isFinite(parsed.totalDurationMs)
    ) {
      return null;
    }
    const savedDate = isValidDateKey(parsed.savedDate) ? parsed.savedDate : undefined;
    return {
      mode: parsed.mode as FocusMode,
      status: parsed.status as TimerSnapshot["status"],
      startedAt: typeof parsed.startedAt === "number" && Number.isFinite(parsed.startedAt) ? parsed.startedAt : null,
      targetEndAt: typeof parsed.targetEndAt === "number" && Number.isFinite(parsed.targetEndAt) ? parsed.targetEndAt : null,
      remainingMs: Math.max(0, parsed.remainingMs),
      totalDurationMs: Math.max(60_000, parsed.totalDurationMs),
      round: typeof parsed.round === "number" && Number.isFinite(parsed.round) && parsed.round >= 0
        ? Math.floor(parsed.round)
        : 0,
      category: typeof parsed.category === "string" ? parsed.category : "Coding",
      preset: (["25/5", "50/10", "custom"].includes(String(parsed.preset)) ? parsed.preset : "25/5") as FocusPreset,
      note: typeof parsed.note === "string" ? parsed.note.slice(0, 200) : "",
      ...(savedDate ? { savedDate } : {})
    };
  } catch {
    return null;
  }
}

export function createInitialTimerSnapshot(
  settings: FocusSettings,
  todayKey = localDateKey()
): TimerSnapshot {
  const focusMs = durationForMode("focus", settings);
  return {
    mode: "focus",
    status: "idle",
    startedAt: null,
    targetEndAt: null,
    remainingMs: focusMs,
    totalDurationMs: focusMs,
    round: 0,
    category: settings.categories[0] ?? "Coding",
    preset: settings.active_preset,
    note: "",
    savedDate: todayKey
  };
}

export function resetTimerCycle(
  snap: Pick<TimerSnapshot, "preset" | "category">,
  settings: FocusSettings,
  todayKey = localDateKey()
): TimerSnapshot {
  const focusMs = durationForMode("focus", settings);
  return {
    mode: "focus",
    status: "idle",
    startedAt: null,
    targetEndAt: null,
    remainingMs: focusMs,
    totalDurationMs: focusMs,
    round: 0,
    category: snap.category || settings.categories[0] || "Coding",
    preset: snap.preset,
    note: "",
    savedDate: todayKey
  };
}

export function shouldShowEndCycle(
  snap: Pick<TimerSnapshot, "mode" | "round">,
  roundsPerCycle: number
): boolean {
  const displayRounds = Math.min(snap.round, roundsPerCycle);
  return displayRounds > 0 || snap.mode !== "focus";
}

export function effectiveSnapshotDate(
  snap: Pick<TimerSnapshot, "savedDate" | "startedAt">,
  dateKeyFn: DateKeyFn = localDateKey
): string | undefined {
  if (isValidDateKey(snap.savedDate)) return snap.savedDate;
  if (snap.startedAt !== null && Number.isFinite(snap.startedAt)) {
    return dateKeyFn(new Date(snap.startedAt));
  }
  return undefined;
}

export type DailyRolloverResult = {
  snapshot: TimerSnapshot;
  didReset: boolean;
};

export function applyDailyRollover(
  snap: TimerSnapshot,
  settings: FocusSettings,
  todayKey: string,
  nowMs: number,
  dateKeyFn: DateKeyFn = localDateKey
): DailyRolloverResult {
  // Never interrupt an actively running timer across midnight.
  if (snap.status === "running" && snap.targetEndAt !== null && nowMs < snap.targetEndAt) {
    return { snapshot: snap, didReset: false };
  }

  // Overdue running timers are handled by completion recovery first.
  if (snap.status === "running" && snap.targetEndAt !== null && nowMs >= snap.targetEndAt) {
    return { snapshot: snap, didReset: false };
  }

  const normalized: TimerSnapshot = snap.status === "running"
    ? { ...snap, status: "idle", targetEndAt: null }
    : snap;

  const snapDate = effectiveSnapshotDate(normalized, dateKeyFn);
  if (snapDate && snapDate < todayKey) {
    return {
      snapshot: resetTimerCycle(normalized, settings, todayKey),
      didReset: true
    };
  }

  if (!isValidDateKey(normalized.savedDate)) {
    return {
      snapshot: { ...normalized, savedDate: todayKey },
      didReset: false
    };
  }

  return { snapshot: normalized, didReset: false };
}

export type CompletePhaseOptions = {
  endedAtMs: number;
  nowMs: number;
  manualEarly?: boolean;
  fromRecovery?: boolean;
  dateKeyFn?: DateKeyFn;
  makeId?: () => string;
};

export type CompletePhaseResult = {
  snapshot: TimerSnapshot;
  completedSession: FocusSession | null;
  completedMode: FocusMode;
  completedRounds: number;
  autoStarted: boolean;
  didDailyReset: boolean;
};

export function completeTimerPhase(
  current: TimerSnapshot,
  settings: FocusSettings,
  options: CompletePhaseOptions
): CompletePhaseResult {
  const {
    endedAtMs,
    nowMs,
    manualEarly = false,
    fromRecovery = false,
    dateKeyFn = localDateKey,
    makeId = makeSessionId
  } = options;

  const todayKey = dateKeyFn(new Date(nowMs));
  const endedDateKey = dateKeyFn(new Date(endedAtMs));
  const storedDateKey = effectiveSnapshotDate(current, dateKeyFn);
  const isFocus = current.mode === "focus";
  const finishedBeforeToday = endedDateKey < todayKey;
  const sleptPastEnd = fromRecovery || nowMs - endedAtMs > 60_000;
  const isBreakFromYesterday =
    !isFocus &&
    (finishedBeforeToday || (sleptPastEnd && storedDateKey !== undefined && storedDateKey < todayKey));
  const shouldDailyReset = isFocus ? finishedBeforeToday : isBreakFromYesterday;
  const autoStart = settings.auto_start_next && !manualEarly && !fromRecovery && !shouldDailyReset;

  if (isFocus) {
    const elapsedMs = manualEarly
      ? Math.max(60_000, current.totalDurationMs - current.remainingMs)
      : current.totalDurationMs;
    const durationMinutes = Math.max(1, Math.min(480, Math.round(elapsedMs / 60_000)));
    const startedAtMs = current.startedAt ?? Math.max(0, endedAtMs - durationMinutes * 60_000);
    const safeStart = Math.min(startedAtMs, endedAtMs);
    const startDate = new Date(safeStart);
    const endDate = new Date(Math.max(endedAtMs, safeStart));

    const session: FocusSession = {
      id: makeId(),
      date: dateKeyFn(startDate),
      started_at: startDate.toISOString(),
      ended_at: endDate.toISOString(),
      duration_minutes: durationMinutes,
      category: current.category || settings.categories[0] || "Coding",
      preset: current.preset === "custom" ? `${settings.focus_minutes}/${settings.short_break_minutes}` : current.preset,
      note: sanitizeTimerNote(current.note),
      source: "timer"
    };

    const completedRounds = current.round + 1;
    if (shouldDailyReset) {
      return {
        snapshot: resetTimerCycle(current, settings, todayKey),
        completedSession: session,
        completedMode: "focus",
        completedRounds,
        autoStarted: false,
        didDailyReset: true
      };
    }

    const isLongBreak = completedRounds >= settings.rounds_per_cycle;
    const nextMode: FocusMode = isLongBreak ? "long_break" : "short_break";
    const nextDur = durationForMode(nextMode, settings);

    return {
      snapshot: {
        ...current,
        mode: nextMode,
        status: autoStart ? "running" : "idle",
        startedAt: autoStart ? nowMs : null,
        targetEndAt: autoStart ? nowMs + nextDur : null,
        remainingMs: nextDur,
        totalDurationMs: nextDur,
        round: isLongBreak ? settings.rounds_per_cycle : completedRounds,
        note: "",
        savedDate: todayKey
      },
      completedSession: session,
      completedMode: "focus",
      completedRounds,
      autoStarted: autoStart,
      didDailyReset: false
    };
  }

  if (shouldDailyReset) {
    return {
      snapshot: resetTimerCycle(current, settings, todayKey),
      completedSession: null,
      completedMode: current.mode,
      completedRounds: 0,
      autoStarted: false,
      didDailyReset: true
    };
  }

  const nextRound = current.mode === "long_break" || current.round >= settings.rounds_per_cycle ? 0 : current.round;
  const nextDur = durationForMode("focus", settings);

  return {
    snapshot: {
      ...current,
      mode: "focus",
      status: autoStart ? "running" : "idle",
      startedAt: autoStart ? nowMs : null,
      targetEndAt: autoStart ? nowMs + nextDur : null,
      remainingMs: nextDur,
      totalDurationMs: nextDur,
      round: nextRound,
      savedDate: todayKey
    },
    completedSession: null,
    completedMode: current.mode,
    completedRounds: nextRound,
    autoStarted: autoStart,
    didDailyReset: false
  };
}

export type HydrateTimerResult =
  | {
      kind: "active";
      snapshot: TimerSnapshot;
      didDailyReset: boolean;
      shouldPersist: boolean;
    }
  | {
      kind: "recovered";
      completion: CompletePhaseResult;
    };

export function hydrateTimerSnapshot(
  stored: TimerSnapshot,
  settings: FocusSettings,
  nowMs: number,
  options: { dateKeyFn?: DateKeyFn; makeId?: () => string } = {}
): HydrateTimerResult {
  const dateKeyFn = options.dateKeyFn ?? localDateKey;
  const todayKey = dateKeyFn(new Date(nowMs));

  if (stored.status === "running" && stored.targetEndAt !== null) {
    if (nowMs >= stored.targetEndAt) {
      const completion = completeTimerPhase(stored, settings, {
        endedAtMs: stored.targetEndAt,
        nowMs,
        manualEarly: false,
        fromRecovery: true,
        dateKeyFn,
        makeId: options.makeId
      });
      return { kind: "recovered", completion };
    }
    return {
      kind: "active",
      snapshot: { ...stored, remainingMs: stored.targetEndAt - nowMs },
      didDailyReset: false,
      shouldPersist: false
    };
  }

  const rollover = applyDailyRollover(stored, settings, todayKey, nowMs, dateKeyFn);
  return {
    kind: "active",
    snapshot: rollover.snapshot,
    didDailyReset: rollover.didReset,
    shouldPersist: rollover.didReset || rollover.snapshot !== stored
  };
}
