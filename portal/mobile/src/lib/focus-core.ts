export type FocusSession = {
  id: string; date: string; started_at: string; ended_at: string; duration_minutes: number;
  category: string; preset: string; note: string; source: "timer" | "manual";
};

const pad = (n: number) => String(n).padStart(2, "0");
export const dateKey = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

export function todayMinutes(sessions: FocusSession[], today = dateKey(new Date())) {
  return sessions.filter(s => s.date === today).reduce((sum, s) => sum + s.duration_minutes, 0);
}

/** One `upsert_session` batch, in the shape the server's `validateFocusBatch` accepts. */
export function manualSessionBatch(minutes: number, category: string, uuid: () => string, now = new Date()) {
  const start = new Date(now.getTime() - minutes * 60_000);
  return {
    ops: [{
      request_id: uuid(), action: "upsert_session" as const,
      session: {
        id: uuid(), date: dateKey(start), started_at: start.toISOString(), ended_at: now.toISOString(),
        duration_minutes: minutes, category, preset: "custom", note: "", source: "manual" as const
      }
    }]
  };
}
