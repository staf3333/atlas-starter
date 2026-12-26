"use client";

import React, { useState } from "react";
import type { FinanceData } from "../../../lib/finance/data";
import { CASH_FIELDS, cashDraft, cashRunway } from "../../../lib/finance/planning";
import { dateLabel, dollars } from "../../../lib/finance/format";
import { Card } from "../shared/ui";
import { Money, usePrivacy } from "../shared/privacy";
import { CashPlanDialog } from "./cash-plan-dialog";
import type { Review } from "../../../lib/review";

export function CashReadiness({ data, local, onSaved, onDetails }: {
  data: FinanceData; local: boolean; onSaved: (review: Review) => void; onDetails: () => void;
}) {
  const readiness = data.control_center.readiness;
  const runway = cashRunway(data);
  const privacy = usePrivacy();
  const [setup, setSetup] = useState(false);
  return <Card className="nf-half">
    <div className="nf-card-heading"><h2>What can I spend?</h2><button type="button" className="nf-detail-action" onClick={onDetails}>Details</button></div>
    {readiness.headroom_cents !== null ? <>
      <div className="nf-headline"><Money value={Math.abs(readiness.headroom_cents)} compact />{readiness.headroom_cents < 0 ? " shortfall" : ""}</div>
      <p className="meta">Dated estimate · inputs {data.control_center.planning_date ? dateLabel(data.control_center.planning_date) : "not dated"}</p>
    </> : runway ? <>
      <div className="nf-headline"><Money value={runway.cash.cents} compact /></div>
      <p className="meta">Synced bank cash ({runway.cash.accounts.join(", ")})
        {runway.cash.excludedManualAccounts.length > 0 && <> · excludes <Money value={runway.cash.excludedManualCents} /> stale/manual</>}
      </p>
      {runway.cash.cents > 0 && (
        <div className="nf-runway-block" aria-hidden="true">
          <div className="nf-runway-ruler">
            <div className="nf-runway-60" style={{ width: `${Math.min(100, Math.max(0, (runway.outflows60Cents / runway.cash.cents) * 100)).toFixed(1)}%` }} />
            <div className="nf-runway-30" style={{ width: `${Math.min(100, Math.max(0, (runway.outflows30Cents / runway.cash.cents) * 100)).toFixed(1)}%` }} />
          </div>
          <div className="nf-legend">
            <span><i style={{ background: "var(--signal)" }} />30d outflows</span>
            <span><i style={{ background: "var(--bar-secondary)" }} />60d outflows</span>
          </div>
        </div>
      )}
      <div className="nf-list">
        <div><span>Est. 30-day cash position<small>−<Money value={runway.outflows30Cents} compact /> bills & cards{runway.inflows30Cents > 0 && <> · +<Money value={runway.inflows30Cents} compact /> ({runway.checks30Summary})</>}</small></span>
          <strong><Money value={runway.projected30Cents} compact /></strong></div>
        <div><span>Est. 60-day cash position<small>−<Money value={runway.outflows60Cents} compact /> bills & recurring{runway.inflows60Cents > 0 && <> · +<Money value={runway.inflows60Cents} compact /> ({runway.checks60Summary})</>}</small></span>
          <strong><Money value={runway.projected60Cents} compact /></strong></div>
      </div>
      <p className="meta">Live estimate · {readiness.missing.length} plan {readiness.missing.length === 1 ? "input" : "inputs"} unconfirmed</p>
    </> : <>
      <div className="nf-headline">Not established</div>
      <p className="warning">{readiness.missing.length} plan {readiness.missing.length === 1 ? "input" : "inputs"} needed</p>
    </>}
    <button type="button" className="primary" disabled={privacy?.hidden} onClick={() => setSetup(true)}>
      {data.control_center.cash_plan ? "Update cash plan" : "Set up cash plan"}</button>
    {setup && <CashPlanDialog data={data} local={local} close={() => setSetup(false)} saved={onSaved} />}
  </Card>;
}

