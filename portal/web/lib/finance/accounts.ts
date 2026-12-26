import type { FinanceData } from "./data";
import { dollars } from "./format";

export type AccountSide = "assets" | "liabilities";

export type ManualBalanceUpdate = {
  side: AccountSide;
  provider: string;
  account: string;
  value_cents: number;
  observed: string;
  note: string;
  request_id: string;
};

const MAX_NOTE_LENGTH = 240;
const MANUAL_BALANCE_KEYS = new Set(["side", "provider", "account", "value_cents", "observed", "note", "request_id"]);

function cleanSingleLine(value: unknown, label: string, limit: number): string {
  if (typeof value !== "string" || !value.trim() || value.length > limit || /[\x00-\x1f\x7f]/.test(value)) {
    throw new Error(`Invalid ${label}.`);
  }
  return value.trim().replace(/\s+/g, " ");
}

function cleanNote(value: unknown): string {
  if (value === undefined || value === null || value === "") return "";
  if (typeof value !== "string") throw new Error("Note must be text.");
  if (value.length > 1000 || /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(value)) {
    throw new Error("Note contains unsupported characters.");
  }
  const cleaned = value.trim().replace(/\s+/g, " ");
  if (cleaned.length > MAX_NOTE_LENGTH) throw new Error(`Note must be ${MAX_NOTE_LENGTH} characters or fewer.`);
  return cleaned;
}

export function isManualAccount(coverage?: { basis: string } | null): boolean {
  return coverage?.basis === "Manual";
}

export function parseBalanceDollars(input: string): number {
  const trimmed = input.trim();
  if (!trimmed) throw new Error("Enter a balance amount.");
  if (!/^\$?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d{1,2})?$/.test(trimmed)) {
    throw new Error("Use a nonnegative amount with up to two decimal places.");
  }
  const normalized = trimmed.replace(/^\$/, "").replaceAll(",", "");
  const cents = dollars(normalized);
  if (cents === null) throw new Error("Enter a balance amount.");
  return cents;
}

export function validateManualBalance(value: unknown, todayIso?: string): ManualBalanceUpdate {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Invalid manual balance update.");
  const v = value as Record<string, unknown>;
  for (const key of Object.keys(v)) {
    if (!MANUAL_BALANCE_KEYS.has(key)) throw new Error("Invalid manual balance update fields.");
  }
  if (v.side !== "assets" && v.side !== "liabilities") {
    throw new Error("Account side must be assets or liabilities.");
  }
  const provider = cleanSingleLine(v.provider, "provider", 120);
  const account = cleanSingleLine(v.account, "account name", 160);
  if (typeof v.value_cents !== "number" || !Number.isSafeInteger(v.value_cents) || v.value_cents < 0) {
    throw new Error("Balance must be a nonnegative amount.");
  }
  const maxDate = todayIso ?? new Date().toISOString().slice(0, 10);
  if (typeof v.observed !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(v.observed) ||
      !Number.isFinite(Date.parse(v.observed)) || new Date(v.observed).toISOString().slice(0, 10) !== v.observed) {
    throw new Error("Choose a valid observation date.");
  }
  if (v.observed > maxDate) throw new Error("The observation date cannot be in the future.");
  const note = cleanNote(v.note);
  if (typeof v.request_id !== "string" || !/^[\w-]{1,80}$/.test(v.request_id)) {
    throw new Error("Invalid manual-balance request ID.");
  }
  return {
    side: v.side,
    provider,
    account,
    value_cents: v.value_cents,
    observed: v.observed,
    note,
    request_id: v.request_id
  };
}

export type TrendPoint = { date: string; value: number; estimated: boolean };

export function netWorthPoints(data: FinanceData, mode: "net-worth" | "cash", days: number): TrendPoint[] {
  const series = data.net_worth_series;
  const recorded = series.recorded.flatMap(row => {
    const value = mode === "net-worth" ? row.net_worth_cents :
      row.cash_cents !== null && row.cards_cents !== null ? row.cash_cents - row.cards_cents : null;
    return value === null ? [] : [{ date: row.date, value, estimated: false }];
  });
  const first = recorded[0]?.date ?? "9999-12-31";
  let points: TrendPoint[];
  if (mode === "cash") {
    const estimated = series.estimated?.points.flatMap(([date, , cash, cards]) =>
      date < first && cash !== null && cards !== null ? [{ date, value: cash - cards, estimated: true }] : []) ?? [];
    points = [...estimated, ...recorded];
  } else if (series.reconstructed) {
    points = [...series.reconstructed.points.filter(([date]) => date < first)
      .map(([date, value]) => ({ date, value, estimated: true })), ...recorded];
  } else {
    const dates = new Map<string, TrendPoint>(series.manual.flatMap(row => row.net_worth_cents === null ? [] :
      [[row.date, { date: row.date, value: row.net_worth_cents, estimated: false }] as const]));
    for (const row of recorded) dates.set(row.date, row);
    points = [...dates.values()].sort((a, b) => a.date.localeCompare(b.date));
  }
  const last = points.at(-1)?.date;
  const cutoff = last && days ? new Date(Date.parse(last) - days * 86400000).toISOString().slice(0, 10) : "";
  return points.filter(row => row.date >= cutoff);
}

export type ConcentrationSummary =
  | { mode: "full"; percent: number; names: string[] }
  | {
    mode: "partial"; percent: number; reconciledCents: number; excludedCents: number;
    includedAccounts: string[]; excludedAccounts: string[];
    stocks: { symbol: string; value_cents: number; percent: number }[];
  }
  | { mode: "none" };

export function concentrationSummary(snapshot: FinanceData["snapshot"]): ConcentrationSummary {
  if (snapshot.concentration_percent !== null) {
    return { mode: "full", percent: snapshot.concentration_percent, names: snapshot.concentration_names };
  }
  const precomputed = snapshot.reconciled_concentration;
  if (precomputed) {
    return {
      mode: "partial",
      percent: precomputed.percent,
      reconciledCents: precomputed.reconciled_cents,
      excludedCents: precomputed.excluded_cents,
      includedAccounts: precomputed.included_accounts,
      excludedAccounts: precomputed.excluded_accounts,
      stocks: precomputed.stocks
    };
  }
  const reconciled = snapshot.holdings.filter(row => row.asset_type !== "unknown" && row.value_cents > 0);
  const unreconciled = snapshot.holdings.filter(row => row.asset_type === "unknown" && row.value_cents > 0);
  const reconciledCents = reconciled.reduce((n, row) => n + row.value_cents, 0);
  if (!reconciled.length || !unreconciled.length || reconciledCents <= 0) return { mode: "none" };
  const byStock = new Map<string, number>();
  for (const row of reconciled) {
    if (row.asset_type === "stock") byStock.set(row.symbol, (byStock.get(row.symbol) ?? 0) + row.value_cents);
  }
  const top = [...byStock.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3);
  const stockTotal = top.reduce((n, [, val]) => n + val, 0);
  return {
    mode: "partial",
    percent: stockTotal / reconciledCents * 100,
    reconciledCents,
    excludedCents: unreconciled.reduce((n, row) => n + row.value_cents, 0),
    includedAccounts: [...new Set(reconciled.map(row => row.account))].sort(),
    excludedAccounts: [...new Set(unreconciled.map(row => row.account))].sort(),
    stocks: top.map(([symbol, value_cents]) => ({ symbol, value_cents, percent: value_cents / reconciledCents * 100 }))
  };
}
