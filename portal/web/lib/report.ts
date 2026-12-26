import { parseFinanceData, type FinanceData } from "./finance/data";

export type ReportMetadata = {
  generated_at: string;
  oldest_fetch: string | null;
  failed_connections: number;
  connection_count: number;
  manual_accounts: number;
  job_error?: string;
};
export type FinanceReport = ReportMetadata & (
  { version: 1; html: string } | { version: 2; data: FinanceData }
);

function timestamp(value: unknown): value is string {
  return typeof value === "string" && /(Z|[+-]\d\d:\d\d)$/.test(value) &&
    Number.isFinite(Date.parse(value));
}

export function parseReport(value: unknown): FinanceReport {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error("Invalid finance publication");
  }
  const v = value as Record<string, unknown>;
  if ((v.version !== 1 && v.version !== 2) ||
      !timestamp(v.generated_at) || !(v.oldest_fetch === null || timestamp(v.oldest_fetch)) ||
      ![v.failed_connections, v.connection_count, v.manual_accounts]
        .every(x => typeof x === "number" && Number.isSafeInteger(x) && x >= 0) ||
      (v.job_error !== undefined && typeof v.job_error !== "string")) {
    throw new Error("Invalid finance publication fields");
  }
  if (v.version === 1 && (typeof v.html !== "string" || !v.html.includes("<body>"))) {
    throw new Error("Invalid legacy finance publication");
  }
  const data = v.version === 2 ? parseFinanceData(v.data) : null;
  if (data && data.generated_at !== v.generated_at) throw new Error("Finance data and publication dates do not match");
  return {
    ...(data ? { version: 2 as const, data } :
      { version: 1 as const, html: v.html as string }),
    generated_at: v.generated_at,
    oldest_fetch: v.oldest_fetch as string | null,
    failed_connections: v.failed_connections as number,
    connection_count: v.connection_count as number,
    manual_accounts: v.manual_accounts as number,
    ...(typeof v.job_error === "string" ? { job_error: v.job_error } : {})
  };
}

export function freshness(report: ReportMetadata | null, now = Date.now()): string {
  if (!report) return "Not published";
  if (report.failed_connections || report.job_error) return "Needs attention";
  if (!report.oldest_fetch) return "Unknown freshness";
  const generated = Date.parse(report.generated_at), fetched = Date.parse(report.oldest_fetch);
  if (generated > now + 300000 || fetched > now + 300000) return "Unknown freshness";
  return now - generated > 7200000 || now - fetched > 86400000 ? "Stale" : "Updated";
}

export function reportSummaryCounts(
  report: Pick<ReportMetadata, "connection_count" | "failed_connections" | "manual_accounts">
): string {
  const connections = `${report.connection_count} ${report.connection_count === 1 ? "connection" : "connections"}`;
  const errors = `${report.failed_connections} ${report.failed_connections === 1 ? "sync error" : "sync errors"}`;
  const manual = `${report.manual_accounts} ${report.manual_accounts === 1 ? "account" : "accounts"} with dated manual observations.`;
  return `${connections} · ${errors} · ${manual}`;
}

export const CONNECTIONS_HREF = "/finance#connections";

export type SyncFix = { institutions: string[]; message: string; label: string };

/** Names the failing connections and labels the action that opens them; null when no connection failed. */
export function syncFix(
  failedConnections: number,
  connections: readonly { institution: string; error: string | null }[] = []
): SyncFix | null {
  const institutions = [...new Set(connections.filter(row => row.error).map(row => row.institution.trim()).filter(Boolean))];
  const count = Math.max(failedConnections, institutions.length);
  if (!count) return null;
  return {
    institutions,
    message: institutions.length ? `Sync failed: ${institutions.join(", ")}` :
      `${count} ${count === 1 ? "connection" : "connections"} failed to sync`,
    label: institutions.length === 1 ? `Reconnect ${institutions[0]} →` :
      count === 1 ? "Fix sync error →" : `Fix ${count} sync errors →`
  };
}
