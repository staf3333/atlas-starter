"use client";

import React, { useEffect, useMemo, useState } from "react";
import type { FinanceData } from "../../../lib/finance/data";
import { Card } from "../shared/ui";
import { Money, usePrivacy } from "../shared/privacy";
import { LineChart } from "../shared/charts";
import { CashReadiness } from "./cash-readiness";
import { PlanDetails, type PlanDetail } from "./plan-details";
import type { Review } from "../../../lib/review";
import { dateLabel } from "../../../lib/finance/format";
import { esppSchedule, rsuEstimates, scenarioSeries, travelAllowanceUsage, type ProjectedEsppPurchase } from "../../../lib/finance/planning";

const SCENARIO_COLORS = ["var(--chart-2)", "var(--signal)", "var(--positive)"];

export function PlanView({ data, local, onSaved, active }: {
  data: FinanceData; local: boolean; onSaved: (review: Review) => void; active: boolean;
}) {
  const [detail, setDetail] = useState<PlanDetail | null>(null);
  const [trajHover, setTrajHover] = useState<number | null>(null);
  useEffect(() => { if (!active) setDetail(null); }, [active]);
  const control = data.control_center, budget = data.profile.travel, travel = control.travel, privacy = usePrivacy();
  const travelUsage = travelAllowanceUsage(data);
  const rsu = rsuEstimates(data);
  const espp = useMemo(() => esppSchedule(data), [data]);
  const milestoneLines = useMemo(() => {
    try {
      const maxYears = "max_years" in data.scenario_model ? data.scenario_model.max_years : 5;
      const horizon = Math.max(1, Math.min(maxYears, data.profile.horizon_years ?? 5));
      const result = scenarioSeries(data, "0", String(horizon));
      return result.series.map((series, i) => ({
        name: `${series.rate}%`,
        color: SCENARIO_COLORS[i % SCENARIO_COLORS.length],
        points: series.points.map(point => {
          const date = new Date(`${data.snapshot.date}T12:00:00Z`);
          date.setUTCFullYear(date.getUTCFullYear() + point.year);
          return { date: date.toISOString().slice(0, 10), value: point.value };
        })
      }));
    } catch {
      return [];
    }
  }, [data]);
  const travelPct = budget && budget.annual_cents > 0 && travelUsage?.mode === "captured"
    ? Math.min(100, Math.max(0, (travelUsage.spentCents / budget.annual_cents) * 100))
    : null;
  const trajIdx = milestoneLines.length > 0 ? (trajHover ?? milestoneLines[0].points.length - 1) : null;
  type UpcomingRow = {
    date: string;
    label: string;
    amount: number | null;
    status: string;
    shares: string | null;
    espp: ProjectedEsppPurchase | null;
  };
  const upcoming: UpcomingRow[] = [
    ...control.bills.map(row => ({ date: row.date, label: row.label, amount: row.value_cents, status: row.status, shares: null, espp: null })),
    ...control.stock_events.filter(row => row.status === "planned").map(row =>
      ({ date: row.date, label: row.label, amount: row.value_cents, status: row.state, shares: row.shares, espp: null })),
    ...espp.map(row => ({
      date: row.date,
      label: row.label,
      amount: row.estimatedFmvCents,
      status: row.capped ? "Est. ESPP (IRS cap) · not cash until sold" : "Est. ESPP (10% discount) · not cash until sold",
      shares: null,
      espp: row
    }))
  ].sort((a, b) => {
    const firstFuture = a.date >= control.view_date, secondFuture = b.date >= control.view_date;
    return Number(secondFuture) - Number(firstFuture) || a.date.localeCompare(b.date);
  }).slice(0, 5);
  const hasUpcomingRsu = upcoming.some(row => row.shares !== null);
  const hasUpcomingEspp = upcoming.some(row => row.espp !== null);
  return <>
    <div className="nf-view-heading"><h1>Plan</h1>
      <button type="button" aria-haspopup="dialog" onClick={() => setDetail("cash")}>Details & tools</button></div>
    <div className="nf-grid">
      <CashReadiness data={data} local={local} onSaved={onSaved} onDetails={() => setDetail("cash")} />
      <Card className="nf-half">
        <div className="nf-card-heading"><h2>Upcoming</h2><button type="button" className="nf-detail-action" onClick={() => setDetail("events")}>All events</button></div>
        <div className="nf-list">{upcoming.map((row, i) => {
          if (row.espp) {
            return <div key={`espp-${row.date}-${i}`}>
              <span>{row.label}<small>{dateLabel(row.date)} · {row.status}</small></span>
              <strong>
                ~<Money value={row.espp.estimatedFmvCents} compact /> est. FMV
                <small>
                  ~<Money value={row.espp.contributedCents} compact /> est. contributed
                  {row.espp.estimatedSharesText && <> · ~{privacy?.hidden ? "•••" : row.espp.estimatedSharesText} shares</>}
                </small>
              </strong>
            </div>;
          }
          const est = row.shares !== null && rsu ? rsu.estimate(row.shares) : null;
          return <div key={`${row.label}-${i}`}><span>{row.label}<small>{dateLabel(row.date)} · {row.status}</small></span>
            <strong>{row.shares === null ? <Money value={row.amount} /> : privacy?.hidden ? "••• shares" : <>
              {row.shares} gross
              {est?.netSharesText && <small>~{est.netSharesText} net{est.netValueCents !== null && <> · <Money value={est.netValueCents} compact /></>}</small>}
            </>}</strong></div>;
        })}</div>
        {!upcoming.length && <p className="meta">No dated references saved.</p>}
        <p className="meta">{hasUpcomingRsu && rsu && rsu.withholdingRate !== null ?
          `Scheduled · not cash · est. net at ${(rsu.withholdingRate * 100).toFixed(1)}% withholding` :
          "Scheduled · not cash"}{hasUpcomingEspp ? " · ESPP shares are excluded from checking runway until sold" : ""}</p>
      </Card>
      <Card className="nf-half">
        <div className="nf-card-heading"><h2>Travel</h2><button type="button" className="nf-detail-action" aria-label="Travel allowance details" onClick={() => setDetail("travel")}>Details</button></div>
        <div className="nf-headline">{budget ? <Money value={budget.annual_cents} compact /> : "Not chosen"}</div>
        <p className="meta">{budget ? `${dateLabel(budget.start)} to ${dateLabel(budget.end)}` : "No dated allowance recorded."}</p>
        {travelPct !== null && (
          <div className="nf-pace-track nf-travel-track" aria-hidden="true">
            <div className={`nf-pace-fill ${travelPct > 100 ? "over" : "ahead"}`} style={{ width: `${travelPct.toFixed(1)}%` }} />
            <div className="nf-pace-ticks"><span /><span /><span /><span /><span /></div>
          </div>
        )}
        <div className="nf-list">
          {travelUsage?.mode === "captured" && <div><span>Captured spend<small>Live posted spend</small></span>
            <Money value={travelUsage.spentCents} /></div>}
          <div><span>{travelUsage?.mode === "captured" ? "Remaining allowance (est.)" : "Remaining allowance"}</span>
            <Money value={travelUsage ? travelUsage.remainingAllowanceCents : travel.remaining_allowance_cents} /></div>
          <div><span>Cash after bookings</span><Money value={travel.uncommitted_cash_cents} /></div>
        </div>
        <p className={(travelUsage?.remainingAllowanceCents ?? travel.remaining_allowance_cents) === null ||
          (travelUsage?.remainingAllowanceCents ?? travel.remaining_allowance_cents ?? 0) < 0 ? "warning" : "meta"}>
          {travelUsage?.mode === "captured" ?
            ((travelUsage.remainingAllowanceCents ?? 0) < 0 ?
              "Over annual allowance (live posted spend)." :
              `Live posted spend through ${dateLabel(travelUsage.end)} · allowance is not cash.`) :
            travel.remaining_allowance_cents === null ? "Usage not reconciled." :
              travel.remaining_allowance_cents < 0 ? "Overcommitted — review before booking." : "Annual allowance · not cash."}</p>
      </Card>
      <Card className="nf-half">
        <div className="nf-card-heading"><h2>Wealth milestone</h2><button type="button" className="nf-detail-action" onClick={() => setDetail("context")}>Context</button></div>
        <div className="nf-headline"><Money value={data.profile.goal_cents} compact /></div>
        <p className="meta">{data.profile.goal_status} · {data.profile.horizon_years === null ? "Horizon not established" :
          `${data.profile.horizon_years}-year horizon`} · milestone, not a forecast</p>
        {milestoneLines.length > 0 && (
          <>
            <div className="nf-chart-frame">
              <LineChart height={200} points={milestoneLines[0].points} lines={milestoneLines}
                label="Wealth milestone illustrative trajectory" goal={data.profile.goal_cents} onHover={setTrajHover} />
            </div>
            <div className="nf-legend">
              {milestoneLines.map(line => (
                <span key={line.name}><i style={{ background: line.color }} />{line.name} return</span>
              ))}
            </div>
            {trajIdx !== null && (
              <div className="nf-chart-readout">
                <span>Year {trajIdx}</span>
                {milestoneLines.map(line => (
                  <span key={line.name}>{line.name}: <strong><Money value={line.points[trajIdx]?.value ?? null} compact /></strong></span>
                ))}
              </div>
            )}
          </>
        )}
        <button type="button" className="nf-context-link" onClick={() => setDetail("tools")}>Explore scenarios →</button>
      </Card>
    </div>
    <PlanDetails data={data} section={active ? detail : null} setSection={setDetail} close={() => setDetail(null)} />
  </>;
}
