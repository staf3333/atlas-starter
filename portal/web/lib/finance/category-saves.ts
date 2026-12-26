import type { CategoryGroup, Review } from "../review";

export type CategorySaveState = { status: "submitting" | "applying" | "failed"; error?: string };

export function categorySavePending(state: CategorySaveState | undefined): boolean {
  return state?.status === "submitting" || state?.status === "applying";
}

export function mergeCategoryConfirmation(current: Review, confirmed: Review, ids: string[], requestId: string): Review {
  if (!confirmed.activity.receipts.includes(requestId)) throw new Error("Category save has no persisted receipt.");
  const applied = new Map(confirmed.transactions.filter(row => ids.includes(row.id)).map(row => [row.id, row]));
  if (ids.some(id => !applied.has(id) || !current.transactions.some(row => row.id === id))) {
    throw new Error("The confirmed transaction is no longer available. Refresh before retrying.");
  }
  const groups = new Map<string, CategoryGroup>(current.categoryGroups.map(group =>
    [group.name, { ...group, categories: [...group.categories] }]));
  for (const group of confirmed.categoryGroups) {
    groups.set(group.name, { name: group.name,
      categories: [...new Set([...(groups.get(group.name)?.categories ?? []), ...group.categories])] });
  }
  return {
    ...current,
    // A late receipt may contain an older ledger; only apply this request's classifications.
    transactions: current.transactions.map(row => {
      const next = applied.get(row.id);
      return next ? { ...row, category: next.category, kind: next.kind, edited: next.edited,
        original_category: next.original_category } : row;
    }),
    categories: [...new Set([...current.categories, ...confirmed.categories])].sort(),
    categoryGroups: [...groups.values()],
    activity: { ...current.activity,
      receipts: [...new Set([...current.activity.receipts, requestId])].slice(-50),
      failures: current.activity.failures.filter(failure => failure.request_id !== requestId) }
  };
}
