/** Pure view-model for the Flows screen, built on the web app's flow model and its phone-sized stage builder. */
import type { FinanceData, HistoricalPeriod, HistoryFlows as MaybeHistoryFlows } from "atlas-finance/data";
import { bankFlows, budgetFlows, buildMobileFlowStages, comparisonPeriods, type MobileFlowModel } from "atlas-finance/flows";
import { chartColor, dateLabel, monthLabel } from "atlas-finance/format";

type HistoryFlows = NonNullable<MaybeHistoryFlows>;

export type FlowScale = "total" | "month";

export type FlowsModel = {
  options: { key: string; label: string }[];
  activeKey: string;
  intro: string;
  assumptions: string;
  scale: FlowScale;
  partialMonths: string[];
  budget: MobileFlowModel | null;
  /** Why `budget` is missing: the web app refuses to assume a zero for an unverified payroll figure, and so do we. */
  budgetProblem: string | null;
  bank: MobileFlowModel;
  comparison: null | { isYtd: boolean; beforeYear: number; afterYear: number; labels: string[]; before: number[]; after: number[]; partialNotes: string[] };
};

const periodLabel = (history: HistoryFlows, name: string) => {
  const p = history.periods[name];
  const count = `${p.months.length} ${p.months.length === 1 ? "month" : "months"}`;
  return p.live ? `${p.year} YTD · ${count} (live)` : `${p.year} · ${count} (verified)`;
};

/** The period the web app opens first: the live YTD if there is one, else the matched year, else the latest. */
export function defaultPeriodKey(history: HistoryFlows): string {
  const keys = Object.keys(history.periods);
  const live = keys.filter(name => history.periods[name]?.live != null || name.endsWith("_ytd"));
  const ytd = live.find(name => history.periods[name]?.payroll_investments != null) ?? live[0];
  const matched = `${history.as_of.slice(0, 4)}_matched`;
  return ytd ?? (keys.includes(matched) ? matched : keys.at(-1) ?? "");
}

function introFor(period: HistoricalPeriod): string {
  if (!period.live) return "Historical exports · before current reimbursement adjustments. Periods are matched, not a live budget.";
  return period.live.verified_through
    ? `Live YTD · verified exports through ${dateLabel(period.live.verified_through)} plus posted Plaid activity (after edits & reimbursements) through ${dateLabel(period.end)}.`
    : `Live YTD · posted Plaid activity (after edits & reimbursements) through ${dateLabel(period.end)}.`;
}

const ASSUMPTIONS = "Employer contributions are retirement wealth. Savings is income not used by captured expenses, loan payments or extra taxes; it is not a verified retained-investment amount. Shares sold is an inferred funding allocation, not trade evidence.";

export function flowsModel(data: FinanceData, history: HistoryFlows, key: string | null, scale: FlowScale, subcategories: boolean): FlowsModel | null {
  const keys = Object.keys(history.periods);
  const preferred = defaultPeriodKey(history);
  const activeKey = key && history.periods[key] ? key : history.periods[preferred] ? preferred : keys[0];
  const period = activeKey ? history.periods[activeKey] : undefined;
  if (!period) return null;
  const divisor = scale === "month" ? Math.max(1, period.months.length) : 1;
  let budget: ReturnType<typeof budgetFlows> = null, budgetProblem: string | null = null;
  try {
    budget = budgetFlows(period, data.review.categoryGroups);
    if (!budget) budgetProblem = "Verified payroll totals are unavailable for this period. No zero is assumed.";
  } catch (error) {
    budgetProblem = `The cash-flow breakdown can't be built for this period: ${error instanceof Error ? error.message : "unknown problem"}.`;
  }
  const comparison = comparisonPeriods(history, activeKey);
  return {
    options: keys.map(name => ({ key: name, label: periodLabel(history, name) })),
    activeKey, intro: introFor(period),
    assumptions: ASSUMPTIONS + (period.live ? " In live YTD, post-paystub Plaid deposits enter Net income directly as observed net cash rather than estimated gross pay." : ""),
    scale, partialMonths: period.months.filter(row => row.partial).map(row => monthLabel(row.month, true)),
    budget: budget ? buildMobileFlowStages(budget, subcategories, divisor) : null, budgetProblem,
    bank: buildMobileFlowStages(bankFlows(period), false, divisor),
    comparison: comparison ? {
      isYtd: comparison.isYtd, beforeYear: comparison.before.year, afterYear: comparison.after.year,
      labels: comparison.before.months.map(row => monthLabel(row.month, true)),
      before: comparison.before.months.map(row => row.spending),
      after: comparison.before.months.map((_, i) => comparison.after.months[i]?.spending ?? 0),
      partialNotes: comparison.before.months.map((_, i) => comparison.after.months[i]?.partial ? `${comparison.after.year} partial through ${dateLabel(comparison.after.end)}` : "")
    } : null
  };
}

/** The web app's nine theme colors (themes.css), for flow items that name one as `var(--chart-N)` or by legacy hex. */
export const CHART_PALETTE = {
  dark: ["#5c9ce6", "#a0a7b2", "#45b686", "#e2a93b", "#56b6c2", "#c788a8", "#e86335", "#7da0c4", "#8c959c"],
  light: ["#366fb3", "#666c74", "#1f6f50", "#9e6a0a", "#2c7a84", "#9a5578", "#d14b1d", "#4f7296", "#78756c"]
} as const;

export function flowColor(color: string, scheme: "dark" | "light", negative = "#c62828"): string {
  const resolved = chartColor(color);
  const slot = /^var\(--chart-(\d)\)$/.exec(resolved);
  if (slot) return CHART_PALETTE[scheme][Number(slot[1]) - 1] ?? CHART_PALETTE[scheme][8];
  if (resolved === "var(--negative)") return negative;
  return /^#[0-9a-f]{3,8}$/i.test(resolved) ? resolved : CHART_PALETTE[scheme][8];
}
