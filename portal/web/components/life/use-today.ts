"use client";

import { useEffect, useState } from "react";
import { localDateKey } from "../../lib/life/analytics";

/** The browser's own calendar day, which can differ from the server's near midnight. */
export function useToday(initial: string): string {
  const [today, setToday] = useState(initial);
  useEffect(() => {
    const sync = () => setToday(localDateKey());
    sync();
    const timer = window.setInterval(sync, 60_000);
    document.addEventListener("visibilitychange", sync);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", sync);
    };
  }, []);
  return today;
}
