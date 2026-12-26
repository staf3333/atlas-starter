import "server-only";
import { readPublicationVersion } from "../publication";
import { readReview } from "../review-data";
import { readLinkStatus, financeJobs } from "../jobs";
import { linkInProgress } from "../link";
import { legacyFinanceData } from "./legacy-publication";
import type { FinanceData } from "./data";
import {
  ALL_SECTIONS_LOADED,
  CORE_SECTIONS_LOADED,
  toCoreFinanceData,
  type FinanceSection,
  type FinanceSectionResponse,
  type FinanceState
} from "./state";

let cachedCore: { version: string; data: FinanceData } | null = null;

async function resolveFinanceData(mode: "core" | "full") {
  const published = await readPublicationVersion();
  if (!published) return null;
  const { report, version } = published;
  if (report.version === 2) {
    if (mode === "full") {
      return { report, version, data: report.data, sections: ALL_SECTIONS_LOADED };
    }
    if (cachedCore?.version !== version) {
      cachedCore = { version, data: toCoreFinanceData(report.data) };
    }
    return { report, version, data: cachedCore.data, sections: CORE_SECTIONS_LOADED };
  }
  const review = await readReview();
  if (!review) throw new Error("Legacy publication has no transaction review snapshot");
  return { report, version, data: legacyFinanceData(report.html, review), sections: ALL_SECTIONS_LOADED };
}

export type ReadFinanceStateOptions = {
  /** When false, skips live worker status & link status lookups so SSR never blocks on internal HTTP calls. */
  includeJobStatus?: boolean;
};

export async function readFinanceState(
  mode: "core" | "full" = "core",
  options: ReadFinanceStateOptions = {}
): Promise<FinanceState> {
  const includeJobStatus = options.includeJobStatus ?? true;
  const [resolved, jobs, link] = await Promise.all([
    resolveFinanceData(mode),
    includeJobStatus ? financeJobs() : Promise.resolve(null),
    includeJobStatus ? readLinkStatus() : Promise.resolve(null)
  ]);
  const report = resolved?.report ?? null;
  return {
    data: resolved?.data ?? null,
    version: resolved?.version ?? null,
    sections: resolved?.sections ?? ALL_SECTIONS_LOADED,
    syncing: jobs === null ? null : jobs.available ? jobs.running : null,
    link,
    linking: jobs !== null && jobs.available ? jobs.links.length > 0 : linkInProgress(link),
    jobStatusError: jobs === null || jobs.available ? null : jobs.error,
    metadata: report ? {
      generated_at: report.generated_at, oldest_fetch: report.oldest_fetch,
      failed_connections: report.failed_connections, connection_count: report.connection_count,
      manual_accounts: report.manual_accounts, ...(report.job_error ? { job_error: report.job_error } : {})
    } : null
  };
}

export async function readFinanceSection<S extends FinanceSection>(
  section: S
): Promise<FinanceSectionResponse<S> | null> {
  const resolved = await resolveFinanceData("full");
  if (!resolved) return null;
  const { version, data } = resolved;
  if (section === "flows") {
    return { version, history_flows: data.history_flows } as FinanceSectionResponse<S>;
  }
  if (section === "transactions") {
    return { version, transactions: data.transactions } as FinanceSectionResponse<S>;
  }
  if (section === "plaid") {
    return { version, plaid: data.plaid } as FinanceSectionResponse<S>;
  }
  return { version, review: data.review } as FinanceSectionResponse<S>;
}
