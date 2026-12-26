/** Platform-free PKCE helpers; `pkce.ts` supplies the platform's hash and randomness. */
export type Sha256 = (text: string) => Promise<Uint8Array>;

export const base64Url = (bytes: Uint8Array) =>
  btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

/** 43 URL-safe characters, the shape the server's verifier check expects. */
export const verifierFrom = (random: Uint8Array) => base64Url(random);

/** Must match `challengeFor` in portal/web/lib/native-auth.ts. */
export async function challengeFor(verifier: string, sha256: Sha256): Promise<string> {
  return base64Url(await sha256(verifier));
}
