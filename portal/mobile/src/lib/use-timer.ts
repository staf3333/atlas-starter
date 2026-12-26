import { useCallback, useEffect, useRef, useState } from "react";
import { AppState } from "react-native";
import { randomUUID } from "expo-crypto";
import { completeTimerPhase, createInitialTimerSnapshot, hydrateTimerSnapshot, type CompletePhaseResult } from "atlas-focus/timer";
import type { FocusOp, FocusSettings, TimerSnapshot } from "atlas-focus/types";
import { AuthError, isRejection } from "./api";
import { haptic } from "./haptics";
import { saveOps, type FocusState } from "./focus";
import { cancelScheduled, ensurePermission, scheduleEnd } from "./notify";
import { endNotification, notifyAt } from "./notify-core";
import { enqueue, flush } from "./pending";
import { finishEarly, resetPhase, setCategory, startOrPause } from "./timer-engine";
import { timerStore } from "./timer-store";

const makeId = () => `sess-${randomUUID().slice(0, 12)}`;

/**
 * The Focus timer. `settings` is null until the server's Focus data has loaded; the timer waits for it before hydrating, so
 * it can live at the app level (mounted from the start) without ever building a snapshot from the wrong durations.
 */
export function useTimer(settings: FocusSettings | null, onSaved: (state: FocusState) => void, onSignedOut: () => void) {
  const [snap, setSnap] = useState<TimerSnapshot | null>(null);
  const [now, setNow] = useState(Date.now());
  const [banner, setBanner] = useState<string | null>(null);
  const [waiting, setWaiting] = useState(0);
  const [alertsOff, setAlertsOff] = useState(false);
  const snapRef = useRef<TimerSnapshot | null>(null);
  const settingsRef = useRef<FocusSettings | null>(settings);
  const ready = settings !== null;
  const finishedEnd = useRef<number | null>(null);
  // Callbacks go through refs so a parent re-render never re-runs hydration.
  const onSavedRef = useRef(onSaved);
  const onSignedOutRef = useRef(onSignedOut);
  if (settings) settingsRef.current = settings;
  onSavedRef.current = onSaved;
  onSignedOutRef.current = onSignedOut;

  /** Replaces the OS notification so exactly one matches the current target end. */
  const syncNotification = useCallback(async (next: TimerSnapshot) => {
    const previous = await timerStore.notificationId();
    if (previous) await cancelScheduled(previous);
    await timerStore.saveNotificationId(null);
    const at = notifyAt(next.status, next.targetEndAt, Date.now());
    if (at === null) return;
    const id = await scheduleEnd(at, endNotification(next.mode, next.round, settingsRef.current?.rounds_per_cycle ?? 4)).catch(() => null);
    await timerStore.saveNotificationId(id);
  }, []);

  const commit = useCallback(async (next: TimerSnapshot) => {
    snapRef.current = next;
    setSnap(next);
    await timerStore.saveSnapshot(next);
    await syncNotification(next);
  }, [syncNotification]);

  const sync = useCallback(async (extra: FocusOp[] = []) => {
    const queue = enqueue(await timerStore.pending(), ...extra);
    await timerStore.savePending(queue);
    setWaiting(queue.length);
    let signedOut = false;
    const send = async (batch: FocusOp[]) => {
      try { return await saveOps(batch); }
      catch (error) { signedOut ||= error instanceof AuthError; throw error; }
    };
    const outcome = await flush(queue, send, isRejection);
    await timerStore.savePending(outcome.pending);
    setWaiting(outcome.pending.length);
    if (outcome.last) onSavedRef.current(outcome.last);
    if (signedOut) onSignedOutRef.current();
  }, []);

  const finish = useCallback(async (result: CompletePhaseResult) => {
    await commit(result.snapshot);
    const session = result.completedSession;
    if (!session) return setBanner(null);
    setBanner(`Saved ${session.duration_minutes} min of ${session.category}`);
    haptic.success();
    await sync([{ request_id: `req-${randomUUID()}`, action: "upsert_session", session }]);
  }, [commit, sync]);

  /** Loads the stored timer and settles anything that ended while the app was closed. */
  const hydrate = useCallback(async () => {
    const settings = settingsRef.current;
    if (!settings) return;
    const at = Date.now();
    const stored = (await timerStore.snapshot()) ?? createInitialTimerSnapshot(settings);
    const hydrated = hydrateTimerSnapshot(stored, settings, at, { makeId });
    if (hydrated.kind === "recovered") await finish(hydrated.completion);
    else await commit(hydrated.snapshot);
    setNow(Date.now());
    await sync();
  }, [commit, finish, sync]);

  useEffect(() => {
    if (!ready) return;
    void hydrate();
    const subscription = AppState.addEventListener("change", state => { if (state === "active") void hydrate(); });
    return () => subscription.remove();
  }, [hydrate, ready]);

  // Foreground ticking; completion is idempotent per target end so a re-render can't save twice.
  useEffect(() => {
    if (snap?.status !== "running" || snap.targetEndAt === null) return;
    const target = snap.targetEndAt;
    const tick = () => {
      const at = Date.now();
      setNow(at);
      const current = snapRef.current, settings = settingsRef.current;
      if (current && settings && at >= target && finishedEnd.current !== target) {
        finishedEnd.current = target;
        void finish(completeTimerPhase(current, settings, { endedAtMs: target, nowMs: at, makeId }));
      }
    };
    tick();
    const id = setInterval(tick, 250);
    return () => clearInterval(id);
  }, [snap?.status, snap?.targetEndAt, finish]);

  const toggle = useCallback(async () => {
    const current = snapRef.current;
    if (!current) return;
    setBanner(null);
    if (current.status !== "running") setAlertsOff(!(await ensurePermission().catch(() => false)));
    setNow(Date.now());
    haptic.medium();
    await commit(startOrPause(current, Date.now()));
  }, [commit]);

  const reset = useCallback(async () => {
    const current = snapRef.current, settings = settingsRef.current;
    if (current && settings) { setBanner(null); await commit(resetPhase(current, settings)); }
  }, [commit]);

  const complete = useCallback(async () => {
    const current = snapRef.current, settings = settingsRef.current;
    if (current && settings) await finish(finishEarly(current, settings, Date.now(), makeId));
  }, [finish]);

  const choose = useCallback(async (category: string) => {
    const current = snapRef.current;
    if (current) await commit(setCategory(current, category));
  }, [commit]);

  return { snap, now, banner, waiting, alertsOff, toggle, reset, complete, choose };
}
