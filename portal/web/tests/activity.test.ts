import assert from "node:assert/strict";
import test from "node:test";
import { amountCents, groupClaims, parseActivity, validateAction, type Claim } from "../lib/activity";

test("money input uses exact cents and rejects rounding or invalid values", () => {
  assert.equal(amountCents("154"), 15400);
  assert.equal(amountCents("0.29"), 29);
  assert.equal(amountCents(" 12.1 "), 1210);
  for (const input of ["0", "-10", "1.234", "1e2", "NaN", "", "1000000.01"]) {
    assert.throws(() => amountCents(input));
  }
});

test("activity actions validate required fields without trusting client types", () => {
  const action = { op: "add", id: "manual-a", description: "  Cafe  ", category: "Dining",
    account: "Chase / Card", date: "2026-10-01", amount_cents: 290, request_id: "request-a" };
  assert.equal(validateAction(action).description, "Cafe");
  assert.throws(() => validateAction({ ...action, amount_cents: true }));
  assert.throws(() => validateAction({ ...action, amount_cents: 1.1 }));
  assert.throws(() => validateAction({ ...action, description: "bad\nname" }));
  assert.throws(() => validateAction({ ...action, id: "bad/id" }));
  assert.throws(() => validateAction({ op: "repay", id: "claim-a", amount_cents: 15400 }));
});

test("activity parses old publication and retains receipt, failure and review flags", () => {
  assert.deepEqual(parseActivity(undefined).manuals, []);
  const activity = parseActivity({ owed_cents: 10000, uncleared_cents: 15400,
    receipts: ["request-a"], failures: [{ request_id: "request-b", error: "Receipt is overallocated" }],
    manuals: [{ id: "manual-a", account: "Chase / Card", amount_cents: 15400, missing: true }],
    claims: [{ id: "claim-a", transaction: "bank-a", amount_cents: 15400,
      needs_review: true, payments: [{ id: "receipt-a", amount_cents: 5400, missing: true }] }] });
  assert.equal(activity.manuals[0].missing, true);
  assert.equal(activity.claims[0].payments[0].missing, true);
  assert.equal(activity.failures[0].request_id, "request-b");
  assert.deepEqual(activity.receipts, ["request-a"]);
});

test("repaid claims are history, but unresolved bank changes stay actionable", () => {
  const claim = (id: string, date: string, owed_cents: number, needs_review = false): Claim => ({
    id, transaction: id, person: "Example", description: "Example purchase", date,
    amount_cents: 10000, paid_cents: 10000 - owed_cents, owed_cents, needs_review, payments: []
  });
  const claims = [
    claim("old", "2026-06-01", 0), claim("partial", "2026-07-01", 5000),
    claim("changed", "2026-08-01", 0, true), claim("recent", "2026-09-01", 0)
  ];
  const groups = groupClaims(claims);
  assert.deepEqual(groups.outstanding.map(c => c.id), ["partial", "changed"]);
  assert.deepEqual(groups.history.map(c => c.id), ["recent", "old"]);
  assert.deepEqual(claims.map(c => c.id), ["old", "partial", "changed", "recent"]);
  assert.deepEqual(groupClaims([]), { outstanding: [], history: [] });
});
