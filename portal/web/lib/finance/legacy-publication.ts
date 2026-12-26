import type { Review } from "../review";
import { parseFinanceData } from "./data";

/** Deployment bridge only: consume the old JSON payload, never its markup or scripts. */
export function legacyFinanceData(html: string, review: Review) {
  const embedded = html.match(/<script type="application\/json" id="finance-data">([\s\S]*?)<\/script>/);
  if (!embedded) throw new Error("Legacy publication has no structured finance data");
  return parseFinanceData({ ...JSON.parse(embedded[1]), review });
}
