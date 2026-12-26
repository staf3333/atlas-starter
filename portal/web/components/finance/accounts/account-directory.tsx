"use client";

import React, { useEffect, useState } from "react";
import type { FinanceData } from "../../../lib/finance/data";
import { isManualAccount, type AccountSide } from "../../../lib/finance/accounts";
import type { FinanceLocation } from "../../../lib/finance/navigation";
import { observationLabel } from "../../../lib/finance/format";
import type { Review } from "../../../lib/review";
import { Card, DataTable, Disclosure } from "../shared/ui";
import { Money, PrivateText } from "../shared/privacy";
import { ManualBalanceDialog, type ManualAccountTarget } from "./manual-balance-dialog";

export function AccountDirectory({ data, navigate, local = false, onSaved, active = true }: {
  data: FinanceData;
  navigate: (location: FinanceLocation) => void;
  local?: boolean;
  onSaved?: (review: Review) => void;
  active?: boolean;
}) {
  const [editing, setEditing] = useState<ManualAccountTarget | null>(null);
  useEffect(() => { if (!active) setEditing(null); }, [active]);
  const snapshot = data.snapshot;
  const accounts = [
    ...snapshot.assets.map(row => ({ ...row, side: "assets" as AccountSide })),
    ...snapshot.liabilities.map(row => ({ ...row, side: "liabilities" as AccountSide }))
  ];
  const groups = [...new Set(accounts.map(row => row.bucket ?? row.kind ?? "Other"))];
  const savedOverrides = new Map(
    (data.manual_balances?.accounts ?? []).map(row => [`${row.side}::${row.provider}::${row.account}`, row])
  );
  return <Card className="nf-full nf-account-directory">
    <div className="nf-card-heading"><h2>Your accounts</h2>
      <span className="nf-count">{accounts.length} account{accounts.length === 1 ? "" : "s"}</span></div>
    <div className="nf-account-groups">{groups.map(group => {
      const rows = accounts.filter(row => (row.bucket ?? row.kind ?? "Other") === group);
      return <section className="nf-account-group" key={group}>
        <div className="nf-account-group-heading"><h3>{group}</h3><span className="nf-count">{rows.length}</span></div>
        <ul className="nf-account-list">{rows.map(row => {
          const source = data.live.coverage.find(item => item.provider === row.provider && item.account === row.account);
          const sourceLabel = `${row.provider} · ${source?.basis ?? "Recorded snapshot"}`;
          const manual = isManualAccount(source);
          const override = savedOverrides.get(`${row.side}::${row.provider}::${row.account}`);
          return <li className="nf-account-item" key={`${row.side}-${row.provider}-${row.account}`}>
            <button type="button" className="nf-account-row" title="View this account's transactions" onClick={() => navigate({
              view: "transactions", filter: "all", account: `${row.provider} / ${row.account}`
            })}>
              <span className="nf-account-avatar" aria-hidden="true">{row.provider.slice(0, 2).toUpperCase()}</span>
              <span className="nf-account-copy">
                <span className="nf-account-name">{row.account}</span>
                <span className="nf-account-meta">
                  <span className="nf-account-source" title={sourceLabel}>{sourceLabel}</span>
                  {source?.stale && <span className="nf-account-status" role="img" aria-label="Older source"
                    title="Older source: see Balance coverage for observation dates">
                    <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></svg>
                    <span className="nf-account-status-label" aria-hidden="true">Older</span>
                  </span>}
                </span>
              </span>
              <strong className="nf-account-balance" title={row.value_cents === null ? "Balance unknown" : undefined}>
                <Money value={row.value_cents} /></strong>
              <svg className="nf-account-chevron" viewBox="0 0 24 24" aria-hidden="true"><path d="m9 6 6 6-6 6" /></svg>
            </button>
            {manual && (
              <button
                type="button"
                className="nf-account-edit"
                aria-label={`Edit manual balance for ${row.provider} ${row.account}`}
                title="Update manual balance"
                aria-haspopup="dialog"
                onClick={() => setEditing({
                  side: row.side,
                  provider: row.provider,
                  account: row.account,
                  value_cents: row.value_cents,
                  fetched: source?.fetched ?? snapshot.date,
                  savedNote: override?.note ?? ""
                })}
              >
                Edit
              </button>
            )}
          </li>;
        })}</ul>
      </section>;
    })}</div>
    {!accounts.length && <p className="meta">No account rows in this snapshot.</p>}
    <Disclosure title="Balance coverage"><p className="warning">
      {snapshot.unvalued_rows.length ? "Some account valuations are missing; totals are provisional." : "Tracked accounts only; missing property, taxes and other liabilities may be excluded."}
    </p><DataTable headers={["Account", "Basis", "Fetched / observed", "Coverage"]} rows={data.live.coverage.map(row =>
      [`${row.provider} / ${row.account}`, row.basis, observationLabel(row.fetched), <PrivateText key="note">{row.note}</PrivateText>])} /></Disclosure>
    {editing && (
      <ManualBalanceDialog
        target={editing}
        local={local}
        close={() => setEditing(null)}
        saved={review => onSaved?.(review)}
      />
    )}
  </Card>;
}
