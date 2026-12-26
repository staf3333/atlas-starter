import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { pairDevice } from "./auth";
import { tokenStore } from "./token-store";

type State = "loading" | "signed-in" | "signed-out";
type Session = { state: State; epoch: number; note: string | null; signedOut: () => void; signIn: () => Promise<void> };

const Context = createContext<Session | null>(null);

/** One place that knows whether this device holds a valid token, so every tab reacts to a 401 together. */
export function SessionProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<State>("loading");
  const [epoch, setEpoch] = useState(0);
  const [note, setNote] = useState<string | null>(null);

  useEffect(() => { void tokenStore.token().then(token => setState(token ? "signed-in" : "signed-out")); }, []);

  const signedOut = useCallback(() => setState("signed-out"), []);
  const signIn = useCallback(async () => {
    setNote(null);
    if (await pairDevice().catch(() => false)) { setEpoch(value => value + 1); setState("signed-in"); }
    else setNote("Sign-in did not complete. Try again.");
  }, []);

  const value = useMemo(() => ({ state, epoch, note, signedOut, signIn }), [state, epoch, note, signedOut, signIn]);
  return <Context.Provider value={value}>{children}</Context.Provider>;
}

export function useSession(): Session {
  const session = useContext(Context);
  if (!session) throw new Error("useSession needs a SessionProvider");
  return session;
}
