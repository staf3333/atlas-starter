import type { FinanceData, Transaction } from "./data";
import type { CategoryGroup } from "../review";
import { PIE_COLORS } from "./pie-colors";
import { canonicalCategory } from "../categories";
import type { ReviewRow } from "../review";

export function personalTransactions(data: FinanceData, month: string, account = "all", postedOnly = false): Transaction[] {
  return data.transactions.filter(t => (t.status === "posted" || !postedOnly && t.status === "uncleared") &&
    !t.duplicate_of && data.consumption_kinds.includes(t.kind) && t.date.slice(0, 7) === month &&
    (account === "all" || `${t.provider} / ${t.account}` === account));
}

export function spendingTotal(rows: Transaction[]): number {
  return rows.reduce((n, row) => n - row.amount_cents, 0);
}

export function defaultMonth(data: FinanceData, account = "all"): string {
  const months = [...data.spending.monthly].sort((a, b) => b.month.localeCompare(a.month));
  return months.find(row => spendingTotal(personalTransactions(data, row.month, account)) > 0)?.month ??
    months[0]?.month ?? "";
}

export function priorMonths(data: FinanceData, month: string) {
  return data.spending.monthly.filter(row => !row.partial && row.month < month).slice(-6);
}

function monthPostedSpending(data: FinanceData, month: string, account: string): number {
  if (account === "all" && data.core_window && month < data.core_window.transactions_since.slice(0, 7)) {
    return data.spending.monthly.find(row => row.month === month)?.spending_cents ?? 0;
  }
  return spendingTotal(personalTransactions(data, month, account, true));
}

export function priorAverage(data: FinanceData, month: string, account: string): number | null {
  const closed = priorMonths(data, month);
  return closed.length ? Math.round(closed.reduce((n, row) =>
    n + monthPostedSpending(data, row.month, account), 0) / closed.length) : null;
}

export function categoryTotals(rows: Transaction[]) {
  const sums = new Map<string, number>();
  for (const row of rows) {
    const name = canonicalCategory(row.category);
    sums.set(name, (sums.get(name) ?? 0) - row.amount_cents);
  }
  return [...sums].map(([name, value_cents]) => ({ name, value_cents }))
    .filter(row => row.value_cents !== 0).sort((a, b) => b.value_cents - a.value_cents || a.name.localeCompare(b.name));
}

export function categoryPurchases(data: FinanceData, month: string, account: string, category: string | null): ReviewRow[] {
  const originals = new Map(data.review.transactions.map(row => [row.id, row]));
  return personalTransactions(data, month, account).filter(row =>
    category === null || canonicalCategory(row.category) === canonicalCategory(category)).map(row => {
    const original = originals.get(row.id);
    if (original) return original;
    const manual = data.review.activity.manuals.find(manual => manual.id === row.id);
    if (!manual) throw new Error("Category purchase has no original or entered record");
    return { id: manual.id, date: manual.date, description: manual.description,
      account: manual.account.replace(" / ", " "), amount_cents: -manual.amount_cents,
      kind: "expense", category: manual.category, merchant: "", editable: false, pending: false, edited: null };
  }).sort((a, b) => b.date.localeCompare(a.date) || a.id.localeCompare(b.id));
}

export function categoryColors(data: FinanceData) {
  if (data.category_order && data.category_order.length > 0) {
    return new Map(data.category_order.map((name, i) => [name, PIE_COLORS[i % PIE_COLORS.length]]));
  }
  return new Map(categoryTotals(data.transactions.filter(t => t.status === "posted" && !t.duplicate_of &&
    data.consumption_kinds.includes(t.kind))).map((row, i) => [row.name, PIE_COLORS[i % PIE_COLORS.length]]));
}

export function categoryGroup(name: string, groups: CategoryGroup[]): string {
  name = canonicalCategory(name);
  if (name.startsWith("Shared & other / ")) return "Other";
  return groups.find(g => g.categories.includes(name) || name.startsWith(`${g.name} / `))?.name ?? "Other";
}

export function spendingComparison(data: FinanceData, month: string, account: string) {
  const row = data.spending.monthly.find(r => r.month === month);
  const transactions = personalTransactions(data, month, account);
  const total = spendingTotal(transactions), average = priorAverage(data, month, account);
  const uncleared = spendingTotal(transactions.filter(t => t.status === "uncleared"));
  const delta = row && !row.partial && !uncleared && average !== null ? total - average : null;
  const pay = account === "all" && row && row.payroll_cents > 0 ? row.payroll_cents : null;
  return { total, average, uncleared, delta, pay, gap: pay === null ? null : pay - total, partial: row?.partial ?? true };
}

export const SPENDING_CAP_STORAGE_KEY = "atlas_spending_monthly_cap_cents";

