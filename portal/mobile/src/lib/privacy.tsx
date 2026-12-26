import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { money } from "atlas-finance/format";
import { financeStore } from "./finance-store";
import { MASK } from "./finance-view";

type Privacy = { hidden: boolean; toggle: () => void; money: (cents: number | null, compact?: boolean) => string };
const Context = createContext<Privacy | null>(null);

/** Hide-values switch for every money amount, remembered across launches (the web app's P key). */
export function PrivacyProvider({ children }: { children: ReactNode }) {
  const [hidden, setHidden] = useState(false);
  useEffect(() => { void financeStore.hidden().then(setHidden); }, []);
  const toggle = useCallback(() => setHidden(value => { void financeStore.saveHidden(!value); return !value; }), []);
  const value = useMemo<Privacy>(() => ({ hidden, toggle, money: (cents, compact) => (hidden ? MASK : money(cents, compact)) }), [hidden, toggle]);
  return <Context.Provider value={value}>{children}</Context.Provider>;
}

export function usePrivacy(): Privacy {
  const value = useContext(Context);
  if (!value) throw new Error("usePrivacy needs a PrivacyProvider");
  return value;
}
