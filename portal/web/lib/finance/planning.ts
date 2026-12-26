import type { CashRunwaySummary, FinanceData } from "./data";
import { canonicalCategory } from "../categories";
import { dollars } from "./format";

export const CASH_FIELDS = ["Cash held", "Non-travel bills", "Additional tax holdback",
  "Emergency reserve target", "Earmarked travel cash", "Unpaid travel bookings"] as const;

export function validateCashPlan(value: unknown) {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Invalid cash plan.");
  const v = value as Record<string, unknown>, inputs = v.inputs;
  if (typeof v.observed !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(v.observed) ||
      !Number.isFinite(Date.parse(v.observed)) || new Date(v.observed).toISOString().slice(0, 10) !== v.observed ||
      v.observed > new Date().toISOString().slice(0, 10) ||
      typeof v.request_id !== "string" || !/^[\w-]{1,80}$/.test(v.request_id) ||
      !inputs || typeof inputs !== "object" || Array.isArray(inputs)) throw new Error("Invalid cash plan fields.");
  const raw = inputs as Record<string, unknown>;
  if (Object.keys(raw).length !== CASH_FIELDS.length) throw new Error("Cash plan needs six inputs.");
  const amounts: Record<string, number | null> = {};
  for (const name of CASH_FIELDS) {
    const amount = raw[name];
    if (!(amount === null || typeof amount === "number" && Number.isSafeInteger(amount) && amount >= 0)) {
      throw new Error(`${name} must be a nonnegative amount or unknown.`);
    }
    amounts[name] = amount;
  }
  cashDraft(Object.fromEntries(Object.entries(amounts).map(([name, amount]) => [name, amount === null ? "" : String(amount / 100)])));
  return { observed: v.observed, inputs: amounts, request_id: v.request_id };
}

export function cashDraft(values: Record<string, string>) {
  const missing: string[] = [];
  const amounts = CASH_FIELDS.map(name => {
    const value = dollars(values[name] ?? "");
    if (value === null) missing.push(name);
    return value;
  });
  if (missing.length) return { missing, headroom: null, travelHoldback: null };
  const [cash, bills, taxes, reserve, funded, bookings] = amounts;
  if (cash === null || bills === null || taxes === null || reserve === null || funded === null || bookings === null) {
    throw new Error("Cash inputs did not reconcile");
  }
  const travelHoldback = Math.max(funded, bookings), reservations = bills + taxes + reserve + travelHoldback;
  if (!Number.isSafeInteger(reservations)) throw new Error("Combined reservations are too large to calculate safely.");
  return { missing, headroom: cash - reservations, travelHoldback };
}

export function scenarioSeries(data: FinanceData, monthly: string, horizon: string) {
  const model = data.scenario_model;
  if (!("series" in model)) return { error: model.reason, series: [] };
  const additions = dollars(monthly);
  if (additions === null) return { error: "Enter hypothetical additions, or explicitly choose no new additions.", series: [] };
  const years = Number(horizon);
  if (!/^\d+$/.test(horizon) || years < 1 || years > model.max_years) {
    return { error: `Choose 1–${model.max_years} whole years.`, series: [] };
  }
  const series = model.series.map(row => ({ rate: row.return_percent,
    points: row.points.slice(0, years + 1).map(point => ({
      year: point.year, value: Math.round(point.baseline_cents + additions * point.monthly_contribution_factor)
    })) }));
  if (series.some(row => row.points.some(point => !Number.isSafeInteger(point.value)))) {
    throw new Error("The entered amount is too large to model safely.");
  }
  return { error: "", series };
}

export type SyncedCashSummary = {
  cents: number;
  accounts: string[];
  excludedManualCents: number;
  excludedManualAccounts: string[];
};

