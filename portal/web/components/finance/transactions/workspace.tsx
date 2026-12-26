"use client";

import { useEffect, useMemo, useState } from "react";
import type { FinanceLocation } from "../../../lib/finance/navigation";
import { filterRows, needsReview, type Filter, type Review } from "../../../lib/review";
import { CategoryCatalog } from "./category-picker";
import { TransactionActivity, type MutationStatus } from "./transaction-activity";
import { TransactionList } from "./transaction-list";
import { Segments } from "../shared/ui";
import { canonicalCategory } from "../../../lib/categories";
import { monthLabel } from "../../../lib/finance/format";

const LIMIT = 150;
const FILTERS: Record<Filter, string> = { review: "Needs a category", spending: "Spending", all: "All" };

export function TransactionWorkspace({ review, local, location, active, navigate, onPublication, onStatus }: {
  review: Review; local: boolean; location: FinanceLocation; active: boolean;
  navigate: (location: FinanceLocation) => void; onPublication: (review: Review) => void;
  onStatus: (status: MutationStatus) => void;
}) {
  const pending = review.transactions.filter(needsReview).length;
  const filter: Filter = location.filter === "all" || location.filter === "spending" || location.filter === "review" ?
    location.filter : pending ? "review" : "all";
  const [query, setQuery] = useState(location.q ?? "");
  useEffect(() => { setQuery(location.q ?? ""); }, [location.q]);
  const rows = useMemo(() => filterRows(review.transactions, filter, location.q ?? "", location.id).filter(row =>
    row.id === location.id || (!location.month || row.date.slice(0, 7) === location.month) &&
    (!location.account || row.account === location.account.replace(" / ", " ")) &&
    (!location.category || canonicalCategory(row.category) === canonicalCategory(location.category))), [review, filter, location]);
  function change(next: Partial<FinanceLocation>) {
    navigate({ ...location, ...next, view: "transactions", id: undefined });
  }
  return <div className="tx-page nf-transaction-page">
    <h1>Transactions</h1>
    <form className="tx-filters" onSubmit={event => { event.preventDefault(); change({ q: query }); }}>
      <Segments label="Show" selected={filter} onChange={value => change({ filter: value })}
        options={(Object.keys(FILTERS) as Filter[]).map(value => ({
          value, label: FILTERS[value] + (value === "review" ? ` (${pending})` : "")
        }))} />
      <input type="search" value={query} onChange={event => setQuery(event.target.value)} aria-label="Search transactions"
        placeholder="Search merchant, category, account" maxLength={80} />
      <button type="submit">Search</button>
    </form>
    {(location.month || location.account || location.category || location.id) && <div className="nf-controls">
      <span className="meta">{[location.month && /^\d{4}-(0[1-9]|1[0-2])$/.test(location.month) ? monthLabel(location.month) : location.month,
        location.account, location.category].filter(Boolean).join(" · ") || "Selected transaction"}</span>
      <button type="button" onClick={() => navigate({ view: "transactions", filter: "all" })}>Clear selection</button>
    </div>}
    <CategoryCatalog groups={review.categoryGroups}>
      <TransactionActivity initial={review} local={local} section={location.section} active={active}
        onPublication={onPublication} onStatus={onStatus}>
        {!rows.length && <p className="meta">{filter === "review" && !location.q && !location.id ?
          "Nothing needs a category." : "No matching transactions."}</p>}
        <TransactionList rows={rows.slice(0, LIMIT)} local={local} openId={location.id} active={active} />
        {rows.length > LIMIT && <p className="meta">Showing {LIMIT} of {rows.length}. Search to narrow the list.</p>}
      </TransactionActivity>
    </CategoryCatalog>
  </div>;
}
