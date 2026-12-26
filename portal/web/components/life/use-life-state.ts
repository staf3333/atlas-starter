"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { applyLifeOps, parseLifeData, validateLifeOp } from "../../lib/life/decoder";
import { isStaleLifeSnapshot, selectDispatchableOps } from "../../lib/life/sync";
import type { LifeAction, LifeData, LifeFocusSummary, LifeOp, LifeStateResponse } from "../../lib/life/types";

const PENDING_STORAGE_KEY = "atlas.life.pendingOps.v1";

export type SyncStatus = "synced" | "syncing" | "queued" | "offline" | "error";

export function newId(prefix: string): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return `${prefix}-${crypto.randomUUID()}`;
  }
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

function loadPendingOps(): LifeOp[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(PENDING_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const valid: LifeOp[] = [];
    for (const item of parsed) {
      try {
        valid.push(validateLifeOp(item));
      } catch {
        // Drop corrupted local entry safely.
      }
    }
    return valid;
  } catch {
    return [];
  }
}

/**
 * Home and /life can be open in two tabs over one queue, so keep whatever another tab stored
 * and only remove operations this tab knows are settled.
 */
function savePendingOps(ops: LifeOp[], settled: ReadonlySet<string>): void {
  if (typeof window === "undefined") return;
  try {
    const mine = new Set(ops.map(op => op.request_id));
    const others = loadPendingOps().filter(op => !mine.has(op.request_id) && !settled.has(op.request_id));
    const merged = [...others, ...ops];
    if (merged.length === 0) window.localStorage.removeItem(PENDING_STORAGE_KEY);
    else window.localStorage.setItem(PENDING_STORAGE_KEY, JSON.stringify(merged));
  } catch {
    // Ignore storage quota / private mode failures.
  }
}

