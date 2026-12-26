/** Pure view-model helpers for the Finance screens, built on the web app's own finance code. */
import type { FinanceData } from "atlas-finance/data";
import { filterRows, merchantLabel, needsReview, type Filter, type Review, type ReviewRow } from "atlas-lib/review";
import { netWorthPoints } from "atlas-finance/accounts";
import { PIE_PALETTE } from "atlas-finance/pie-colors";
import { categoryTotals, defaultMonth, personalTransactions, spendingPace, type SpendingPace } from "atlas-finance/spending";

export const monthsOf = (data: FinanceData): string[] => [...new Set(data.spending.monthly.map(row => row.month))].sort();

export const initialMonth = (data: FinanceData): string => defaultMonth(data);

/** The month before or after `month` among months that have data, or the same month at the ends. */
export function shiftMonth(months: readonly string[], month: string, step: -1 | 1): string {
  const index = months.indexOf(month);
  return months[Math.min(months.length - 1, Math.max(0, (index === -1 ? months.length - 1 : index) + step))] ?? month;
}

export type CategoryRow = { name: string; cents: number; fraction: number; color: { dark: string; light: string } };

/** Posted personal spending by category for a month, largest first, with the web app's stable per-category colors. */
export function categoryRows(data: FinanceData, month: string): CategoryRow[] {
  const rows = categoryTotals(personalTransactions(data, month, "all", true)).filter(row => row.value_cents > 0);
  const order = data.category_order ?? [];
  const top = rows[0]?.value_cents || 1;
  return rows.map(row => {
    const index = order.indexOf(row.name);
    const slot = index === -1 ? rows.findIndex(r => r.name === row.name) : index;
    return { name: row.name, cents: row.value_cents, fraction: row.value_cents / top, color: PIE_PALETTE[slot % PIE_PALETTE.length] };
  });
}

export function recentSpending(data: FinanceData, month: string, limit = 8) {
  return personalTransactions(data, month, "all", false)
    .sort((a, b) => b.date.localeCompare(a.date) || a.id.localeCompare(b.id)).slice(0, limit);
}

export const paceFor = (data: FinanceData, month: string): SpendingPace | null => spendingPace(data, month, "all", null);

export type NetWorthTrend = { values: number[]; latest: number; change: number; since: string };

export function netWorthTrend(data: FinanceData, days = 90): NetWorthTrend | null {
  const points = netWorthPoints(data, "net-worth", days);
  if (points.length === 0) return null;
  return { values: points.map(p => p.value), latest: points.at(-1)!.value, change: points.at(-1)!.value - points[0].value, since: points[0].date };
}

/** What every hidden amount shows. Contains no digits, so nothing about a value leaks. */
export const MASK = "••••";

export type { Filter, ReviewRow };

export type DayGroup = { date: string; rows: ReviewRow[] };

/** Rows matching the web app's filter and search, newest first, grouped by day. */
export function transactionGroups(review: Review, filter: Filter, query: string): { groups: DayGroup[]; total: number } {
  const rows = filterRows(review.transactions, filter, query)
    .sort((a, b) => b.date.localeCompare(a.date) || a.id.localeCompare(b.id));
  const groups: DayGroup[] = [];
  for (const row of rows) {
    const last = groups.at(-1);
    if (last?.date === row.date) last.rows.push(row);
    else groups.push({ date: row.date, rows: [row] });
  }
  return { groups, total: rows.length };
}

/** Keeps the first `limit` rows across day groups, so long histories stay fast to render. */
export function limitGroups(groups: DayGroup[], limit: number): DayGroup[] {
  const out: DayGroup[] = [];
  let left = limit;
  for (const group of groups) {
    if (left <= 0) break;
    out.push({ date: group.date, rows: group.rows.slice(0, left) });
    left -= group.rows.length;
  }
  return out;
}

export const rowNeedsReview = needsReview;
export const rowMerchant = (row: ReviewRow) => merchantLabel(row.merchant) || row.description;
