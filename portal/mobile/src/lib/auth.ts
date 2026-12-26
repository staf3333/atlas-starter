import * as WebBrowser from "expo-web-browser";
import { ORIGIN, REDIRECT_URL } from "./config";
import { challengeFor, newVerifier } from "./pkce";
import { pairingCodeFrom } from "./pairing-url";
import { tokenStore } from "./token-store";

async function redeem(code: string, verifier: string): Promise<boolean> {
  const response = await fetch(`${ORIGIN}/api/native/token`, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ code, verifier })
  });
  if (!response.ok) return false;
  const body = await response.json();
  await tokenStore.save(body.token, body.expires_at);
  return true;
}

/**
 * Signs in through the system web-auth sheet (Easy Auth, then the Face ID lock), then trades the
 * returned one-time code plus the PKCE verifier for a device token. True once a token is stored.
 */
export async function pairDevice(): Promise<boolean> {
  const verifier = newVerifier();
  const url = `${ORIGIN}/native/enroll?challenge=${await challengeFor(verifier)}`;
  const result = await WebBrowser.openAuthSessionAsync(url, REDIRECT_URL);
  if (result.type !== "success") return false;
  const code = pairingCodeFrom(result.url);
  return code ? redeem(code, verifier).catch(() => false) : false;
}
