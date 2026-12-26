"use client";

import React from "react";
import type { FinanceState } from "../../../lib/finance/state";
import { dateTimeLabel } from "../../../lib/finance/format";
import { KINDS, linkActive, type LinkStatus } from "../../../lib/link";
import { Card } from "../shared/ui";
import { GoToPlaid } from "../../go-to-plaid";

export type SettingsParams = { error?: string; cancelled?: string; go?: string };

const ERRORS: Record<string, string> = {
  busy: "A connection is already in progress.", invalid: "Choose an account type.",
  connection: "That connection can’t be reconnected. Sync, then try again.", cancel: "Could not cancel the connection."
};
const MESSAGES = {
  starting: "Starting a secure connection session…", ready: "Ready to open Plaid.",
  saving: "Plaid finished. Saving the connection…", syncing: "Importing accounts and history…",
  done: "Connected.", failed: "The connection did not complete."
};
const RECENT_MS = 60 * 60 * 1000, OPENING_SECONDS = 120;

function message(status: LinkStatus): string {
  if (status.kind !== "reconnect") return MESSAGES[status.status];
  const name = status.institution ?? "the connection";
  return { starting: "Opening Plaid…", ready: "Waiting for Plaid sign-in…", saving: `Syncing ${name}…`,
    syncing: `Syncing ${name}…`, done: "Reconnected and synced.", failed: "Reconnect did not complete." }[status.status];
}

/** Progress of the current Plaid session, shared by Settings (new accounts) and Connections (reconnects). */
export function LinkStatusPanel({ state, params, active, view }: {
  state: Pick<FinanceState, "link" | "linking">; params: SettingsParams; active: boolean; view: "settings" | "connections";
}) {
  const status = state.link, since = params.go ? Number(params.go) : NaN;
  const fresh = !!status && Date.parse(status.started_at) / 1000 >= since;
  // Until this attempt's worker writes its first status, the saved one belongs to an earlier attempt.
  const opening = Number.isFinite(since) && !fresh && (state.linking || Date.now() / 1000 - since < OPENING_SECONDS);
  const url = state.linking && fresh && status.status === "ready" ? status.url : null;
  const recent = status?.kind === "reconnect" && Date.now() - Date.parse(status.updated_at) < RECENT_MS;
  const shown = opening ? null : view === "settings" || state.linking || fresh || recent ? status : null;
  // Stopping the worker while it holds the database lease would block later syncs.
  const cancellable = state.linking && (opening || (!!shown && linkActive(shown) &&
    !(shown.kind === "reconnect" && shown.status === "syncing")));
  const cancel = cancellable && <form method="post" action="/finance/connections/cancel">
    {view === "connections" && <input type="hidden" name="view" value="connections" />}
    <button type="submit">Cancel</button></form>;
  return <>
    {params.error && <p className="warning" role="alert">{ERRORS[params.error] ?? "Could not start the connection. Try again shortly."}</p>}
    {params.cancelled && !state.linking && <p role="status">Connection cancelled.</p>}
    {active && url && <GoToPlaid url={url} />}
    {opening && <Card className="nf-full" title="Connecting to Plaid">
      <p className="meta" role="status">Opening Plaid… This can take up to a minute.</p>
      {cancel && <div className="nf-controls">{cancel}</div>}
    </Card>}
    {shown && <Card className="nf-full" title={shown.institution ?? (shown.kind === "reconnect" ? "Reconnect" : KINDS[shown.kind])}>
      <p className={shown.status === "failed" ? "warning" : "meta"} role="status">
        {state.linking || !linkActive(shown) ? message(shown) : "This attempt was cancelled or stopped."}
        {shown.error && ` ${shown.error}`}</p>
      {cancel && <div className="nf-controls">
        {shown.status === "ready" && shown.url && <a className="button primary" href={shown.url} rel="noreferrer">Continue to Plaid</a>}
        {cancel}
      </div>}
      <p className="meta">Started {dateTimeLabel(shown.started_at)} · updated {dateTimeLabel(shown.updated_at)}</p>
      {shown.status === "done" && shown.kind !== "reconnect" &&
        <p className="warning">New accounts are excluded from net worth until mapped to your records.</p>}
    </Card>}
  </>;
}
