import assert from "node:assert/strict";
import test from "node:test";
import { categorySavePending, mergeCategoryConfirmation } from "../lib/finance/category-saves";
import { publicationIncludesReceipts, type FinanceState } from "../lib/finance/state";
import { financeFixture } from "./fixtures/finance";

const firstRequest = "synthetic-first", secondRequest = "synthetic-second";
function confirmed(id: string, category: string, request: string) {
  const review = financeFixture().review;
  const row = review.transactions.find(row => row.id === id);
  assert.ok(row);
  row.category = category; row.kind = "expense"; row.edited = "record";
  review.activity.receipts = [request];
  review.categories.push(category);
  review.categoryGroups.push({ name: "Synthetic group", categories: [category] });
  return review;
}

test("only submitting/applying categories block their own record", () => {
  assert.equal(categorySavePending(undefined), false);
  assert.equal(categorySavePending({ status: "failed", error: "Synthetic failure" }), false);
  assert.equal(categorySavePending({ status: "submitting" }), true);
  assert.equal(categorySavePending({ status: "applying" }), true);
});

test("out-of-order receipts do not revert another confirmed category", () => {
  const current = financeFixture().review;
  const first = confirmed("aug-card", "Travel", firstRequest);
  const second = confirmed("aug-cash", "Shopping", secondRequest);
  const withSecond = mergeCategoryConfirmation(current, second, ["aug-cash"], secondRequest);
  const final = mergeCategoryConfirmation(withSecond, first, ["aug-card"], firstRequest);
  assert.equal(final.transactions.find(row => row.id === "aug-card")?.category, "Travel");
  assert.equal(final.transactions.find(row => row.id === "aug-cash")?.category, "Shopping");
  assert.deepEqual(final.activity.receipts, [secondRequest, firstRequest]);
  assert.ok(final.categories.includes("Travel") && final.categories.includes("Shopping"));
  assert.deepEqual(final.categoryGroups.find(group => group.name === "Synthetic group")?.categories, ["Shopping", "Travel"]);
  assert.equal(current.transactions.find(row => row.id === "aug-card")?.category, "Dining");
});

test("confirmation merges do not overwrite newer bank amounts, dates, pending or reimbursement data", () => {
  const current = financeFixture().review, snapshot = confirmed("aug-card", "Travel", firstRequest);
  const newer = current.transactions.find(row => row.id === "aug-card");
  assert.ok(newer);
  newer.amount_cents = -55555; newer.date = "2026-08-16"; newer.pending = true;
  newer.reimbursement_cents = 1234;
  const before = structuredClone(current);
  const next = mergeCategoryConfirmation(current, snapshot, ["aug-card"], firstRequest);
  const updated = next.transactions.find(row => row.id === "aug-card");
  assert.ok(updated);
  assert.equal(updated.category, "Travel");
  assert.equal(updated.amount_cents, -55555);
  assert.equal(updated.date, "2026-08-16");
  assert.equal(updated.pending, true);
  assert.equal(updated.reimbursement_cents, 1234);
  assert.deepEqual(current, before);
});

test("only matching persisted receipts can clear a pending category", () => {
  const current = financeFixture().review, snapshot = confirmed("aug-card", "Travel", firstRequest);
  assert.throws(() => mergeCategoryConfirmation(current, snapshot, ["aug-card"], secondRequest), /persisted receipt/);
  assert.throws(() => mergeCategoryConfirmation(current, snapshot, ["missing-id"], firstRequest), /no longer available/);
  const deleted = { ...current, transactions: current.transactions.filter(row => row.id !== "aug-card") };
  assert.throws(() => mergeCategoryConfirmation(deleted, snapshot, ["aug-card"], firstRequest), /no longer available/);
});

test("a dashboard refresh must contain every confirmed save, not just the last-arriving receipt", () => {
  const data = financeFixture();
  const state: FinanceState = { data, metadata: null, syncing: false, linking: false, link: null, jobStatusError: null };
  const first = confirmed("aug-card", "Travel", firstRequest);
  const second = confirmed("aug-cash", "Shopping", secondRequest);
  const final = mergeCategoryConfirmation(
    mergeCategoryConfirmation(data.review, second, ["aug-cash"], secondRequest), first, ["aug-card"], firstRequest);
  data.review = first;
  assert.equal(publicationIncludesReceipts(state, final.activity.receipts), false);
  data.review = final;
  assert.equal(publicationIncludesReceipts(state, final.activity.receipts), true);
  assert.equal(publicationIncludesReceipts({ ...state, data: null }, final.activity.receipts), false);
  assert.equal(publicationIncludesReceipts({ ...state, data: null }, []), true);
});

test("confirmations do not reintroduce unrelated old receipts and clear absent classification metadata", () => {
  const current = financeFixture().review, snapshot = confirmed("aug-card", "Travel", firstRequest);
  const row = current.transactions.find(row => row.id === "aug-card");
  assert.ok(row);
  row.original_category = "Old classification";
  snapshot.activity.receipts.unshift("expired-unrelated-receipt");
  const next = mergeCategoryConfirmation(current, snapshot, ["aug-card"], firstRequest);
  assert.deepEqual(next.activity.receipts, [firstRequest]);
  assert.equal(next.transactions.find(row => row.id === "aug-card")?.original_category, undefined);
});
