import { native } from "./api";

export { readFinance, UnreadableFinance } from "./finance-parse";

/** The lightweight `core` section: the whole mobile first load. Heavier sections are fetched only when a screen needs them. */
export const fetchFinanceCore = () => native<unknown>("finance/data?section=core");
