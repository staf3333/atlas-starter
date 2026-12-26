/** The strip at the top of Home: nothing when all is well, otherwise one short line about connection and unsent changes. */
export function syncMessage(state: { offline: boolean; pending: number }): { text: string; tone: "warning" } | null {
  const waiting = state.pending > 0 ? `${state.pending} change${state.pending === 1 ? "" : "s"} waiting to sync` : null;
  if (state.offline) return { text: waiting ? `Offline. ${waiting}.` : "Offline. Showing saved data.", tone: "warning" };
  if (waiting) return { text: `${waiting}.`, tone: "warning" };
  return null;
}
