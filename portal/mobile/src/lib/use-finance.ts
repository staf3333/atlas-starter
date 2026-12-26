import { useCallback, useEffect, useRef, useState } from "react";
import { AppState } from "react-native";
import type { FinanceState } from "atlas-finance/state";
import { AuthError } from "./api";
import { fetchFinanceCore, readFinance, UnreadableFinance } from "./finance";
import { financeStore } from "./finance-store";

/** Read-only Finance core data: cached for instant open and offline, refreshed on launch and on return to the app. */
export function useFinance(onSignedOut: () => void) {
  const [state, setState] = useState<FinanceState | null>(null);
  const [savedAt, setSavedAt] = useState<number | null>(null);
  const [offline, setOffline] = useState(false);
  const [unreadable, setUnreadable] = useState(false);
  const [loading, setLoading] = useState(true);
  const onSignedOutRef = useRef(onSignedOut);
  onSignedOutRef.current = onSignedOut;

  const refresh = useCallback(async () => {
    try {
      const raw = await fetchFinanceCore();
      const parsed = readFinance(raw);
      setState(parsed); setSavedAt(Date.now()); setOffline(false); setUnreadable(false);
      await financeStore.saveCache(raw);
    } catch (error) {
      if (error instanceof AuthError) { await financeStore.clearCache(); return onSignedOutRef.current(); }
      if (error instanceof UnreadableFinance) setUnreadable(true);
      else setOffline(true);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const cached = await financeStore.cached();
      if (cached && !cancelled) {
        try { setState(readFinance(cached.raw)); setSavedAt(cached.savedAt); setLoading(false); } catch { /* an old shape: wait for the network */ }
      }
      await refresh();
    })();
    const subscription = AppState.addEventListener("change", next => { if (next === "active") void refresh(); });
    return () => { cancelled = true; subscription.remove(); };
  }, [refresh]);

  return { state, savedAt, offline, unreadable, loading, refresh };
}
