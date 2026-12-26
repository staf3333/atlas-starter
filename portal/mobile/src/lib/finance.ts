import { native } from "./api";

export { readFinance, UnreadableFinance } from "./finance-parse";

/** The lightweight `core` section: the whole mobile first load. Heavier sections are fetched only when a screen needs them. */
export const fetchFinanceCore = () => native<unknown>("finance/data?section=core");

/** A heavier section, fetched only when its screen is opened. */
export const fetchFinanceSection = (section: "review" | "flows") => native<unknown>(`finance/data?section=${section}`);
