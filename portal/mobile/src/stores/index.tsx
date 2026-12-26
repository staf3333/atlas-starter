import type { ReactNode } from "react";
import { DrillsProvider } from "./drills";
import { FinanceProvider } from "./finance";
import { FocusProvider } from "./focus";
import { LearnProvider } from "./learn";
import { LifeProvider } from "./life";

export { useDrillsStore } from "./drills";
export { useFinanceStore } from "./finance";
export { useFocusStore } from "./focus";
export { useLearnStore } from "./learn";
export { useLifeStore } from "./life";

/** Every workspace's data, mounted once for the signed-in app. Remounting it (a new session) resets all of it together. */
export function AppData({ children }: { children: ReactNode }) {
  return (
    <FocusProvider><LifeProvider><DrillsProvider><LearnProvider><FinanceProvider>
      {children}
    </FinanceProvider></LearnProvider></DrillsProvider></LifeProvider></FocusProvider>
  );
}
