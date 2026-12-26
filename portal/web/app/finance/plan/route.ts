import { environmentConfig } from "../../../lib/auth";
import { ownerAccess } from "../../../lib/owner-access";
import { sameOrigin, logRejection } from "../../../lib/request";
import { startWorker } from "../../../lib/jobs";
import { validateCashPlan } from "../../../lib/finance/planning";
import { confirmSyncMutation } from "../../../lib/review-data";

const NO_STORE = { "Cache-Control": "no-store, private" };

export async function POST(request: Request) {
  const config = environmentConfig();
  const access = await ownerAccess(request, config);
  if (!access) {
    logRejection("finance/plan", "auth", request);
    return Response.json({ error: "Access denied." }, { status: 403 });
  }
  if (access === "easy-auth" && !sameOrigin(request)) {
    logRejection("finance/plan", "origin", request);
    return Response.json({ error: "Cross-origin request rejected." }, { status: 403 });
  }
  if (config.mode === "local") return Response.json({ error: "Plans save only in hosted Atlas." }, { status: 409 });
  let plan;
  try {
    const text = await request.text();
    if (text.length > 12000) throw new Error("Cash plan is too large.");
    plan = validateCashPlan(JSON.parse(text));
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : "Invalid cash plan." }, { status: 400 });
  }
  let dispatched;
  try {
    dispatched = await startWorker(["plan", Buffer.from(JSON.stringify(plan)).toString("base64url")], { sync: true });
  } catch (error) {
    console.error("Cash plan worker could not start:", error instanceof Error ? error.name : "unknown");
    return Response.json({ error: "Could not start saving your plan." }, { status: 503 });
  }
  if (dispatched !== "queued") {
    const confirmed = await confirmSyncMutation(plan.request_id);
    if (confirmed.status === "saved" || confirmed.status === "failed") {
      return Response.json(confirmed, { headers: NO_STORE });
    }
    if (dispatched === "failed") {
      return Response.json(
        { status: "failed", error: "Could not confirm your cash plan. Refresh before retrying." },
        { headers: NO_STORE }
      );
    }
  }
  return Response.json({ status: "queued" }, { headers: NO_STORE });
}
