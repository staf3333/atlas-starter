import test from "node:test";
import assert from "node:assert/strict";
import { changesFromForm, encodeChanges, filterRows, parseReview, type ReviewRow } from "../lib/review";
import { workerExecution } from "../lib/link";
import { categoryLabel, newSubcategory, searchCategories } from "../lib/categories";

const row = (over: Partial<ReviewRow> = {}): ReviewRow => ({
  id: "plaid-abc", date: "2026-09-02", description: "COFFEE SHOP", account: "Chase Sapphire",
  amount_cents: -450, kind: "expense", category: "Dining", merchant: "out:COFFEE SHOP",
  editable: true, pending: false, edited: null, ...over
});

function form(entries: Record<string, string>) {
  const f = new FormData();
  for (const [k, v] of Object.entries(entries)) f.append(k, v);
  return f;
}

test("review publication drops malformed rows", () => {
  const review = parseReview({ version: 1, categories: ["Dining", 3], transactions: [
    row(), { ...row(), id: "bad id!" }, { ...row(), id: "x", amount_cents: 1.5 }] });
  assert.equal(review.transactions.length, 1);
  assert.deepEqual(review.categories, ["Dining"]);
  assert.throws(() => parseReview({ version: 2, transactions: [], categories: [] }));
});

test("grouped catalog retains existing categories and tolerates old publications", () => {
  const old = parseReview({ version: 1, categories: ["Dining"], transactions: [] });
  assert.deepEqual(old.categoryGroups, [{ name: "Other", categories: ["Dining"] }]);
  const grouped = parseReview({ version: 1, categories: ["Dining", "Food / Coffee", "Legacy"],
    transactions: [], category_groups: [{ name: "Food", categories: ["Dining", "Food / Coffee", 42, "bad"] }] });
  assert.deepEqual(grouped.categoryGroups, [
    { name: "Food", categories: ["Dining", "Food / Coffee"] }, { name: "Other", categories: ["Legacy"] }
  ]);
});

test("category search starts with everything, searches parents and names, and avoids duplicate subcategories", () => {
  const groups = [{ name: "Food", categories: ["Dining", "Groceries", "Food / Coffee"] },
    { name: "Travel", categories: ["Travel"] }];
  assert.deepEqual(searchCategories(groups, ""), groups);
  assert.deepEqual(searchCategories(groups, "FOOD coffee"), [{ name: "Food", categories: ["Food / Coffee"] }]);
  assert.deepEqual(searchCategories(groups, "no match"), []);
  assert.deepEqual(newSubcategory(groups, "Food", "  Lunch   out  "), { value: "Food / Lunch out" });
  assert.deepEqual(newSubcategory(groups, "Food", "coffee"), { value: "Food / Coffee", existing: true });
  assert.deepEqual(newSubcategory(groups, "Food", "DINING"), { value: "Dining", existing: true });
  for (const [parent, name] of [["Bad", "Coffee"], ["Food", ""], ["Food", "A/B"], ["Food", "bad\u0001name"]]) {
    assert.ok(newSubcategory(groups, parent, name).error);
  }
  assert.ok(newSubcategory(groups, "Food", "x".repeat(54)).error);
  assert.equal(newSubcategory(groups, "Food", "x".repeat(53)).value.length, 60);
});

test("legacy review labels have plain display names without changing stored classifications", () => {
  assert.equal(categoryLabel("Shared spending"), "Payment-app purchases");
  assert.equal(categoryLabel("Possible reimbursements"), "Incoming payment · needs review");
  assert.equal(categoryLabel("Unclassified purchases"), "Needs a category");
  const groups = [{ name: "Other", categories: ["Shared spending"] }];
  assert.deepEqual(searchCategories(groups, "payment-app"), groups);
  assert.deepEqual(newSubcategory(groups, "Other", "Payment-app purchases"),
    { value: "Shared spending", existing: true });
});

test("one bulk request changes multiple records and rejects more than fifty changes", () => {
  const rows = new Map(Array.from({ length: 51 }, (_, i) => [`row-${i}`, row({ id: `row-${i}` })]));
  const batch = (count: number) => {
    const value = new FormData();
    for (let i = 0; i < count; i++) {
      value.set(`t.row-${i}`, "spending"); value.set(`c.row-${i}`, "Groceries");
      value.set(`ot.row-${i}`, "spending"); value.set(`oc.row-${i}`, "Dining");
    }
    return value;
  };
  assert.equal(changesFromForm(batch(50), rows).length, 50);
  assert.throws(() => changesFromForm(batch(51), rows), /Too many/);
});