export function CashInputs({ data }: { data: FinanceData }) {
  const readiness = data.control_center.readiness;
  const runway = cashRunway(data);
  return <section><h3>Cash inputs and coverage</h3><div className="nf-list">{[
      ["Cash estimate before bills", readiness.inputs["Cash held"]],
      ...(readiness.inputs["Cash held"] === null && runway ? [["Synced bank cash (live Plaid)", runway.cash.cents]] : []),
      ["Non-travel bills", readiness.inputs["Non-travel bills"]],
      ["Additional tax holdback", readiness.inputs["Additional tax holdback"]],
      ["Emergency reserve target", readiness.inputs["Emergency reserve target"]],
      ["Travel holdback", readiness.travel_holdback_cents]
    ].map(([name, amount]) => <div key={String(name)}><span>{String(name)}</span>
      <strong><Money value={typeof amount === "number" ? amount : null} /></strong></div>)}</div>
      {runway && <>
        <h3>Synced 30–60d cash runway (live estimate)</h3>
        <div className="nf-list">
          <div><span>Synced bank cash<small>{runway.cash.accounts.join(", ")}{runway.cash.excludedManualAccounts.length > 0 ? ` · excludes ${runway.cash.excludedManualAccounts.join(", ")}` : ""}</small></span>
            <strong><Money value={runway.cash.cents} /></strong></div>
          <div><span>Current card balances</span><strong><Money value={runway.cardBalancesCents} /></strong></div>
          <div><span>Est. monthly loans & bank bills<small>Loans <Money value={runway.monthlyLoansCents} compact /> · direct bank recurring <Money value={runway.monthlyBankRecurringCents} compact /></small></span>
            <strong><Money value={runway.monthlyLoansCents + runway.monthlyBankRecurringCents} /></strong></div>
          {runway.listedBills60Cents > 0 && <div><span>Listed bills (next 60d)</span><strong><Money value={runway.listedBills60Cents} /></strong></div>}
          <div><span>Expected net paychecks<small>{runway.netCheckCents !== null ? (runway.resetsInNewYear && runway.baselineNetCheckCents !== null
            ? <>{runway.checks30Summary} (30d) · {runway.checks60Summary} (60d) · <Money value={runway.netCheckCents} compact /> current yr → <Money value={runway.baselineNetCheckCents} compact /> after Jan 401(k) reset</>
            : `${runway.checks30Summary} in 30d / ${runway.checks60Summary} in 60d · ${runway.paycheckBasis}`) : "Not identified"}</small></span>
            <strong>{runway.resetsInNewYear && runway.baselineNetCheckCents !== null
              ? <><Money value={runway.netCheckCents} compact /> → <Money value={runway.baselineNetCheckCents} compact /></>
              : <Money value={runway.netCheckCents} />}</strong></div>
          {runway.upcomingChecks60.length > 0 && <div><span>Projected pay dates (60d)<small>Strictly after {runway.latestPayDate ? `latest posted paycheck (${dateLabel(runway.latestPayDate)})` : dateLabel(data.control_center.view_date)}</small></span>
            <span>{runway.upcomingChecks60.map((check, idx) => <React.Fragment key={check.date}>
              {idx > 0 && " · "}{dateLabel(check.date).replace(/, \d{4}$/, "")} (<Money value={check.amountCents} compact />{check.is401kReset ? " reset" : ""})
            </React.Fragment>)}</span></div>}
        </div>
      </>}
      {readiness.missing.length > 0 && <p className="meta">Unknown: {readiness.missing.join(", ")}.</p>}
      <p className="warning">Coverage may be incomplete. Estimates are not verified spendable cash; stocks and scheduled vests are not spendable cash.
        Planning observation: {data.control_center.planning_date ? dateLabel(data.control_center.planning_date) : "Not recorded"}. Bank snapshot: {dateLabel(data.snapshot.date)}.</p>
  </section>;
}

export function CashScenario({ data }: { data: FinanceData }) {
  const readiness = data.control_center.readiness, privacy = usePrivacy();
  const initial = () => Object.fromEntries(CASH_FIELDS.map(name =>
    [name, readiness.inputs[name] === null ? "" : String(readiness.inputs[name] / 100)]));
  const [draft, setDraft] = useState<Record<string, string>>(initial);
  let result: ReturnType<typeof cashDraft> | null = null, error = "";
  try { result = cashDraft(draft); } catch (caught) {
    error = caught instanceof Error ? caught.message : "The temporary scenario could not be calculated.";
  }
  return <Card title="Temporary cash scenario" className="nf-full">
      <p className="meta">Estimates only—not saved or approved. Blank means unknown, not zero.</p>
      {privacy?.hidden ? <p className="meta">Show values to adjust recorded cash estimates.</p> : <div className="nf-input-grid">{CASH_FIELDS.map(name => <label key={name}>{name} ($)
        <input inputMode="decimal" value={draft[name]} onChange={event => setDraft(current =>
          ({ ...current, [name]: event.target.value }))} /></label>)}</div>}
      {error ? <p className="warning" role="alert">{error}</p> :
        result?.headroom === null ? <p className="warning">Still needed: {result.missing.join(", ")}</p> :
          result && <p>Temporary {result.headroom < 0 ? "shortfall" : "headroom"}: <Money value={Math.abs(result.headroom)} />.
            {" "}Travel holdback: <Money value={result.travelHoldback} />.</p>}
      <button type="button" onClick={() => setDraft(initial())}>Reset to recorded inputs</button>
  </Card>;
}

export function CashBuffer({ data }: { data: FinanceData }) {
  const [input, setInput] = useState("");
  let essentials: number | null = null, error = "";
  try {
    essentials = dollars(input);
    if (essentials !== null && (essentials <= 0 || !Number.isSafeInteger(essentials * 6))) throw new Error("Use a positive, safely representable estimate.");
  } catch (caught) { error = caught instanceof Error ? caught.message : "Could not calculate the buffer."; }
  return <Card title="Cash-buffer scratchpad" className="nf-half">
    <label>Monthly essentials estimate ($)<input inputMode="decimal" value={input} onChange={event => setInput(event.target.value)} /></label>
    {error ? <p className="warning" role="alert">{error}</p> : <div className="nf-list">{[3, 6].map(months =>
      <div key={months}><span>{months}-month scenario</span><span><Money value={essentials === null ? null : essentials * months} />
        {essentials !== null && data.snapshot.cash_before_bills_cents !== null &&
          <small>Cash-before-bills gap: <Money value={data.snapshot.cash_before_bills_cents - essentials * months} /></small>}</span></div>)}</div>}
    <p className="meta">Neither target is approved. Gross cash before bills is not a verified emergency reserve.</p>
  </Card>;
}
