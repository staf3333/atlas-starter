"use client";

import React from "react";
import type { FinanceData } from "../../../lib/finance/data";
import type { FinanceLocation } from "../../../lib/finance/navigation";
import { categoryLabel } from "../../../lib/categories";
import { dateLabel, dateTimeLabel, monthLabel, observationLabel } from "../../../lib/finance/format";
import { categoryTotals, monthlySpendingStatus, personalTransactions, priorMonths, spendingComparison } from "../../../lib/finance/spending";
import { coverageLabel } from "../../../lib/finance/coverage";
import { DataTable } from "../shared/ui";
import { DetailsDialog, DetailTabs } from "../shared/details-dialog";
import { Money, PrivateText, usePrivacy } from "../shared/privacy";

export type SpendingDetail = "chart" | "cash" | "merchants" | "coverage";
const TABS: { value: SpendingDetail; label: string }[] = [
  { value: "chart", label: "Chart & averages" }, { value: "cash", label: "Cash flow" },
  { value: "merchants", label: "Merchants" }, { value: "coverage", label: "Coverage" }
];

export function SpendingDetails({ data, month, account, section, setSection, close, navigate, selectCategory }: {
  data: FinanceData; month: string; account: string; section: SpendingDetail | null;
  setSection: (section: SpendingDetail) => void; close: () => void;
  navigate: (location: FinanceLocation) => void; selectCategory: (name: string) => void;
}) {
  const privacy = usePrivacy(), months = data.spending.monthly.slice(-6);
  const rows = personalTransactions(data, month, account), categories = categoryTotals(rows);
  const comparison = spendingComparison(data, month, account), closed = priorMonths(data, month);
  const averages = new Map<string, number>();
  for (const prior of closed) for (const row of categoryTotals(personalTransactions(data, prior.month, account, true))) {
    averages.set(row.name, (averages.get(row.name) ?? 0) + row.value_cents / closed.length);
  }
  const merchants = new Map<string, { amount: number; count: number }>();
  for (const row of rows) {
    const previous = merchants.get(row.description) ?? { amount: 0, count: 0 };
    merchants.set(row.description, { amount: previous.amount - row.amount_cents, count: previous.count + 1 });
  }
  return <DetailsDialog title="Spending details" open={section !== null} sectionKey={section} close={close}>
    <p className="meta nf-detail-context">{monthLabel(month)} · {account === "all" ? "All accounts" : account}</p>
    <DetailTabs label="Spending detail sections" selected={section ?? "chart"} onChange={setSection} tabs={TABS} />
    {section === "chart" && <section className="nf-detail-section">
      <h3>Monthly chart data</h3>
      <p className="meta">Left bar: posted personal spending. Right bar: identified net pay. Green is at/below pay; red is above it.
        Partial coverage, missing payroll, account filters and Hide values keep spending neutral. The dashed line is the prior closed-month average.</p>
      <DataTable headers={["Month", "Posted", "Net pay", "Gap", "Comparison"]} rows={months.map(row => {
        const status = monthlySpendingStatus(data, row.month, account, privacy?.hidden ?? false);
        return [monthLabel(row.month) + (row.partial ? ` · ${coverageLabel(data, row.month).short.toLowerCase()}` : ""),
          <Money key="posted" value={status.posted} sensitive={false} />,
          status.pay === null ? "Not identified" : <Money key="pay" value={status.pay} />,
          status.pay === null ? "Not established" : <Money key="gap" value={status.pay - status.posted} />, status.note];
      })} />
      <p className="warning">This is not a full-budget or affordability verdict. Loan/tax obligations and uncleared purchases are separate.</p>
      <h3>Category averages</h3>
      {comparison.partial || comparison.uncleared || !closed.length ?
        <p className="meta">Averages need a complete selected month, settled purchases and prior complete collected months.</p> :
        <DataTable headers={["Category", "Selected month", "Prior closed-month average"]} rows={
          [...new Set([...categories.map(row => row.name), ...averages.keys()])].map(name => [
            <button key="category" type="button" className="nf-text-action" onClick={() => { selectCategory(name); close(); }}>{categoryLabel(name)}</button>,
            <Money key="current" value={categories.find(row => row.name === name)?.value_cents ?? 0} sensitive={false} />,
            <Money key="average" value={Math.round(averages.get(name) ?? 0)} sensitive={false} />
          ])
        } />}
    </section>}
    {section === "cash" && <section className="nf-detail-section">
      <h3>Obligations and unclassified cash</h3>
      {account !== "all" ? <p className="meta">Choose All accounts to inspect captured bank cash-flow totals. The account filter only covers personal purchases.</p> :
        <>
          <p className="meta">Captured cash movements, separate from personal consumption. Card bills and own-account transfers are not additional purchases.</p>
          <DataTable headers={["Month", "Debt service", "Principal", "Interest", "Taxes", "Unclassified outflows", "Asset funding"]} rows={months.map(row =>
            [monthLabel(row.month) + (row.partial ? " · partial" : ""), <Money key="debt" value={row.debt_service_cents} />,
              <Money key="principal" value={row.debt_principal_cents} />, <Money key="interest" value={row.debt_interest_cents} />,
              <Money key="tax" value={row.taxes_cents} />, <Money key="unknown" value={row.unknown_outflows_cents} />,
              <Money key="funding" value={row.asset_funding_cents} />])} />
          <h3>Bank movements</h3>
          <DataTable headers={["Month", "Inflows", "Outflows", "Net change"]} rows={months.map(row =>
            [monthLabel(row.month), <Money key="in" value={row.bank_inflows_cents} />, <Money key="out" value={row.bank_outflows_cents} />,
              <Money key="net" value={row.bank_net_change_cents} />])} />
        </>}
    </section>}
    {section === "merchants" && <section className="nf-detail-section">
      <h3>Top merchants</h3>
      <div className="nf-list">{[...merchants].filter(([, row]) => row.amount > 0)
        .sort((a, b) => b[1].amount - a[1].amount).slice(0, 8).map(([name, row]) =>
          <button type="button" key={name} onClick={() => {
            close(); navigate({ view: "transactions", filter: "all", q: name.slice(0, 80), month, ...(account === "all" ? {} : { account }) });
          }}>
            <span>{name}<small>{row.count} purchases</small></span><Money value={row.amount} sensitive={false} /></button>)}</div>
      {!merchants.size && <p className="meta">No purchases for this selection.</p>}
      <h3>Recurring purchase patterns</h3>
      <p className="meta">Repeated merchants are candidates—not confirmed subscriptions or scheduled bills. Captured accounts, not the account filter.</p>
      <DataTable headers={["Merchant", "Category", "Collected months", "Net amount"]} rows={data.spending.recurring_candidates.map(row =>
        [row.merchant, categoryLabel(row.category), row.months.length, <Money key="amount" value={row.amount_cents} sensitive={false} />])} />
    </section>}
    {section === "coverage" && <section className="nf-detail-section">
      <h3>Selected-month coverage</h3>
      <p>{coverageLabel(data, month).short}</p>
      <ul>{coverageLabel(data, month).reasons.map(reason => <li key={reason}>{reason}</li>)}</ul>
      <p className="meta">Transactions observed through {dateLabel(data.spending.as_of)}; publication {dateTimeLabel(data.generated_at)}.</p>
      <h3>Calculation boundaries</h3>
      <ul>{data.spending.limitations.map(note => <li key={note}><PrivateText>{note}</PrivateText></li>)}</ul>
      <p className="meta">{data.spending.source_row_count} source rows; {data.spending.mirrored_record_count} linked mirror records;
        {" "}{data.spending.excluded_activity_count} excluded activities—not unique-purchase counts.</p>
      <h3>Account coverage</h3>
      <DataTable headers={["Account", "Basis", "Observed / fetched", "Coverage"]} rows={data.live.coverage.map(row =>
        [`${row.provider} / ${row.account}`, row.basis, observationLabel(row.fetched), <PrivateText key="note">{row.note}</PrivateText>])} />
      <ul>{data.live.warnings.map(note => <li key={note}><PrivateText>{note}</PrivateText></li>)}</ul>
    </section>}
  </DetailsDialog>;
}
