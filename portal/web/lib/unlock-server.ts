import "server-only";
import { NextResponse, type NextRequest } from "next/server";
import { isoBase64URL } from "@simplewebauthn/server/helpers";
import { authorized, environmentConfig } from "./auth";
import { logRejection, publicOrigin, sameOrigin } from "./request";
import { CHALLENGE_COOKIE, CHALLENGE_SECONDS, cookieOptions, sign, unlockSecret, verified } from "./unlock";

export const rpName = "Atlas";

/** Shared guard for the unlock API: owner, same origin, and a configured secret. */
export function guard(request: NextRequest, route: string): { secret: string } | NextResponse {
  if (!authorized(request.headers, environmentConfig())) {
    logRejection(route, "auth", request);
    return new NextResponse("Access denied", { status: 403 });
  }
  if (!sameOrigin(request)) {
    logRejection(route, "origin", request);
    return new NextResponse("Cross-origin request rejected", { status: 403 });
  }
  const secret = unlockSecret();
  return secret ? { secret } : new NextResponse("Face ID lock is not configured", { status: 503 });
}

export function relyingParty(request: NextRequest) {
  const origin = publicOrigin(request);
  return { origin, rpID: new URL(origin).hostname };
}

export async function withChallenge(response: NextResponse, secret: string, challenge: string) {
  const expires = Math.floor(Date.now() / 1000) + CHALLENGE_SECONDS;
  response.cookies.set(CHALLENGE_COOKIE, await sign(secret, "challenge", `${challenge}~${expires}`), cookieOptions(CHALLENGE_SECONDS));
  return response;
}

/** The challenge this browser was issued, once; null if missing, forged or expired. */
export async function takeChallenge(request: NextRequest, secret: string): Promise<string | null> {
  const value = await verified(secret, "challenge", request.cookies.get(CHALLENGE_COOKIE)?.value);
  const [challenge, expires] = value?.split("~") ?? [];
  return challenge && Number(expires) > Date.now() / 1000 ? challenge : null;
}

export const toBase64Url = (bytes: Uint8Array) => isoBase64URL.fromBuffer(new Uint8Array(bytes));
export const fromBase64Url = (text: string) => isoBase64URL.toBuffer(text);
