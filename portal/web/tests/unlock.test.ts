import test from "node:test";
import assert from "node:assert/strict";
import { IDLE_SECONDS, lockable, passkeys, safeNext, sign, unlockToken, unlockedAt, unlockSecret, verified } from "../lib/unlock";

const secret = "x".repeat(40);

test("an unlock lasts only while activity is recent", async () => {
  const now = 1_800_000_000;
  const token = await unlockToken(secret, now);
  assert.equal(await unlockedAt(secret, token, now + IDLE_SECONDS - 1), true);
  assert.equal(await unlockedAt(secret, token, now + IDLE_SECONDS), false);
  assert.equal(await unlockedAt(secret, token, now - 60), false, "future-dated tokens are rejected");
});

test("unlock tokens cannot be forged, reused across purposes, or signed with another secret", async () => {
  const now = Math.floor(Date.now() / 1000);
  const token = await unlockToken(secret, now);
  assert.equal(await unlockedAt(secret, `${now}.${token.split(".")[1].replace(/.$/, "A")}`), false);
  assert.equal(await unlockedAt("y".repeat(40), token), false);
  assert.equal(await unlockedAt(secret, await sign(secret, "challenge", String(now))), false);
  assert.equal(await unlockedAt(secret, undefined), false);
  assert.equal(await verified(secret, "challenge", await sign(secret, "challenge", "abc~1")), "abc~1");
});

test("only phones and tablets are locked; redirects stay on Atlas", () => {
  assert.equal(lockable("Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Mobile/15E148"), true);
  assert.equal(lockable("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Chrome/130"), false);
  for (const bad of ["//evil.com", "https://evil.com", "/\\evil.com", "/unlock", null]) assert.equal(safeNext(bad), "/");
  assert.equal(safeNext("/finance?x=1"), "/finance?x=1");
});

test("configuration fails closed", () => {
  assert.equal(unlockSecret("short"), null);
  assert.deepEqual(passkeys(undefined), []);
  assert.throws(() => passkeys('[{"id":1}]'));
});
