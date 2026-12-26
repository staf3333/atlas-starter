import { readFileSync, readdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import test from "node:test";
import assert from "node:assert/strict";
import { DEVICE_SECONDS, PAIRING_SECONDS, bearerToken, challengeFor, issueDeviceToken, issuePairingCode, nativeSecret, redeemPairingCode, revokedDevices, validChallenge, verifyDeviceToken } from "../lib/native-auth";
import { ownerAccess } from "../lib/owner-access";

const secret = "n".repeat(40);
const verifier = "v".repeat(64);
const now = 1_800_000_000;
const local = { mode: "local" as const };

test("a pairing code is bound to its PKCE verifier and expires quickly", async () => {
  const challenge = await challengeFor(verifier);
  assert.equal(validChallenge(challenge), true);
  const code = await issuePairingCode(secret, challenge, now);
  assert.ok(await redeemPairingCode(secret, code, verifier, now + PAIRING_SECONDS - 1));
  assert.equal(await redeemPairingCode(secret, code, verifier, now + PAIRING_SECONDS), null, "expired");
  assert.equal(await redeemPairingCode(secret, code, "w".repeat(64), now), null, "wrong verifier");
  assert.equal(await redeemPairingCode(secret, code, "short", now), null);
  assert.equal(await redeemPairingCode("y".repeat(40), code, verifier, now), null, "other secret");
  assert.equal(await redeemPairingCode(secret, undefined, verifier, now), null);
});

test("device tokens expire, can be revoked, and cannot be forged or reused as pairing codes", async () => {
  const { token, expiresAt } = await issueDeviceToken(secret, now);
  assert.equal(expiresAt, now + DEVICE_SECONDS);
  assert.equal(await verifyDeviceToken(secret, token, now + 1, new Set()), true);
  assert.equal(await verifyDeviceToken(secret, token, expiresAt, new Set()), false);
  assert.equal(await verifyDeviceToken(secret, token.replace(/.$/, c => (c === "A" ? "B" : "A")), now, new Set()), false);
  assert.equal(await verifyDeviceToken("y".repeat(40), token, now, new Set()), false);
  assert.equal(await verifyDeviceToken(secret, token, now, new Set([token.split("~")[0]])), false, "revoked");
  const code = await issuePairingCode(secret, await challengeFor(verifier), now);
  assert.equal(await verifyDeviceToken(secret, code, now, new Set()), false);
});

test("configuration fails closed and headers are parsed strictly", () => {
  assert.equal(nativeSecret("short"), null);
  assert.deepEqual([...revokedDevices(" a, b ,,")], ["a", "b"]);
  assert.equal(bearerToken(new Headers({ authorization: "Bearer abc" })), "abc");
  assert.equal(bearerToken(new Headers({ authorization: "Basic abc" })), null);
  assert.equal(validChallenge("short"), false);
});

test("bearer tokens work only on /api/native and never fall back to cookie auth", async () => {
  const previous = process.env.ATLAS_NATIVE_SECRET;
  process.env.ATLAS_NATIVE_SECRET = secret;
  try {
    const { token } = await issueDeviceToken(secret);
    const call = (path: string, headers: Record<string, string>) =>
      ownerAccess(new Request(`http://127.0.0.1:3000${path}`, { headers: { host: "127.0.0.1:3000", ...headers } }), local);
    assert.equal(await call("/api/native/focus/data", { authorization: `Bearer ${token}` }), "native");
    assert.equal(await call("/focus/data", { authorization: `Bearer ${token}` }), null, "outside the native prefix");
    assert.equal(await call("/api/native/focus/data", { authorization: "Bearer bogus" }), null, "bad token does not fall back to loopback auth");
    assert.equal(await call("/focus/data", {}), "easy-auth");
  } finally {
    if (previous === undefined) delete process.env.ATLAS_NATIVE_SECRET; else process.env.ATLAS_NATIVE_SECRET = previous;
  }
});

test("every /api/native route re-exports a handler that uses ownerAccess, except the token exchange", () => {
  const root = new URL("../app/api/native/", import.meta.url).pathname;
  const files: string[] = [];
  const walk = (dir: string) => readdirSync(dir, { withFileTypes: true }).forEach(e =>
    e.isDirectory() ? walk(join(dir, e.name)) : e.name === "route.ts" && files.push(join(dir, e.name)));
  walk(root);
  const guarded = files.filter(f => !f.endsWith(join("token", "route.ts")));
  assert.ok(guarded.length >= 10);
  for (const file of guarded) {
    const target = /from "([^"]+)"/.exec(readFileSync(file, "utf8"))?.[1];
    assert.ok(target, `${file} must re-export an existing handler`);
    assert.match(readFileSync(resolve(dirname(file), `${target}.ts`), "utf8"), /ownerAccess\(/, `${file} -> ${target}`);
  }
});

test("dev-open mode needs the flag, local mode, and a non-production build", async () => {
  const { nativeDevOpen } = await import("../lib/native-auth");
  assert.equal(nativeDevOpen({ ATLAS_NATIVE_DEV_OPEN: "1", ATLAS_MODE: "local" }), true);
  assert.equal(nativeDevOpen({ ATLAS_MODE: "local" }), false, "off by default");
  assert.equal(nativeDevOpen({ ATLAS_NATIVE_DEV_OPEN: "1" }), false, "not in azure mode");
  assert.equal(nativeDevOpen({ ATLAS_NATIVE_DEV_OPEN: "1", ATLAS_MODE: "azure" }), false);
  assert.equal(nativeDevOpen({ ATLAS_NATIVE_DEV_OPEN: "1", ATLAS_MODE: "local", NODE_ENV: "production" }), false, "never in production");
  assert.equal(nativeDevOpen({ ATLAS_NATIVE_DEV_OPEN: "true", ATLAS_MODE: "local" }), false, "only the exact value 1");
});
