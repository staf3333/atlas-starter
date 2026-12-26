import { useCallback, useEffect, useRef, useState } from "react";
import type { FinanceSectionResponse } from "atlas-finance/state";
import { AuthError } from "./api";
import { fetchFinanceSection } from "./finance";
import { readSection, UnreadableFinance } from "./finance-parse";
import { financeStore } from "./finance-store";

/** A heavier Finance section, loaded the first time its screen is wanted (`enabled`), cached, and read-only. */
export function useFinanceSection<S extends "review" | "flows">(section: S, enabled: boolean, onSignedOut: () => void) {
  const [value, setValue] = useState<FinanceSectionResponse<S> | null>(null);
  const [offline, setOffline] = useState(false);
  const [unreadable, setUnreadable] = useState(false);
  const [loading, setLoading] = useState(true);
  const onSignedOutRef = useRef(onSignedOut);
  onSignedOutRef.current = onSignedOut;

  const refresh = useCallback(async () => {
    try {
      const raw = await fetchFinanceSection(section);
      setValue(readSection(section, raw));
      setOffline(false); setUnreadable(false);
      await financeStore.saveSection(section, raw);
    } catch (error) {
      if (error instanceof AuthError) { await financeStore.clearSection(section); return onSignedOutRef.current(); }
      if (error instanceof UnreadableFinance) setUnreadable(true); else setOffline(true);
    } finally {
      setLoading(false);
    }
  }, [section]);

  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    void (async () => {
      const cached = await financeStore.cachedSection(section);
      if (cached && !cancelled) {
        try { setValue(readSection(section, cached.raw)); setLoading(false); } catch { /* an old shape: wait for the network */ }
      }
      await refresh();
    })();
    return () => { cancelled = true; };
  }, [enabled, section, refresh]);

  return { value, offline, unreadable, loading, refresh };
}
