"use client";

import { useState } from "react";
import type { FinanceState } from "../../../lib/finance/state";
import type { FinanceLocation } from "../../../lib/finance/navigation";
import { Card } from "../shared/ui";
import { HideValuesToggle } from "../../hide-values-toggle";
import { SyncButton } from "../../sync-button";
import { ThemeSelector } from "../../theme-provider";
import { Dropdown } from "../shared/dropdown";
import { LinkStatusPanel, type SettingsParams } from "./link-status";
import { isKind, KINDS, type Kind } from "../../../lib/link";

export function SettingsView({ state, local, params, navigate, onSync, pendingSync, active }: {
  state: FinanceState; local: boolean; params: SettingsParams;
  navigate: (location: FinanceLocation) => void; onSync: () => void; pendingSync: boolean; active: boolean;
}) {
  const [kind, setKind] = useState<Kind>("transactions");
  return <>
    <h1>Settings</h1>
    <div className="nf-grid">
      <Card className="nf-full"><div className="nf-list">
        <div><span>Theme<small>Dark, light or follow this device.</small></span><ThemeSelector /></div>
        <div><span>Sync now<small>Import the latest available data.</small></span>
          <SyncButton running={state.syncing === true || pendingSync} disabled={local} onStarted={onSync} /></div>
        <div><span>Hide values<small>Global Privacy Lock (shortcut: P). Masks all dollar values across Finance and Focus.</small></span><HideValuesToggle initial={false} /></div>
        <div><span>Connected accounts<small>Import status and source balances.</small></span>
          <button type="button" onClick={() => navigate({ view: "connections" })}>View</button></div>
        <div><span>Face ID<small>Set up unlock on this phone.</small></span><a className="button" href="/unlock?setup=1">Set up</a></div>
        <div><span>Historical flows<small>Original exports and verified payroll allocations.</small></span>
          <button type="button" onClick={() => navigate({ view: "flows" })}>View</button></div>
      </div></Card>
      <LinkStatusPanel state={state} params={params} active={active} view="settings" />
      <Card title="Connect an account" className="nf-full">
        <p className="meta">Sign in at Plaid, then return here. Atlas never sees your bank password.</p>
        <form method="post" action="/finance/connections/start" className="nf-controls">
          <Dropdown name="kind" label="Account type" value={kind}
            onChange={value => { if (isKind(value)) setKind(value); }}
            options={Object.entries(KINDS).map(([value, label]) => ({ value, label }))} />
          <button type="submit" className="primary" disabled={state.linking || local}>{state.linking ? "Connection in progress" : "Connect"}</button>
        </form>
        {local && <p className="meta">Connections run only in hosted Atlas.</p>}
      </Card>
    </div>
  </>;
}
