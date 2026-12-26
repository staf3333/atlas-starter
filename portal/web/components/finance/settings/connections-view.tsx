import React from "react";
import type { FinanceData } from "../../../lib/finance/data";
import type { FinanceLocation } from "../../../lib/finance/navigation";
import type { FinanceState } from "../../../lib/finance/state";
import { observationLabel } from "../../../lib/finance/format";
import { Card, DataTable, Disclosure } from "../shared/ui";
import { Money, usePrivacy } from "../shared/privacy";
import { SyncButton } from "../../sync-button";
import { LinkStatusPanel, type SettingsParams } from "./link-status";

export function ConnectionsView({
  data, state, local, params, active, navigate, onSync, pendingSync,
  plaidLoaded = true, plaidError = "", onRetryPlaid
}: {
  data: FinanceData; state: Pick<FinanceState, "link" | "linking" | "syncing">; local: boolean; params: SettingsParams;
  active: boolean; navigate: (location: FinanceLocation) => void; onSync: () => void; pendingSync: boolean;
  plaidLoaded?: boolean; plaidError?: string; onRetryPlaid?: () => void;
}) {
  const privacy = usePrivacy();
  const amount = (value: number | null, currency: string) => value === null ? "Unknown" : currency === "USD" ?
    <Money value={Math.round(value * 100)} /> : privacy?.hidden ? "Hidden" : `${value.toLocaleString("en-US")} ${currency}`;
  const hasPendingDetails = !plaidLoaded && data.plaid.some(connection =>
    connection.transaction_count > 0 || connection.investment_count > 0 || connection.products.includes("investments")
  );
  return <>
    <div className="nf-view-heading"><h1>Connections</h1><button type="button" onClick={() => navigate({ view: "settings" })}>Settings</button></div>
    <p className="meta">Read-only saved imports—not streaming balances. Unmapped accounts do not enter main totals.</p>
    {plaidError && !plaidLoaded && <p className="warning" role="alert">
      {plaidError} {onRetryPlaid && <button type="button" onClick={onRetryPlaid}>Retry</button>}
    </p>}
    {hasPendingDetails && !plaidError && <p className="meta" role="status">Loading holdings and recent activity…</p>}
    <div className="nf-grid"><LinkStatusPanel state={state} params={params} active={active} view="connections" />
      {data.plaid.map((connection, index) => <Card key={`${connection.institution}-${index}`} className="nf-full" title={connection.institution}>
      <p className={connection.error || !connection.last_success || Date.now() - Date.parse(connection.last_success) > 86400000 ? "warning" : "meta"}>
        {connection.error ? `Sync failed: ${connection.error}` : `Last success: ${connection.last_success ? observationLabel(connection.last_success) : "Never"}`}
        {" · "}{connection.environment} · {connection.products.join(", ")}</p>
      {connection.error && <>
        <div className="nf-controls">
          {connection.id && !local && <form method="post" action="/finance/connections/reconnect">
            <input type="hidden" name="connection_id" value={connection.id} />
            <button type="submit" className="primary" disabled={state.linking}>
              {state.linking ? "Connection in progress" : `Reconnect ${connection.institution}`}</button>
          </form>}
          <SyncButton running={state.syncing === true || pendingSync} disabled={local} onStarted={onSync} />
        </div>
        <p className="meta">{local ? "Reconnect runs only in hosted Atlas." : connection.id ?
          "Reconnect opens Plaid to sign in again. Your accounts and history stay in place." :
          "Sync once to turn on Reconnect for this bank."}</p>
      </>}
      <DataTable headers={["Account", "Type", "Current balance", "Available", "Source time"]} rows={connection.accounts.map(row =>
        [row.name, row.subtype ?? row.type, amount(row.current, row.currency), amount(row.available, row.currency), observationLabel(row.balance_as_of)])} />
      {!!connection.holdings.length && <Disclosure title={`Holdings · ${connection.holdings.length}`}><DataTable headers={["Account", "Holding", "Value", "Quantity", "Price as of"]} rows={connection.holdings.map(row =>
        [row.account, row.name, amount(row.value, row.currency), privacy?.hidden ? "•••" : row.quantity ?? "Unknown", observationLabel(row.price_as_of)])} /></Disclosure>}
      {!!connection.transactions.length && <Disclosure title={`Bank activity · newest ${connection.transactions.length} of ${connection.transaction_count}`}>
        <DataTable headers={["Date", "Account", "Movement", "Provider-signed amount", "Status"]} rows={connection.transactions.map(row =>
          [observationLabel(row.date), row.account, row.name, amount(row.amount, row.currency), row.pending ? "Pending" : "Posted"])} />
        <p className="meta">Plaid signs are positive for outflows and negative for incoming money—the opposite of the personal ledger.</p>
      </Disclosure>}
      {!!connection.investments.length && <Disclosure title={`Investment activity · newest ${connection.investments.length} of ${connection.investment_count}`}>
        <DataTable headers={["Date", "Account", "Activity", "Type", "Amount"]} rows={connection.investments.map(row =>
          [observationLabel(row.date), row.account, row.name, row.type, amount(row.amount, row.currency)])} />
        <p className="meta">Rolling import window beginning {connection.investment_start ? observationLabel(connection.investment_start) : "not recorded"}—not complete trade or tax history.</p>
      </Disclosure>}
    </Card>)}</div>
  </>;
}
