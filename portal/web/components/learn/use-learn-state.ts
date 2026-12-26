"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type {
  LearningItem,
  LearningKind,
  LearningOp,
  LearningPriority,
  LearningStateResponse,
  LearningStatus
} from "../../lib/learn/types";
import { applyLearningOps } from "../../lib/learn/validation";

export type LearnSyncStatus = "synced" | "syncing" | "error";

function makeRequestId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return `lr-${crypto.randomUUID()}`;
  }
  return `lr-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

export function makeLearningItemId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return `learn-${crypto.randomUUID().slice(0, 12)}`;
  }
  return `learn-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

export type AddItemInput = {
  id?: string;
  title: string;
  url: string;
  kind: LearningKind;
  priority: LearningPriority;
  topic: string;
  reason: string;
};

export function useLearnState(initial: LearningStateResponse, local: boolean) {
  const [serverItems, setServerItems] = useState<LearningItem[]>(() => initial.items);
  const [pendingOps, setPendingOps] = useState<LearningOp[]>([]);
  const [syncStatus, setSyncStatus] = useState<LearnSyncStatus>("synced");
  const [syncError, setSyncError] = useState<string | null>(null);

  const pendingRef = useRef<LearningOp[]>([]);
  const flushingRef = useRef(false);

  const items = useMemo(
    () => (pendingOps.length > 0 ? applyLearningOps(serverItems, pendingOps) : serverItems),
    [serverItems, pendingOps]
  );

  const flush = useCallback(async () => {
    if (flushingRef.current || pendingRef.current.length === 0) return;
    flushingRef.current = true;
    setSyncStatus("syncing");
    setSyncError(null);

    try {
      while (pendingRef.current.length > 0) {
        const batch = pendingRef.current.slice(0, 50);
        const sentIds = new Set(batch.map(op => op.request_id));
        const res = await fetch("/learn/save", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          credentials: "same-origin",
          body: JSON.stringify({ ops: batch })
        });
        if (!res.ok) {
          let message = `Save failed (${res.status}).`;
          try {
            const payload = (await res.json()) as { error?: string };
            if (payload.error) message = payload.error;
          } catch {
            // Keep default message.
          }
          // Validation errors (400) should drop the rejected batch so the queue doesn't jam.
          if (res.status === 400) {
            pendingRef.current = pendingRef.current.filter(op => !sentIds.has(op.request_id));
            setPendingOps([...pendingRef.current]);
          }
          setSyncStatus("error");
          setSyncError(message);
          return;
        }
        const payload = (await res.json()) as LearningStateResponse;
        pendingRef.current = pendingRef.current.filter(op => !sentIds.has(op.request_id));
        setPendingOps([...pendingRef.current]);
        if (Array.isArray(payload.items)) {
          setServerItems(payload.items);
        }
      }
      setSyncStatus("synced");
      setSyncError(null);
    } catch {
      setSyncStatus("error");
      setSyncError("Offline or unreachable — changes waiting to retry.");
    } finally {
      flushingRef.current = false;
    }
  }, []);

  const refresh = useCallback(async () => {
    if (flushingRef.current || pendingRef.current.length > 0) return;
    try {
      const res = await fetch("/learn/data", {
        method: "GET",
        credentials: "same-origin",
        cache: "no-store"
      });
      if (!res.ok) return;
      const payload = (await res.json()) as LearningStateResponse;
      if (Array.isArray(payload.items) && pendingRef.current.length === 0) {
        setServerItems(payload.items);
      }
    } catch {
      // Silent background refresh failure.
    }
  }, []);

  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState !== "visible") return;
      if (pendingRef.current.length > 0) {
        void flush();
      } else {
        void refresh();
      }
    };
    const onFocus = () => {
      if (pendingRef.current.length > 0) {
        void flush();
      } else {
        void refresh();
      }
    };
    const onOnline = () => {
      if (pendingRef.current.length > 0) void flush();
      else void refresh();
    };
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("focus", onFocus);
    window.addEventListener("online", onOnline);
    return () => {
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("focus", onFocus);
      window.removeEventListener("online", onOnline);
    };
  }, [flush, refresh]);

  const enqueue = useCallback(
    (op: LearningOp) => {
      pendingRef.current = [...pendingRef.current, op];
      setPendingOps([...pendingRef.current]);
      void flush();
    },
    [flush]
  );

  const addItem = useCallback(
    (input: AddItemInput) => {
      const id = input.id ?? makeLearningItemId();
      const op: LearningOp = {
        action: "add_item",
        request_id: makeRequestId(),
        id,
        title: input.title,
        url: input.url,
        kind: input.kind,
        priority: input.priority,
        topic: input.topic,
        reason: input.reason,
        at: new Date().toISOString()
      };
      enqueue(op);
      return id;
    },
    [enqueue]
  );

  const setStatus = useCallback(
    (id: string, status: LearningStatus) => {
      enqueue({
        action: "set_status",
        request_id: makeRequestId(),
        id,
        status,
        at: new Date().toISOString()
      });
    },
    [enqueue]
  );

  const setPriority = useCallback(
    (id: string, priority: LearningPriority) => {
      enqueue({
        action: "set_priority",
        request_id: makeRequestId(),
        id,
        priority
      });
    },
    [enqueue]
  );

  const deleteItem = useCallback(
    (id: string) => {
      enqueue({
        action: "delete_item",
        request_id: makeRequestId(),
        id
      });
    },
    [enqueue]
  );

  const syncTone: "good" | "pending" | "error" =
    syncStatus === "error" ? "error" : syncStatus === "syncing" || pendingOps.length > 0 ? "pending" : "good";
  const syncLabel =
    syncStatus === "error"
      ? "Sync error"
      : syncStatus === "syncing" || pendingOps.length > 0
        ? "Saving…"
        : local
          ? "Saved locally"
          : "Synced";

  return {
    items,
    pendingCount: pendingOps.length,
    syncStatus,
    syncTone,
    syncLabel,
    syncError,
    addItem,
    setStatus,
    setPriority,
    deleteItem,
    retrySync: flush
  };
}
