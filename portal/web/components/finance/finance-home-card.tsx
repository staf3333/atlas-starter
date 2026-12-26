import React from "react";
import Link from "next/link";
import { CONNECTIONS_HREF, freshness, reportSummaryCounts, syncFix, type FinanceReport } from "../../lib/report";
import { LocalDateTime } from "../local-time";

export function FinanceHomeCard({ report }: { report: FinanceReport | null }) {
  const status = freshness(report);
  const fix = report && syncFix(report.failed_connections, report.version === 2 ? report.data.plaid : undefined);

  return <article className="portal portal-card">
    <div className="portal-head">
      <div className="portal-title-wrap">
        <span className="portal-index" aria-hidden="true">01</span>
        <h2>Finance</h2>
      </div>
      <span className={`status ${status === "Updated" ? "good" : "warning"}`}>
        <span className="status-dot" aria-hidden="true" />{status}
      </span>
    </div>
    <p className="portal-desc">Accounts, spending, investments, and financial plans.</p>
    {report ? (
      <div className="portal-status-list" aria-label="Finance operational status">
        <div className="portal-status-row">
          <span>Last publication</span>
          <strong><LocalDateTime iso={report.generated_at} /></strong>
        </div>
        <div className="portal-status-row">
          <span>Oldest connection fetch</span>
          <strong>{report.oldest_fetch ? <LocalDateTime iso={report.oldest_fetch} /> : "Not established"}</strong>
        </div>
        <div className="portal-status-row">
          <span>Tracked coverage</span>
          <strong>{reportSummaryCounts(report)}</strong>
        </div>
      </div>
    ) : (
      <p className="meta portal-empty">No finance report published. Missing balances are not assumed to be zero.</p>
    )}
    {fix && <div className="portal-fix">
      <span>{fix.message}</span>
      {/* A full navigation keeps #connections through the Face ID unlock redirect. */}
      <a href={CONNECTIONS_HREF}>{fix.label}</a>
    </div>}
    {report?.job_error && <p className="warning portal-alert">The last job failed. The previous report has not been marked fresh.</p>}
    <div className="portal-shield-note">
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path d="M12 3l8 4v5c0 5-3.5 8.5-8 9-4.5-.5-8-4-8-9V7l8-4z" />
      </svg>
      <span>Status-only launchpad · balances stay hidden until you open Finance. Press P anytime for Privacy Lock.</span>
    </div>
    <div className="portal-foot">
      <span className="portal-foot-meta">6 views · Spending, Accounts, Plan, Flows</span>
      <Link className="open portal-card-link" href="/finance" prefetch={false}>Open Finance →</Link>
    </div>
  </article>;
}
