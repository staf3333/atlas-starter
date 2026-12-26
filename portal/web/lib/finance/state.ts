import {
  parseFinanceData,
  parseHistoryFlows,
  parsePlaidConnections,
  parseTransactions,
  type FinanceData,
  type HistoryFlows,
  type PlaidConnection,
  type Transaction
} from "./data";
import { parseLinkStatus, type LinkStatus } from "../link";
import { type ReportMetadata } from "../report";
import { parseReview, type Review } from "../review";
import { summarizeCashRunwayTransactions, travelAllowanceUsage } from "./planning";
import { categoryTotals, defaultMonth } from "./spending";

export type FinanceSection = "flows" | "transactions" | "review" | "plaid";
export type LoadedSections = Record<FinanceSection, boolean>;

export const ALL_SECTIONS_LOADED: LoadedSections = { flows: true, transactions: true, review: true, plaid: true };
export const CORE_SECTIONS_LOADED: LoadedSections = { flows: false, transactions: false, review: false, plaid: false };

export type FinanceState = {
  data: FinanceData | null;
  metadata: ReportMetadata | null;
  syncing: boolean | null;
  linking: boolean;
  link: LinkStatus | null;
  jobStatusError: string | null;
  version?: string | null;
  sections?: LoadedSections;
};

export type FinanceSectionResponse<S extends FinanceSection = FinanceSection> =
  S extends "flows" ? { version: string; history_flows: HistoryFlows } :
  S extends "transactions" ? { version: string; transactions: Transaction[] } :
  S extends "plaid" ? { version: string; plaid: PlaidConnection[] } :
  { version: string; review: Review };

export function financeStateVersion(state: Pick<FinanceState, "version" | "metadata">): string | null {
  return state.version ?? state.metadata?.generated_at ?? null;
}

export function publicationIncludesReceipts(state: FinanceState, requestIds: string[]): boolean {
  return requestIds.every(id => state.data?.review.activity.receipts.includes(id));
}

function activeMonthCutoff(viewDate: string, activeMonth: string): string {
  return /^\d{4}-\d{2}$/.test(activeMonth) ? `${activeMonth}-01` : viewDate;
}

/**
 * Produces the lightweight core Finance payload (~90%+ smaller than full):
 * omits `history_flows`, unused `history`, and heavy per-connection `plaid` holdings/activity arrays,
 * precomputes Plan's recurring/paycheck & travel summaries from full data,
 * and narrows `transactions` and `review.transactions` to active-month personal spending (+ uncleared rows).
 */
export function toCoreFinanceData(data: FinanceData): FinanceData {
  const activeMonth = defaultMonth(data);
  const cutoff = activeMonthCutoff(data.control_center.view_date, activeMonth);
  const transaction_accounts = [...new Set(data.transactions.map(t => `${t.provider} / ${t.account}`))].sort();
  const consumption = new Set(data.consumption_kinds);
  const category_order = categoryTotals(
    data.transactions.filter(t => t.status === "posted" && !t.duplicate_of && consumption.has(t.kind))
  ).map(row => row.name);
  const cash_runway_summary = summarizeCashRunwayTransactions(data);

  const travelBudget = data.profile.travel;
  const travelControl = data.control_center.travel;
  let control_center = data.control_center;
  if (
    travelBudget &&
    travelControl.spent_cents === null &&
    travelControl.period_status !== "Not started" &&
    (travelControl.captured_spent_cents === undefined || travelControl.captured_spent_cents === null)
  ) {
    const usage = travelAllowanceUsage(data);
    if (usage?.mode === "captured") {
      control_center = {
        ...data.control_center,
        travel: {
          ...travelControl,
          captured_spent_cents: usage.spentCents
        }
      };
    }
  }

  const coreTransactions = data.transactions.filter(
    row =>
      (row.date >= cutoff || (activeMonth !== "" && row.date.slice(0, 7) === activeMonth) || row.status === "uncleared") &&
      !row.duplicate_of &&
      (row.status === "posted" || row.status === "uncleared") &&
      consumption.has(row.kind)
  );
  const coreTransactionIds = new Set(coreTransactions.map(row => row.id));
  const coreReviewTransactions = data.review.transactions.filter(row => coreTransactionIds.has(row.id));
  const corePlaid = data.plaid.map(connection => ({
    ...connection,
    holdings: [],
    transactions: [],
    investments: []
  }));
  return {
    ...data,
    history: [],
    history_flows: null,
    control_center,
    plaid: corePlaid,
    transactions: coreTransactions,
    review: {
      ...data.review,
      transactions: coreReviewTransactions
    },
    transaction_accounts,
    category_order,
    core_window: { active_month: activeMonth, transactions_since: cutoff },
    cash_runway_summary
  };
}

/**
 * Merges a refreshed core/full state into the current client state:
 * - If publication version is unchanged, preserves any already lazy-loaded sections (`flows`, `transactions`, `review`, `plaid`).
 * - If publication version changed (sync or edit), resets loaded sections to what `next` provides.
 */
