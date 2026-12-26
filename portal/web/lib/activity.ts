export type ManualEntry = {
  id: string; description: string; category: string; account: string; date: string; amount_cents: number;
  matched?: string; match_basis?: string; pending_id?: string; missing?: boolean; candidates?: string[]; blocked?: string[];
};
export type Claim = {
  id: string; transaction: string; person: string; description: string; date: string; amount_cents: number;
  paid_cents: number; owed_cents: number; needs_review: boolean;
  payments: { id: string; amount_cents: number; missing: boolean }[];
};
export type ReimbursementRule = {
  id: string; person: string; account: string; merchant: string; amount_cents: number; charge_cents: number; after: string;
};
export type Activity = {
  manuals: ManualEntry[]; claims: Claim[]; rules: ReimbursementRule[]; warnings: string[];
  owed_cents: number; uncleared_cents: number;
  receipts: string[];
  failures: { request_id: string; error: string }[];
};
export type ActivityAction = {
  op: "add" | "enter" | "edit" | "delete" | "match" | "unmatch" | "claim" | "unclaim" | "repay" | "unrepay" | "remove_rule";
  id: string; description?: string; category?: string; account?: string; date?: string; amount_cents?: number;
  person?: string; recurring?: boolean; target?: string; request_id?: string;
};

export function groupClaims(claims: Claim[]) {
  return {
    outstanding: claims.filter(c => c.owed_cents > 0 || c.needs_review),
    history: claims.filter(c => c.owed_cents === 0 && !c.needs_review)
      .sort((a, b) => b.date.localeCompare(a.date))
  };
}

export function amountCents(value: string): number {
  if (!/^\d+(?:\.\d{1,2})?$/.test(value.trim())) throw new Error("Enter a positive amount with up to two decimal places.");
  const [whole, fraction = ""] = value.trim().split(".");
  const cents = Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
  if (!Number.isSafeInteger(cents) || cents <= 0 || cents > 100_000_000) throw new Error("Enter $0.01–$1,000,000.");
  return cents;
}

const object = (v: unknown): Record<string, unknown> => v && typeof v === "object" ? v as Record<string, unknown> : {};
const strings = (v: unknown): string[] => Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
const text = (v: unknown) => typeof v === "string" ? v : "";
const cents = (v: unknown) => Number.isSafeInteger(v) ? v as number : 0;

export function parseActivity(value: unknown): Activity {
  const v = object(value);
  const manuals: ManualEntry[] = (Array.isArray(v.manuals) ? v.manuals : []).map(raw => {
    const m = object(raw);
    return { id: text(m.id), description: text(m.description), account: text(m.account), date: text(m.date),
      category: text(m.category), amount_cents: cents(m.amount_cents), matched: text(m.matched) || undefined,
      match_basis: text(m.match_basis), pending_id: text(m.pending_id), missing: m.missing === true,
      candidates: strings(m.candidates), blocked: strings(m.blocked) };
  }).filter(m => m.id && m.account && m.amount_cents > 0);
  const claims: Claim[] = (Array.isArray(v.claims) ? v.claims : []).map(raw => {
    const c = object(raw);
    return { id: text(c.id), transaction: text(c.transaction), person: text(c.person), description: text(c.description),
      date: text(c.date), amount_cents: cents(c.amount_cents), paid_cents: cents(c.paid_cents),
      owed_cents: cents(c.owed_cents), needs_review: c.needs_review === true,
      payments: (Array.isArray(c.payments) ? c.payments : []).map(raw => {
        const p = object(raw); return { id: text(p.id), amount_cents: cents(p.amount_cents), missing: p.missing === true };
      }) };
  }).filter(c => c.id && c.amount_cents > 0);
  const rules: ReimbursementRule[] = (Array.isArray(v.rules) ? v.rules : []).map(raw => {
    const r = object(raw); return { id: text(r.id), person: text(r.person), account: text(r.account),
      merchant: text(r.merchant), amount_cents: cents(r.amount_cents), charge_cents: cents(r.charge_cents), after: text(r.after) };
  }).filter(r => r.id);
  return { manuals, claims, rules, warnings: strings(v.warnings), owed_cents: cents(v.owed_cents),
    uncleared_cents: cents(v.uncleared_cents), receipts: strings(v.receipts),
    failures: (Array.isArray(v.failures) ? v.failures : []).map(raw => {
      const f = object(raw); return { request_id: text(f.request_id), error: text(f.error) };
    }) };
}

export function validateAction(value: unknown): ActivityAction {
  const v = object(value), op = text(v.op), id = text(v.id);
  if (!["add","enter","edit","delete","match","unmatch","claim","unclaim","repay","unrepay","remove_rule"].includes(op) ||
    !/^[\w-]{1,80}$/.test(id)) throw new Error("Invalid activity action.");
  const result: ActivityAction = { op: op as ActivityAction["op"], id };
  const field = (key: string, limit: number) => {
    const s = text(v[key]);
    if (!s.trim() || s.length > limit || /[\x00-\x1f\x7f]/.test(s)) throw new Error(`Invalid ${key}.`);
    return s.replace(/\s+/g, " ").trim();
  };
  if (v.request_id) result.request_id = field("request_id",80);
  if (["add","enter","edit"].includes(op)) {
    result.description = field("description",120); result.category = field("category",60);
    result.account = field("account",160); result.date = field("date",10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(result.date)) throw new Error("Invalid date.");
  }
  if (["add","enter","edit","claim","repay"].includes(op)) {
    result.amount_cents = cents(v.amount_cents);
    if (result.amount_cents <= 0 || result.amount_cents > 100_000_000) throw new Error("Invalid amount.");
  }
  if (op === "claim") { result.person = field("person",60); result.recurring = v.recurring === true; }
  if (["match","repay","unrepay"].includes(op)) result.target = field("target",80);
  return result;
}
