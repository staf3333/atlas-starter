"use client";

import React, { useEffect, useMemo, useRef } from "react";
import type { FinanceData } from "../../../lib/finance/data";
import type { Review } from "../../../lib/review";
import { canonicalCategory, categoryLabel } from "../../../lib/categories";
import { categoryPurchases, personalTransactions, spendingTotal } from "../../../lib/finance/spending";
import { CategoryCatalog } from "../transactions/category-picker";
import { TransactionActivity, type MutationStatus } from "../transactions/transaction-activity";
import { TransactionList } from "../transactions/transaction-list";
import { Money } from "../shared/privacy";

export function CategoryDrill({ data, category, month, account, active, local, close, onPublication, onStatus }: {
  data: FinanceData; category: string | null; month: string; account: string; active: boolean; local: boolean;
  close: () => void; onPublication: (review: Review) => void; onStatus: (status: MutationStatus) => void;
}) {
  const content = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!active || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const animation = content.current?.animate(
      [{ opacity: .65, transform: "translateY(3px)" }, { opacity: 1, transform: "translateY(0)" }],
      { duration: 160, easing: "ease-out" }
    );
    return () => animation?.cancel();
  }, [category, month, account, active]);
  const rows = useMemo(() => categoryPurchases(data, month, account, category), [data, month, account, category]);
  const projected = personalTransactions(data, month, account).filter(row => category === null ||
    canonicalCategory(row.category) === canonicalCategory(category));
  return <div ref={content} className="nf-category-drill">
    <div className="nf-view-heading"><div><h3>{category === null ? "Purchases" : categoryLabel(category)} <span className="nf-count">{rows.length}</span></h3>
      {category !== null && <div className="nf-category-total"><Money value={spendingTotal(projected)} sensitive={false} /> personal spending</div>}</div>
      {category !== null && <button type="button" onClick={close} aria-label="Show purchases from all categories">All categories</button>}
    </div>
    <CategoryCatalog groups={data.review.categoryGroups}>
      <TransactionActivity initial={data.review} local={local} active={active} toolbar={false}
        onPublication={onPublication} onStatus={onStatus}>
        <TransactionList rows={rows} local={local} active={active} batchSelectable={false} />
        {!rows.length && <p className="meta">No purchases for {category === null ? "this month and account" : "this category, month and account"}.</p>}
      </TransactionActivity>
    </CategoryCatalog>
  </div>;
}
