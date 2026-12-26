"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { applyFocusOps, parseFocusData, validateFocusOp } from "../../lib/focus/decoder";
import { isStaleFocusSnapshot, selectDispatchableOps } from "../../lib/focus/sync";
import type { FocusData, FocusOp, FocusSession, FocusSettings, FocusStateResponse } from "../../lib/focus/types";

const PENDING_STORAGE_KEY = "atlas.focus.pendingOps.v1";

export type SyncStatus = "synced" | "syncing" | "queued" | "offline" | "error";

function newRequestId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return `req-${crypto.randomUUID()}`;
  }
  return `req-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

function loadPendingOps(): FocusOp[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(PENDING_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const valid: FocusOp[] = [];
    for (const item of parsed) {
      try {
        valid.push(validateFocusOp(item));
      } catch {
        // Drop corrupted local entry safely.
      }
    }
    return valid;
  } catch {
    return [];
  }
}

function savePendingOps(ops: FocusOp[]): void {
  if (typeof window === "undefined") return;
  try {
    if (ops.length === 0) window.localStorage.removeItem(PENDING_STORAGE_KEY);
    else window.localStorage.setItem(PENDING_STORAGE_KEY, JSON.stringify(ops));
  } catch {
    // Ignore storage quota / private mode failures.
  }
}

export function useFocusState(initial: FocusStateResponse, local: boolean) {
  const [serverData, setServerData] = useState<FocusData>(initial.data);
  const [pendingOps, setPendingOps] = useState<FocusOp[]>([]);
  const [syncStatus, setSyncStatus] = useState<SyncStatus>("synced");
  const [syncError, setSyncError] = useState<string | null>(null);
  const hydratedRef = useRef(false);
  const flushingRef = useRef(false);
  const retryAfterFlushRef = useRef(false);
  const submittedIdsRef = useRef<Set<string>>(new Set());
  const pollTimerRef = useRef<number | null>(null);
  const pendingRef = useRef<FocusOp[]>([]);
  const initialReceiptsRef = useRef<Set<string>>(new Set(initial.data.receipts));
  const refreshSeqRef = useRef(0);
  const confirmedReceiptsRef = useRef<string[]>([]);
  const lastConfirmedUpdatedAtRef = useRef<string | null>(initial.persisted ? initial.data.updated_at : null);
  const flushPendingRef = useRef<(forceAll?: boolean) => Promise<void>>(async () => {});

  const ensureHydrated = useCallback((): FocusOp[] => {
    if (hydratedRef.current) return pendingRef.current;
    hydratedRef.current = true;
    const stored = loadPendingOps();
    const filtered = stored.filter(op => !initialReceiptsRef.current.has(op.request_id));
    if (filtered.length !== stored.length) savePendingOps(filtered);
    pendingRef.current = filtered;
    if (filtered.length > 0) setPendingOps(filtered);
    return filtered;
  }, []);

  const reconcile = useCallback((nextServer: FocusData) => {
    if (isStaleFocusSnapshot(nextServer, confirmedReceiptsRef.current, lastConfirmedUpdatedAtRef.current)) {
      return;
    }
    setServerData(nextServer);
    const receipts = new Set(nextServer.receipts);
    const failures = new Map(nextServer.failures.map(f => [f.request_id, f.error]));
    const remaining: FocusOp[] = [];
    const newlyConfirmed: string[] = [];
    let failedMessage: string | null = null;
    for (const op of pendingRef.current) {
      if (receipts.has(op.request_id)) {
        submittedIdsRef.current.delete(op.request_id);
        newlyConfirmed.push(op.request_id);
        continue;
      }
      if (failures.has(op.request_id)) {
        submittedIdsRef.current.delete(op.request_id);
        failedMessage = failures.get(op.request_id) ?? "Focus change was rejected.";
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
    savePendingOps(remaining);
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

  const refreshData = useCallback(async (): Promise<FocusData | null> => {
    const seq = ++refreshSeqRef.current;
    try {
      const response = await fetch("/focus/data", { cache: "no-store" });
      if (!response.ok) return null;
      const body = (await response.json()) as { data?: unknown };
      if (!body?.data) return null;
      if (seq !== refreshSeqRef.current) return null;
      const parsed = parseFocusData(body.data);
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

    const batch = dispatchable.slice(0, 25);
    let succeeded = false;
    try {
      const response = await fetch("/focus/save", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ops: batch })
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
        reconcile(parseFocusData(payload.data));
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
    return () => stopPolling();
  }, [ensureHydrated, flushPending, stopPolling]);

  // Auto-retry when coming back online or returning to the tab.
  useEffect(() => {
    const onOnline = () => {
      if (pendingRef.current.length > 0) void flushPending(true);
      else void refreshData();
    };
    const onVisibility = () => {
      if (document.visibilityState === "visible") {
        if (pendingRef.current.length > 0) void refreshData();
      }
    };
    window.addEventListener("online", onOnline);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      window.removeEventListener("online", onOnline);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [flushPending, refreshData]);

  const enqueueOp = useCallback((rawOp: FocusOp) => {
    let op: FocusOp;
    try {
      op = validateFocusOp(rawOp);
    } catch (error) {
      setSyncError(error instanceof Error ? error.message : "Invalid focus change.");
      setSyncStatus("error");
      return;
    }
    const existing = ensureHydrated();
    const nextQueue = [...existing, op];
    pendingRef.current = nextQueue;
    setPendingOps(nextQueue);
    savePendingOps(nextQueue);
    void flushPending(false);
  }, [ensureHydrated, flushPending]);

  const upsertSession = useCallback((session: FocusSession) => {
    enqueueOp({ request_id: newRequestId(), action: "upsert_session", session });
  }, [enqueueOp]);

  const deleteSession = useCallback((id: string) => {
    enqueueOp({ request_id: newRequestId(), action: "delete_session", id });
  }, [enqueueOp]);

  const updateSettings = useCallback((settings: FocusSettings) => {
    enqueueOp({ request_id: newRequestId(), action: "update_settings", settings });
  }, [enqueueOp]);

  const data = useMemo(() => {
    if (pendingOps.length === 0) return serverData;
    try {
      return applyFocusOps(serverData, pendingOps);
    } catch {
      return serverData;
    }
  }, [pendingOps, serverData]);

  return {
    data,
    pendingCount: pendingOps.length,
    syncStatus,
    syncError,
    upsertSession,
    deleteSession,
    updateSettings,
    retrySync: () => void flushPending(true),
    refreshData
  };
}
