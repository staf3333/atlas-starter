"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  emptyStatsStore,
  readStatsFromStorage,
  writeStatsToStorage,
  type DrillStatsStore
} from "../../lib/drills/stats";
import {
  MAX_OPS,
  applyDrillOps,
  findUnsyncedLocalCards,
  isDrillsMigrated,
  markDrillsMigrated,
  newDrillRequestId,
  parseDrillsStoreValue,
  readPendingDrillOps,
  writePendingDrillOps,
  type DrillOp,
  type DrillStateResponse
} from "../../lib/drills/sync";

export type DrillsSyncStatus = "synced" | "syncing" | "offline" | "error";

const REFRESH_THROTTLE_MS = 1000;

export function useDrillsState(initial: DrillStateResponse, local: boolean) {
  const [serverData, setServerData] = useState<DrillStatsStore>(initial.data);
  const [pendingOps, setPendingOps] = useState<DrillOp[]>([]);
  const [syncStatus, setSyncStatus] = useState<DrillsSyncStatus>("synced");
  const [syncError, setSyncError] = useState<string | null>(null);

  const serverDataRef = useRef<DrillStatsStore>(initial.data);
  const pendingRef = useRef<DrillOp[]>([]);
  const flushingRef = useRef(false);
  const refreshSeqRef = useRef(0);
  const lastRefreshAtRef = useRef(0);

  const syncCache = useCallback((base: DrillStatsStore, ops: readonly DrillOp[]) => {
    const effective = ops.length === 0 ? base : applyDrillOps(base, ops);
    writeStatsToStorage(effective);
  }, []);

  const flushPending = useCallback(async () => {
    if (flushingRef.current) return;
    if (pendingRef.current.length === 0) return;

    if (typeof navigator !== "undefined" && navigator.onLine === false) {
      setSyncStatus("offline");
      setSyncError("Offline — reps saved locally and will sync when back online.");
      return;
    }

    flushingRef.current = true;
    setSyncStatus("syncing");
    setSyncError(null);

    const batch = pendingRef.current.slice(0, MAX_OPS);
    const batchIds = new Set(batch.map(op => op.request_id));
    let succeeded = false;

    try {
      const response = await fetch("/drills/save", {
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
      refreshSeqRef.current += 1;

      if (batch.some(op => op.action === "merge_stats")) {
        markDrillsMigrated();
      }

      const nextServer = payload?.data ? parseDrillsStoreValue(payload.data) : serverDataRef.current;
      serverDataRef.current = nextServer;
      setServerData(nextServer);

      const remaining = pendingRef.current.filter(op => !batchIds.has(op.request_id));
      pendingRef.current = remaining;
      setPendingOps(remaining);
      writePendingDrillOps(remaining);
      syncCache(nextServer, remaining);

      if (remaining.length === 0) {
        setSyncStatus("synced");
        setSyncError(null);
      }
    } catch {
      setSyncStatus("offline");
      setSyncError("Saved locally — retrying sync when connection recovers.");
    } finally {
      flushingRef.current = false;
      if (succeeded && pendingRef.current.length > 0) {
        void flushPending();
      }
    }
  }, [syncCache]);

  const refreshData = useCallback(async (force = false): Promise<DrillStatsStore | null> => {
    if (pendingRef.current.length > 0 || flushingRef.current) return null;
    const now = Date.now();
    if (!force && now - lastRefreshAtRef.current < REFRESH_THROTTLE_MS) return null;
    lastRefreshAtRef.current = now;

    const seq = ++refreshSeqRef.current;
    try {
      const response = await fetch("/drills/data", { cache: "no-store" });
      if (!response.ok) return null;
      const body = (await response.json()) as { data?: unknown };
      if (!body?.data) return null;
      if (seq !== refreshSeqRef.current || pendingRef.current.length > 0) return null;
      const parsed = parseDrillsStoreValue(body.data);
      serverDataRef.current = parsed;
      setServerData(parsed);
      writeStatsToStorage(parsed);
      setSyncStatus("synced");
      setSyncError(null);
      return parsed;
    } catch {
      return null;
    }
  }, []);

  // Hydrate offline queue and run one-time automatic localStorage migration/merge on mount.
  useEffect(() => {
    const existingPending = readPendingDrillOps();
    const localStats = readStatsFromStorage();
    let nextQueue = existingPending;

    if (!isDrillsMigrated() && !existingPending.some(op => op.action === "merge_stats")) {
      const unsynced = findUnsyncedLocalCards(localStats, serverDataRef.current);
      if (Object.keys(unsynced).length > 0) {
        const mergeOp: DrillOp = {
          action: "merge_stats",
          request_id: newDrillRequestId(),
          cards: unsynced
        };
        nextQueue = [mergeOp, ...existingPending];
        writePendingDrillOps(nextQueue);
      } else {
        markDrillsMigrated();
        if (existingPending.length === 0 && initial.persisted) {
          writeStatsToStorage(serverDataRef.current);
        }
      }
    } else if (existingPending.length === 0 && initial.persisted) {
      writeStatsToStorage(serverDataRef.current);
    }

    if (nextQueue.length > 0) {
      pendingRef.current = nextQueue;
      setPendingOps(nextQueue);
      syncCache(serverDataRef.current, nextQueue);
      void flushPending();
    }
  }, [flushPending, initial.persisted, syncCache]);

  // Auto-flush pending ops on reconnect, and refresh cross-device stats on tab visibility/focus.
  useEffect(() => {
    const onOnline = () => {
      if (pendingRef.current.length > 0) void flushPending();
      else void refreshData(true);
    };
    const onFocusOrVisible = () => {
      if (document.visibilityState !== "visible") return;
      if (pendingRef.current.length > 0) void flushPending();
      else void refreshData();
    };

    window.addEventListener("online", onOnline);
    window.addEventListener("focus", onFocusOrVisible);
    document.addEventListener("visibilitychange", onFocusOrVisible);
    return () => {
      window.removeEventListener("online", onOnline);
      window.removeEventListener("focus", onFocusOrVisible);
      document.removeEventListener("visibilitychange", onFocusOrVisible);
    };
  }, [flushPending, refreshData]);

  const enqueueOp = useCallback(
    (op: DrillOp) => {
      const nextQueue = [...pendingRef.current, op];
      pendingRef.current = nextQueue;
      setPendingOps(nextQueue);
      writePendingDrillOps(nextQueue);
      syncCache(serverDataRef.current, nextQueue);
      void flushPending();
    },
    [flushPending, syncCache]
  );

  const recordResult = useCallback(
    (cardId: string, outcome: "got_it" | "missed", at: string = new Date().toISOString()) => {
      enqueueOp({
        action: "record_result",
        request_id: newDrillRequestId(),
        card_id: cardId,
        outcome,
        at
      });
    },
    [enqueueOp]
  );

  const resetStats = useCallback(() => {
    markDrillsMigrated();
    enqueueOp({
      action: "reset_stats",
      request_id: newDrillRequestId()
    });
  }, [enqueueOp]);

  const stats = useMemo(() => {
    if (pendingOps.length === 0) return serverData;
    return applyDrillOps(serverData, pendingOps);
  }, [pendingOps, serverData]);

  const syncTone: "good" | "pending" | "error" =
    syncStatus === "error"
      ? "error"
      : syncStatus === "synced" && pendingOps.length === 0
        ? "good"
        : "pending";

  const syncLabel =
    syncStatus === "syncing"
      ? "Syncing…"
      : syncStatus === "offline"
        ? `Offline${pendingOps.length > 0 ? ` (${pendingOps.length})` : ""}`
        : syncStatus === "error"
          ? "Sync error"
          : local
            ? "Saved locally"
            : "Synced";

  return {
    stats: stats ?? emptyStatsStore(),
    pendingCount: pendingOps.length,
    syncStatus,
    syncTone,
    syncLabel,
    syncError,
    recordResult,
    resetStats,
    retrySync: () => void flushPending(),
    refreshData
  };
}
