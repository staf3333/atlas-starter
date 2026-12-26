import { NextResponse, type NextRequest } from "next/server";
import { authorized, environmentConfig } from "../../../lib/auth";
import { issuePairingCode, nativeSecret, validChallenge } from "../../../lib/native-auth";

export const dynamic = "force-dynamic";

/** Opened by the iOS app in a system browser sheet. Easy Auth and the Face ID lock have already run by here. */
export async function GET(request: NextRequest) {
  const secret = nativeSecret();
  const challenge = request.nextUrl.searchParams.get("challenge");
  if (!authorized(request.headers, environmentConfig())) return new NextResponse("Access denied", { status: 403 });
  if (!secret) return new NextResponse("Native access is not configured", { status: 503 });
  if (!validChallenge(challenge)) return new NextResponse("Invalid challenge", { status: 400 });
  return NextResponse.redirect(`atlas://auth?code=${encodeURIComponent(await issuePairingCode(secret, challenge))}`, 303);
}
