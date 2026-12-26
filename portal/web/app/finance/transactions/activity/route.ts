import { NextResponse, type NextRequest } from "next/server";
import { environmentConfig } from "../../../../lib/auth";
import { ownerAccess } from "../../../../lib/owner-access";
import { startWorker } from "../../../../lib/jobs";
import { logRejection, sameOrigin } from "../../../../lib/request";
import { validateAction } from "../../../../lib/activity";
import { confirmSyncMutation, readReview } from "../../../../lib/review-data";
import { receiptStatus } from "../../../../lib/finance/receipts";

const NO_STORE = { "Cache-Control": "no-store, private" };

export async function GET(request: NextRequest) {
  if (!await ownerAccess(request, environmentConfig())) return new NextResponse("Access denied", { status: 403 });
  const requestId = request.nextUrl.searchParams.get("request_id");
  if (requestId !== null && !/^[\w-]{1,80}$/.test(requestId)) {
    console.warn("Invalid save confirmation request");
    return NextResponse.json({ error: "Invalid save request." }, { status: 400, headers: NO_STORE });
  }
  const review = await readReview();
  if (requestId === null) return NextResponse.json(review, { headers: NO_STORE });
  if (!review) return NextResponse.json({ error: "Save confirmation is unavailable." }, { status: 503, headers: NO_STORE });
  return NextResponse.json(receiptStatus(review, requestId), { headers: NO_STORE });
}

export async function POST(request: NextRequest) {
  const config = environmentConfig();
  const access = await ownerAccess(request, config);
  if (!access) {
    logRejection("transactions/activity", "auth", request);
    return NextResponse.json({ error: "Access denied." }, { status: 403 });
  }
  if (access === "easy-auth" && !sameOrigin(request)) {
    logRejection("transactions/activity", "origin", request);
    return NextResponse.json({ error: "Access denied." }, { status: 403 });
  }
  let action;
  try {
    const body = await request.text();
    if (body.length > 12000) throw new Error("Activity request is too large.");
    action = validateAction(JSON.parse(body));
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Invalid action." }, { status: 400 });
  }
  if (config.mode === "local") return NextResponse.json({ error: "Changes save only in hosted Atlas." }, { status: 409 });
  let dispatched;
  try {
    dispatched = await startWorker(["activity", Buffer.from(JSON.stringify(action)).toString("base64url")], { sync: true });
  } catch (error) {
    console.error("Activity worker start failed", error instanceof Error ? error.message : "unknown");
    return NextResponse.json({ error: "Could not start saving. Try again shortly." }, { status: 503 });
  }
  if (dispatched !== "queued" && action.request_id) {
    const confirmed = await confirmSyncMutation(action.request_id);
    if (confirmed.status === "saved" || confirmed.status === "failed") {
      return NextResponse.json(confirmed, { headers: NO_STORE });
    }
    if (dispatched === "failed") {
      return NextResponse.json(
        { status: "failed", error: "Could not confirm this change. Refresh before retrying." },
        { headers: NO_STORE }
      );
    }
  }
  return NextResponse.json({ status: "queued" }, { headers: NO_STORE });
}