export function parseSpendingCap(raw: string | null | undefined): number | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) return null;
  const cents = Number(trimmed);
  return Number.isSafeInteger(cents) && cents > 0 && cents <= 100_000_000_00 ? cents : null;
}

export type SpendingPace = {
  month: string;
  postedCents: number;
  targetCents: number;
  targetSource: "custom" | "average" | "pay";
  targetLabel: string;
  isPartial: boolean;
  daysInMonth: number;
  elapsedDays: number;
  daysRemaining: number;
  calendarPct: number;
  spentPct: number;
  fillPct: number;
  expectedByNowCents: number;
  paceDeltaPct: number;
  remainingCents: number;
  safeDailyBurnCents: number;
  tone: "on_track" | "ahead" | "over";
};

/** Computes a month-to-date spending pace indicator against a local cap, prior closed-month average, or identified net pay. */
export function spendingPace(
  data: FinanceData,
  month: string,
  account = "all",
  customCapCents: number | null = null
): SpendingPace | null {
  const match = /^(\d{4})-(\d{2})$/.exec(month);
  if (!match) return null;
  const year = Number(match[1]), monthNum = Number(match[2]);
  const daysInMonth = new Date(Date.UTC(year, monthNum, 0)).getUTCDate();
  const row = data.spending.monthly.find(r => r.month === month);
  const postedCents = Math.max(0, spendingTotal(personalTransactions(data, month, account, true)));
  const avg = priorAverage(data, month, account);
  const pay = account === "all" && row && row.payroll_cents > 0 ? row.payroll_cents : null;

  let targetCents: number | null = null;
  let targetSource: SpendingPace["targetSource"] = "average";
  let targetLabel = "Prior monthly avg";
  if (customCapCents !== null && Number.isSafeInteger(customCapCents) && customCapCents > 0) {
    targetCents = customCapCents;
    targetSource = "custom";
    targetLabel = "Local monthly cap";
  } else if (avg !== null && avg > 0) {
    targetCents = avg;
    targetSource = "average";
    targetLabel = "Prior monthly avg";
  } else if (pay !== null && pay > 0) {
    targetCents = pay;
    targetSource = "pay";
    targetLabel = "Identified net pay";
  }
  if (targetCents === null) return null;

  const isPartial = row?.partial ?? true;
  let elapsedDays = daysInMonth;
  if (isPartial) {
    const asOf = data.spending.as_of;
    if (asOf && asOf.slice(0, 7) === month) {
      const day = Number(asOf.slice(8, 10));
      if (Number.isInteger(day) && day >= 1) elapsedDays = Math.min(daysInMonth, day);
    }
  }
  const daysRemaining = Math.max(0, daysInMonth - elapsedDays);
  const calendarPct = (elapsedDays / daysInMonth) * 100;
  const spentPct = (postedCents / targetCents) * 100;
  const fillPct = Math.min(100, Math.max(0, spentPct));
  const expectedByNowCents = Math.round((targetCents * elapsedDays) / daysInMonth);
  const paceDeltaPct = spentPct - calendarPct;
  const remainingCents = targetCents - postedCents;
  const safeDailyBurnCents = daysRemaining > 0 && remainingCents > 0 ? Math.floor(remainingCents / daysRemaining) : 0;
  const tone: SpendingPace["tone"] = postedCents > targetCents
    ? "over"
    : isPartial && paceDeltaPct > 5
      ? "ahead"
      : "on_track";

  return {
    month,
    postedCents,
    targetCents,
    targetSource,
    targetLabel,
    isPartial,
    daysInMonth,
    elapsedDays,
    daysRemaining,
    calendarPct,
    spentPct,
    fillPct,
    expectedByNowCents,
    paceDeltaPct,
    remainingCents,
    safeDailyBurnCents,
    tone
  };
}

export function monthlySpendingStatus(data: FinanceData, month: string, account = "all", hidePay = false) {
  const row = data.spending.monthly.find(row => row.month === month);
  const posted = monthPostedSpending(data, month, account);
  const pay = account === "all" && row && row.payroll_cents > 0 ? row.payroll_cents : null;
  const neutral = (note: string) => ({ posted, pay, status: "neutral" as const, color: "var(--chart-9)", note });
  if (hidePay) return neutral("Net-pay comparison hidden");
  if (account !== "all") return neutral("Selected account · net-pay comparison unavailable");
  if (!row || row.partial) return neutral("Incomplete month or source coverage · net-pay comparison paused");
  if (pay === null) return neutral("Net pay not identified");
  return { posted, pay, status: posted > pay ? "over" as const : "within" as const,
    color: posted > pay ? "var(--negative)" : "var(--positive)",
    note: posted > pay ? "Posted personal spending exceeds identified net pay" :
      posted === pay ? "Posted personal spending equals identified net pay" : "Posted personal spending is within identified net pay" };
}
