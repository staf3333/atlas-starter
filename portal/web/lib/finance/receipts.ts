import { parseReview, type Review } from "../review";

export type ReceiptStatus = { status: "pending" } | { status: "failed"; error: string } |
  { status: "saved"; review: Review };

export function receiptStatus(review: Review, requestId: string): ReceiptStatus {
  const failure = review.activity.failures.find(failure => failure.request_id === requestId);
  if (failure) return { status: "failed", error: failure.error };
  return review.activity.receipts.includes(requestId) ? { status: "saved", review } : { status: "pending" };
}

export function receiptPollDelay(elapsed: number): number {
  return elapsed < 20000 ? 1000 : elapsed < 60000 ? 2000 : 4000;
}

function confirmedReview(value: unknown, requestId: string): Review | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Invalid save confirmation.");
  if ("status" in value) {
    if (value.status === "pending") return null;
    if (value.status === "failed" && "error" in value && typeof value.error === "string" && value.error) {
      throw new Error(value.error);
    }
    if (value.status !== "saved" || !("review" in value)) throw new Error("Invalid save confirmation.");
    const review = parseReview(value.review), status = receiptStatus(review, requestId);
    if (status.status === "failed") throw new Error(status.error);
    if (status.status !== "saved") throw new Error("The save receipt is missing from confirmation.");
    return review;
  }
  // Older deployed routes return a full review rather than request-specific status.
  const review = parseReview(value), status = receiptStatus(review, requestId);
  if (status.status === "failed") throw new Error(status.error);
  return status.status === "saved" ? review : null;
}

function pause(milliseconds: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const abort = () => { clearTimeout(timer); signal.removeEventListener("abort", abort); reject(new Error("Aborted")); };
    const timer = setTimeout(() => { signal.removeEventListener("abort", abort); resolve(); }, milliseconds);
    if (signal.aborted) abort(); else signal.addEventListener("abort", abort, { once: true });
  });
}

export type MutationOutcome = { status: "saved"; review: Review } | { status: "queued" };

export async function resolveMutationResponse(
  response: Response,
  requestId: string,
  fallbackError: string
): Promise<MutationOutcome> {
  let body: unknown = null;
  try {
    body = await response.json();
  } catch {
    body = null;
  }
  const record = body && typeof body === "object" && !Array.isArray(body)
    ? body as Record<string, unknown>
    : null;
  const serverError = typeof record?.error === "string" && record.error ? record.error : undefined;
  if (!response.ok) throw new Error(serverError ?? fallbackError);
  if (record?.status === "queued") return { status: "queued" };
  if (record?.status === "failed") throw new Error(serverError ?? fallbackError);
  if (record?.status === "saved" && "review" in record) {
    const review = parseReview(record.review);
    const receipt = receiptStatus(review, requestId);
    if (receipt.status === "failed") throw new Error(receipt.error);
    if (receipt.status === "saved") return { status: "saved", review };
    return { status: "queued" };
  }
  throw new Error(serverError ?? fallbackError);
}

export async function waitForReceipt(requestId: string, signal: AbortSignal): Promise<Review> {
  const started = performance.now(), timeout = 360000;
  const query = new URLSearchParams({ request_id: requestId });
  while (performance.now() - started < timeout) {
    if (signal.aborted) throw new Error("Aborted");
    const response = await fetch(`/finance/transactions/activity?${query}`, { cache: "no-store", signal });
    if (!response.ok || !response.headers.get("content-type")?.includes("application/json")) {
      throw new Error("Could not confirm the change. Check your session before retrying.");
    }
    const review = confirmedReview(await response.json(), requestId);
    if (review) return review;
    const elapsed = performance.now() - started, remaining = timeout - elapsed;
    if (remaining <= 0) break;
    await pause(Math.min(receiptPollDelay(elapsed), remaining), signal);
  }
  throw new Error("Still awaiting confirmation. Refresh before retrying.");
}
