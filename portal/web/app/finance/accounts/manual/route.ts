import { environmentConfig } from "../../../../lib/auth";
import { ownerAccess } from "../../../../lib/owner-access";
import { sameOrigin, logRejection } from "../../../../lib/request";
import { startWorker } from "../../../../lib/jobs";
import { validateManualBalance } from "../../../../lib/finance/accounts";
import { confirmSyncMutation } from "../../../../lib/review-data";

const NO_STORE = { "Cache-Control": "no-store, private" };

export async function POST(request: Request) {
  const config = environmentConfig();
  const access = await ownerAccess(request, config);
  if (!access) {
    logRejection("finance/accounts/manual", "auth", request);
    return Response.json({ error: "Access denied." }, { status: 403 });
  }
  if (access === "easy-auth" && !sameOrigin(request)) {
    logRejection("finance/accounts/manual", "origin", request);
    return Response.json({ error: "Cross-origin request rejected." }, { status: 403 });
  }
  if (config.mode === "local") {
    return Response.json({ error: "Manual balances save only in hosted Atlas." }, { status: 409 });
  }
  let update;
  try {
    const text = await request.text();
    if (text.length > 12000) throw new Error("Manual balance update is too large.");
    update = validateManualBalance(JSON.parse(text));
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : "Invalid manual balance update." }, { status: 400 });
  }
  let dispatched;
  try {
    dispatched = await startWorker(["manual-balance", Buffer.from(JSON.stringify(update)).toString("base64url")], { sync: true });
  } catch (error) {
    console.error("Manual balance worker could not start:", error instanceof Error ? error.name : "unknown");
    return Response.json({ error: "Could not start saving your balance update." }, { status: 503 });
  }
  if (dispatched !== "queued") {
    const confirmed = await confirmSyncMutation(update.request_id);
    if (confirmed.status === "saved" || confirmed.status === "failed") {
      return Response.json(confirmed, { headers: NO_STORE });
    }
    if (dispatched === "failed") {
      return Response.json(
        { status: "failed", error: "Could not confirm your balance update. Refresh before retrying." },
        { headers: NO_STORE }
      );
    }
  }
  return Response.json({ status: "queued" }, { headers: NO_STORE });
}
