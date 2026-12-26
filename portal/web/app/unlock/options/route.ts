import { NextResponse, type NextRequest } from "next/server";
import { generateAuthenticationOptions, generateRegistrationOptions } from "@simplewebauthn/server";
import { passkeys } from "../../../lib/unlock";
import { guard, relyingParty, rpName, withChallenge } from "../../../lib/unlock-server";

export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  const checked = guard(request, "unlock/options");
  if (checked instanceof NextResponse) return checked;
  const { rpID } = relyingParty(request);
  const keys = passkeys();
  const register = request.nextUrl.searchParams.get("mode") === "register";
  const options = register
    ? await generateRegistrationOptions({
        rpName, rpID, userName: "Atlas owner", attestationType: "none",
        excludeCredentials: keys.map(k => ({ id: k.id })),
        authenticatorSelection: { residentKey: "preferred", userVerification: "required", authenticatorAttachment: "platform" }
      })
    : await generateAuthenticationOptions({ rpID, userVerification: "required", allowCredentials: keys.map(k => ({ id: k.id })) });
  return withChallenge(NextResponse.json(options), checked.secret, options.challenge);
}
