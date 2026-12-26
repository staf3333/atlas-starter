"use client";

import React, { useState } from "react";
import type { FinanceData, HistoricalPeriod } from "../../../lib/finance/data";
import { bankFlows, budgetFlows, comparisonPeriods } from "../../../lib/finance/flows";
import { dateLabel, monthLabel } from "../../../lib/finance/format";
import { Card, DataTable, Disclosure, Segments } from "../shared/ui";
import { Money, PrivateText } from "../shared/privacy";
import { BarChart, Donut } from "../shared/charts";
import { ResponsiveFlow, FlowList } from "./sankey";
import { CategoryComparison, HistoricalPurchases } from "./category-comparison";
import { Dropdown } from "../shared/dropdown";

export function FlowsView({ data }: { data: FinanceData }) {
  const history = data.history_flows;
  const keys = history ? Object.keys(history.periods) : [];
  const liveKeys = keys.filter(name => history?.periods[name]?.live != null || name.endsWith("_ytd"));
  const ytdKey = liveKeys.find(name => history?.periods[name]?.payroll_investments != null) ?? liveKeys[0];
  const matchedKey = `${history?.as_of.slice(0, 4)}_matched`;
  const preferred = ytdKey ?? (keys.includes(matchedKey) ? matchedKey : keys.at(-1) ?? "");
  const [key, setKey] = useState(preferred);
  const [mode, setMode] = useState<"total" | "month">("total"), [categories, setCategories] = useState(false);
  const [selected, setSelected] = useState<{ categories: string[]; periods: HistoricalPeriod[] } | null>(null);
  if (!history) return <Card title="Flows"><p className="warning">Historical exports have not been imported.</p></Card>;
  const activeKey = history.periods[key] ? key : (history.periods[preferred] ? preferred : keys[0]);
  const period = history.periods[activeKey];
  if (!period) return <Card title="Flows"><p className="warning">No historical period is available.</p></Card>;
  const budget = budgetFlows(period, data.review.categoryGroups), bank = bankFlows(period);
  const divisor = mode === "month" ? period.months.length : 1;
  const partialMonths = period.months.filter(row => row.partial).map(row => monthLabel(row.month, true));
  const comparison = comparisonPeriods(history, activeKey);
  const before = comparison?.before, after = comparison?.after;
  const closed = new Set(data.spending.monthly.filter(row => !row.partial).map(row => row.month));
  const funding = new Map<string, number>();
  for (const row of data.transactions.filter(row => closed.has(row.date.slice(0, 7)) &&
      data.bank_providers.includes(row.provider) && row.status === "posted" && row.amount_cents > 0)) {
    const label = row.category === "Reimbursements" ? "Reimbursements" :
      row.kind === "income" ? row.category === "Payroll take-home" ? "Paycheck cash" : "Bank interest / bonuses" :
        row.kind === "asset_funding" ? "Own-asset sale funding" :
          row.kind === "internal_transfer" ? "Own-account transfer legs" : "Unclassified receipts";
    funding.set(label, (funding.get(label) ?? 0) + row.amount_cents);
  }
  const periodOptionLabel = (name: string) => {
    const p = history.periods[name];
    const count = `${p.months.length} ${p.months.length === 1 ? "month" : "months"}`;
    return p.live ? `${p.year} YTD · ${count} through ${dateLabel(p.end)} (live)` :
      `${p.year} · ${count} through ${dateLabel(p.end)} (verified)`;
  };
  return <>
    <h1>Flows</h1><p className="meta">{period.live ?
      (period.live.verified_through ?
        `Live YTD · verified exports through ${dateLabel(period.live.verified_through)} plus posted Plaid activity (after edits & reimbursements) through ${dateLabel(period.end)}.` :
        `Live YTD · posted Plaid activity (after edits & reimbursements) through ${dateLabel(period.end)}.`) :
      "Historical exports · before current reimbursement adjustments. Periods are matched, not a live budget."}</p>
    <div className="nf-filters nf-flows-filters"><label>Period<Dropdown label="Flow period" value={activeKey} onChange={setKey}
      options={keys.map(name => ({ value: name, label: periodOptionLabel(name) }))} /></label>
      <Segments label="Flow scale" selected={mode} onChange={setMode}
        options={[{ value: "total", label: "Period total" }, { value: "month", label: "Average month" }]} />
      <button type="button" aria-pressed={categories} onClick={() => setCategories(value => !value)}>Subcategories</button>
    </div>
    <div className="nf-grid">
      <Card title="Where the money goes" className="nf-full">
        {budget ? <>
          <ResponsiveFlow model={budget} divisor={divisor} categories={categories}
            onCategory={names => setSelected({ categories: names, periods: [period] })} />
          <Disclosure title="Text breakdown"><FlowList model={budget} divisor={divisor}
            onCategory={names => setSelected({ categories: names, periods: [period] })} /></Disclosure>
          <p className="meta">{period.live ? <>
            Verified paystub gross, taxes, 401(k), HSA, ESPP, and RSU vests through {period.payroll_investments ? dateLabel(period.payroll_investments.date) : "not recorded"};
            {" "}live Plaid {period.live.post_cutoff_payroll_cash_cents > 0 ?
              <>net paychecks (<Money value={period.live.post_cutoff_payroll_cash_cents} />) and </> :
              "spending (no post-paystub paychecks identified yet) and "}
            expenses through {dateLabel(period.end)}.
            {mode === "month" && ` Divided by ${period.months.length} months${partialMonths.length ? ` (${partialMonths.join(", ")} partial)` : ""}.`}
            {" "}Post-paystub gross salary, tax lines, 401(k)/HSA/ESPP deductions, and any new RSU vests are not observed by Plaid and are not estimated here.
          </> : <>
            Verified paystub totals through {period.payroll_investments ? dateLabel(period.payroll_investments.date) : "not recorded"}; expenses through {dateLabel(period.end)}.
            {mode === "month" && ` Divided by ${period.months.length} collected months.`}
            {" "}RSU vests count at vest value. ESPP and delivered RSU shares fund spending when sold—not additional income.
          </>}</p>
          <Disclosure title="Flow assumptions"><p className="warning">Employer contributions are retirement wealth. Savings is income not used by captured expenses,
            loan payments or extra taxes; it is not a verified retained-investment amount. Shares sold is an inferred funding allocation, not trade evidence.
            {period.live ? " In live YTD, post-paystub Plaid deposits enter Net income directly as observed net cash rather than estimated gross pay." : ""}</p>
            <DataTable headers={["Allocation", "Period value"]} rows={[["From savings", <Money key="funding" value={budget.fromSavings} />],
              ["Shares inferred sold to fund needs", <Money key="sold" value={budget.sold} />]]} /></Disclosure>
        </> : <p className="warning">Verified payroll totals are unavailable for this period. No zero is assumed.</p>}
      </Card>
      {comparison && before && after && <>
        <Card title={comparison.isYtd ? "YTD monthly spending" : "Matched monthly spending"} className="nf-full">
          <BarChart label={comparison.isYtd ? "YTD monthly spending by year" : "Matched monthly spending by year"}
            labels={before.months.map(row => monthLabel(row.month, true))}
            notes={before.months.map((_, i) => after.months[i]?.partial ?
              `${after.year} partial through ${dateLabel(after.end)}` : "")}
            series={[{ label: String(before.year), color: "#58a6ff", values: before.months.map(row => row.spending) },
              { label: String(after.year), color: "#bc8cff", values: after.months.map(row => row.spending) }]} />
          {comparison.isYtd && after.months.some(row => row.partial) && <p className="meta">
            {after.months.filter(row => row.partial).map(row => `${monthLabel(row.month)} is partial through ${dateLabel(after.end)}`).join("; ")}.
            {after.live?.verified_through ? ` Months after ${dateLabel(after.live.verified_through)} use live Plaid spending after category edits and reimbursements.` : ""}
          </p>}
          <Disclosure title="Monthly data"><DataTable headers={["Month", String(before.year), String(after.year), "Change"]} rows={before.months.map((row, i) =>
            [monthLabel(row.month, true) + (after.months[i]?.partial ? " · partial" : ""), <Money key="old" value={row.spending} sensitive={false} />,
              <Money key="new" value={after.months[i]?.spending ?? null} sensitive={false} />,
              <Money key="delta" value={after.months[i] ? after.months[i].spending - row.spending : null} sensitive={false} />])} /></Disclosure>
        </Card>
        <CategoryComparison before={before} after={after} catalog={data.review.categoryGroups} isYtd={comparison.isYtd}
          onSelect={(names, year) => setSelected({ categories: names,
            periods: year === before.year ? [before] : year === after.year ? [after] : [before, after] })} />
        {comparison.hasChannelTotals && <Card className="nf-full"><Disclosure title={comparison.isYtd ? "YTD period totals" : "Matched-period totals"}><DataTable headers={["Channel", String(before.year), String(after.year), "Change"]} rows={
          (["spending", "payroll_cash", "asset_receipts", "debt_service"] as const).map(field => [
            field.replaceAll("_", " "), <Money key="before" value={before.totals_cents[field]} sensitive={field !== "spending"} />,
            <Money key="after" value={after.totals_cents[field]} sensitive={field !== "spending"} />,
            <Money key="change" value={after.totals_cents[field] - before.totals_cents[field]} sensitive={field !== "spending"} />
          ])
        } /></Disclosure></Card>}
      </>}
      <Card className="nf-full"><Disclosure title={period.live ? "YTD bank cash routing" : "Historical bank cash routing"}>
        <ResponsiveFlow model={bank} divisor={divisor} />
        <Disclosure title="Text breakdown"><FlowList model={bank} divisor={divisor} /></Disclosure>
        <p className="meta">Actual bank movements, including transfers, card settlements and asset-sale funding. These are not all earnings or purchases.</p>
        <DataTable headers={["Receipt / net draw", "Value", "Use / net increase", "Value"]} rows={Array.from({
          length: Math.max(period.bank_sources.length, period.bank_uses.length)
        }, (_, i) => [period.bank_sources[i]?.name ?? "", <Money key="source" value={period.bank_sources[i]?.value_cents ?? null} />,
          period.bank_uses[i]?.name ?? "", <Money key="use" value={period.bank_uses[i]?.value_cents ?? null} />])} />
      </Disclosure></Card>
      <Card className="nf-full"><Disclosure title="Payroll, investments and loan evidence">
        <DataTable headers={["Observed channel", "Value"]} rows={period.payroll_investments?.rows.map(row =>
          [row.name, <Money key="value" value={row.value_cents} />]) ?? []} />
        <p className="meta"><PrivateText>{period.payroll_investments?.note ?? "Payroll investment channels are not verified."}</PrivateText></p>
        <DataTable headers={["Investment activity", "Value", "Records"]} rows={[
          ...period.sofi_invest.rows.map(row => [`SoFi: ${row.name}`, <Money key="value" value={row.value_cents} />, row.count]),
          ...period.fidelity.rows.map(row => [`Fidelity: ${row.name}`, <Money key="value" value={row.value_cents} />, row.count])
        ]} /><p className="meta"><PrivateText>{`${period.sofi_invest.note} ${period.fidelity.note}`}</PrivateText></p>
        <p className="meta">{period.loan_bill_match ?
          `${period.loan_bill_match.matched_bank_debits} of ${period.loan_bill_match.bank_debits} captured loan debits match a bill. ${period.loan_bill_match.note}` :
          "Servicer and bank payment evidence are not counted as two expenses."}</p>
      </Disclosure></Card>
      <Card className="nf-full"><Disclosure title="Current captured bank receipts">
        <Donut rows={[...funding].map(([name, value_cents]) => ({ name, value_cents }))} label="Closed-month bank cash" />
        <BarChart label="Captured bank inflows and outflows" labels={data.spending.monthly.slice(-6).map(row => monthLabel(row.month, true))}
          series={[{ label: "Bank inflows", color: "#3ecf8e", sensitive: true, values: data.spending.monthly.slice(-6).map(row => row.bank_inflows_cents) },
            { label: "Bank outflows", color: "#58a6ff", sensitive: true, values: data.spending.monthly.slice(-6).map(row => row.bank_outflows_cents) }]} />
        <DataTable headers={["Month", "Bank inflows", "Bank outflows", "Net movement"]} rows={data.spending.monthly.map(row =>
          [monthLabel(row.month) + (row.partial ? " · partial" : ""), <Money key="in" value={row.bank_inflows_cents} />,
            <Money key="out" value={row.bank_outflows_cents} />, <Money key="net" value={row.bank_net_change_cents} />])} />
      </Disclosure></Card>
      <Card className="nf-full"><Disclosure title="Historical coverage and uncertainty">
        <p>Unresolved movements: <Money value={period.unresolved_cents} /></p>
        <ul>{history.coverage.map(note => <li key={note}><PrivateText>{note}</PrivateText></li>)}</ul>
      </Disclosure></Card>
    </div>
    {selected && <HistoricalPurchases periods={selected.periods} categories={selected.categories} close={() => setSelected(null)} />}
  </>;
}
