/** Pure view-model for the Plan screen, ported from the web app's `plan-view.tsx` onto its own planning code. */
import type { FinanceData } from "atlas-finance/data";
import { cashRunway, esppSchedule, rsuEstimates, scenarioSeries, travelAllowanceUsage, type CashRunway } from "atlas-finance/planning";

export type UpcomingRow = {
  key: string; kind: "bill" | "rsu" | "espp"; date: string; label: string; status: string;
  amountCents: number | null;
  /** RSU rows: gross shares as published, plus the estimated net after withholding. */
  shares: string | null; netSharesText: string | null; netValueCents: number | null;
  /** ESPP rows: estimated amount contributed and shares. */
  contributedCents: number | null; estimatedSharesText: string | null;
};

export type PlanModel = {
  readiness: { headroomCents: number | null; missing: string[]; planningDate: string | null };
  runway: CashRunway | null;
  cashPlanSaved: boolean;
  upcoming: UpcomingRow[];
  upcomingNote: string;
  travel: {
    annualCents: number | null; start: string | null; end: string | null; captured: boolean; spentCents: number | null;
    remainingCents: number | null; uncommittedCashCents: number | null; pct: number | null; note: string; warn: boolean;
  };
  milestone: { goalCents: number | null; status: string; horizonYears: number | null; lines: { name: string; values: number[] }[] };
};

export function planModel(data: FinanceData): PlanModel {
  const control = data.control_center, budget = data.profile.travel, travel = control.travel;
  const usage = travelAllowanceUsage(data), rsu = rsuEstimates(data), espp = esppSchedule(data);

  const rows: UpcomingRow[] = [
    ...control.bills.map((row, i): UpcomingRow => ({ key: `bill-${i}-${row.date}`, kind: "bill", date: row.date, label: row.label, status: row.status,
      amountCents: row.value_cents, shares: null, netSharesText: null, netValueCents: null, contributedCents: null, estimatedSharesText: null })),
    ...control.stock_events.filter(row => row.status === "planned").map((row, i): UpcomingRow => {
      const estimate = row.shares !== null && rsu ? rsu.estimate(row.shares) : null;
      return { key: `rsu-${i}-${row.date}`, kind: "rsu", date: row.date, label: row.label, status: row.state, amountCents: row.value_cents,
        shares: row.shares, netSharesText: estimate?.netSharesText ?? null, netValueCents: estimate?.netValueCents ?? null,
        contributedCents: null, estimatedSharesText: null };
    }),
    ...espp.map((row, i): UpcomingRow => ({ key: `espp-${i}-${row.date}`, kind: "espp", date: row.date, label: row.label,
      status: row.capped ? "Est. ESPP (IRS cap) · not cash until sold" : "Est. ESPP (10% discount) · not cash until sold",
      amountCents: row.estimatedFmvCents, shares: null, netSharesText: null, netValueCents: null,
      contributedCents: row.contributedCents, estimatedSharesText: row.estimatedSharesText }))
  ].sort((a, b) => {
    const aFuture = a.date >= control.view_date, bFuture = b.date >= control.view_date;
    return Number(bFuture) - Number(aFuture) || a.date.localeCompare(b.date);
  }).slice(0, 5);

  const hasRsu = rows.some(row => row.kind === "rsu"), hasEspp = rows.some(row => row.kind === "espp");
  const upcomingNote = (hasRsu && rsu && rsu.withholdingRate !== null
    ? `Scheduled · not cash · est. net at ${(rsu.withholdingRate * 100).toFixed(1)}% withholding` : "Scheduled · not cash") +
    (hasEspp ? " · ESPP shares are excluded from checking runway until sold" : "");

  const remaining = usage ? usage.remainingAllowanceCents : travel.remaining_allowance_cents;
  const captured = usage?.mode === "captured";
  const travelNote = captured
    ? ((usage!.remainingAllowanceCents ?? 0) < 0 ? "Over annual allowance (live posted spend)." : `Live posted spend through ${usage!.end} · allowance is not cash.`)
    : remaining === null ? "Usage not reconciled." : remaining < 0 ? "Overcommitted — review before booking." : "Annual allowance · not cash.";

  let lines: PlanModel["milestone"]["lines"] = [];
  try {
    const maxYears = "max_years" in data.scenario_model ? data.scenario_model.max_years : 5;
    const horizon = Math.max(1, Math.min(maxYears, data.profile.horizon_years ?? 5));
    lines = scenarioSeries(data, "0", String(horizon)).series.map(series => ({ name: `${series.rate}%`, values: series.points.map(p => p.value) }));
  } catch {
    lines = [];
  }

  return {
    readiness: { headroomCents: control.readiness.headroom_cents, missing: control.readiness.missing, planningDate: control.planning_date ?? null },
    runway: cashRunway(data),
    cashPlanSaved: Boolean(control.cash_plan),
    upcoming: rows, upcomingNote,
    travel: {
      annualCents: budget?.annual_cents ?? null, start: budget?.start ?? null, end: budget?.end ?? null, captured,
      spentCents: captured ? usage!.spentCents : null, remainingCents: remaining, uncommittedCashCents: travel.uncommitted_cash_cents,
      pct: budget && budget.annual_cents > 0 && captured ? Math.min(100, Math.max(0, (usage!.spentCents / budget.annual_cents) * 100)) : null,
      note: travelNote, warn: remaining === null || remaining < 0
    },
    milestone: { goalCents: data.profile.goal_cents, status: data.profile.goal_status, horizonYears: data.profile.horizon_years, lines }
  };
}
