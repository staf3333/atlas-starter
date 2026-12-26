import { useCallback, useState } from "react";
import { useDrillsStore, useFinanceStore, useFocusStore, useLearnStore, useLifeStore } from "@/stores";

/** Sync state across every workspace, and one call that refreshes them all. Home's strip and Account share it. */
export function useSync() {
  const focus = useFocusStore(), life = useLifeStore(), drills = useDrillsStore(), learn = useLearnStore(), finance = useFinanceStore();
  const [syncing, setSyncing] = useState(false);
  const pending = focus.timer.waiting + life.waiting + drills.waiting + learn.waiting;
  const offline = focus.offline || life.offline || drills.offline || learn.offline || finance.offline;
  const refreshAll = useCallback(async () => {
    setSyncing(true);
    await Promise.allSettled([focus.refresh(), life.refresh(), drills.refresh(), learn.refresh(), finance.refresh()]);
    setSyncing(false);
  }, [focus, life, drills, learn, finance]);
  return { pending, offline, syncing, refreshAll };
}
