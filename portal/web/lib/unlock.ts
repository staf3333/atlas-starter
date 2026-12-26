/** Face ID (passkey) lock on mobile. Edge-safe: only WebCrypto, no Node APIs. */

export const UNLOCK_COOKIE = "atlas_unlock";
export const CHALLENGE_COOKIE = "atlas_challenge";
export const IDLE_SECONDS = 5 * 60;
export const CHALLENGE_SECONDS = 120;

export type Passkey = { id: string; publicKey: string };

export function passkeys(raw = process.env.ATLAS_PASSKEYS): Passkey[] {
  if (!raw) return [];
  const parsed: unknown = JSON.parse(raw);
  if (!Array.isArray(parsed) || !parsed.every(p => typeof p?.id === "string" && typeof p?.publicKey === "string")) {
    throw new Error("ATLAS_PASSKEYS must be a JSON array of {id, publicKey}");
  }
  return parsed as Passkey[];
}

export function unlockSecret(raw = process.env.ATLAS_UNLOCK_SECRET): string | null {
  return raw && raw.length >= 32 ? raw : null;
}

/** Phones and tablets only; desktops rely on Google sign-in alone. */
export function lockable(userAgent: string | null): boolean {
  return /iPhone|iPad|iPod|Android|Mobile/i.test(userAgent ?? "");
}

export function safeNext(value: string | null | undefined): string {
  return value && value.startsWith("/") && !value.startsWith("//") && !value.startsWith("/\\") &&
    !value.startsWith("/unlock") ? value : "/";
}

const encoder = new TextEncoder();

async function hmac(secret: string, message: string): Promise<string> {
  const key = await crypto.subtle.importKey("raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const signature = new Uint8Array(await crypto.subtle.sign("HMAC", key, encoder.encode(message)));
  return btoa(String.fromCharCode(...signature)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function equal(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/** `purpose.value.signature`; the purpose keeps an unlock token from passing as a challenge and vice versa. */
export async function sign(secret: string, purpose: string, value: string): Promise<string> {
  return `${value}.${await hmac(secret, `${purpose}.${value}`)}`;
}

export async function verified(secret: string, purpose: string, token: string | undefined): Promise<string | null> {
  const at = token?.lastIndexOf(".") ?? -1;
  if (!token || at <= 0) return null;
  const value = token.slice(0, at);
  return equal(token.slice(at + 1), await hmac(secret, `${purpose}.${value}`)) ? value : null;
}

/** Unlock token value is the last-activity time in seconds; activity slides the window. */
export async function unlockedAt(secret: string, token: string | undefined, now = Date.now() / 1000): Promise<boolean> {
  const value = await verified(secret, "unlock", token);
  const at = Number(value);
  return value !== null && Number.isInteger(at) && at <= now + 5 && now - at < IDLE_SECONDS;
}

export function unlockToken(secret: string, now = Date.now() / 1000): Promise<string> {
  return sign(secret, "unlock", String(Math.floor(now)));
}

export const cookieOptions = (maxAge: number) =>
  ({ httpOnly: true, secure: true, sameSite: "lax" as const, path: "/", maxAge });
