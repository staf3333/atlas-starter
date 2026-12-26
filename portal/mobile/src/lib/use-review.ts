import { useCallback, useEffect, useRef, useState } from "react";
import type { Review } from "atlas-lib/review";
import { AuthError } from "./api";
import { fetchFinanceSection } from "./finance";
import { readSection, UnreadableFinance } from "./finance-parse";
import { financeStore } from "./finance-store";

/** The transactions and review section, loaded the first time it is wanted (`enabled`), cached, and read-only. */
export function useReview(enabled: boolean, onSignedOut: () => void) {
  const [review, setReview] = useState<Review | null>(null);
  const [offline, setOffline] = useState(false);
  const [unreadable, setUnreadable] = useState(false);
  const [loading, setLoading] = useState(true);
  const onSignedOutRef = useRef(onSignedOut);
  onSignedOutRef.current = onSignedOut;

  const refresh = useCallback(async () => {
    try {
      const raw = await fetchFinanceSection("review");
      setReview(readSection("review", raw).review);
      setOffline(false); setUnreadable(false);
      await financeStore.saveSection("review", raw);
    } catch (error) {
      if (error instanceof AuthError) { await financeStore.clearSection("review"); return onSignedOutRef.current(); }
      if (error instanceof UnreadableFinance) setUnreadable(true); else setOffline(true);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    void (async () => {
      const cached = await financeStore.cachedSection("review");
      if (cached && !cancelled) {
        try { setReview(readSection("review", cached.raw).review); setLoading(false); } catch { /* an old shape: wait for the network */ }
      }
      await refresh();
    })();
    return () => { cancelled = true; };
  }, [enabled, refresh]);

  return { review, offline, unreadable, loading, refresh };
}
