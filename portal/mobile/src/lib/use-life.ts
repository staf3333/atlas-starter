import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AppState } from "react-native";
import { randomUUID } from "expo-crypto";
import { isStaleLifeSnapshot } from "atlas-life/sync";
import type { LifeAction, LifeData, LifeFocusSummary, LifeOp } from "atlas-life/types";
import { AuthError, isRejection } from "./api";
import { loadLife, saveLifeOps } from "./life";
import { makeOp, project, rejection } from "./life-engine";
import { lifeStore } from "./life-store";
import { enqueue, flush } from "./pending";

export const newId = (prefix: string) => `${prefix}-${randomUUID()}`;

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

  /** Sends queued ops in order. Only one flush runs at a time; ops added meanwhile are picked up by the loop. */
  const send = useCallback(async () => {
    if (busy.current) return;
    busy.current = true;
    try {
      while (pendingRef.current.length > 0) {
        let signedOut = false;
        const snapshot = pendingRef.current;
        const outcome = await flush(snapshot, async batch => {
          try { return await saveLifeOps(batch); }
          catch (error) { signedOut ||= error instanceof AuthError; throw error; }
        }, isRejection);
        if (outcome.last) {
          setServerData(outcome.last.data);
          confirmed.current = { updatedAt: outcome.last.data.updated_at, receipts: outcome.last.data.receipts };
          setOffline(false);
        }
        // Ops added while this flush was in flight stay queued; only the ones from the snapshot that went out leave.
        const left = new Set(outcome.pending.map(op => op.request_id));
        const sent = new Set(snapshot.filter(op => !left.has(op.request_id)).map(op => op.request_id));
        await setQueue(pendingRef.current.filter(op => !sent.has(op.request_id)));
        if (signedOut) return onSignedOutRef.current();
        if (outcome.pending.length > 0) return void setOffline(true);
      }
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
