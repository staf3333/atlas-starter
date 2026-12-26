import { parseActivity, type Activity } from "./activity";

export type ReviewRow = {
  id: string;
  date: string;
  description: string;
  account: string;
  amount_cents: number;
  kind: string;
  category: string;
  merchant: string;
  editable: boolean;
  pending: boolean;
  linked?: boolean;
  edited: "record" | "merchant" | null;
  original_category?: string;
  reimbursement_cents?: number;
  personal_cents?: number;
  unallocated_cents?: number;
};
export type CategoryGroup = { name: string; categories: string[] };
export type Review = {
  version: 1; transactions: ReviewRow[]; categories: string[]; categoryGroups: CategoryGroup[]; activity: Activity; accounts: string[];
};

export type EditType = "spending" | "income" | "transfer" | "auto";
export type Change = { id: string; scope: "one" | "merchant"; type: EditType; category?: string; merchant?: string };

export const TYPES: Record<Exclude<EditType, "auto">, string> = {
  spending: "Spending", income: "Income", transfer: "Transfer (not spending)"
};
export const MAX_CHANGES = 50;
const ID = /^[\w-]{1,80}$/;
const TEXT = /^[^\x00-\x1f\x7f]+$/;
const UNKNOWN = new Set(["unknown_outflow", "unknown_inflow"]);

const str = (v: unknown, max = 300) => typeof v === "string" && v.length <= max ? v : null;

export function parseReview(value: unknown): Review {
  const v = (typeof value === "object" && value !== null ? value : {}) as Record<string, unknown>;
  if (v.version !== 1 || !Array.isArray(v.transactions) || !Array.isArray(v.categories)) {
    throw new Error("Invalid review publication");
  }
  const transactions: ReviewRow[] = [];
  for (const raw of v.transactions) {
    const r = (raw ?? {}) as Record<string, unknown>;
    const id = str(r.id, 80), date = str(r.date, 10), description = str(r.description), account = str(r.account, 120),
      kind = str(r.kind, 40), category = str(r.category, 120), merchant = str(r.merchant, 160);
    if (!id || !ID.test(id) || !date || description === null || account === null || !kind || category === null ||
        merchant === null || !Number.isSafeInteger(r.amount_cents)) continue;
    transactions.push({
      id, date, description, account, kind, category, merchant, amount_cents: r.amount_cents as number,
      editable: r.editable === true, pending: r.pending === true, linked: r.linked === true,
      edited: r.edited === "record" || r.edited === "merchant" ? r.edited : null,
      ...(typeof r.original_category === "string" ? { original_category: r.original_category } : {}),
      ...Object.fromEntries(["reimbursement_cents", "personal_cents", "unallocated_cents"].flatMap(field =>
        Number.isSafeInteger(r[field]) ? [[field, r[field]]] : []))
    });
  }
  const categories = v.categories.filter((c): c is string => typeof c === "string" && c.length <= 120);
  const categoryGroups: CategoryGroup[] = [];
  const groups = v.category_groups ?? v.categoryGroups;
  if (Array.isArray(groups)) {
    for (const raw of groups) {
      if (!raw || typeof raw !== "object") continue;
      const group = raw as Record<string, unknown>;
      const name = str(group.name, 60);
      if (!name || !Array.isArray(group.categories)) continue;
      categoryGroups.push({ name, categories: group.categories.filter((c): c is string =>
        typeof c === "string" && categories.includes(c)) });
    }
  }
  const assigned = new Set(categoryGroups.flatMap(g => g.categories));
  const other = categories.filter(c => !assigned.has(c));
  if (other.length) categoryGroups.push({ name: "Other", categories: other });
  return { version: 1, transactions, categories, categoryGroups, activity: parseActivity(v.activity),
    accounts: Array.isArray(v.accounts) ? v.accounts.filter((a): a is string => typeof a === "string") : [] };
}

export function typeOf(row: ReviewRow): EditType {
  if (row.kind === "income") return "income";
  if (row.kind === "internal_transfer") return "transfer";
  if (["expense", "fee", "refund", "reward_credit"].includes(row.kind)) return "spending";
  return "auto";
}

export const needsReview = (row: ReviewRow) =>
  row.editable && !row.reimbursement_cents && (UNKNOWN.has(row.kind) || /unclassified/i.test(row.category));

export type Filter = "review" | "spending" | "all";

export function filterRows(rows: ReviewRow[], filter: Filter, query: string, id?: string): ReviewRow[] {
  if (id) {
    const target = rows.find(r => r.id === id);
    return target ? [target, ...rows.filter(r => r.merchant === target.merchant && r.id !== id)] : [];
  }
  const q = query.trim().toLowerCase();
  // Pending charges can't be edited yet but are worth seeing; they never "need a category".
  return rows.filter(r => (filter === "all" || r.editable || ((r.pending || r.linked) && filter !== "review")) &&
    (filter === "all" || (filter === "review" ? needsReview(r) : typeOf(r) === "spending")) &&
    (!q || r.description.toLowerCase().includes(q) || r.category.toLowerCase().includes(q) || r.account.toLowerCase().includes(q)));
}

export function merchantLabel(key: string): string {
  return key.replace(/^(in|out):/, "");
}

/**
 * Turns the submitted table into changes: only rows whose type, category or scope differ from what
 * was shown. Field names are `t.<id>`, `c.<id>`, `s.<id>` with originals in `ot.<id>` / `oc.<id>`.
 */
export function changesFromForm(form: FormData, rows: Map<string, ReviewRow>): Change[] {
  const changes: Change[] = [];
  for (const [name, value] of form.entries()) {
    if (!name.startsWith("t.") || typeof value !== "string") continue;
    const id = name.slice(2);
    const row = rows.get(id);
    if (!row || !row.editable) continue;
    let type = value as EditType;
    if (!(type === "auto" || Object.hasOwn(TYPES, type))) throw new Error("Invalid type");
    if (type === "income" && row.amount_cents < 0) throw new Error("An outgoing transaction cannot be income");
    const category = String(form.get(`c.${id}`) ?? "").replace(/\s+/g, " ").trim();
    // Typing a category on an unclassified purchase means "count it as spending"; money in must be chosen.
    if (type === "auto" && String(form.get(`ot.${id}`)) === "auto" && category !== String(form.get(`oc.${id}`))) {
      if (row.amount_cents > 0) throw new Error("Choose what incoming money counts as");
      type = "spending";
    }
    // Undoing a change that came from a merchant rule removes that rule.
    const scope = form.get(`s.${id}`) === "merchant" || (type === "auto" && row.edited === "merchant") ? "merchant" : "one";
    const unchanged = type === String(form.get(`ot.${id}`)) && category === String(form.get(`oc.${id}`)) && scope === "one";
    if (unchanged) continue;
    if (type === "auto") {
      changes.push({ id, scope, type, ...(scope === "merchant" ? { merchant: row.merchant } : {}) });
      continue;
    }
    if (!category || category.length > 60 || !TEXT.test(category)) throw new Error("Invalid category");
    changes.push({ id, scope, type, category, ...(scope === "merchant" ? { merchant: row.merchant } : {}) });
  }
  if (changes.length > MAX_CHANGES) throw new Error("Too many changes");
  return changes;
}

export function encodeChanges(changes: Change[]): string {
  return Buffer.from(JSON.stringify(changes), "utf8").toString("base64url");
}
