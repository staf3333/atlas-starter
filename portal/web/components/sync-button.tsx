"use client";

import React, { useEffect, useState } from "react";

const LABELS: Record<string, string> = { started: "Syncing…", unavailable: "Hosted only", failed: "Try again" };

/** Starts a sync in place; the plain form post (with redirect) remains the no-JS fallback. */
export function SyncButton({ running, disabled, onStarted, iconOnly = false }: {
  running: boolean; disabled: boolean; onStarted?: () => void; iconOnly?: boolean;
}) {
  const [state, setState] = useState<string | null>(running ? "started" : null);
  useEffect(() => { setState(running ? "started" : null); }, [running]);
  async function start(event: React.FormEvent) {
    event.preventDefault();
    setState("started");
    try {
      const response = await fetch("/finance/sync", { method: "POST", headers: { Accept: "application/json" } });
      const result = await response.json() as { status?: string };
      setState(response.ok ? result.status ?? "failed" : "failed");
      if (response.ok && result.status === "started") onStarted?.();
    } catch {
      setState("failed");
    }
  }
  const label = state ? LABELS[state] ?? "Sync" : "Sync now";
  return <form method="post" action="/finance/sync" onSubmit={start}>
    <button type="submit" disabled={disabled || state === "started" || state === "unavailable"}
      className={iconOnly ? `nf-icon-action${state === "failed" ? " sync-failed" : ""}` : undefined}
      aria-label={iconOnly ? label : undefined} title={iconOnly ? label : undefined} aria-busy={state === "started"}>
      {iconOnly ? <svg viewBox="0 0 24 24" aria-hidden="true" className={state === "started" ? "sync-running" : undefined}>
        <path d="M20 4v5h-5 M4 20v-5h5 M5 8a8 8 0 0 1 13-3l2 4 M19 16a8 8 0 0 1-13 3l-2-4" />
      </svg> : label}</button>
    {state === "failed" && <span className="warning" role="alert">Could not start sync.</span>}
    </form>;
}
