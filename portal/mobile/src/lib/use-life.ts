import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AppState } from "react-native";
import { isStaleLifeSnapshot } from "atlas-life/sync";
import type { LifeAction, LifeData, LifeFocusSummary, LifeOp } from "atlas-life/types";
import { AuthError, isRejection } from "./api";
import { drain } from "./drain";
import { newId } from "./ids";
import { loadLife, saveLifeOps } from "./life";
import { makeOp, project, rejection } from "./life-engine";
import { lifeStore } from "./life-store";
import { enqueue } from "./pending";

export { newId };

/** Life data with optimistic, queued writes. `act` returns an error message, or null when the change was accepted. */
export function useLife(onSignedOut: () => void) {
  const [server, setServer] = useState<LifeData | null>(null);
  const [focus, setFocus] = useState<LifeFocusSummary | null>(null);
  const [pending, setPending] = useState<LifeOp[]>([]);
  const [offline, setOffline] = useState(false);
  const [loading, setLoading] = useState(true);
  const serverRef = useRef<LifeData | null>(null);
  const pendingRef = useRef<LifeOp[]>([]);
  const busy = useRef(false);
  const confirmed = useRef<{ updatedAt: string | null; receipts: string[] }>({ updatedAt: null, receipts: [] });
  const onSignedOutRef = useRef(onSignedOut);
  onSignedOutRef.current = onSignedOut;

  const setServerData = useCallback((data: LifeData) => { serverRef.current = data; setServer(data); }, []);
  const setQueue = useCallback(async (queue: LifeOp[]) => { pendingRef.current = queue; setPending(queue); await lifeStore.savePending(queue); }, []);

  /** Sends queued ops in order. Only one drain runs at a time; ops added meanwhile are picked up by its loop. */
  const send = useCallback(async () => {
    if (busy.current) return;
    busy.current = true;
    try {
      const result = await drain({
        read: () => pendingRef.current,
        write: setQueue,
        send: saveLifeOps,
        rejected: isRejection,
        onResult: last => {
          setServerData(last.data);
          confirmed.current = { updatedAt: last.data.updated_at, receipts: last.data.receipts };
          setOffline(false);
        }
      });
      if (result.signedOut) onSignedOutRef.current();
      else if (result.stalled) setOffline(true);
    } finally {
      busy.current = false;
    }
  }, [setQueue, setServerData]);

  const refresh = useCallback(async () => {
    if (busy.current) return;
    try {
      const next = await loadLife();
      if (!isStaleLifeSnapshot(next.data, confirmed.current.receipts, confirmed.current.updatedAt)) {
        setServerData(next.data);
        setFocus(next.focus ?? null);
        await lifeStore.saveCache(next.data, next.focus ?? null);
      }
      setOffline(false);
    } catch (error) {
      if (error instanceof AuthError) return onSignedOutRef.current();
      setOffline(true);
    } finally {
      setLoading(false);
    }
    await send();
  }, [send, setServerData]);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const [queue, cached] = await Promise.all([lifeStore.pending(), lifeStore.cached()]);
      if (cancelled) return;
      await setQueue(queue);
      if (cached) { setServerData(cached.data); setFocus(cached.focus); setLoading(false); }
      await refresh();
    })();
    const subscription = AppState.addEventListener("change", state => { if (state === "active") void refresh(); });
    return () => { cancelled = true; subscription.remove(); };
  }, [refresh, setQueue, setServerData]);

  const view = useMemo(() => (server ? project(server, pending) : null), [server, pending]);

  const act = useCallback(async (action: LifeAction): Promise<string | null> => {
    const current = serverRef.current;
    if (!current) return "Life has not loaded yet.";
    let op: LifeOp;
    try { op = makeOp(action, newId("req")); }
    catch (error) { return error instanceof Error ? error.message : "Invalid change."; }
    const reason = rejection(project(current, pendingRef.current), op);
    if (reason) return reason;
    await setQueue(enqueue(pendingRef.current, op));
    void send();
    return null;
  }, [send, setQueue]);

  return { view, focus, offline, loading, waiting: pending.length, act, refresh };
}
