import { NextResponse, type NextRequest } from "next/server";
import { authorized, environmentConfig } from "../../../lib/auth";
import { startWorker, workerRunning } from "../../../lib/jobs";
import { logRejection, redirectTo, sameOrigin } from "../../../lib/request";

export const dynamic = "force-dynamic";

function done(request: NextRequest, sync: string) {
  // Settings starts syncs in place and only needs the outcome.
  if (request.headers.get("accept")?.includes("application/json")) return NextResponse.json({ status: sync });
  return redirectTo(request, "/finance", { sync });
}

export async function POST(request: NextRequest) {
  const config = environmentConfig();
  if (!authorized(request.headers, config)) {
    logRejection("sync", "auth", request);
    return new NextResponse("Access denied", { status: 403 });
  }
  if (!sameOrigin(request)) {
    logRejection("sync", "origin", request);
    return new NextResponse("Cross-origin request rejected", { status: 403 });
  }
  if (config.mode === "local") return done(request, "unavailable");
  try {
    // One worker at a time: a running scheduled/edit/link job already refreshes the data.
    if (!(await workerRunning())) await startWorker();
  } catch (error) {
    console.error("Sync start failed", error instanceof Error ? error.message : "unknown");
    return done(request, "failed");
  }
  return done(request, "started");
}
