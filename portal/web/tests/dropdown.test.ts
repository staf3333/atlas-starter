import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { dropdownOptions, dropdownPlacement, nextOption } from "../lib/finance/dropdown";
import { Dropdown } from "../components/finance/shared/dropdown";
import { categoryPurchases } from "../lib/finance/spending";
import { financeFixture } from "./fixtures/finance";

test("dropdown menus cap their width/height and stay inside narrow viewports", () => {
  const large = dropdownPlacement({ left: 20, top: 100, bottom: 144, width: 700 }, { width: 1440, height: 900 }, 500);
  assert.equal(large.width, 320);
  assert.equal(large.maxHeight, 320);
  assert.equal(large.top, 150);
  const narrow = dropdownPlacement({ left: 250, top: 650, bottom: 694, width: 150 }, { width: 320, height: 720 }, 300);
  assert.ok(narrow.left >= 8 && narrow.left + narrow.width <= 312);
  assert.ok(narrow.top + narrow.maxHeight < 650);
  const keyboard = dropdownPlacement({ left: 100, top: 400, bottom: 444, width: 200 },
    { width: 390, height: 250, top: 200 }, 320);
  assert.ok(keyboard.top >= 208 && keyboard.top + keyboard.maxHeight <= 442);
});

test("keyboard option movement skips disabled rows and search handles parent words", () => {
  const options = [{ value: "one", label: "Example Checking" }, { value: "two", label: "Example Savings", disabled: true },
    { value: "three", label: "Other Checking" }];
  assert.equal(nextOption(options, 0, 1), 2);
  assert.equal(nextOption(options, 2, 1), 0);
  assert.equal(nextOption(options, 0, -1), 2);
  assert.equal(nextOption([], -1, 1), -1);
  assert.equal(nextOption([{ value: "one", label: "Disabled", disabled: true }], 0, 1), -1);
  assert.deepEqual(dropdownOptions(options, "EXAMPLE checking"), [options[0]]);
});

test("custom dropdowns preserve form values and expose combobox semantics without native selects", () => {
  const html = renderToStaticMarkup(createElement(Dropdown, {
    label: "Account type", name: "kind", value: "transactions", onChange: () => {},
    options: [{ value: "transactions", label: "Bank or credit card" }]
  }));
  assert.match(html, /type="hidden" name="kind" value="transactions"/);
  assert.match(html, /role="combobox"/);
  assert.match(html, /aria-haspopup="listbox"/);
  assert.match(html, /aria-expanded="false"/);
  assert.doesNotMatch(html, /<select/);
});

test("category drill-down uses the selected month/account and preserves editable original records", () => {
  const data = financeFixture();
  assert.deepEqual(categoryPurchases(data, "2026-08", "Example / Card", "Dining").map(row => row.id), ["aug-card"]);
  assert.equal(categoryPurchases(data, "2026-08", "all", "Dining").length, 2);
  assert.equal(categoryPurchases(data, "2026-08", "all", "Groceries").length, 0);
  assert.equal(categoryPurchases(data, "2026-08", "all", null).length, 2);
  assert.deepEqual(categoryPurchases(data, "2026-08", "Example / Card", null).map(row => row.id), ["aug-card"]);
  assert.deepEqual(categoryPurchases(data, "2026-09", "all", null).map(row => row.id), ["sep-card"]);
  assert.ok(categoryPurchases(data, "2026-08", "Example / Card", "Dining")[0].editable);
});

test("category drill-down includes unmatched entered purchases without pretending they are bank records", () => {
  const data = financeFixture();
  data.transactions.push({ ...data.transactions[0], id: "manual-coffee", date: "2026-09-01",
    description: "Example entered coffee", amount_cents: -500, category: "Dining", status: "uncleared" });
  data.review.activity.manuals.push({ id: "manual-coffee", date: "2026-09-01", account: "Example / Card",
    description: "Example entered coffee", amount_cents: 500, category: "Dining" });
  const manual = categoryPurchases(data, "2026-09", "Example / Card", "Dining").find(row => row.id === "manual-coffee");
  assert.equal(manual?.editable, false);
  assert.equal(manual?.pending, false);
  assert.equal(manual?.amount_cents, -500);
});
