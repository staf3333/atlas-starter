import { NextResponse, type NextRequest } from "next/server";
import { authorized, environmentConfig } from "../../../../lib/auth";
import { readLinkStatus, runningLinks, startReconnectJob } from "../../../../lib/jobs";
import { isConnectionId, linkInProgress } from "../../../../lib/link";
import { logRejection, publicOrigin, redirectTo, sameOrigin } from "../../../../lib/request";

export const dynamic = "force-dynamic";

const PAGE = "/finance?tab=connections";

export async function POST(request: NextRequest) {
  const config = environmentConfig();
  if (!authorized(request.headers, config)) {
    logRejection("connections/reconnect", "auth", request);
    return new NextResponse("Access denied", { status: 403 });
  }
  if (!sameOrigin(request)) {
    logRejection("connections/reconnect", "origin", request);
    return new NextResponse("Cross-origin request rejected", { status: 403 });
  }
  if (config.mode === "local") return redirectTo(request, PAGE, { error: "unavailable" });
  const id = (await request.formData().catch(() => null))?.get("connection_id");
  if (!isConnectionId(id)) return redirectTo(request, PAGE, { error: "connection" });
  const links = await runningLinks();
  if (links === null ? linkInProgress(await readLinkStatus()) : links.length > 0) {
    return redirectTo(request, PAGE, { error: "busy" });
  }
  try {
    await startReconnectJob(id, `${publicOrigin(request)}${PAGE}`);
  } catch (error) {
    console.error("Reconnect job start failed", error instanceof Error ? error.message : "unknown");
    return redirectTo(request, PAGE, { error: "unavailable" });
  }
  // `go` marks this attempt so the page forwards to Plaid only for a session started now.
  return redirectTo(request, PAGE, { go: String(Math.floor(Date.now() / 1000) - 5) });
}
