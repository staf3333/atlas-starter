import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { parseBalanceDollars, validateManualBalance } from "../lib/finance/accounts";
import { AccountDirectory } from "../components/finance/accounts/account-directory";
import { ManualBalanceDialog } from "../components/finance/accounts/manual-balance-dialog";
import { PrivacyProvider } from "../components/finance/shared/privacy";
import { financeFixture } from "./fixtures/finance";

test("parseBalanceDollars accepts clean USD strings and rejects invalid inputs", () => {
  assert.equal(parseBalanceDollars("14534.31"), 1453431);
  assert.equal(parseBalanceDollars("$14,534.31"), 1453431);
  assert.equal(parseBalanceDollars("0"), 0);
  assert.equal(parseBalanceDollars("12.5"), 1250);
  for (const bad of ["", "  ", "-10.00", "14.555", "abc", "$1,2.00"]) {
    assert.throws(() => parseBalanceDollars(bad));
  }
});

test("validateManualBalance validates fields, sanitizes single-line notes, and rejects invalid payloads", () => {
  const valid = validateManualBalance({
    side: "liabilities",
    provider: "Example Lender",
    account: "Federal student loans",
    value_cents: 1453431,
    observed: "2026-12-21",
    note: "  Principal $14,523.50\n+ $10.81 interest  ",
    request_id: "req-lender-1"
  }, "2026-12-21");
  assert.deepEqual(valid, {
    side: "liabilities",
    provider: "Example Lender",
    account: "Federal student loans",
    value_cents: 1453431,
    observed: "2026-12-21",
    note: "Principal $14,523.50 + $10.81 interest",
    request_id: "req-lender-1"
  });

  const withoutNote = validateManualBalance({
    side: "assets",
    provider: "Venmo",
    account: "Cash balance",
    value_cents: 0,
    observed: "2026-12-21",
    request_id: "req-venmo-0"
  }, "2026-12-21");
  assert.equal(withoutNote.note, "");

  assert.throws(() => validateManualBalance({ ...valid, side: "other" }, "2026-12-21"));
  assert.throws(() => validateManualBalance({ ...valid, value_cents: -1 }, "2026-12-21"));
  assert.throws(() => validateManualBalance({ ...valid, value_cents: 12.5 }, "2026-12-21"));
  assert.throws(() => validateManualBalance({ ...valid, observed: "2026-12-22" }, "2026-12-21"));
  assert.throws(() => validateManualBalance({ ...valid, observed: "2026-02-30" }, "2026-12-21"));
  assert.throws(() => validateManualBalance({ ...valid, note: "a".repeat(241) }, "2026-12-21"));
  assert.throws(() => validateManualBalance({ ...valid, note: "bad\u0000text" }, "2026-12-21"));
  assert.throws(() => validateManualBalance({ ...valid, request_id: "bad id!" }, "2026-12-21"));
  assert.throws(() => validateManualBalance({ ...valid, extra: 1 }, "2026-12-21"));
});

test("AccountDirectory renders Edit button only on manual accounts and never on Plaid accounts", () => {
  const data = financeFixture();
  data.snapshot.assets = [
    { provider: "Chase", account: "Checking", value_cents: 1000000, bucket: "Bank / payment-app cash", kind: undefined, note: "Plaid" },
    { provider: "Venmo", account: "Cash balance", value_cents: 25000, bucket: "Bank / payment-app cash", kind: undefined, note: "Manual" }
  ];
  data.snapshot.liabilities = [
    { provider: "Example Lender", account: "Federal student loans", value_cents: 1503255, bucket: undefined, kind: "Student loans", note: "Manual" }
  ];
  data.live.coverage = [
    { provider: "Chase", account: "Checking", basis: "Plaid", fetched: "2026-12-21T12:00:00+00:00", stale: false, note: "Plaid synced" },
    { provider: "Venmo", account: "Cash balance", basis: "Manual", fetched: "2026-09-30", stale: true, note: "MANUAL / observed 2026-09-30; not synced." },
    { provider: "Example Lender", account: "Federal student loans", basis: "Manual", fetched: "2026-12-21", stale: false, note: "MANUAL / observed 2026-12-21; not synced." }
  ];

  const html = renderToStaticMarkup(createElement(AccountDirectory, { data, navigate: () => {} }));
  assert.equal((html.match(/class="nf-account-edit"/g) ?? []).length, 2);
  assert.match(html, /aria-label="Edit manual balance for Venmo Cash balance"/);
  assert.match(html, /aria-label="Edit manual balance for Example Lender Federal student loans"/);
  assert.doesNotMatch(html, /Edit manual balance for Chase Checking/);
});

test("ManualBalanceDialog renders account summary and respects Privacy Lock and local mode", () => {
  const target = {
    side: "liabilities" as const,
    provider: "Example Lender",
    account: "Federal student loans",
    value_cents: 1503255,
    fetched: "2026-09-30",
    savedNote: "Principal $14,523.50 + $10.81 interest"
  };

  const visibleHtml = renderToStaticMarkup(createElement(PrivacyProvider, {
    initial: false,
    children: createElement(ManualBalanceDialog, { target, local: false, close: () => {}, saved: () => {} })
  }));
  assert.match(visibleHtml, /Example Lender · Federal student loans/);
  assert.match(visibleHtml, /\$15,032\.55/);
  assert.match(visibleHtml, /value="15032\.55"/);
  assert.match(visibleHtml, /Save balance/);

  const hiddenHtml = renderToStaticMarkup(createElement(PrivacyProvider, {
    initial: true,
    children: createElement(ManualBalanceDialog, { target, local: true, close: () => {}, saved: () => {} })
  }));
  assert.doesNotMatch(hiddenHtml, /15,032\.55|15032\.55|14,523\.50/);
  assert.match(hiddenHtml, /Privacy Lock is on/);
  assert.match(hiddenHtml, /Manual balances save only in hosted Atlas/);
  assert.match(hiddenHtml, /<button type="submit" class="primary" disabled=""/);
});
