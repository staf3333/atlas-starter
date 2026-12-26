import { parseFinanceState, type FinanceState } from "atlas-finance/state";

export class UnreadableFinance extends Error {}

/** Parses with the web app's strict decoder. A failure means this build and the server disagree on the schema. */
export function readFinance(raw: unknown): FinanceState {
  try {
    return parseFinanceState(raw);
  } catch (error) {
    throw new UnreadableFinance(error instanceof Error ? error.message : "Unreadable finance data");
  }
}
