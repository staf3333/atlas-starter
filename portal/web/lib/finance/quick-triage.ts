import { canonicalCategory, categoryLabel } from "../categories";
import { typeOf, type EditType, type Review, type ReviewRow } from "../review";

export const CANONICAL_QUICK_PICK_CATEGORIES = [
  "Dining",
  "Groceries",
  "Transport",
  "Shopping",
  "Personal",
  "Housing",
  "Travel",
  "Entertainment",
  "Professional services"
] as const;

export type QuickPickOption = {
  label: string;
  category: string;
  type: Exclude<EditType, "auto">;
};

function findCatalogCategory(
  target: string,
  categories: readonly string[]
): string | null {
  const exact = categories.find(category => category === target);
  if (exact) return exact;
  const targetCanonical = canonicalCategory(target).toLocaleLowerCase();
  const byCanonical = categories.find(
    category =>
      canonicalCategory(category).toLocaleLowerCase() === targetCanonical ||
      categoryLabel(category).toLocaleLowerCase() === targetCanonical
  );
  return byCanonical ?? null;
}

export function resolveQuickPickOptions(
  row: Pick<ReviewRow, "amount_cents">,
  review: Pick<Review, "categories" | "categoryGroups">
): QuickPickOption[] {
  const categories = review.categories;

  if (row.amount_cents > 0) {
    const incomeGroup = review.categoryGroups.find(group => /income/i.test(group.name));
    const incomeCategory =
      findCatalogCategory("Other income", categories) ??
      incomeGroup?.categories[0] ??
      "Other income";
    const transferCategory =
      findCatalogCategory("Internal transfer", categories) ??
      findCatalogCategory("Transfers", categories) ??
      "Internal transfer";
    const refundTargets = ["Dining", "Shopping", "Travel", "Personal"];
    const options: QuickPickOption[] = [
      { label: "Income", category: incomeCategory, type: "income" },
      { label: "Transfer", category: transferCategory, type: "transfer" }
    ];
    for (const target of refundTargets) {
      const resolved = findCatalogCategory(target, categories) ?? target;
      options.push({
        label: `Refund · ${categoryLabel(resolved)}`,
        category: resolved,
        type: "spending"
      });
    }
    return options;
  }

  const options: QuickPickOption[] = [];
  const seen = new Set<string>();
  for (const target of CANONICAL_QUICK_PICK_CATEGORIES) {
    const resolved = findCatalogCategory(target, categories) ?? target;
    const key = canonicalCategory(resolved).toLocaleLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    options.push({
      label: categoryLabel(resolved),
      category: resolved,
      type: "spending"
    });
  }
  return options;
}

export function buildQuickTriageFormData(row: ReviewRow, option: QuickPickOption): FormData {
  const form = new FormData();
  form.set(`t.${row.id}`, option.type);
  form.set(`c.${row.id}`, option.category);
  form.set(`s.${row.id}`, "one");
  form.set(`ot.${row.id}`, typeOf(row));
  form.set(`oc.${row.id}`, row.category);
  return form;
}

export function nextTriageTargetId(
  rows: readonly Pick<ReviewRow, "id">[],
  completedId: string
): string | null {
  const index = rows.findIndex(row => row.id === completedId);
  if (index < 0) return rows[0]?.id ?? null;
  const remaining = rows.filter(row => row.id !== completedId);
  if (remaining.length === 0) return null;
  return remaining[Math.min(index, remaining.length - 1)]?.id ?? null;
}
