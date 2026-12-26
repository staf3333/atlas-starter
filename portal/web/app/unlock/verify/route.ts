import { NextResponse, type NextRequest } from "next/server";
import { verifyAuthenticationResponse } from "@simplewebauthn/server";
import { CHALLENGE_COOKIE, IDLE_SECONDS, UNLOCK_COOKIE, cookieOptions, passkeys, unlockToken } from "../../../lib/unlock";
import { fromBase64Url, guard, relyingParty, takeChallenge } from "../../../lib/unlock-server";

export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  const checked = guard(request, "unlock/verify");
  if (checked instanceof NextResponse) return checked;
  const challenge = await takeChallenge(request, checked.secret);
  const body = await request.json().catch(() => null);
  const key = passkeys().find(k => k.id === body?.id);
  if (!challenge || !key) return NextResponse.json({ ok: false }, { status: 400 });
  const { origin, rpID } = relyingParty(request);
  let ok = false;
  try {
    ok = (await verifyAuthenticationResponse({
      response: body, expectedChallenge: challenge, expectedOrigin: origin, expectedRPID: rpID,
      requireUserVerification: true,
      // iCloud passkeys report a zero counter, so there is no counter to persist.
      credential: { id: key.id, publicKey: fromBase64Url(key.publicKey), counter: 0 }
    })).verified;
  } catch {
    ok = false;
  }
  const response = NextResponse.json({ ok }, { status: ok ? 200 : 400 });
  response.cookies.delete(CHALLENGE_COOKIE);
  if (ok) response.cookies.set(UNLOCK_COOKIE, await unlockToken(checked.secret), cookieOptions(IDLE_SECONDS));
  return response;
}
