import { useSession } from "@/lib/session";
import { useFinance } from "@/lib/use-finance";
import { createStore } from "./create-store";

/** The Finance core payload. Heavier sections (review, flows) stay lazy and are loaded by the screens that need them. */
export const { Provider: FinanceProvider, useStore: useFinanceStore } = createStore("finance", () => useFinance(useSession().signedOut));
