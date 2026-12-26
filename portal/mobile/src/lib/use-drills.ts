import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AppState } from "react-native";
import { applyDrillOps, parseDrillsStoreValue, validateDrillOp, type DrillOp } from "atlas-drills/sync";
import { emptyStatsStore, type DrillStatsStore } from "atlas-drills/stats";
import { AuthError, isRejection } from "./api";
import { drain } from "./drain";
import { loadDrills, saveDrillOps } from "./drills";
import { drillsStore } from "./drills-store";
import { newId } from "./ids";
import { enqueue } from "./pending";

/** Drill stats with queued writes. Answers count immediately and sync in order; the server dedupes retries. */
export function useDrills(onSignedOut: () => void) {
  const [server, setServer] = useState<DrillStatsStore | null>(null);
  const [pending, setPending] = useState<DrillOp[]>([]);
  const [offline, setOffline] = useState(false);
  const [loading, setLoading] = useState(true);
  const pendingRef = useRef<DrillOp[]>([]);
  const busy = useRef(false);
  const onSignedOutRef = useRef(onSignedOut);
  onSignedOutRef.current = onSignedOut;

  const setQueue = useCallback(async (queue: DrillOp[]) => { pendingRef.current = queue; setPending(queue); await drillsStore.savePending(queue); }, []);

  const send = useCallback(async () => {
    if (busy.current) return;
    busy.current = true;
    try {
      const result = await drain({
        read: () => pendingRef.current,
        write: setQueue,
        send: saveDrillOps,
        rejected: isRejection,
        onResult: last => {
          if (!last.data) return;
          const stats = parseDrillsStoreValue(last.data);
          setServer(stats);
          void drillsStore.saveCache(stats);
          setOffline(false);
        }
      });
      if (result.signedOut) onSignedOutRef.current();
      else if (result.stalled) setOffline(true);
    } finally {
      busy.current = false;
    }
  }, [setQueue]);

  const refresh = useCallback(async () => {
    if (busy.current) return;
    // With unsent answers the server's numbers are behind ours; refreshing would only flicker them backwards.
    if (pendingRef.current.length === 0) {
      try {
        const stats = parseDrillsStoreValue((await loadDrills()).data);
        setServer(stats);
        await drillsStore.saveCache(stats);
        setOffline(false);
      } catch (error) {
        if (error instanceof AuthError) return onSignedOutRef.current();
        setOffline(true);
      }
    }
    setLoading(false);
    await send();
  }, [send]);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const [queue, cached] = await Promise.all([drillsStore.pending(), drillsStore.cached()]);
      if (cancelled) return;
      await setQueue(queue);
      if (cached) { setServer(cached); setLoading(false); }
      await refresh();
    })();
    const subscription = AppState.addEventListener("change", state => { if (state === "active") void refresh(); });
    return () => { cancelled = true; subscription.remove(); };
  }, [refresh, setQueue]);

  const stats = useMemo(() => (server ? (pending.length ? applyDrillOps(server, pending) : server) : null), [server, pending]);

  const record = useCallback(async (cardId: string, outcome: "got_it" | "missed") => {
    const op = validateDrillOp({ action: "record_result", request_id: newId("req"), card_id: cardId, outcome, at: new Date().toISOString() });
    await setQueue(enqueue(pendingRef.current, op));
    void send();
  }, [send, setQueue]);

  return { stats: stats ?? (loading ? null : emptyStatsStore()), offline, loading, waiting: pending.length, record, refresh };
}
