"use client";

import React, { useEffect, useMemo, useState } from "react";
import type { FinanceData } from "../../../lib/finance/data";
import type { FinanceLocation } from "../../../lib/finance/navigation";
import type { Review } from "../../../lib/review";
import { concentrationSummary, netWorthPoints } from "../../../lib/finance/accounts";
import { syncedCashSummary } from "../../../lib/finance/planning";
import { dateLabel, localDateLabel } from "../../../lib/finance/format";
import { Card, DataTable, Disclosure, Segments } from "../shared/ui";
import { Money, usePrivacy } from "../shared/privacy";
import { Donut, LineChart } from "../shared/charts";
import { AccountDirectory } from "./account-directory";

export function AccountsView({ data, navigate, local = false, onSaved, active = true }: {
  data: FinanceData;
  navigate: (location: FinanceLocation) => void;
  local?: boolean;
  onSaved?: (review: Review) => void;
  active?: boolean;
}) {
  const [mode, setMode] = useState<"net-worth" | "cash">("net-worth"), [range, setRange] = useState("365");
  const [hover, setHover] = useState<number | null>(null), [mounted, setMounted] = useState(false), privacy = usePrivacy();
  useEffect(() => { setMounted(true); }, []);
  const points = useMemo(() => netWorthPoints(data, mode, Number(range)), [data, mode, range]);
  const selected = points[hover ?? points.length - 1], first = points[0];
  const snapshot = data.snapshot;
  const concentration = useMemo(() => concentrationSummary(snapshot), [snapshot]);
  const syncedCash = useMemo(() => syncedCashSummary(data), [data]);
  const hasSyncedCashRow = data.liquidity_groups.some(row => row.name === "Synced bank cash");
  const asOfLabel = selected ? (
    mounted && !selected.estimated && selected.date === snapshot.date && data.generated_at.slice(0, 10) === selected.date ?
      localDateLabel(data.generated_at) : dateLabel(selected.date)
  ) : "";
  return <>
    <div className="nf-view-heading"><h1>Accounts</h1><button type="button" onClick={() => navigate({ view: "connections" })}>Connections</button></div>
    <div className="nf-grid">
      <Card className="nf-full">
        <div className="nf-view-heading"><div><div className="eyebrow">{mode === "cash" ? "Cash minus card debt" : "Provisional tracked net worth"}</div>
          <div className="nf-headline"><Money value={selected?.value ?? (mode === "net-worth" ? snapshot.net_worth_cents : null)} compact /></div>
          {selected && <p className="meta">As of {asOfLabel} · {selected.estimated ? "estimated" : "recorded"}</p>}
          {selected && first && <p className={selected.value >= first.value ? "good" : "warning"}>
            <Money value={selected.value - first.value} compact /> since {dateLabel(first.date)}
            {hover !== null && ` · ${asOfLabel}${selected.estimated ? " · estimated" : ""}`}</p>}</div>
          <div className="nf-controls">
            <Segments label="Trend measure" selected={mode} onChange={value => { setMode(value); setHover(null); }}
              options={[{ value: "net-worth", label: "Net worth" }, { value: "cash", label: "Cash − cards" }]} />
            <Segments label="Trend range" selected={range} onChange={value => { setRange(value); setHover(null); }}
              options={[{ value: "90", label: "3M" }, { value: "182", label: "6M" }, { value: "365", label: "1Y" }, { value: "0", label: "All" }]} />
          </div>
        </div>
        <div className="nf-chart-frame">
          <LineChart points={points} label={mode === "cash" ? "Cash minus card debt history" : "Net worth history"} onHover={setHover}
            color={!selected || !first || selected.value >= first.value ? "var(--positive)" : "var(--negative)"}
            markers={mode === "net-worth" ? data.net_worth_series.manual.flatMap(row => row.net_worth_cents === null ? [] :
              [{ date: row.date, value: row.net_worth_cents }]) : []} />
        </div>
        {selected && first && (
          <div className="nf-chart-readout">
            <span>Point: <strong>{asOfLabel}</strong></span>
            <span>{mode === "cash" ? "Cash − cards" : "Net worth"}: <strong className={selected.value >= first.value ? "good" : "warning"}><Money value={selected.value} compact /></strong></span>
            <span>Change: <strong>{selected.value - first.value > 0 ? "+" : ""}<Money value={selected.value - first.value} compact /></strong></span>
          </div>
        )}
        <div className="nf-legend"><span>Solid: recorded by Atlas</span>
          <span>Dashed: {mode === "net-worth" ? "reconstructed from statements, trades and prices" : "estimated from transactions"}</span>
          {mode === "net-worth" && <span>Dots: manual observations</span>}</div>
        <Disclosure title="How this history is built"><p className="meta">
          {mode === "net-worth" ? "Investment accounts are reconstructed from statements, trades and closing prices; cash and cards use transaction walk-back. Crypto, ESPP and small balances may be held at current values. Recorded daily observations take precedence." :
            "Historical cash and card balances are walked back through posted transactions. They are estimates, not bank statements."}
          {" "}Scope can change when accounts are added. Unknown balances are not treated as zero.</p>
          <DataTable headers={["Manual snapshot", "Net worth"]} rows={data.net_worth_series.manual.map(row =>
            [dateLabel(row.date), <Money key="value" value={row.net_worth_cents} />])} />
        </Disclosure>
      </Card>
      <AccountDirectory data={data} navigate={navigate} local={local} onSaved={onSaved} active={active} />
      <Card className="nf-half" title="Taxable holdings">
        <Donut rows={snapshot.holdings.map(row => ({ name: `${row.account} · ${row.symbol}`, value_cents: row.value_cents }))}
          label="Taxable assets" />
        {concentration.mode === "full" ? <p className="meta">Largest direct-stock concentration: {privacy?.hidden ? "Hidden" :
          `${concentration.percent.toFixed(1)}%${concentration.names.length ? ` (${concentration.names.join(", ")})` : ""}`}.
          {" "}Taxable accounts only—not fund look-through or the whole portfolio.</p> :
          concentration.mode === "partial" ? <p className="meta">Reconciled direct-stock concentration ({concentration.includedAccounts.join(", ")}): {privacy?.hidden ? "Hidden" :
            `${concentration.percent.toFixed(1)}%${concentration.stocks.length ? ` (${concentration.stocks.map(s => `${s.symbol} ${s.percent.toFixed(1)}%`).join(", ")})` : ""}`}.
            {" "}Partial view—excludes {concentration.excludedAccounts.join(", ")} (<Money value={concentration.excludedCents} compact /> unreconciled). Not fund look-through or the whole portfolio.</p> :
          <p className="meta">Largest direct-stock concentration: {privacy?.hidden ? "Hidden" : "Not established"}.
            {" "}Taxable accounts only—not fund look-through or the whole portfolio.</p>}
        <Disclosure title="Holding details"><DataTable headers={["Account", "Holding", "Value", "Quantity", "Cost basis"]} rows={snapshot.holdings.map(row =>
          [row.account, row.symbol, <Money key="value" value={row.value_cents} />, privacy?.hidden ? "•••" : row.quantity,
            <Money key="basis" value={row.basis_cents} />])} /></Disclosure>
      </Card>
      <Card className="nf-half" title="Liquidity"><div className="nf-list">
        {data.liquidity_groups.map(row =>
          <div key={row.name}><span>{row.name}<small>{row.note}</small></span><strong><Money value={row.value_cents} /></strong></div>)}
        {snapshot.cash_before_bills_cents === null && !hasSyncedCashRow && syncedCash &&
          <div><span>Synced bank cash<small>Live Plaid ({syncedCash.accounts.join(", ")}){syncedCash.excludedManualAccounts.length > 0 ? <> · excludes <Money value={syncedCash.excludedManualCents} /> in older manual/stale accounts</> : ""}</small></span>
            <strong><Money value={syncedCash.cents} /></strong></div>}
      </div>
        <p className="warning">Cash is before upcoming bills. Retirement, HSA and stocks are not ordinary spending cash.</p>
      </Card>
    </div>
  </>;
}
