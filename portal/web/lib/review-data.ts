import "server-only";
import { readPublished } from "./publication";
import { parseReview, type Review } from "./review";
import { receiptStatus } from "./finance/receipts";

let parsed: { text: string; review: Review } | null = null;

export async function readReview(): Promise<Review | null> {
  const text = await readPublished("review.json");
  if (text === null) return null;
  if (parsed?.text !== text) parsed = { text, review: parseReview(JSON.parse(text)) };
  return parsed.review;
}

export type SyncMutationOutcome =
  | { status: "saved"; review: Review }
  | { status: "failed"; error: string }
  | { status: "queued" };

export async function confirmSyncMutation(requestId: string): Promise<SyncMutationOutcome> {
  try {
    const review = await readReview();
    if (!review) return { status: "queued" };
    const receipt = receiptStatus(review, requestId);
    if (receipt.status === "saved") return { status: "saved", review: receipt.review };
    if (receipt.status === "failed") return { status: "failed", error: receipt.error };
    return { status: "queued" };
  } catch (error) {
    console.error("Sync confirmation read failed:", error instanceof Error ? error.name : "unknown");
    return { status: "queued" };
  }
}