export function useLifeState(initial: LifeStateResponse, local: boolean) {
  const [serverData, setServerData] = useState<LifeData>(initial.data);
  const [focus, setFocus] = useState<LifeFocusSummary | null>(initial.focus ?? null);
  const [pendingOps, setPendingOps] = useState<LifeOp[]>([]);
  const [syncStatus, setSyncStatus] = useState<SyncStatus>("synced");
  const [syncError, setSyncError] = useState<string | null>(null);
  const hydratedRef = useRef(false);
  const flushingRef = useRef(false);
  const retryAfterFlushRef = useRef(false);
  const submittedIdsRef = useRef<Set<string>>(new Set());
  const settledIdsRef = useRef<Set<string>>(new Set());
  const pollTimerRef = useRef<number | null>(null);
  const dispatchTimerRef = useRef<number | null>(null);
  const pendingRef = useRef<LifeOp[]>([]);
  const initialReceiptsRef = useRef<Set<string>>(new Set(initial.data.receipts));
  const refreshSeqRef = useRef(0);
  const confirmedReceiptsRef = useRef<string[]>([]);
  const lastConfirmedUpdatedAtRef = useRef<string | null>(initial.persisted ? initial.data.updated_at : null);
  const flushPendingRef = useRef<(forceAll?: boolean) => Promise<void>>(async () => {});

  const ensureHydrated = useCallback((): LifeOp[] => {
    if (hydratedRef.current) return pendingRef.current;
    hydratedRef.current = true;
    const stored = loadPendingOps();
    const filtered = stored.filter(op => !initialReceiptsRef.current.has(op.request_id));
    if (filtered.length !== stored.length) {
      for (const op of stored) if (initialReceiptsRef.current.has(op.request_id)) settledIdsRef.current.add(op.request_id);
      savePendingOps(filtered, settledIdsRef.current);
    }
    pendingRef.current = filtered;
    if (filtered.length > 0) setPendingOps(filtered);
    return filtered;
  }, []);

  const reconcile = useCallback((nextServer: LifeData) => {
    if (isStaleLifeSnapshot(nextServer, confirmedReceiptsRef.current, lastConfirmedUpdatedAtRef.current)) {
      return;
    }
    setServerData(nextServer);
    const receipts = new Set(nextServer.receipts);
    const failures = new Map(nextServer.failures.map(f => [f.request_id, f.error]));
    const remaining: LifeOp[] = [];
    const newlyConfirmed: string[] = [];
    let failedMessage: string | null = null;
    for (const op of pendingRef.current) {
      if (receipts.has(op.request_id)) {
        submittedIdsRef.current.delete(op.request_id);
        settledIdsRef.current.add(op.request_id);
        newlyConfirmed.push(op.request_id);
        continue;
      }
      if (failures.has(op.request_id)) {
        submittedIdsRef.current.delete(op.request_id);
        settledIdsRef.current.add(op.request_id);
        failedMessage = failures.get(op.request_id) ?? "Life change was rejected.";
        continue;
      }
      remaining.push(op);
    }
    if (newlyConfirmed.length > 0) {
      confirmedReceiptsRef.current = [...confirmedReceiptsRef.current, ...newlyConfirmed].slice(-50);
      lastConfirmedUpdatedAtRef.current = nextServer.updated_at;
    } else if (nextServer.updated_at) {
      const nextMs = Date.parse(nextServer.updated_at);
      const prevMs = lastConfirmedUpdatedAtRef.current ? Date.parse(lastConfirmedUpdatedAtRef.current) : NaN;
      if (Number.isFinite(nextMs) && (!Number.isFinite(prevMs) || nextMs > prevMs)) {
        lastConfirmedUpdatedAtRef.current = nextServer.updated_at;
      }
    }
    pendingRef.current = remaining;
    setPendingOps(remaining);
    savePendingOps(remaining, settledIdsRef.current);
    if (failedMessage) {
      setSyncError(failedMessage);
      setSyncStatus("error");
    } else if (remaining.length === 0) {
      setSyncError(null);
      setSyncStatus("synced");
    }
    if (
      remaining.length > 0 &&
      !flushingRef.current &&
      selectDispatchableOps(remaining, submittedIdsRef.current).length > 0
    ) {
      void flushPendingRef.current(false);
    }
  }, []);

  const refreshData = useCallback(async (): Promise<LifeData | null> => {
    const seq = ++refreshSeqRef.current;
    try {
      const response = await fetch("/life/data", { cache: "no-store" });
      if (!response.ok) return null;
      const body = (await response.json()) as { data?: unknown; focus?: LifeFocusSummary | null };
      if (!body?.data) return null;
      if (seq !== refreshSeqRef.current) return null;
      const parsed = parseLifeData(body.data);
      if ("focus" in body) setFocus(body.focus ?? null);
      reconcile(parsed);
      return parsed;
    } catch {
      return null;
    }
  }, [reconcile]);

  const stopPolling = useCallback(() => {
    if (pollTimerRef.current !== null) {
      window.clearTimeout(pollTimerRef.current);
      pollTimerRef.current = null;
    }
  }, []);

  const startPolling = useCallback((attempt = 0) => {
    stopPolling();
    if (pendingRef.current.length === 0) return;
    if (attempt > 45) {
      // Clear submitted markers so Retry re-dispatches every unconfirmed op.
      submittedIdsRef.current.clear();
      setSyncStatus("error");
      setSyncError("Sync is taking longer than expected. Changes stay saved locally — tap Retry to re-send.");
      return;
    }
    const delay = attempt < 8 ? 3000 : 6000;
    pollTimerRef.current = window.setTimeout(async () => {
      if (document.visibilityState === "hidden") {
        startPolling(attempt);
        return;
      }
      const next = await refreshData();
      if (next && pendingRef.current.length === 0) {
        stopPolling();
        return;
      }
      if (pendingRef.current.length > 0) startPolling(attempt + 1);
    }, delay);
  }, [refreshData, stopPolling]);

  const flushPending = useCallback(async (forceAll = false) => {
    if (flushingRef.current) {
      if (forceAll) retryAfterFlushRef.current = true;
      return;
    }
    if (forceAll) submittedIdsRef.current.clear();
    const queue = ensureHydrated();
    const dispatchable = selectDispatchableOps(queue, submittedIdsRef.current);
    if (dispatchable.length === 0) return;
    if (typeof navigator !== "undefined" && navigator.onLine === false) {
      setSyncStatus("offline");
      setSyncError("Offline — changes are saved locally and will sync when back online.");
      return;
    }

    flushingRef.current = true;
    setSyncStatus("syncing");
    setSyncError(null);

    const batch = dispatchable;
    let succeeded = false;
    try {
      const response = await fetch("/life/save", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ops: batch }),
        keepalive: true
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) {
        const message = typeof payload?.error === "string" ? payload.error : `Sync failed (${response.status})`;
        setSyncStatus("error");
        setSyncError(message);
        return;
      }
      succeeded = true;
      if (payload.status === "saved" && payload.data) {
        refreshSeqRef.current += 1;
        reconcile(parseLifeData(payload.data));
      } else {
        for (const op of batch) submittedIdsRef.current.add(op.request_id);
        setSyncStatus("queued");
        if (!local) startPolling(0);
      }
    } catch {
      setSyncStatus("offline");
      setSyncError("Saved locally — retrying sync when connection recovers.");
    } finally {
      flushingRef.current = false;
      if (retryAfterFlushRef.current) {
        retryAfterFlushRef.current = false;
        void flushPending(true);
      } else if (succeeded && selectDispatchableOps(pendingRef.current, submittedIdsRef.current).length > 0) {
        void flushPending(false);
      }
    }
  }, [ensureHydrated, local, reconcile, startPolling]);

  flushPendingRef.current = flushPending;

  // Hydrate pending ops from localStorage on mount and flush if any remain.
  useEffect(() => {
    const existing = ensureHydrated();
    if (existing.length > 0) void flushPending(false);
    return () => {
      stopPolling();
      if (dispatchTimerRef.current === null) return;
      window.clearTimeout(dispatchTimerRef.current);
      dispatchTimerRef.current = null;
      void flushPendingRef.current(false);
    };
  }, [ensureHydrated, flushPending, stopPolling]);

  // Auto-retry when coming back online or returning to the tab.
  useEffect(() => {
    const onOnline = () => {
      if (pendingRef.current.length > 0) void flushPending(true);
      else void refreshData();
    };
    const onVisibility = () => {
      if (document.visibilityState === "visible") {
        void refreshData();
      } else if (dispatchTimerRef.current !== null) {
        window.clearTimeout(dispatchTimerRef.current);
        dispatchTimerRef.current = null;
        void flushPendingRef.current(false);
      }
    };
    window.addEventListener("online", onOnline);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      window.removeEventListener("online", onOnline);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [flushPending, refreshData]);

  /** Validate and queue one or more changes atomically. Returns an error message when any change is invalid. */
  const actBatch = useCallback((actions: readonly LifeAction[]): string | null => {
    if (actions.length === 0) return null;
    const ops: LifeOp[] = [];
    for (const action of actions) {
      try {
        ops.push(validateLifeOp({ ...action, request_id: newId("req") }));
      } catch (error) {
        return error instanceof Error ? error.message : "Invalid change.";
      }
    }
    const nextQueue = [...ensureHydrated(), ...ops];
    pendingRef.current = nextQueue;
    setPendingOps(nextQueue);
    savePendingOps(nextQueue, settledIdsRef.current);
    // A short pause lets a burst of taps travel as one worker job instead of one job each.
    if (dispatchTimerRef.current !== null) window.clearTimeout(dispatchTimerRef.current);
    dispatchTimerRef.current = window.setTimeout(() => {
      dispatchTimerRef.current = null;
      void flushPendingRef.current(false);
    }, local ? 120 : 600);
    return null;
  }, [ensureHydrated, local]);

  /** Validate and queue one change. Returns an error message when the change is not acceptable. */
  const act = useCallback((action: LifeAction): string | null => actBatch([action]), [actBatch]);

  const data = useMemo(() => {
    if (pendingOps.length === 0) return serverData;
    try {
      return applyLifeOps(serverData, pendingOps);
    } catch {
      return serverData;
    }
  }, [pendingOps, serverData]);

  return {
    data,
    focus,
    pendingCount: pendingOps.length,
    syncStatus,
    syncError,
    act,
    actBatch,
    retrySync: () => void flushPending(true),
    refreshData
  };
}

export type LifeAct = ReturnType<typeof useLifeState>["act"];
