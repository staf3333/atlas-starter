export const VIEWS = ["spending", "accounts", "plan", "flows", "review", "transactions", "settings", "connections"] as const;
export type FinanceView = typeof VIEWS[number];
export type FinanceLocation = { view: FinanceView; filter?: string; q?: string; id?: string; section?: string;
  month?: string; account?: string; category?: string };

export function financeLocation(hash: string, search = ""): FinanceLocation {
  const [name, fragment = ""] = hash.replace(/^#/, "").split("?");
  const params = new URLSearchParams(name ? fragment : search);
  const raw = name || params.get("tab") || "spending";
  const alias: Record<string, FinanceView> = { "net-worth": "accounts", overview: "accounts", planning: "plan", more: "review" };
  const view = Object.hasOwn(alias, raw) ? alias[raw] :
    VIEWS.find(v => v === raw) ?? "spending";
  return { view, ...Object.fromEntries(["filter", "q", "id", "section", "month", "account", "category"].flatMap(key => {
    const value = params.get(key);
    return value ? [[key, value.slice(0, key === "account" ? 160 : key === "q" ? 80 : 100)]] : [];
  })) };
}

export function financeHref(location: FinanceLocation): string {
  const params = new URLSearchParams();
  for (const key of ["filter", "q", "id", "section", "month", "account", "category"] as const) {
    if (location[key]) params.set(key, location[key]);
  }
  return `/finance#${location.view}${params.size ? `?${params}` : ""}`;
}
