import test from "node:test";
import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { challengeFor as appChallenge, verifierFrom } from "../src/lib/pkce-core";
import { challengeFor as serverChallenge, issuePairingCode, redeemPairingCode } from "../../web/lib/native-auth";
import { validateFocusBatch } from "../../web/lib/focus/decoder";
import { manualSessionBatch, todayMinutes } from "../src/lib/focus-core";
import { pairingCodeFrom } from "../src/lib/pairing-url";

const sha256 = async (text: string) => new Uint8Array(createHash("sha256").update(text).digest());

test("the app's PKCE challenge is accepted by the server's pairing exchange", async () => {
  const verifier = verifierFrom(randomBytes(32));
  assert.equal(verifier.length, 43);
  assert.equal(await appChallenge(verifier, sha256), await serverChallenge(verifier));
  const secret = "n".repeat(40);
  const code = await issuePairingCode(secret, await appChallenge(verifier, sha256));
  assert.ok(await redeemPairingCode(secret, code, verifier));
});

test("the session batch the app builds passes the server's validator", () => {
  const [op] = validateFocusBatch(manualSessionBatch(25, "Study", randomUUID, new Date("2026-12-26T10:30:00")));
  assert.ok(op.action === "upsert_session");
  assert.equal(todayMinutes([op.session], op.session.date), 25);
});

test("only atlas://auth links yield a pairing code", () => {
  assert.equal(pairingCodeFrom("atlas://auth/?code=abc%7E1.sig"), "abc~1.sig");
  assert.equal(pairingCodeFrom("atlas://auth?code=abc"), "abc");
  assert.equal(pairingCodeFrom("atlas://other?code=abc"), null);
  assert.equal(pairingCodeFrom("https://evil.test/auth?code=abc"), null);
  assert.equal(pairingCodeFrom("not a url"), null);
});
