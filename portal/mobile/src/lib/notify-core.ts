import type { FocusMode } from "atlas-focus/types";

/** What the notification says when `mode` finishes. */
export function endNotification(mode: FocusMode, round: number, roundsPerCycle: number): { title: string; body: string } {
  if (mode === "focus") {
    const longBreak = round + 1 >= roundsPerCycle;
    return { title: "Focus session complete", body: longBreak ? "Cycle done. Time for a long break." : "Nice work. Take a short break." };
  }
  return { title: mode === "long_break" ? "Long break over" : "Break over", body: "Ready for the next focus session?" };
}

/** A notification only makes sense for a running timer that ends at least a second from now. */
export const notifyAt = (status: string, targetEndAt: number | null, now: number): number | null =>
  status === "running" && targetEndAt !== null && targetEndAt - now >= 1000 ? targetEndAt : null;
