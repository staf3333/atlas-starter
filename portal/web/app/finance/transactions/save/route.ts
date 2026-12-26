import { NextResponse, type NextRequest } from "next/server";
import { authorized, environmentConfig } from "../../../../lib/auth";
import { startWorker } from "../../../../lib/jobs";
import { logRejection, redirectTo, sameOrigin } from "../../../../lib/request";
import { changesFromForm, encodeChanges, type Change, type Review } from "../../../../lib/review";
import { confirmSyncMutation, readReview } from "../../../../lib/review-data";

export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "no-store, private" };

function back(request: NextRequest, form: FormData | null, status: string, extra?: { review?: Review; error?: string }) {
  // The phone editor saves in place and only needs the outcome.
  if (request.headers.get("accept")?.includes("application/json")) {
    return NextResponse.json({ status, ...(extra ?? {}) }, { headers: NO_STORE });
  }
  const params = new URLSearchParams(String(form?.get("back") ?? ""));
  const safe: Record<string, string> = { status };
  for (const key of ["filter", "q", "id"]) {
    const value = params.get(key);
    if (value) safe[key] = value.slice(0, 80);
  }
  return redirectTo(request, "/finance/transactions", safe);
}

export async function POST(request: NextRequest) {
  const config = environmentConfig();
  if (!authorized(request.headers, config)) {
    logRejection("transactions/save", "auth", request);
    return new NextResponse("Access denied", { status: 403 });
  }
  if (!sameOrigin(request)) {
    logRejection("transactions/save", "origin", request);
    return new NextResponse("Cross-origin request rejected", { status: 403 });
  }
  const form = await request.formData();
  if (config.mode === "local") return back(request, form, "unavailable");
  const review = await readReview();
  if (!review) return back(request, form, "failed");
  let changes: Change[];
  try {
    changes = changesFromForm(form, new Map(review.transactions.map(row => [row.id, row])));
  } catch {
    return back(request, form, "invalid");
  }
  if (!changes.length) return back(request, form, "nochange");
  const requestId = String(form.get("request_id") ?? crypto.randomUUID());
  if (!/^[\w-]{1,80}$/.test(requestId)) return back(request, form, "invalid");
  try {
    // The worker validates again, waits for any running sync, saves the edits and republishes.
    const dispatched = await startWorker(["classify", encodeChanges(changes), requestId], { sync: true });
    if (dispatched !== "queued") {
      const confirmed = await confirmSyncMutation(requestId);
      if (confirmed.status === "saved") return back(request, form, "saved", { review: confirmed.review });
      if (confirmed.status === "failed") return back(request, form, "failed", { error: confirmed.error });
      if (dispatched === "failed") {
        return back(request, form, "failed", { error: "Could not confirm this change. Refresh before retrying." });
      }
    }
  } catch (error) {
    console.error("Category save failed", error instanceof Error ? error.message : "unknown");
    return back(request, form, "failed");
  }
  return back(request, form, "queued");
}