test("only rows that actually changed become edits", () => {
  const rows = new Map([["plaid-abc", row()], ["plaid-def", row({ id: "plaid-def" })]]);
  const unchanged = { "t.plaid-abc": "spending", "ot.plaid-abc": "spending", "c.plaid-abc": "Dining", "oc.plaid-abc": "Dining", "s.plaid-abc": "one" };
  assert.deepEqual(changesFromForm(form(unchanged), rows), []);
  assert.deepEqual(changesFromForm(form({ ...unchanged, "c.plaid-abc": "  Coffee   shops " }), rows),
    [{ id: "plaid-abc", scope: "one", type: "spending", category: "Coffee shops" }]);
  assert.deepEqual(changesFromForm(form({ ...unchanged, "s.plaid-abc": "merchant" }), rows),
    [{ id: "plaid-abc", scope: "merchant", type: "spending", category: "Dining", merchant: "out:COFFEE SHOP" }]);
});

test("invalid, locked and unknown rows are rejected or ignored", () => {
  const rows = new Map([["plaid-abc", row()], ["plaid-lock", row({ id: "plaid-lock", editable: false })]]);
  const base = { "ot.plaid-abc": "spending", "oc.plaid-abc": "Dining" };
  assert.throws(() => changesFromForm(form({ ...base, "t.plaid-abc": "spending", "c.plaid-abc": "" }), rows));
  assert.throws(() => changesFromForm(form({ ...base, "t.plaid-abc": "expense", "c.plaid-abc": "X" }), rows));
  assert.throws(() => changesFromForm(form({ ...base, "t.plaid-abc": "spending", "c.plaid-abc": "x".repeat(61) }), rows));
  assert.deepEqual(changesFromForm(form({ "t.plaid-lock": "income", "c.plaid-lock": "Pay", "ot.plaid-lock": "spending", "oc.plaid-lock": "Dining" }), rows), []);
  assert.deepEqual(changesFromForm(form({ "t.nope": "income", "c.nope": "Pay" }), rows), []);
});

test("typing a category on an unclassified purchase counts it as spending; money in must be chosen", () => {
  const out = row({ kind: "unknown_outflow", category: "Unclassified" });
  const inc = row({ id: "plaid-in", kind: "unknown_inflow", category: "Unclassified", amount_cents: 2000 });
  const rows = new Map([[out.id, out], [inc.id, inc]]);
  assert.deepEqual(changesFromForm(form({ "t.plaid-abc": "auto", "ot.plaid-abc": "auto", "c.plaid-abc": "Gifts", "oc.plaid-abc": "Unclassified" }), rows),
    [{ id: "plaid-abc", scope: "one", type: "spending", category: "Gifts" }]);
  assert.throws(() => changesFromForm(form({ "t.plaid-in": "auto", "ot.plaid-in": "auto", "c.plaid-in": "Reimbursed", "oc.plaid-in": "Unclassified" }), rows));
});

test("filters, deep links and encoding", () => {
  const rows = [row(), row({ id: "u1", kind: "unknown_outflow", category: "Unclassified", merchant: "out:ZELLE" }),
    row({ id: "u2", merchant: "out:ZELLE", kind: "expense", category: "Gifts" })];
  assert.deepEqual(filterRows(rows, "review", "").map(r => r.id), ["u1"]);
  assert.deepEqual(filterRows(rows, "all", "gift").map(r => r.id), ["u2"]);
  assert.deepEqual(filterRows(rows, "all", "", "u1").map(r => r.id), ["u1", "u2"]);
  const held = [...rows, row({ id: "p1", editable: false, pending: true, kind: "unknown_outflow", category: "Unclassified" })];
  assert.deepEqual(filterRows(held, "all", "").map(r => r.id), ["plaid-abc", "u1", "u2", "p1"]);
  assert.ok(!filterRows(held, "review", "").some(r => r.pending));
  const encoded = encodeChanges([{ id: "a", scope: "one", type: "spending", category: "Café ☕" }]);
  assert.match(encoded, /^[\w-]+$/);
  assert.equal(JSON.parse(Buffer.from(encoded, "base64url").toString("utf8"))[0].category, "Café ☕");
});

test("a plain sync execution keeps the job's own command", () => {
  const template = { containers: [{ name: "w", image: "img", command: ["x"], env: [] }] };
  assert.equal("command" in workerExecution(template).containers[0], false);
  assert.deepEqual(workerExecution(template, ["classify", "abc"]).containers[0].args, ["classify", "abc"]);
});