export function syncedCashSummary(data: FinanceData): SyncedCashSummary | null {
  const fromSnapshot = data.snapshot.synced_cash;
  if (fromSnapshot && fromSnapshot.accounts.length > 0) {
    return {
      cents: fromSnapshot.cents,
      accounts: fromSnapshot.accounts,
      excludedManualCents: fromSnapshot.excluded_manual_cents,
      excludedManualAccounts: fromSnapshot.excluded_manual_accounts
    };
  }
  const coverage = new Map(data.live.coverage.map(row => [`${row.provider}::${row.account}`, row]));
  let synced = 0, excluded = 0;
  const accounts: string[] = [], excludedAccounts: string[] = [];
  for (const row of data.snapshot.assets) {
    if (row.bucket !== "Bank / payment-app cash") continue;
    const cov = coverage.get(`${row.provider}::${row.account}`);
    if (cov && cov.basis === "Plaid" && !cov.stale && row.value_cents !== null && row.value_cents >= 0) {
      synced += row.value_cents;
      accounts.push(`${row.provider} ${row.account}`);
    } else {
      if (row.value_cents !== null) excluded += row.value_cents;
      excludedAccounts.push(`${row.provider} ${row.account}`);
    }
  }
  if (accounts.length > 0) {
    return { cents: synced, accounts, excludedManualCents: excluded, excludedManualAccounts: excludedAccounts };
  }
  if (data.snapshot.cash_before_bills_cents !== null) {
    return { cents: data.snapshot.cash_before_bills_cents, accounts: ["Tracked cash"], excludedManualCents: 0, excludedManualAccounts: [] };
  }
  return null;
}

export type ProjectedPaycheck = {
  date: string;
  month: string;
  year: number;
  amountCents: number;
  is401kReset: boolean;
};

export type CashRunway = {
  cash: SyncedCashSummary;
  cardBalancesCents: number;
  monthlyLoansCents: number;
  monthlyBankRecurringCents: number;
  monthlyCardRecurringCents: number;
  listedBills30Cents: number;
  listedBills60Cents: number;
  netCheckCents: number | null;
  baselineNetCheckCents: number | null;
  resetsInNewYear: boolean;
  latestPayDate: string | null;
  paycheckBasis: string;
  checks30: number;
  checks60: number;
  upcomingChecks30: ProjectedPaycheck[];
  upcomingChecks60: ProjectedPaycheck[];
  checks30Summary: string;
  checks60Summary: string;
  outflows30Cents: number;
  outflows60Cents: number;
  inflows30Cents: number;
  inflows60Cents: number;
  projected30Cents: number;
  projected60Cents: number;
};

const SHORT_MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"] as const;

