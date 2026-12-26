import { NextResponse, type NextRequest } from "next/server";
import { authorized, environmentConfig } from "../../../../lib/auth";
import { cancelLinks } from "../../../../lib/jobs";
import { logRejection, redirectTo, sameOrigin } from "../../../../lib/request";

export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  const config = environmentConfig();
  if (!authorized(request.headers, config)) {
    logRejection("connections/cancel", "auth", request);
    return new NextResponse("Access denied", { status: 403 });
  }
  if (!sameOrigin(request)) {
    logRejection("connections/cancel", "origin", request);
    return new NextResponse("Cross-origin request rejected", { status: 403 });
  }
  const form = await request.formData().catch(() => null);
  const page = form?.get("view") === "connections" ? "/finance?tab=connections" : "/finance/connections";
  if (config.mode === "local") return redirectTo(request, page, { error: "unavailable" });
  try {
    await cancelLinks();
  } catch (error) {
    console.error("Connection cancel failed", error instanceof Error ? error.message : "unknown");
    return redirectTo(request, page, { error: "cancel" });
  }
  return redirectTo(request, page, { cancelled: "1" });
}
