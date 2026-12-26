import test from "node:test";
import assert from "node:assert/strict";
import { FINANCE_VIEWS, financeRedirect } from "../src/lib/finance-nav";
import { routes } from "./routes";

test("old /finance?tab= links land on the matching detail screen", () => {
  for (const view of FINANCE_VIEWS) assert.equal(financeRedirect({ tab: view.key }), view.href);
  assert.equal(financeRedirect({ tab: "flows", open: "bank" }), "/finance/flows?open=bank");
  assert.equal(financeRedirect({ tab: "plan", open: "bank" }), "/finance/plan", "open=bank only means something on Flows");
});

test("an address with no usable tab shows the overview instead of redirecting", () => {
  for (const params of [{}, { tab: undefined }, { tab: "review" }, { tab: "" }, { tab: "../account" }, { open: "bank" }]) assert.equal(financeRedirect(params), null, JSON.stringify(params));
});

test("every Finance destination is a real screen, listed once, with a description", () => {
  const known = routes();
  assert.deepEqual(FINANCE_VIEWS.map(v => v.key), ["spending", "accounts", "transactions", "plan", "flows"]);
  assert.equal(new Set(FINANCE_VIEWS.map(v => v.href)).size, FINANCE_VIEWS.length);
  for (const view of FINANCE_VIEWS) {
    assert.ok(known.includes(view.href), `${view.href} is a route`);
    assert.ok(view.title.length > 0 && view.blurb.length > 20);
  }
});
