import assert from "node:assert/strict";
import test from "node:test";
import { localDateLabel, localDateTimeLabel, dateLabel, dateTimeLabel, monthLabel, observationLabel } from "../lib/finance/format";
import { reportSummaryCounts, syncFix } from "../lib/report";

test("calendar dates stay on their recorded day in every viewer time zone", () => {
  const previous = process.env.TZ;
  try {
    for (const zone of ["UTC", "America/Los_Angeles", "America/New_York", "Asia/Tokyo"]) {
      process.env.TZ = zone;
      assert.equal(dateLabel("2026-10-05"), "Oct 5, 2026");
      assert.equal(dateLabel("2024-02-29"), "Feb 29, 2024");
      assert.equal(monthLabel("2026-10"), "October 2026");
    }
  } finally {
    if (previous === undefined) delete process.env.TZ;
    else process.env.TZ = previous;
  }
});

test("timestamps normalize their offsets and explicitly label UTC, including midnight and noon", () => {
  assert.equal(dateTimeLabel("2026-10-05T13:05:30-04:00"), "Oct 5, 2026 · 5:05 PM UTC");
  assert.equal(dateTimeLabel("2026-10-05T23:05:00-07:00"), "Oct 6, 2026 · 6:05 AM UTC");
  assert.equal(dateTimeLabel("2026-10-05T00:00:00Z"), "Oct 5, 2026 · 12:00 AM UTC");
  assert.equal(dateTimeLabel("2026-10-05T12:00:00.123456+00:00"), "Oct 5, 2026 · 12:00 PM UTC");
  assert.equal(dateTimeLabel("2026-10-05T23:30:00+09:00"), "Oct 5, 2026 · 2:30 PM UTC");
});

test("malformed dates and ambiguous timestamps do not silently become another date", () => {
  assert.throws(() => dateLabel("2026-02-31"), /Invalid finance data/);
  assert.throws(() => dateLabel("2026-13-01"), /Invalid finance data/);
  assert.throws(() => dateLabel("2026-10"), /Invalid finance data/);
  assert.throws(() => dateTimeLabel("2026-10-05T12:00:00"), /valid time zone/);
  assert.throws(() => dateTimeLabel("2026-02-31T12:00:00Z"), /Invalid finance data/);
  assert.throws(() => dateTimeLabel("2026-10-05T30:00:00Z"), /invalid timestamp/);
});

test("source observations format recognized ISO dates while preserving unknown and prose labels", () => {
  assert.equal(observationLabel("2026-10-05"), "Oct 5, 2026");
  assert.equal(observationLabel("2026-10-05T17:30:00Z"), "Oct 5, 2026 · 5:30 PM UTC");
  assert.equal(observationLabel(null), "Not supplied");
  assert.equal(observationLabel(undefined), "Not supplied");
  assert.equal(observationLabel("Not recorded"), "Not recorded");
  assert.equal(observationLabel("Held from prior snapshot"), "Held from prior snapshot");
  assert.equal(observationLabel("2026-10-05T17:30:00"), "2026-10-05T17:30:00");
});

test("localDateLabel stays on the owner's evening date instead of rolling over to tomorrow UTC", () => {
  const previous = process.env.TZ;
  try {
    process.env.TZ = "America/New_York";
    assert.equal(localDateLabel("2026-12-12T01:35:00+00:00"), "Dec 11, 2026");
    assert.match(localDateTimeLabel("2026-12-12T01:35:00Z"), /^Dec 11, 2026 · 8:35 PM /);
    process.env.TZ = "UTC";
    assert.equal(localDateLabel("2026-12-12T01:35:00+00:00"), "Dec 12, 2026");
    assert.match(localDateTimeLabel("2026-12-12T01:35:00Z"), /^Dec 12, 2026 · 1:35 AM /);
    assert.throws(() => localDateTimeLabel("2026-12-12T01:35:00"), /valid time zone/);
  } finally {
    if (previous === undefined) delete process.env.TZ;
    else process.env.TZ = previous;
  }
});

test("reportSummaryCounts uses singular and plural grammar accurately", () => {
  assert.equal(
    reportSummaryCounts({ connection_count: 1, failed_connections: 1, manual_accounts: 1 }),
    "1 connection · 1 sync error · 1 account with dated manual observations."
  );
  assert.equal(
    reportSummaryCounts({ connection_count: 3, failed_connections: 0, manual_accounts: 2 }),
    "3 connections · 0 sync errors · 2 accounts with dated manual observations."
  );
});

test("syncFix names failing institutions once and falls back to the published count", () => {
  const row = (institution: string, error: string | null) => ({ institution, error });
  assert.equal(syncFix(0, [row("Chase", null)]), null);
  assert.deepEqual(syncFix(1, [row("Chase", null), row("Discover", "ITEM_LOGIN_REQUIRED")]),
    { institutions: ["Discover"], message: "Sync failed: Discover", label: "Reconnect Discover →" });
  assert.equal(syncFix(2, [row("Discover", "a"), row("Discover", "b")])?.label, "Reconnect Discover →");
  assert.deepEqual(syncFix(2, [row("Discover", "a"), row("Chase", "b")]),
    { institutions: ["Discover", "Chase"], message: "Sync failed: Discover, Chase", label: "Fix 2 sync errors →" });
  assert.equal(syncFix(1)?.label, "Fix sync error →");
  assert.equal(syncFix(3)?.message, "3 connections failed to sync");
});
