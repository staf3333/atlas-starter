/** Device-token auth for the iOS app. Edge-safe (WebCrypto only), stateless, and separate from Easy Auth cookies. */
import { sign, verified } from "./unlock";

export const DEVICE_SECONDS = 30 * 24 * 60 * 60;
export const PAIRING_SECONDS = 60;
export const NATIVE_PREFIX = "/api/native/";
const CHALLENGE = /^[A-Za-z0-9_-]{43}$/;
const VERIFIER = /^[A-Za-z0-9._~-]{43,128}$/;
const MAX_AUTH_HEADER_LENGTH = 1024;

export function nativeSecret(raw: string | undefined = process.env.ATLAS_NATIVE_SECRET): string | null {
  return raw && raw.length >= 32 ? raw : null;
}

export function revokedDevices(raw: string | undefined = process.env.ATLAS_NATIVE_REVOKED): Set<string> {
  return new Set((raw ?? "").split(",").map(id => id.trim()).filter(Boolean));
}

const encoder = new TextEncoder();
const base64Url = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

/** PKCE S256: the app keeps `verifier` and sends only this, so an intercepted code is useless on its own. */
export async function challengeFor(verifier: string): Promise<string> {
  return base64Url(new Uint8Array(await crypto.subtle.digest("SHA-256", encoder.encode(verifier))));
}

export const validChallenge = (value: string | null | undefined): value is string => !!value && CHALLENGE.test(value);

export function issuePairingCode(secret: string, challenge: string, now = Date.now() / 1000): Promise<string> {
  return sign(secret, "pair", `${Math.floor(now) + PAIRING_SECONDS}~${challenge}`);
}

export function issueDeviceToken(secret: string, now = Date.now() / 1000): Promise<{ token: string; expiresAt: number }> {
  const expiresAt = Math.floor(now) + DEVICE_SECONDS;
  const id = base64Url(crypto.getRandomValues(new Uint8Array(16)));
  return sign(secret, "device", `${id}~${expiresAt}`).then(token => ({ token, expiresAt }));
}

/** Trades a pairing code plus the PKCE verifier for a device token, or null for any failure. */
export async function redeemPairingCode(secret: string, code: unknown, verifier: unknown, now = Date.now() / 1000) {
  if (typeof code !== "string" || typeof verifier !== "string" || !VERIFIER.test(verifier)) return null;
  const value = await verified(secret, "pair", code);
  const [expires, challenge] = value?.split("~") ?? [];
  if (!challenge || !(Number(expires) > now) || challenge !== await challengeFor(verifier)) return null;
  return issueDeviceToken(secret, now);
}

export async function verifyDeviceToken(
  secret: string, token: string, now = Date.now() / 1000, revoked = revokedDevices()
): Promise<boolean> {
  const value = await verified(secret, "device", token);
  const [id, expires] = value?.split("~") ?? [];
  return !!id && Number(expires) > now && !revoked.has(id);
}

export function bearerToken(headers: Pick<Headers, "get">): string | null {
  const header = headers.get("authorization") ?? "";
  if (header.length > MAX_AUTH_HEADER_LENGTH) return null;
  return /^Bearer +(\S+)$/i.exec(header.trim())?.[1] ?? null;
}

/**
 * Local testing only: with ATLAS_NATIVE_DEV_OPEN=1 the native routes skip the device-token check. It is honoured only when the server
 * is running in local mode (the demo server on 127.0.0.1) and never in a production build, so setting it on a deployed
 * server does nothing.
 */
export function nativeDevOpen(env: Record<string, string | undefined> = process.env): boolean {
  return env.ATLAS_NATIVE_DEV_OPEN === "1" && env.ATLAS_MODE === "local" && env.NODE_ENV !== "production";
}
