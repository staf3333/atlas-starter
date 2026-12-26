import { useCallback, useMemo, useState, type ReactNode } from "react";
import { QuickContext } from "@/components/quick/quick-context";
import { QuickSheet } from "@/components/quick/quick-sheet";

/** Owns the quick-jump sheet. Mounted once for the signed-in app; any header's search button opens it. */
export function QuickProvider({ children }: { children: ReactNode }) {
  const [visible, setVisible] = useState(false);
  const open = useCallback(() => setVisible(true), []);
  const close = useCallback(() => setVisible(false), []);
  const value = useMemo(() => ({ open, close }), [open, close]);
  return <QuickContext.Provider value={value}>{children}<QuickSheet visible={visible} onClose={close} /></QuickContext.Provider>;
}
