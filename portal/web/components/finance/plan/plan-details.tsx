"use client";

import React from "react";
import type { FinanceData } from "../../../lib/finance/data";
import { dateLabel } from "../../../lib/finance/format";
import { esppSchedule, rsuEstimates, travelAllowanceUsage } from "../../../lib/finance/planning";
import { DetailsDialog, DetailTabs } from "../shared/details-dialog";
import { Card, DataTable } from "../shared/ui";
import { Money, PrivateText, usePrivacy } from "../shared/privacy";
import { CashBuffer, CashInputs, CashScenario } from "./cash-readiness";
import { Payroll } from "./payroll";
import { StockSchedule } from "./stock-schedule";
import { Scenarios } from "./scenarios";

export type PlanDetail = "cash" | "travel" | "events" | "payroll" | "stock" | "tools" | "context";
const TABS: { value: PlanDetail; label: string }[] = [
  { value: "cash", label: "Cash" }, { value: "travel", label: "Travel" }, { value: "events", label: "Events" }, { value: "payroll", label: "Payroll" },
  { value: "stock", label: "Stock" }, { value: "tools", label: "Tools" }, { value: "context", label: "Context" }
];

export function PlanDetails({ data, section, setSection, close }: {
  data: FinanceData; section: PlanDetail | null; setSection: (section: PlanDetail) => void; close: () => void;
}) {
  const control = data.control_center, budget = data.profile.travel, travel = control.travel, privacy = usePrivacy();
  const travelUsage = travelAllowanceUsage(data), rsu = rsuEstimates(data), espp = esppSchedule(data);
  return <DetailsDialog title="Plan details & tools" open={section !== null} sectionKey={section} close={close}>
    <DetailTabs label="Plan detail sections" tabs={TABS} selected={section ?? "cash"} onChange={setSection} />
    <section className="nf-detail-section" hidden={section !== "cash"}>
      <CashInputs data={data} />
    </section>
    <section className="nf-detail-section" hidden={section !== "travel"}>
      <h3>Travel allowance</h3>
      {budget ? <>
        <p><Money value={budget.annual_cents} /> · {dateLabel(budget.start)} to {dateLabel(budget.end)} · {travel.period_status}</p>
        <p className="meta">{budget.status} · funding source: <PrivateText>{budget.funding_source}</PrivateText></p>
        <DataTable headers={["Allowance allocation", "Value"]} rows={[
          ["Home / holiday", <Money key="home" value={budget.home_cents} />],
          ["Other travel", <Money key="other" value={budget.other_cents} />],
          ["Monthly equivalent", <Money key="monthly" value={budget.monthly_equivalent_cents} />]
        ]} />
      </> : <p className="meta">No dated allowance recorded.</p>}
      <DataTable headers={["Travel usage", "Amount"]} rows={[
        ["Cash earmarked", <Money key="funded" value={travel.funded_cash_cents} />],
        [travelUsage?.mode === "captured" ? "Captured Travel spend (live, before bookings)" : "Spent in allowance",
          <Money key="spent" value={travelUsage ? travelUsage.spentCents : travel.spent_cents} />],
        ["Unpaid bookings", <Money key="booked" value={travel.booked_cents} />],
        [travelUsage?.mode === "captured" ? "Remaining allowance (est., before bookings)" : "Remaining allowance—not cash",
          <Money key="allowance" value={travelUsage ? travelUsage.remainingAllowanceCents : travel.remaining_allowance_cents} />],
        ["Travel cash after bookings", <Money key="cash" value={travel.uncommitted_cash_cents} />]
      ]} />
      <p className="warning">Unknown usage is not zero; an allowance is not proof of funding.</p>
    </section>
    <section className="nf-detail-section" hidden={section !== "events"}>
      <h3>Bills and stock events</h3>
      <DataTable headers={["Date", "Reference", "Amount / shares", "Status", "Basis"]} rows={[
        ...control.bills.map(row => ({
          sortDate: row.date,
          cells: [dateLabel(row.date), row.label, <Money key="amount" value={row.value_cents} />, row.status,
            <PrivateText key="note">{row.note}</PrivateText>]
        })),
        ...control.stock_events.map(row => {
          const est = row.shares !== null && rsu ? rsu.estimate(row.shares) : null;
          return {
            sortDate: row.date,
            cells: [dateLabel(row.date), row.label, row.shares === null ?
              <Money key="amount" value={row.value_cents} /> : privacy?.hidden ? "••• shares" :
                est?.netSharesText ? <>{row.shares} gross (~{est.netSharesText} net{est.netValueCents !== null && <> · <Money value={est.netValueCents} compact /></>})</> :
                  `${row.shares} gross shares`,
            row.state, <PrivateText key="note">{row.note}</PrivateText>]
          };
        }),
        ...espp.map(row => ({
          sortDate: row.date,
          cells: [
            dateLabel(row.date),
            row.label,
            <span key="espp">
              ~<Money value={row.contributedCents} compact /> est. contributed · ~<Money value={row.estimatedFmvCents} compact /> est. FMV
              {row.estimatedSharesText && <> (~{privacy?.hidden ? "•••" : row.estimatedSharesText} shares)</>}
            </span>,
            row.capped ? "Est. ESPP (IRS cap) · not cash until sold" : "Scheduled · not cash until sold",
            <PrivateText key="note">{`Projected quarterly ESPP at 10% discount (${row.capped ? "capped at $22,500/yr purchase limit" : "6 checks/quarter"}). Excluded from checking cash runway.`}</PrivateText>
          ]
        }))
      ].sort((a, b) => a.sortDate.localeCompare(b.sortDate)).map(entry => entry.cells)} />
      {rsu && rsu.withholdingRate !== null && (
        <p className="meta">Estimated net RSU shares use {(rsu.withholdingRate * 100).toFixed(1)}% historical withholding &amp; <Money value={rsu.priceCents} /> ({rsu.priceSource}).</p>
      )}
      {espp.length > 0 && (
        <p className="meta"><PrivateText>Projected ESPP purchases assume a 10% discount and the IRS $22,500 annual purchase-cost cap ($25,000 FMV); shares are not cash until sold.</PrivateText></p>
      )}
      <p className="warning">Dated references—not proof of unpaid bills or available stock cash.</p>
    </section>
    <section className="nf-detail-section" hidden={section !== "payroll"}><Payroll data={data} expanded /></section>
    <section className="nf-detail-section" hidden={section !== "stock"}>
      <StockSchedule data={data} expanded />
      <Card title="Observed investment channels">
        <div className="nf-list">{data.investment_flows.components.map(row => <div key={row.name}>
          <span>{row.name}<small>{row.period}</small></span><Money value={row.value_cents} /></div>)}</div>
        <p className="warning">Inflows before later sales—not retained savings. RSU sale receipts are not new income.</p>
        <DataTable headers={["Year-to-date channel", "Observed value"]} rows={data.investment_flows.ytd_channels.map(row =>
          [row.name, <Money key="value" value={row.value_cents} />])} />
      </Card>
    </section>
    <section className="nf-detail-section nf-grid" hidden={section !== "tools"}>
      <CashScenario data={data} /><CashBuffer data={data} /><Scenarios data={data} expanded />
    </section>
    <section className="nf-detail-section" hidden={section !== "context"}>
      <h3>Recorded planning context</h3>
      <p className="nf-context"><PrivateText>{data.profile.confirmed_behavior}</PrivateText></p>
      <p className="nf-context"><PrivateText>{data.profile.projection_inputs_needed}</PrivateText></p>
      <DataTable headers={["Input", "Recorded value", "Status"]} rows={data.profile.planning_inputs.map(row =>
        [row.input, privacy?.hidden ? "Hidden" : row.Value, row.Status])} />
      <h3>Recorded wealth milestone</h3>
      <p><Money value={data.profile.goal_cents} /> · {data.profile.goal_status}</p>
      <p className="meta">{data.profile.horizon_years === null ? "Time horizon not established." :
        `${data.profile.horizon_years}-year recorded horizon.`} A milestone is not a calibrated projection or permission to spend.</p>
    </section>
  </DetailsDialog>;
}
