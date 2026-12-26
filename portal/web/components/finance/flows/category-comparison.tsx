"use client";

import React, { useEffect, useRef, useState } from "react";
import type { HistoricalPeriod } from "../../../lib/finance/data";
import type { CategoryGroup } from "../../../lib/review";
import { categoryGroup } from "../../../lib/finance/spending";
import { dateLabel, monthLabel } from "../../../lib/finance/format";
import { Card, DataTable } from "../shared/ui";
import { Money } from "../shared/privacy";

export function HistoricalPurchases({ periods, categories, close }: {
  periods: HistoricalPeriod[]; categories: string[]; close: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null), [query, setQuery] = useState("");
  useEffect(() => {
    const trigger = document.activeElement, previous = document.body.style.overflow;
    document.body.style.overflow = "hidden"; dialog.current?.showModal();
    return () => { document.body.style.overflow = previous; if (trigger instanceof HTMLElement) trigger.focus(); };
  }, []);
  const livePeriod = periods.find(period => period.live != null);
  const rows = periods.flatMap(period => period.purchases.filter(row => categories.includes(row.category)))
    .filter(row => `${row.description} ${row.category} ${row.account}`.toLowerCase().includes(query.toLowerCase()))
    .sort((a, b) => b.date.localeCompare(a.date));
  return <dialog ref={dialog} className="activity-dialog activity-management" aria-label={livePeriod ? "Period purchases" : "Historical purchases"}
    onCancel={event => { event.preventDefault(); close(); }}>
    <header><h2>{livePeriod ? "Period purchases" : "Historical purchases"}</h2><button type="button" aria-label="Close historical purchases" onClick={close}>×</button></header>
    <div className="activity-management-body"><p className="meta">{livePeriod?.live ?
      (livePeriod.live.verified_through ?
        `Verified exports through ${dateLabel(livePeriod.live.verified_through)} plus live Plaid purchases (after edits and reimbursements) through ${dateLabel(livePeriod.end)}.` :
        `Live Plaid purchases (after edits and reimbursements) through ${dateLabel(livePeriod.end)}.`) :
      "Original exports · before current reimbursement adjustments."}</p>
      <input type="search" aria-label="Search historical purchases" value={query} onChange={event => setQuery(event.target.value)} />
      <DataTable headers={["Date", "Purchase", "Account", "Category", "Net amount"]} rows={rows.map(row =>
        [dateLabel(row.date), row.description, `${row.provider} / ${row.account}`, row.category, <Money key="value" value={row.amount_cents} sensitive={false} />])} />
    </div><footer><button type="button" onClick={close}>Done</button></footer>
  </dialog>;
}

export function CategoryComparison({ before, after, catalog, onSelect, isYtd = false }: {
  before: HistoricalPeriod; after: HistoricalPeriod; catalog: CategoryGroup[];
  onSelect: (names: string[], year?: number) => void; isYtd?: boolean;
}) {
  const names = [...new Set([...before.categories, ...after.categories].map(row => row.name))];
  const groups = [...new Set(names.map(name => categoryGroup(name, catalog)))].map(group => {
    const members = names.filter(name => categoryGroup(name, catalog) === group);
    const total = (period: HistoricalPeriod) => period.categories.filter(row => members.includes(row.name)).reduce((n, row) => n + row.value_cents, 0);
    return { group, members, before: total(before), after: total(after) };
  }).sort((a, b) => Math.abs(b.after - b.before) - Math.abs(a.after - a.before));
  const max = Math.max(1, ...groups.flatMap(row => [row.before, row.after]));
  const firstMonth = after.months[0]?.month, lastMonth = after.months.at(-1)?.month;
  const rangeText = firstMonth && lastMonth ?
    (firstMonth === lastMonth ? monthLabel(firstMonth, true) : `${monthLabel(firstMonth, true)}–${monthLabel(lastMonth, true)}`) :
    "matched";
  const latestPartial = Boolean(after.months.at(-1)?.partial);
  return <Card title={isYtd ? "YTD spending by category" : "Matched-period spending by category"} className="nf-full">
    <p className="meta">Same {rangeText} months{latestPartial ? ` (${monthLabel(lastMonth!, true)} ${after.year} partial through ${dateLabel(after.end)})` : ""}, net of classified refunds. Expand a group or select a bar to inspect purchases.</p>
    {groups.map(row => <details className="nf-yoy-group" key={row.group}><summary>
      <span>{row.group}</span><strong><Money value={row.after - row.before} sensitive={false} compact /></strong>
    </summary><div className="nf-yoy-bars">
      <button type="button" aria-label={`Open ${before.year} ${row.group} purchases`} onClick={() => onSelect(row.members, before.year)}
        style={{ width: `${Math.max(1, row.before / max * 100)}%`, background: "var(--chart-1)" }}>{before.year}</button>
      <button type="button" aria-label={`Open ${after.year} ${row.group} purchases`} onClick={() => onSelect(row.members, after.year)}
        style={{ width: `${Math.max(1, row.after / max * 100)}%`, background: "var(--chart-2)" }}>{after.year}</button>
    </div><div className="nf-list">{row.members.map(name => <button type="button" key={name} onClick={() => onSelect([name])}>
      <span>{name}</span><span><Money value={before.categories.find(c => c.name === name)?.value_cents ?? 0} sensitive={false} compact />
        {" → "}<Money value={after.categories.find(c => c.name === name)?.value_cents ?? 0} sensitive={false} compact /></span>
    </button>)}</div></details>)}
  </Card>;
}