function isoDateUtc(year: number, monthIndex: number, day: number): string {
  return `${String(year).padStart(4, "0")}-${String(monthIndex + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

function daysBetweenIso(a: string, b: string): number {
  return Math.round((Date.parse(`${b}T12:00:00Z`) - Date.parse(`${a}T12:00:00Z`)) / 86400000);
}

/** Generates the next `count` upcoming pay dates strictly after `viewDate` and not already covered by an early deposit. */
export function upcomingPayDates(
  viewDate: string,
  latestPayDate: string | null,
  checksPerYear: number,
  count: number
): string[] {
  if (count <= 0) return [];
  const startCutoff = latestPayDate && latestPayDate > viewDate ? latestPayDate : viewDate;
  if (checksPerYear === 24) {
    let year = Number(startCutoff.slice(0, 4));
    let monthIndex = Number(startCutoff.slice(5, 7)) - 1;
    const dates: string[] = [];
    while (dates.length < count) {
      const monthEnd = new Date(Date.UTC(year, monthIndex + 1, 0)).getUTCDate();
      for (const day of [15, monthEnd]) {
        const candidate = isoDateUtc(year, monthIndex, day);
        if (candidate <= startCutoff) continue;
        // Skip a scheduled semi-monthly pay date already satisfied by an early direct deposit (e.g. Dec 11 for Dec 15).
        if (latestPayDate && daysBetweenIso(latestPayDate, candidate) <= 6) continue;
        dates.push(candidate);
        if (dates.length >= count) break;
      }
      monthIndex += 1;
      if (monthIndex >= 12) {
        monthIndex = 0;
        year += 1;
      }
    }
    return dates;
  }
  const stepDays = Math.max(7, Math.round(365 / Math.max(1, checksPerYear)));
  let cursorMs = Date.parse(`${(latestPayDate && latestPayDate <= startCutoff ? latestPayDate : startCutoff)}T12:00:00Z`);
  const cutoffMs = Date.parse(`${startCutoff}T12:00:00Z`);
  const dates: string[] = [];
  while (dates.length < count) {
    cursorMs += stepDays * 86400000;
    if (cursorMs <= cutoffMs) continue;
    dates.push(new Date(cursorMs).toISOString().slice(0, 10));
  }
  return dates;
}

function formatPaycheckSummary(checks: ProjectedPaycheck[]): string {
  if (!checks.length) return "0 checks";
  const hasReset = checks.some(c => c.is401kReset);
  if (!hasReset) return `${checks.length} ${checks.length === 1 ? "check" : "checks"}`;
  const joinMonths = (group: ProjectedPaycheck[]) => [...new Set(group.map(c => c.month))].join("/");
  const sameYear = checks.filter(c => !c.is401kReset);
  const resetYear = checks.filter(c => c.is401kReset);
  if (sameYear.length > 0 && resetYear.length > 0) {
    const unit = resetYear.length === 1 ? "check" : "checks";
    return `${sameYear.length} ${joinMonths(sameYear)} + ${resetYear.length} ${joinMonths(resetYear)} ${unit} · 401(k) reset`;
  }
  const unit = resetYear.length === 1 ? "check" : "checks";
  return `${resetYear.length} ${joinMonths(resetYear)} ${unit} · 401(k) reset`;
}

/** Precomputes the transaction-derived recurring bill and paycheck inputs used by `cashRunway`. */
export function summarizeCashRunwayTransactions(data: FinanceData): CashRunwaySummary {
  const viewDate = data.control_center.view_date;
  const viewMs = Date.parse(`${viewDate}T12:00:00Z`);
  const dayDiff = (iso: string) => Math.round((Date.parse(`${iso}T12:00:00Z`) - viewMs) / 86400000);
  // Recurring bank-drafted and card recurring bills observed in >=2 recent months (never double-counted).
  const bankRecurring = new Map<string, { months: Set<string>; total: number }>();
  const cardRecurring = new Map<string, { months: Set<string>; total: number }>();
  const recurringCategories = new Set(["Housing", "Utilities", "Insurance", "Subscriptions", "Fitness",
    "Education", "Bills and subscriptions", "Housing and utilities"]);
  const consumption = new Set(data.consumption_kinds);
  const banks = new Set(data.bank_providers);
  for (const row of data.transactions) {
    if (row.status !== "posted" || row.duplicate_of || !consumption.has(row.kind) || row.amount_cents >= 0) continue;
    const age = -dayDiff(row.date);
    if (age < 0 || age > 95) continue;
    const isDirectBank = banks.has(row.provider) && !/card/i.test(row.account);
    const key = row.description.toUpperCase().replace(/\d+/g, "").trim();
    if (isDirectBank) {
      const entry = bankRecurring.get(key) ?? { months: new Set<string>(), total: 0 };
      entry.months.add(row.date.slice(0, 7));
      entry.total += -row.amount_cents;
      bankRecurring.set(key, entry);
    } else if (recurringCategories.has(canonicalCategory(row.category))) {
      const entry = cardRecurring.get(key) ?? { months: new Set<string>(), total: 0 };
      entry.months.add(row.date.slice(0, 7));
      entry.total += -row.amount_cents;
      cardRecurring.set(key, entry);
    }
  }
  let monthlyBankRecurringCents = 0;
  for (const entry of bankRecurring.values()) {
    if (entry.months.size >= 2) monthlyBankRecurringCents += Math.round(entry.total / entry.months.size);
  }
  let monthlyCardRecurringCents = 0;
  for (const [key, entry] of cardRecurring.entries()) {
    if (entry.months.size >= 2 && !bankRecurring.has(key)) {
      monthlyCardRecurringCents += Math.round(entry.total / entry.months.size);
    }
  }
  // Derive expected net paycheck from recent posted payroll deposits, falling back to recorded paystub/profile.
  const recentPayRows = data.transactions
    .filter(row => row.status === "posted" && !row.duplicate_of && banks.has(row.provider)
      && row.kind === "income" && row.category === "Payroll take-home" && row.amount_cents > 0
      && -dayDiff(row.date) >= 0 && -dayDiff(row.date) <= 65);
  const recentChecks = recentPayRows.map(row => row.amount_cents).sort((a, b) => a - b);
  const latestPayDate = recentPayRows.length > 0
    ? recentPayRows.reduce((latest, row) => row.date > latest ? row.date : latest, recentPayRows[0].date)
    : null;
  const recentNetCheckCents = recentChecks.length > 0
    ? recentChecks[Math.floor(recentChecks.length / 2)]
    : null;
  return {
    monthly_bank_recurring_cents: monthlyBankRecurringCents,
    monthly_card_recurring_cents: monthlyCardRecurringCents,
    recent_net_check_cents: recentNetCheckCents,
    latest_pay_date: latestPayDate
  };
}

export function cashRunway(data: FinanceData): CashRunway | null {
  const cash = syncedCashSummary(data);
  if (!cash) return null;
  const viewDate = data.control_center.view_date;
  const viewYear = Number(viewDate.slice(0, 4));
  const viewMs = Date.parse(`${viewDate}T12:00:00Z`);
  const dayDiff = (iso: string) => Math.round((Date.parse(`${iso}T12:00:00Z`) - viewMs) / 86400000);
  const upcomingBills = data.control_center.bills.filter(row => row.value_cents !== null && dayDiff(row.date) >= 0);
  const listedBills30Cents = upcomingBills.filter(row => dayDiff(row.date) <= 30)
    .reduce((n, row) => n + (row.value_cents ?? 0), 0);
  const listedBills60Cents = upcomingBills.filter(row => dayDiff(row.date) <= 60)
    .reduce((n, row) => n + (row.value_cents ?? 0), 0);
  const cardBalancesCents = Math.max(0, data.snapshot.card_balances_cents ?? 0);
  const closed = data.spending.monthly.filter(row => !row.partial).slice(-3);
  const monthlyLoansCents = closed.length ? Math.round(
    closed.reduce((n, row) => n + row.debt_service_cents, 0) / closed.length) : 0;
  const txSummary = data.cash_runway_summary ?? summarizeCashRunwayTransactions(data);
  const monthlyBankRecurringCents = txSummary.monthly_bank_recurring_cents;
  const monthlyCardRecurringCents = txSummary.monthly_card_recurring_cents;
  const latestPayDate = txSummary.latest_pay_date;
  const baselineNetCheckCents = data.payroll && data.payroll.net_pay.current_cents > 0
    ? data.payroll.net_pay.current_cents
    : data.profile.net_check_cents > 0
      ? data.profile.net_check_cents
      : null;
  const has401kDeferral = Boolean(data.payroll && (data.payroll.retirement.current_cents > 0 || data.payroll.pretax_401k.current_cents > 0));

  let netCheckCents: number | null = null, paycheckBasis = "";
  if (txSummary.recent_net_check_cents !== null) {
    netCheckCents = txSummary.recent_net_check_cents;
    paycheckBasis = "recent Plaid paychecks";
  } else if (data.payroll && data.payroll.net_pay.current_cents > 0) {
    netCheckCents = data.payroll.net_pay.current_cents;
    paycheckBasis = "recorded paystub net check";
  } else if (data.profile.net_check_cents > 0) {
    netCheckCents = data.profile.net_check_cents;
    paycheckBasis = "recorded profile net check";
  }

  const resetsInNewYear = txSummary.recent_net_check_cents !== null && netCheckCents !== null && baselineNetCheckCents !== null
    && netCheckCents > baselineNetCheckCents && has401kDeferral;
  const checksPerYear = data.payroll?.checks_per_year ?? 24;
  const checks30 = checksPerYear >= 26 ? 2 : Math.max(1, Math.round(checksPerYear / 12));
  const checks60 = checks30 * 2;
  const dates60 = netCheckCents !== null ? upcomingPayDates(viewDate, latestPayDate, checksPerYear, checks60) : [];
  const upcomingChecks60: ProjectedPaycheck[] = netCheckCents === null ? [] : dates60.map(date => {
    const year = Number(date.slice(0, 4));
    const monthIndex = Number(date.slice(5, 7)) - 1;
    const is401kReset = resetsInNewYear && year > viewYear;
    return {
      date,
      month: SHORT_MONTHS[monthIndex] ?? date.slice(5, 7),
      year,
      amountCents: is401kReset ? baselineNetCheckCents! : netCheckCents,
      is401kReset
    };
  });
  const upcomingChecks30 = upcomingChecks60.slice(0, checks30);
  if (resetsInNewYear && upcomingChecks60.some(c => c.is401kReset)) {
    paycheckBasis = "recent Plaid checks + baseline paystub after Jan 401(k) reset";
  }
  const inflows30Cents = upcomingChecks30.reduce((sum, check) => sum + check.amountCents, 0);
  const inflows60Cents = upcomingChecks60.reduce((sum, check) => sum + check.amountCents, 0);
  const outflows30Cents = cardBalancesCents + monthlyLoansCents + monthlyBankRecurringCents + listedBills30Cents;
  const outflows60Cents = outflows30Cents + monthlyLoansCents + monthlyBankRecurringCents
    + monthlyCardRecurringCents + (listedBills60Cents - listedBills30Cents);
  return {
    cash, cardBalancesCents, monthlyLoansCents, monthlyBankRecurringCents, monthlyCardRecurringCents,
    listedBills30Cents, listedBills60Cents, netCheckCents, baselineNetCheckCents,
    resetsInNewYear: resetsInNewYear && upcomingChecks60.some(c => c.is401kReset),
    latestPayDate, paycheckBasis, checks30, checks60,
    upcomingChecks30, upcomingChecks60,
    checks30Summary: formatPaycheckSummary(upcomingChecks30),
    checks60Summary: formatPaycheckSummary(upcomingChecks60),
    outflows30Cents, outflows60Cents, inflows30Cents, inflows60Cents,
    projected30Cents: cash.cents - outflows30Cents + inflows30Cents,
    projected60Cents: cash.cents - outflows60Cents + inflows60Cents
  };
}

export type TravelUsage = {
  mode: "reconciled" | "captured";
  spentCents: number;
  bookedCents: number | null;
  remainingAllowanceCents: number | null;
  uncommittedCashCents: number | null;
  start: string;
  end: string;
};

export function travelAllowanceUsage(data: FinanceData): TravelUsage | null {
  const budget = data.profile.travel, travel = data.control_center.travel;
  if (!budget) return null;
  if (travel.spent_cents !== null) {
    return {
      mode: "reconciled",
      spentCents: travel.spent_cents,
      bookedCents: travel.booked_cents,
      remainingAllowanceCents: travel.remaining_allowance_cents,
      uncommittedCashCents: travel.uncommitted_cash_cents,
      start: budget.start,
      end: budget.end
    };
  }
  if (travel.period_status === "Not started") return null;
  const upper = budget.end < data.control_center.view_date ? budget.end : data.control_center.view_date;
  let captured = travel.captured_spent_cents ?? null;
  if (captured === null) {
    const consumption = new Set(data.consumption_kinds);
    captured = data.transactions
      .filter(row => row.status === "posted" && !row.duplicate_of && consumption.has(row.kind)
        && row.date >= budget.start && row.date <= upper
        && (canonicalCategory(row.category) === "Travel" || canonicalCategory(row.category).startsWith("Travel / ")))
      .reduce((n, row) => n + -row.amount_cents, 0);
  }
  const booked = travel.booked_cents ?? 0;
  return {
    mode: "captured",
    spentCents: captured,
    bookedCents: travel.booked_cents,
    remainingAllowanceCents: budget.annual_cents - captured - booked,
    uncommittedCashCents: travel.uncommitted_cash_cents,
    start: budget.start,
    end: upper
  };
}

export type RsuVestEstimate = {
  grossShares: number;
  netShares: number | null;
  netSharesText: string | null;
  grossValueCents: number | null;
  netValueCents: number | null;
};

export type RsuPricingContext = {
  symbol: string;
  withholdingRate: number | null;
  priceCents: number;
  priceSource: string;
  priceDate: string;
  isLivePrice: boolean;
  estimate: (sharesText: string, overridePriceCents?: number | null) => RsuVestEstimate;
};

export function rsuEstimates(data: FinanceData): RsuPricingContext | null {
  const stock = data.stock;
  if (!stock) return null;
  const symbol = stock.symbol.toUpperCase();
  const grossHistory = stock.transactions.filter(row => row.gross_cents > 0);
  const totalGross = grossHistory.reduce((n, row) => n + row.gross_cents, 0);
  const totalWithheld = grossHistory.reduce((n, row) => n + row.withholding_cents, 0);
  const withholdingRate = totalGross > 0 ? Math.min(1, Math.max(0, totalWithheld / totalGross)) : null;
  const coverage = new Map(data.live.coverage.map(row => [row.provider, row]));
  const matching = data.snapshot.holdings.filter(row =>
    row.symbol.toUpperCase() === symbol && row.asset_type === "stock" && row.value_cents > 0 && Number(row.quantity) > 0);
  const liveMatching = matching.filter(row => {
    const cov = coverage.get(row.account);
    return cov && cov.basis === "Plaid" && !cov.stale;
  });
  const chosen = liveMatching.length > 0 ? liveMatching : [];
  let priceCents = stock.reference_price_cents;
  let priceSource = "last recorded reference";
  let priceDate = stock.reference_price_date;
  let isLivePrice = false;
  if (chosen.length > 0) {
    const totalVal = chosen.reduce((n, row) => n + row.value_cents, 0);
    const totalQty = chosen.reduce((n, row) => n + Number(row.quantity), 0);
    if (totalQty > 0) {
      priceCents = Math.round(totalVal / totalQty);
      const accounts = [...new Set(chosen.map(row => row.account))].join(", ");
      priceSource = `${accounts} Plaid holding`;
      priceDate = coverage.get(chosen[0].account)?.fetched ?? data.snapshot.date;
      isLivePrice = true;
    }
  }
  const estimate = (sharesText: string, overridePriceCents?: number | null): RsuVestEstimate => {
    const grossShares = Number(sharesText);
    const effectivePrice = overridePriceCents ?? priceCents;
    const netShares = withholdingRate !== null ? grossShares * (1 - withholdingRate) : null;
    const netSharesText = netShares !== null ? netShares.toFixed(2).replace(/\.?0+$/, "") : null;
    return {
      grossShares,
      netShares,
      netSharesText,
      grossValueCents: Number.isFinite(grossShares) ? Math.round(grossShares * effectivePrice) : null,
      netValueCents: netShares !== null && Number.isFinite(netShares) ? Math.round(netShares * effectivePrice) : null
    };
  };
  return { symbol, withholdingRate, priceCents, priceSource, priceDate, isLivePrice, estimate };
}

export const ESPP_ANNUAL_CONTRIBUTION_CAP_CENTS = 2_250_000;
export const ESPP_DISCOUNT_RATE = 0.1;

export type ProjectedEsppPurchase = {
  date: string;
  label: string;
  symbol: string | null;
  contributedCents: number;
  estimatedFmvCents: number;
  estimatedShares: number | null;
  estimatedSharesText: string | null;
  capped: boolean;
  priceCents: number | null;
  priceSource: string | null;
};

const QUARTER_ENDS: readonly [number, number][] = [
  [2, 31],
  [5, 30],
  [8, 30],
  [11, 31]
];

/** Projects the next 4 quarterly ESPP purchase dates after view_date, honoring the IRS $22,500 purchase-cost cap. */
export function esppSchedule(data: FinanceData): ProjectedEsppPurchase[] {
  const payroll = data.payroll;
  if (!payroll || payroll.espp_contributions.current_cents <= 0) return [];
  const viewDate = data.control_center.view_date;
  const checksPerQuarter = Math.max(1, Math.round((payroll.checks_per_year || 24) / 4));
  const fullQuarterCents = checksPerQuarter * payroll.espp_contributions.current_cents;
  const existingDates = new Set(
    data.control_center.stock_events
      .filter(ev => ev.kind === "espp_purchase")
      .map(ev => ev.date)
  );
  const rsu = rsuEstimates(data);
  const symbol = rsu?.symbol ?? data.stock?.symbol.toUpperCase() ?? null;
  const priceCents = rsu?.priceCents ?? null;
  const priceSource = rsu?.priceSource ?? null;

  // Collect the next 4 calendar quarter-ends strictly after view_date.
  const viewYear = Number(viewDate.slice(0, 4));
  const candidateQuarters: { year: number; qIndex: number; date: string }[] = [];
  for (let year = viewYear; candidateQuarters.length < 4; year++) {
    for (let qIndex = 0; qIndex < QUARTER_ENDS.length && candidateQuarters.length < 4; qIndex++) {
      const [monthIndex, day] = QUARTER_ENDS[qIndex];
      const date = isoDateUtc(year, monthIndex, day);
      if (date > viewDate) candidateQuarters.push({ year, qIndex, date });
    }
  }

  // Track annual IRS $22,500 purchase-cost cap per calendar year.
  const adviceDate = payroll.advice_date;
  const adviceYear = Number(adviceDate.slice(0, 4));
  const adviceMonth = Number(adviceDate.slice(5, 7));
  const adviceDay = Number(adviceDate.slice(8, 10));
  const usedByYear = new Map<number, number>();

  const priorUsedForYear = (year: number, qIndex: number): number => {
    const tracked = usedByYear.get(year);
    if (tracked !== undefined) return tracked;
    if (year !== adviceYear) {
      usedByYear.set(year, 0);
      return 0;
    }
    const adviceQIndex = Math.floor((adviceMonth - 1) / 3);
    const adviceQStartMonth = adviceQIndex * 3 + 1;
    const checksInAdviceQ = Math.min(
      checksPerQuarter,
      Math.max(0, (adviceMonth - adviceQStartMonth) * 2 + (adviceDay >= 28 ? 2 : adviceDay >= 15 ? 1 : 0))
    );
    let enteringYtd = Math.max(0, payroll.espp_contributions.ytd_cents);
    if (qIndex === adviceQIndex) {
      // Paystub advice_date is already inside this quarter: back out in-quarter checks so it isn't double-counted against cap.
      enteringYtd = Math.max(0, enteringYtd - checksInAdviceQ * payroll.espp_contributions.current_cents);
    } else if (qIndex > adviceQIndex) {
      const remainingInAdviceQ = Math.max(0, checksPerQuarter - checksInAdviceQ);
      const fullQuartersBetween = qIndex - adviceQIndex - 1;
      const elapsedChecks = remainingInAdviceQ + fullQuartersBetween * checksPerQuarter;
      enteringYtd = Math.min(
        ESPP_ANNUAL_CONTRIBUTION_CAP_CENTS,
        enteringYtd + elapsedChecks * payroll.espp_contributions.current_cents
      );
    }
    usedByYear.set(year, enteringYtd);
    return enteringYtd;
  };

  const results: ProjectedEsppPurchase[] = [];
  for (const { year, qIndex, date } of candidateQuarters) {
    const usedBefore = priorUsedForYear(year, qIndex);
    const remainingCap = Math.max(0, ESPP_ANNUAL_CONTRIBUTION_CAP_CENTS - usedBefore);
    const contributedCents = Math.min(fullQuarterCents, remainingCap);
    usedByYear.set(year, usedBefore + contributedCents);

    if (existingDates.has(date) || contributedCents <= 0) continue;

    const estimatedFmvCents = Math.round(contributedCents / (1 - ESPP_DISCOUNT_RATE));
    const estimatedShares = priceCents && priceCents > 0
      ? contributedCents / (priceCents * (1 - ESPP_DISCOUNT_RATE))
      : null;
    const estimatedSharesText = estimatedShares !== null && Number.isFinite(estimatedShares)
      ? estimatedShares.toFixed(1).replace(/\.0$/, "")
      : null;
    results.push({
      date,
      label: symbol ? `${symbol} ESPP purchase` : "ESPP purchase",
      symbol,
      contributedCents,
      estimatedFmvCents,
      estimatedShares,
      estimatedSharesText,
      capped: contributedCents < fullQuarterCents,
      priceCents,
      priceSource
    });
  }
  return results;
}
