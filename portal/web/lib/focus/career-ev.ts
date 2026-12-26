import type { FocusSettings } from "./types";

export const MAX_EV_RATE = 100000;

export type CareerEvInputs = {
  annualLift: number | null;
  years: number | null;
  passOddsLiftPct: number | null;
  prepHours: number | null;
};

/** Accepts plain or formatted amounts such as "$50,000" or "12.5%"; null for anything else. */
export function parseEvInput(raw: string): number | null {
  const cleaned = raw.replace(/[$,%\s]/g, "");
  return /^(\d+\.?\d*|\.\d+)$/.test(cleaned) ? Number(cleaned) : null;
}

/** Annual after-tax lift × years × added pass odds ÷ prep hours, in whole dollars per hour. */
export function careerEvRate({ annualLift, years, passOddsLiftPct, prepHours }: CareerEvInputs): number | null {
  if (!annualLift || !years || !passOddsLiftPct || !prepHours) return null;
  if ([annualLift, years, passOddsLiftPct, prepHours].some(n => !Number.isFinite(n) || n < 0) || passOddsLiftPct > 100) return null;
  return Math.round(annualLift * years * passOddsLiftPct / 100 / prepHours);
}

export function evTargets(settings: Pick<FocusSettings, "daily_goal_minutes" | "sprint_target_hours" | "ev_rate_per_hour">) {
  const dailyHours = settings.daily_goal_minutes / 60;
  return {
    dailyHours,
    daily: dailyHours * settings.ev_rate_per_hour,
    sprint: settings.sprint_target_hours * settings.ev_rate_per_hour
  };
}
