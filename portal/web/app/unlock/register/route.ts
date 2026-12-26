import { NextResponse, type NextRequest } from "next/server";
import { verifyRegistrationResponse } from "@simplewebauthn/server";
import { CHALLENGE_COOKIE } from "../../../lib/unlock";
import { guard, relyingParty, takeChallenge, toBase64Url } from "../../../lib/unlock-server";

export const dynamic = "force-dynamic";

/** Verifies a new passkey and returns its public key; it only takes effect once added to ATLAS_PASSKEYS. */
export async function POST(request: NextRequest) {
  const checked = guard(request, "unlock/register");
  if (checked instanceof NextResponse) return checked;
  const challenge = await takeChallenge(request, checked.secret);
  const body = await request.json().catch(() => null);
  if (!challenge || !body) return NextResponse.json({ ok: false }, { status: 400 });
  const { origin, rpID } = relyingParty(request);
  try {
    const result = await verifyRegistrationResponse({
      response: body, expectedChallenge: challenge, expectedOrigin: origin, expectedRPID: rpID, requireUserVerification: true
    });
    if (!result.verified || !result.registrationInfo) throw new Error("unverified");
    const { credential } = result.registrationInfo;
    const response = NextResponse.json({ ok: true, passkey: { id: credential.id, publicKey: toBase64Url(credential.publicKey) } });
    response.cookies.delete(CHALLENGE_COOKIE);
    return response;
  } catch {
    return NextResponse.json({ ok: false }, { status: 400 });
  }
}
