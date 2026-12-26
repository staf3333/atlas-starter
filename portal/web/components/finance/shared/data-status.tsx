"use client";

import React, { useEffect, useState } from "react";
import { CONNECTIONS_HREF, freshness, syncFix, type ReportMetadata } from "../../../lib/report";
import { observationLabel } from "../../../lib/finance/format";
import { DataTable } from "./ui";
import { DetailsDialog } from "./details-dialog";

export function DataStatus({ metadata, error, jobError, local, connections, retry, onSources }: {
  metadata: ReportMetadata | null; error: string; jobError?: string | null; local: boolean;
  connections?: readonly { institution: string; error: string | null }[];
  retry: () => Promise<void>; onSources: () => void;
}) {
  const [open, setOpen] = useState(false);
  const age = freshness(metadata), attention = age !== "Updated" || !!error || !!jobError;
  const fix = metadata && syncFix(metadata.failed_connections, connections);
  useEffect(() => { if (!attention) setOpen(false); }, [attention]);
  if (!attention) return null;
  const label = error ? "Refresh failed" : jobError || age === "Needs attention" ? "Check data" :
    age === "Stale" ? "Older data" : age === "Unknown freshness" ? "Age unknown" : age;
  return <div className="nf-data-status">
    <button type="button" className="nf-data-status-trigger" onClick={() => setOpen(true)}
      aria-label={`${label}: open data status`} aria-haspopup="dialog" title={`${label} · View dates and refresh status`}>
      <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9" />
        {error || jobError || age === "Needs attention" ? <path d="M12 7v6 M12 17h.01" /> : <path d="M12 7v5l3 2" />}</svg>
      <span className="nf-data-status-label">{label}</span>
    </button>
    <span className="sr-only" role={error || jobError ? "alert" : "status"}>{label}{error ? `: ${error}` : jobError ? `: ${jobError}` : ""}</span>
    <DetailsDialog title="Data status" className="nf-data-dialog" open={open} close={() => setOpen(false)}>
      {error && <p className="warning" role="alert">{error}</p>}
      {jobError && <p className="warning" role="alert">{jobError}</p>}
      {metadata?.job_error && <p className="warning" role="alert">{metadata.job_error}</p>}
      {(error || jobError) && <p className="meta">The dashboard could not confirm its latest update. Last loaded data remains on screen;
        recent changes may not yet be reflected.</p>}
      {age === "Stale" && <p className="warning">The publication is over two hours old, or a saved connection fetch is over 24 hours old.
        This is a freshness warning—not proof that a transaction is wrong.</p>}
      {age === "Unknown freshness" && <p className="warning">A source date is missing or in the future. Freshness is not established.</p>}
      {age === "Not published" && <p className="warning">No dashboard publication is available. Missing balances are not zero.</p>}
      {fix && <div className="nf-sync-fix">
        <p className="warning">{fix.message}.</p>
        <a className="button primary" href={CONNECTIONS_HREF} onClick={event => {
          if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
          event.preventDefault(); setOpen(false); onSources();
        }}>{fix.label}</a>
      </div>}
      <DataTable headers={["Saved data", "Observed at"]} rows={[
        ["Dashboard publication", observationLabel(metadata?.generated_at)],
        ["Oldest connection fetch", observationLabel(metadata?.oldest_fetch)]
      ]} />
      <p className="meta">Refreshing reloads the saved dashboard; Sync imports the latest available connected-account data.
        Neither means streaming bank balances.</p>
      {local && <p className="meta">Local preview uses the prepared snapshot. Bank imports run in hosted Atlas.</p>}
      <div className="nf-controls">
        <button type="button" onClick={() => void retry()}>Refresh dashboard</button>
        {!fix && <button type="button" onClick={() => { setOpen(false); onSources(); }}>View source status</button>}
      </div>
    </DetailsDialog>
  </div>;
}