export function mergeFinanceStateRefresh(
  current: FinanceState,
  next: FinanceState,
  loaded: LoadedSections
): { state: FinanceState; loaded: LoadedSections; versionChanged: boolean } {
  const currentVersion = financeStateVersion(current);
  const nextVersion = financeStateVersion(next);
  const nextSections = next.sections ?? ALL_SECTIONS_LOADED;
  const unchanged = currentVersion !== null && currentVersion === nextVersion;

  if (unchanged && current.data && next.data) {
    const mergedLoaded: LoadedSections = {
      flows: loaded.flows || nextSections.flows,
      transactions: loaded.transactions || nextSections.transactions,
      review: loaded.review || nextSections.review,
      plaid: loaded.plaid || nextSections.plaid
    };
    const addsNoNewSections =
      (!nextSections.flows || loaded.flows) &&
      (!nextSections.transactions || loaded.transactions) &&
      (!nextSections.review || loaded.review) &&
      (!nextSections.plaid || loaded.plaid);
    const mergedData: FinanceData = addsNoNewSections
      ? current.data
      : {
          ...next.data,
          ...(loaded.flows && !nextSections.flows ? { history_flows: current.data.history_flows } : {}),
          ...(loaded.transactions && !nextSections.transactions
            ? { transactions: current.data.transactions, core_window: undefined, cash_runway_summary: undefined }
            : {}),
          ...(loaded.review && !nextSections.review ? { review: current.data.review } : {}),
          ...(loaded.plaid && !nextSections.plaid ? { plaid: current.data.plaid } : {})
        };
    return {
      state: { ...next, data: mergedData, sections: mergedLoaded },
      loaded: mergedLoaded,
      versionChanged: false
    };
  }

  return {
    state: next,
    loaded: { ...nextSections },
    versionChanged: currentVersion !== nextVersion
  };
}

function parseLoadedSections(value: unknown): LoadedSections | undefined {
  if (value === undefined) return undefined;
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Invalid finance sections");
  const v = value as Record<string, unknown>;
  if (typeof v.flows !== "boolean" || typeof v.transactions !== "boolean" || typeof v.review !== "boolean" ||
      (v.plaid !== undefined && typeof v.plaid !== "boolean")) {
    throw new Error("Invalid finance sections");
  }
  return { flows: v.flows, transactions: v.transactions, review: v.review, plaid: v.plaid ?? true };
}

export function parseFinanceState(value: unknown): FinanceState {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Invalid finance response");
  const v = value as Record<string, unknown>;
  if (!(v.syncing === null || typeof v.syncing === "boolean") || typeof v.linking !== "boolean" ||
      !(v.jobStatusError === null || typeof v.jobStatusError === "string")) throw new Error("Invalid finance job status");
  if (!(v.version === undefined || v.version === null || typeof v.version === "string")) {
    throw new Error("Invalid finance version");
  }
  const sections = parseLoadedSections(v.sections);
  const metadata = v.metadata;
  if (metadata !== null && (!metadata || typeof metadata !== "object")) throw new Error("Invalid publication metadata");
  const m = metadata as Record<string, unknown> | null;
  if (m && (typeof m.generated_at !== "string" || !Number.isFinite(Date.parse(m.generated_at)) ||
      !(m.oldest_fetch === null || typeof m.oldest_fetch === "string" && Number.isFinite(Date.parse(m.oldest_fetch))) ||
      ![m.failed_connections, m.connection_count, m.manual_accounts].every(n =>
        typeof n === "number" && Number.isSafeInteger(n) && n >= 0) ||
      !(m.job_error === undefined || typeof m.job_error === "string"))) throw new Error("Invalid publication metadata");
  return {
    data: v.data === null ? null : parseFinanceData(v.data),
    metadata: m ? { generated_at: m.generated_at as string, oldest_fetch: m.oldest_fetch as string | null,
      failed_connections: m.failed_connections as number, connection_count: m.connection_count as number,
      manual_accounts: m.manual_accounts as number,
      ...(typeof m.job_error === "string" ? { job_error: m.job_error } : {}) } : null,
    syncing: v.syncing, linking: v.linking, link: v.link === null ? null : parseLinkStatus(v.link),
    jobStatusError: v.jobStatusError,
    ...(v.version !== undefined ? { version: v.version as string | null } : {}),
    ...(sections !== undefined ? { sections } : {})
  };
}

export function parseFinanceSection<S extends FinanceSection>(section: S, value: unknown): FinanceSectionResponse<S> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Invalid finance section response");
  const v = value as Record<string, unknown>;
  if (typeof v.version !== "string" || !v.version) throw new Error("Invalid finance section version");
  if (section === "flows") {
    return { version: v.version, history_flows: parseHistoryFlows(v.history_flows) } as FinanceSectionResponse<S>;
  }
  if (section === "transactions") {
    return { version: v.version, transactions: parseTransactions(v.transactions) } as FinanceSectionResponse<S>;
  }
  if (section === "plaid") {
    return { version: v.version, plaid: parsePlaidConnections(v.plaid) } as FinanceSectionResponse<S>;
  }
  return { version: v.version, review: parseReview(v.review) } as FinanceSectionResponse<S>;
}
