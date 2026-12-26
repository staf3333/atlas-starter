import { NextResponse, type NextRequest } from "next/server";
import { authorized, environmentConfig } from "../../../../lib/auth";
import { readLinkStatus, runningLinks, startLinkJob } from "../../../../lib/jobs";
import { isKind, linkInProgress } from "../../../../lib/link";
import { logRejection, publicOrigin, redirectTo, sameOrigin } from "../../../../lib/request";

export const dynamic = "force-dynamic";

const back = (request: NextRequest, error?: string) =>
  redirectTo(request, "/finance/connections", error ? { error } : {});

export async function POST(request: NextRequest) {
  const config = environmentConfig();
  if (!authorized(request.headers, config)) {
    logRejection("connections/start", "auth", request);
    return new NextResponse("Access denied", { status: 403 });
  }
  if (!sameOrigin(request)) {
    logRejection("connections/start", "origin", request);
    return new NextResponse("Cross-origin request rejected", { status: 403 });
  }
  if (config.mode === "local") return back(request, "unavailable");
  const kind = (await request.formData()).get("kind");
  if (!isKind(kind)) return back(request, "invalid");
  const links = await runningLinks();
  if (links === null ? linkInProgress(await readLinkStatus()) : links.length > 0) return back(request, "busy");
  try {
    await startLinkJob(kind, `${publicOrigin(request)}/finance/connections`);
  } catch (error) {
    console.error("Connection job start failed", error instanceof Error ? error.message : "unknown");
    return back(request, "unavailable");
  }
  // `go` marks this attempt so the page forwards to Plaid only for a session started now.
  return redirectTo(request, "/finance/connections", { go: String(Math.floor(Date.now() / 1000) - 5) });
}
