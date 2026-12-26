import type { FinanceData } from "./data";

export function coverageLabel(data: FinanceData, month: string) {
  const row = data.spending.monthly.find(row => row.month === month);
  if (!row?.partial) return { short: "Complete collected month", comparison: "", reasons: [] };
  const last = new Date(`${month}-01T12:00:00Z`);
  last.setUTCMonth(last.getUTCMonth() + 1, 0);
  const current = last.toISOString().slice(0, 10) > data.spending.as_of;
  return { short: current ? "So far" : "Partial coverage",
    comparison: current ? "Month in progress · full-month comparison paused" :
      "Incomplete source coverage · full-month comparison paused",
    reasons: row.coverage_reasons ?? ["Incomplete or month-to-date source records"] };
}
