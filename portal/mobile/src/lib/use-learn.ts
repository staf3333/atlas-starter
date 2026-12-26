import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AppState } from "react-native";
import { applyLearningOps } from "atlas-learn/validation";
import type { LearningItem, LearningOp } from "atlas-learn/types";
import { AuthError, isRejection } from "./api";
import { drain } from "./drain";
import { loadLearn, saveLearnOps } from "./learn";
import { learnStore, parseItems } from "./learn-store";
import { enqueue } from "./pending";

/** The learning queue with optimistic, ordered, retry-safe writes (the server dedupes by `request_id`). */
export function useLearn(onSignedOut: () => void) {
  const [server, setServer] = useState<LearningItem[] | null>(null);
  const [pending, setPending] = useState<LearningOp[]>([]);
  const [offline, setOffline] = useState(false);
  const [loading, setLoading] = useState(true);
  const pendingRef = useRef<LearningOp[]>([]);
  const busy = useRef(false);
  const onSignedOutRef = useRef(onSignedOut);
  onSignedOutRef.current = onSignedOut;

  const setQueue = useCallback(async (queue: LearningOp[]) => { pendingRef.current = queue; setPending(queue); await learnStore.savePending(queue); }, []);
  const accept = useCallback((value: unknown) => {
    const items = parseItems(value);
    setServer(items);
    void learnStore.saveCache(items);
    setOffline(false);
  }, []);

  const send = useCallback(async () => {
    if (busy.current) return;
    busy.current = true;
    try {
      const result = await drain({
        read: () => pendingRef.current, write: setQueue, send: saveLearnOps, rejected: isRejection,
        onResult: last => { if (Array.isArray(last.items)) accept(last.items); }
      });
      if (result.signedOut) onSignedOutRef.current();
      else if (result.stalled) setOffline(true);
    } finally {
      busy.current = false;
    }
  }, [accept, setQueue]);

  const refresh = useCallback(async () => {
    if (busy.current) return;
    // Unsent changes mean the server list is behind ours; refreshing now would only flicker them away.
    if (pendingRef.current.length === 0) {
      try { accept((await loadLearn()).items); }
      catch (error) {
        if (error instanceof AuthError) return onSignedOutRef.current();
        setOffline(true);
      }
    }
    setLoading(false);
    await send();
  }, [accept, send]);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const [queue, cached] = await Promise.all([learnStore.pending(), learnStore.cached()]);
      if (cancelled) return;
      await setQueue(queue);
      if (cached) { setServer(cached); setLoading(false); }
      await refresh();
    })();
    const subscription = AppState.addEventListener("change", state => { if (state === "active") void refresh(); });
    return () => { cancelled = true; subscription.remove(); };
  }, [refresh, setQueue]);

  const items = useMemo(() => (server ? applyLearningOps(server, pending) : null), [server, pending]);

  const commit = useCallback(async (...ops: LearningOp[]) => {
    await setQueue(enqueue(pendingRef.current, ...ops));
    void send();
  }, [send, setQueue]);

  return { items, offline, loading, waiting: pending.length, commit, refresh };
}
