import { useCallback, useEffect, useRef, useState } from "react";
import { AppState } from "react-native";
import { AuthError } from "@/lib/api";
import { loadFocus, logSession, type FocusState } from "@/lib/focus";
import { useSession } from "@/lib/session";
import { useTimer } from "@/lib/use-timer";
import { createStore } from "./create-store";

/**
 * Focus data and the running timer, together, at the app level. The timer has to outlive the Focus screen: its end-of-phase
 * handling, notification scheduling and offline save queue must keep working while another screen is showing.
 */
export const { Provider: FocusProvider, useStore: useFocusStore } = createStore("focus", () => {
  const { signedOut } = useSession();
  const [state, setState] = useState<FocusState | null>(null);
  const [loading, setLoading] = useState(true);
  const [offline, setOffline] = useState(false);
  const signedOutRef = useRef(signedOut);
  signedOutRef.current = signedOut;

  const refresh = useCallback(async () => {
    try { setState(await loadFocus()); setOffline(false); }
    catch (error) { if (error instanceof AuthError) signedOutRef.current(); else setOffline(true); }
    finally { setLoading(false); }
  }, []);

  useEffect(() => {
    void refresh();
    const subscription = AppState.addEventListener("change", next => { if (next === "active") void refresh(); });
    return () => subscription.remove();
  }, [refresh]);

  const onSaved = useCallback((next: FocusState) => setState(next), []);
  const timer = useTimer(state?.data.settings ?? null, onSaved, signedOut);

  /** Logs a finished session by hand. Resolves true when saved. */
  const log = useCallback(async (minutes: number, category: string) => {
    try { setState(await logSession(minutes, category)); return true; }
    catch (error) { if (error instanceof AuthError) signedOutRef.current(); return false; }
  }, []);

  return { state, loading, offline, refresh, log, timer };
});
