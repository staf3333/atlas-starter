import type { Metadata } from "next";
import { requireOwner } from "../../lib/access";
import { environmentConfig } from "../../lib/auth";
import { readFocusState } from "../../lib/focus/read-state";
import { extractOpenFocusTasks } from "../../lib/focus/linked-tasks";
import { readLifeVersion } from "../../lib/publication";
import { FocusApp } from "../../components/focus/focus-app";
import "../../components/focus/focus.css";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Atlas Focus | Atlas",
  description: "Focus Keeper Pomodoro timer, streaks, sprint tracker, and study analytics."
};

function defaultTodayKey(): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/New_York",
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  }).format(new Date());
}

export default async function FocusPage() {
  await requireOwner();
  const [initial, lifePublished] = await Promise.all([
    readFocusState(),
    readLifeVersion().catch(() => null)
  ]);
  const initialTasks = extractOpenFocusTasks(lifePublished?.data ?? null);
  return (
    <FocusApp
      initial={initial}
      local={environmentConfig().mode === "local"}
      initialToday={defaultTodayKey()}
      initialTasks={initialTasks}
    />
  );
}
