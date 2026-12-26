import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { parseDrillsStoreValue } from "../lib/drills/sync";
import { parseFocusData } from "../lib/focus/decoder";
import { parseLifeData } from "../lib/life/decoder";
import { parseReport } from "../lib/report";
import { parseReview } from "../lib/review";

const demoDir = path.resolve(__dirname, "../demo-data");
const readDemo = (file: string) => JSON.parse(readFileSync(path.join(demoDir, file), "utf8"));

test("bundled demo-data JSON files pass all strict Atlas parsers", () => {
  const report = parseReport(readDemo("finance.json"));
  assert.equal(report.version, 2);
  assert.equal(report.data.snapshot.net_worth_cents, 8500000);
  assert.equal(report.data.review_inbox.total, 2);

  const review = parseReview(readDemo("review.json"));
  assert.equal(review.version, 1);
  assert.ok(review.transactions.length >= 25);

  const focus = parseFocusData(readDemo("focus.json"));
  assert.equal(focus.version, 1);
  assert.equal(focus.settings.sprint_label, "Deep Work Sprint");
  assert.ok(focus.sessions.length >= 12);

  const life = parseLifeData(readDemo("life.json"));
  assert.equal(life.version, 1);
  assert.equal(life.branches.length, 6);
  assert.equal(life.roots.length, 4);
  assert.equal(life.daily_top3.length, 3);
  assert.ok(life.tasks.filter(t => t.done).length >= 10);

  const drills = parseDrillsStoreValue(readDemo("drills.json"));
  assert.equal(drills.version, 1);
  assert.ok(Object.keys(drills.cards).length >= 3);
});
