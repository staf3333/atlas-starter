/** The Finance detail screens, and how the older `/finance?tab=…` links map onto them. */
export type FinanceView = "spending" | "accounts" | "transactions" | "plan" | "flows";

export const FINANCE_VIEWS: readonly { key: FinanceView; title: string; blurb: string; href: string }[] = [
  { key: "spending", title: "Spending", blurb: "Month by month, by category, with the pace against your target.", href: "/finance/spending" },
  { key: "accounts", title: "Accounts", blurb: "Net worth, its trend, and every asset and liability.", href: "/finance/accounts" },
  { key: "transactions", title: "Transactions", blurb: "What came in and went out, and what still needs a category.", href: "/finance/transactions" },
  { key: "plan", title: "Plan", blurb: "What you can spend, upcoming bills and vests, travel, and your milestone.", href: "/finance/plan" },
  { key: "flows", title: "Flows", blurb: "Where the money goes, by period, and year over year.", href: "/finance/flows" }
];

/** `/finance?tab=plan` (the old single-screen address) now lives at `/finance/plan`. Returns null when there is nothing to redirect. */
export function financeRedirect(params: { tab?: string; open?: string }): string | null {
  const view = FINANCE_VIEWS.find(item => item.key === params.tab);
  if (!view) return null;
  return view.key === "flows" && params.open === "bank" ? `${view.href}?open=bank` : view.href;
}
