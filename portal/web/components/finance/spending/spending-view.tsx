"use client";

import React, { useEffect, useMemo, useState } from "react";
import type { FinanceData } from "../../../lib/finance/data";
import type { FinanceLocation } from "../../../lib/finance/navigation";
import { dollars, monthLabel } from "../../../lib/finance/format";
import { categoryLabel } from "../../../lib/categories";
import {
  SPENDING_CAP_STORAGE_KEY,
  categoryColors,
  categoryTotals,
  defaultMonth,
  monthlySpendingStatus,
  parseSpendingCap,
  personalTransactions,
  spendingComparison,
  spendingPace
} from "../../../lib/finance/spending";
import { Card } from "../shared/ui";
import { Money, usePrivacy } from "../shared/privacy";
import { BarChart, Donut } from "../shared/charts";
import { coverageLabel } from "../../../lib/finance/coverage";
import { Dropdown } from "../shared/dropdown";
import { CategoryDrill } from "./category-drill";
import type { Review } from "../../../lib/review";
import type { MutationStatus } from "../transactions/transaction-activity";
import { SpendingDetails, type SpendingDetail } from "./spending-details";

export function SpendingView({
  data, navigate, active, local, onPublication, onStatus,
  transactionsLoaded = true, reviewLoaded = true, onNeedFullData, sectionError = ""
}: {
  data: FinanceData; navigate: (location: FinanceLocation) => void; active: boolean; local: boolean;
  onPublication: (review: Review) => void; onStatus: (status: MutationStatus) => void;
  transactionsLoaded?: boolean; reviewLoaded?: boolean; onNeedFullData?: () => void; sectionError?: string;
}) {
  const [month, setMonth] = useState(() => defaultMonth(data)), [account, setAccount] = useState("all");
  const [category, setCategory] = useState<string | null>(null);
  const [detail, setDetail] = useState<SpendingDetail | null>(null);
  const [customCapCents, setCustomCapCents] = useState<number | null>(null);
  const [editingCap, setEditingCap] = useState(false);
  const [capDraft, setCapDraft] = useState("");
  const [capError, setCapError] = useState("");
  useEffect(() => { if (!active) setDetail(null); }, [active]);
  useEffect(() => {
    try {
      const saved = parseSpendingCap(window.localStorage.getItem(SPENDING_CAP_STORAGE_KEY));
      if (saved !== null) setCustomCapCents(saved);
    } catch {
      // Ignore storage errors in private mode.
    }
  }, []);
  const coreWindow = data.core_window;
  const monthNeedsTransactions = !transactionsLoaded && Boolean(coreWindow && month < coreWindow.transactions_since.slice(0, 7));
  const needsTransactions = !transactionsLoaded && (monthNeedsTransactions || account !== "all" || detail !== null);
  const needsReview = !reviewLoaded && Boolean(coreWindow && month !== coreWindow.active_month);
  useEffect(() => {
    if (active && (needsTransactions || needsReview)) onNeedFullData?.();
  }, [active, needsTransactions, needsReview, onNeedFullData]);

  const privacy = usePrivacy();
  const accounts = useMemo(
    () => data.transaction_accounts ?? [...new Set(data.transactions.map(t => `${t.provider} / ${t.account}`))].sort(),
    [data]
  );
  const rows = useMemo(() => personalTransactions(data, month, account), [data, month, account]);
  const categories = useMemo(() => categoryTotals(rows), [rows]);
  const colors = useMemo(() => categoryColors(data), [data]);
  const comparison = spendingComparison(data, month, account);
  const pace = useMemo(
    () => spendingPace(data, month, account, account === "all" ? customCapCents : null),
    [data, month, account, customCapCents]
  );
  const coverage = coverageLabel(data, month);
  const months = data.spending.monthly.slice(-6);
  const chartMonths = months.map(row => monthlySpendingStatus(data, row.month, account, privacy?.hidden ?? false));

  function openCapEditor() {
    setCapError("");
    setCapDraft(customCapCents ? String(Math.round(customCapCents / 100)) : pace ? String(Math.round(pace.targetCents / 100)) : "");
    setEditingCap(true);
  }

  function saveCap(event: React.FormEvent) {
    event.preventDefault();
    setCapError("");
    try {
      const parsed = dollars(capDraft);
      if (parsed === null || parsed <= 0) {
        clearCap();
        return;
      }
      setCustomCapCents(parsed);
      try { window.localStorage.setItem(SPENDING_CAP_STORAGE_KEY, String(parsed)); } catch { /* ignore */ }
      setEditingCap(false);
    } catch (caught) {
      setCapError(caught instanceof Error ? caught.message : "Enter a positive monthly cap.");
    }
  }

  function clearCap() {
    setCustomCapCents(null);
    setCapError("");
    try { window.localStorage.removeItem(SPENDING_CAP_STORAGE_KEY); } catch { /* ignore */ }
    setEditingCap(false);
  }
  if (!month) return <Card title="Spending"><p className="warning">Transaction history is not available. No zero is assumed.</p></Card>;
  return <>
    <div className="nf-spending-controls">
      <h1>Spending</h1>
      <div className="nf-filters">
        <label><span className="sr-only">Month</span><Dropdown label="Month" value={month} onChange={setMonth}
          options={[...data.spending.monthly].reverse().map(row => ({ value: row.month,
            label: monthLabel(row.month) + (row.partial ? ` · ${coverageLabel(data, row.month).short.toLowerCase()}` : "") }))} /></label>
        <label><span className="sr-only">Account</span><Dropdown label="Account" value={account} onChange={value => {
          setAccount(value);
          if (transactionsLoaded || value === "all") setMonth(defaultMonth(data, value));
        }} options={[{ value: "all", label: "All accounts" }, ...accounts.map(name => ({ value: name, label: name }))]} /></label>
      </div>
    </div>
    {sectionError && (needsTransactions || needsReview) && <p className="warning" role="alert">
      {sectionError} {onNeedFullData && <button type="button" onClick={onNeedFullData}>Retry</button>}
    </p>}
    {needsTransactions && !sectionError && <p className="meta" role="status">Loading full transaction history…</p>}
    <div className="nf-spending-layout">
      <div className="nf-spending-column">
      <Card className="nf-spending-summary">
        <div className="nf-card-heading"><h2>Personal spending</h2>
          <button type="button" className="nf-detail-action" aria-haspopup="dialog" onClick={() => setDetail("chart")}
            title="Chart data, category averages, merchants, cash flow and coverage">Details</button></div>
        <div className="nf-headline"><Money value={comparison.total} sensitive={false} compact /></div>
        <p className={comparison.delta === null ? "meta" : comparison.delta <= 0 ? "good" : "warning"}>
          {comparison.partial ? <button type="button" className="nf-context-link" onClick={() => setDetail("coverage")}
            title={coverage.comparison}>{coverage.short} · comparison paused</button> :
            comparison.uncleared ? "Includes entered purchases · comparison paused" :
            comparison.delta === null ? "No prior complete-month average" :
            <><Money value={Math.abs(comparison.delta)} sensitive={false} compact /> {comparison.delta <= 0 ? "less" : "more"} than your prior closed-month average</>}
        </p>
        {!!comparison.uncleared && <p className="meta">Includes <Money value={comparison.uncleared} sensitive={false} /> uncleared</p>}
        {account !== "all" ? <p className="meta">Selected account · personal spending</p> :
          <p className="meta">{comparison.pay === null ? "Net pay not identified" :
            <>Net pay <Money value={comparison.pay} /> · Gap <Money value={comparison.gap} /></>}</p>}
        {pace && (
          <div className="nf-pace-box" aria-label="Month-to-date spending pace">
            <div className="nf-pace-head">
              <span className="nf-pace-label">
                {pace.isPartial ? "MTD pace" : "Month pace"} · {pace.targetLabel}
              </span>
              <div className="nf-pace-right">
                <span className={`nf-pace-badge ${pace.tone}`}>
                  {pace.tone === "over"
                    ? `${Math.round(pace.spentPct)}% of target`
                    : pace.isPartial
                      ? `${pace.paceDeltaPct >= 0 ? "+" : ""}${pace.paceDeltaPct.toFixed(1)}% vs Day ${pace.elapsedDays}`
                      : `${pace.spentPct.toFixed(0)}% of target`}
                </span>
                {account === "all" && !privacy?.hidden && (
                  <button type="button" className="nf-pace-edit" onClick={openCapEditor}>
                    {customCapCents ? "Edit cap" : "Set cap"}
                  </button>
                )}
              </div>
            </div>

            {editingCap && account === "all" && !privacy?.hidden && (
              <form className="nf-pace-form" onSubmit={saveCap}>
                <label className="sr-only" htmlFor="nf-cap-input">Local monthly spending cap in dollars</label>
                <input id="nf-cap-input" inputMode="decimal" placeholder="Monthly cap ($)"
                  value={capDraft} onChange={e => setCapDraft(e.target.value)} />
                <button type="submit" className="primary">Save</button>
                {customCapCents !== null && <button type="button" onClick={clearCap}>Reset</button>}
                <button type="button" onClick={() => setEditingCap(false)}>Cancel</button>
                {capError && <span className="warning" role="alert">{capError}</span>}
              </form>
            )}

            <div className="nf-pace-nums">
              <span>
                <strong><Money value={pace.postedCents} compact /></strong>
                {" / "}
                <Money value={pace.targetCents} compact />
                {" posted"}
              </span>
              <span className={pace.remainingCents >= 0 ? "good" : "warning"}>
                {pace.remainingCents >= 0
                  ? pace.isPartial && pace.safeDailyBurnCents > 0
                    ? <><Money value={pace.safeDailyBurnCents} compact />/day left</>
                    : <><Money value={pace.remainingCents} compact /> remaining</>
                  : <><Money value={Math.abs(pace.remainingCents)} compact /> over</>}
              </span>
            </div>

            <div className="nf-pace-track" role="progressbar"
              aria-label={`Spending pace: ${Math.round(pace.spentPct)}% of ${pace.targetLabel}`}
              aria-valuenow={Math.round(pace.spentPct)} aria-valuemin={0} aria-valuemax={100}>
              <div className={`nf-pace-fill ${pace.tone}`} style={{ width: `${pace.fillPct.toFixed(2)}%` }} />
              {pace.isPartial && pace.elapsedDays < pace.daysInMonth && (
                <div className="nf-pace-marker" style={{ left: `${pace.calendarPct.toFixed(2)}%` }}
                  title={`Day ${pace.elapsedDays} of ${pace.daysInMonth} calendar pace (${pace.calendarPct.toFixed(1)}%)`} />
              )}
              <div className="nf-pace-ticks" aria-hidden="true"><span /><span /><span /><span /><span /></div>
            </div>

            <div className="nf-pace-scale">
              <span><Money value={0} compact /></span>
              {pace.isPartial && pace.elapsedDays < pace.daysInMonth && (
                <span>Day {pace.elapsedDays}/{pace.daysInMonth} pace (<Money value={pace.expectedByNowCents} compact />)</span>
              )}
              <span><Money value={pace.targetCents} compact /></span>
            </div>
          </div>
        )}
        <div className="nf-chart-frame">
          <BarChart height={210} label="Posted spending by month" labels={months.map(row => monthLabel(row.month, true))}
            selected={months.findIndex(row => row.month === month)} average={comparison.average}
            notes={chartMonths.map(row => row.note)}
            onSelect={index => setMonth(months[index].month)}
            series={[{ label: "Posted spending", color: "var(--chart-9)", values: chartMonths.map(row => row.posted),
              pointColors: chartMonths.map(row => row.color) },
            ...(account === "all" ? [{ label: "Identified net pay", color: "var(--chart-8)", sensitive: true,
              values: chartMonths.map(row => row.pay) }] : [])]} />
        </div>
        <div className="nf-legend">{comparison.average !== null && <span>Dashed: average</span>}
          {account === "all" && !privacy?.hidden ? <>
            <span title="Posted spending within identified net pay"><i style={{ background: "var(--positive)" }} />Within pay</span>
            <span title="Posted spending above identified net pay"><i style={{ background: "var(--negative)" }} />Above pay</span>
            <span title="Incomplete coverage or missing net pay"><i style={{ background: "var(--chart-9)" }} />Unrated</span>
            <span title="Identified net pay · right bar"><i style={{ background: "var(--chart-8)" }} />Net pay</span>
          </> : <span>Posted spending</span>}
        </div>
      </Card>
      </div>
      <div className="nf-spending-column">
      <Card className="nf-spending-categories" title="Categories">
          <Donut rows={categories} label="Spending" summary={comparison.total} sensitive={false}
            labelLimit={12} displayName={categoryLabel} colorFor={name => colors.get(name) ?? "#8b949e"} selected={category}
            onSelect={name => setCategory(current => current === name ? null : name)} />
          {!categories.length && <p className="meta">No spending for this month and account.</p>}
          {categories.some(row => row.value_cents < 0) && <p className="meta">Total is net of credits; the ring shows positive categories.</p>}
        {needsReview || needsTransactions ? (
          <div className="nf-category-drill">
            <p className="meta" role="status">{sectionError || "Loading purchases…"}</p>
          </div>
        ) : (
          <CategoryDrill data={data} category={category} month={month} account={account} active={active} local={local}
            close={() => setCategory(null)} onPublication={onPublication} onStatus={onStatus} />
        )}
      </Card>
      </div>
    </div>
    <SpendingDetails data={data} month={month} account={account} section={active ? detail : null} setSection={setDetail}
      close={() => setDetail(null)} navigate={navigate} selectCategory={setCategory} />
  </>;
}
