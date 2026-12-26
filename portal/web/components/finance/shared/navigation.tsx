"use client";

import React, { type MouseEvent, type ReactNode } from "react";
import Link from "next/link";
import { financeHref, type FinanceLocation, type FinanceView } from "../../../lib/finance/navigation";
import { QuickJumpTrigger } from "../../quick-jump";

const TABS: { view: FinanceView; label: string; shortLabel?: string; path: string }[] = [
  { view: "spending", label: "Spending", path: "M3 7h18v13H3z M3 11h18 M7 16h4" },
  { view: "accounts", label: "Accounts", path: "M3 9l9-5 9 5 M5 10v8 M10 10v8 M14 10v8 M19 10v8 M3 20h18" },
  { view: "plan", label: "Plan", path: "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18 M12 7a5 5 0 1 0 0 10 5 5 0 0 0 0-10" },
  { view: "flows", label: "Flows", path: "M4 6h5v5H4z M15 13h5v5h-5z M9 8h7v5" },
  { view: "transactions", label: "Transactions", shortLabel: "Ledger", path: "M5 5h14 M5 12h14 M5 19h14" },
  { view: "review", label: "Review", path: "M4 12l5 5L20 6" }
];

export function FinanceNavigation({ active, navigate, reviewCount = 0, onPrefetch, children }: {
  active: FinanceView; navigate: (location: FinanceLocation) => void; reviewCount?: number;
  onPrefetch?: (view: FinanceView) => void; children: ReactNode;
}) {
  function select(event: MouseEvent<HTMLAnchorElement>, view: FinanceView) {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault(); navigate({ view });
  }
  const settings = active === "settings" || active === "connections";
  return <header className="nf-header">
    <div className="nf-topbar">
      <div className="nf-brand">
        <Link href="/" prefetch={false} className="nf-home-link" aria-label="Back to Atlas home" title="Atlas home">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M14 6l-6 6 6 6" /></svg><span>Atlas</span>
        </Link>
        <span className="nf-workspace">Finance</span>
      </div>
      <div className="nf-header-actions"><QuickJumpTrigger className="qj-compact" />{children}
        <a className={`nf-icon-action${settings ? " active" : ""}`} href={financeHref({ view: "settings" })}
          aria-label="Settings" title="Settings" aria-current={settings ? "page" : undefined}
          onClick={event => select(event, "settings")}>
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d="M10 3h4l1 3 3 1 3 4v2l-3 4-3 1-1 3h-4l-1-3-3-1-3-4v-2l3-4 3-1z" />
            <circle cx="12" cy="12" r="3" />
          </svg>
        </a>
      </div>
    </div>
    <nav className="nf-navigation" aria-label="Finance sections">{TABS.map(tab =>
      <a key={tab.view} className={active === tab.view ? "active" : undefined}
        aria-label={tab.shortLabel ? tab.label : undefined}
        aria-current={active === tab.view ? "page" : undefined} href={financeHref({ view: tab.view })}
        onMouseEnter={() => onPrefetch?.(tab.view)}
        onFocus={() => onPrefetch?.(tab.view)}
        onClick={event => select(event, tab.view)}>
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d={tab.path} /></svg>
        {tab.shortLabel ? <>
          <span className="nf-nav-label-full">{tab.label}</span>
          <span className="nf-nav-label-short" aria-hidden="true">{tab.shortLabel}</span>
        </> : <span>{tab.label}</span>}
        {tab.view === "review" && reviewCount > 0 &&
          <span className="nf-nav-badge" aria-label={`${reviewCount} items to review`}>{reviewCount > 99 ? "99+" : reviewCount}</span>}
      </a>)}</nav>
  </header>;
}
