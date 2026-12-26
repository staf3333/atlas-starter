import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { parseFocusData } from "atlas-focus/decoder";
import { parseLifeData } from "atlas-life/decoder";
import { loadBundledDeck } from "atlas-drills/deck";
import { parseDrillsStoreValue } from "atlas-drills/sync";
import { parseFinanceData } from "atlas-finance/data";
import { toCoreFinanceData } from "atlas-finance/state";
import { STARTER_LEARNING_ITEMS } from "atlas-learn/seed";
import { cardStatus, drillsCard, financeCard, focusCard, learnCard, lifeCard } from "../src/lib/home";
import { syncMessage } from "../src/lib/sync-message";

const demo = (name: string) => JSON.parse(readFileSync(new URL(`../../web/demo-data/${name}.json`, import.meta.url), "utf8"));
const TODAY = "2026-12-26";

test("the Focus card reports the streak, the sprint and today's goal from the demo sessions", () => {
  const data = parseFocusData(demo("focus"));
  const card = focusCard({ data }, TODAY);
  assert.deepEqual(card.stats.map(s => s.label.split(" ")[0]), ["Streak", "Sprint"]);
  assert.match(card.stats[0].value, /^\d+ days? \(best \d+d\)$/);
  assert.match(card.stats[1].value, /^\d+\.\dh \/ \d+h \(\d+%\) · /);
  assert.ok(card.sprintPct >= 0 && card.sprintPct <= 100);
  assert.equal(card.badge.tone, data.sessions.some(s => s.date === TODAY) ? "good" : "neutral");
  const empty = focusCard({ data: { ...data, sessions: [] } }, TODAY);
  assert.equal(empty.badge.label, "No sessions today");
  assert.match(empty.stats[0].value, /^0 days/);
});

test("the Life card counts leaves, blossoms, roots watered today and the last weekly review", () => {
  const data = parseLifeData(demo("life"));
  const card = lifeCard(data, null, TODAY);
  assert.match(card.badge, /^\d+ branch(es)?$/);
  assert.match(card.stats[0].value, /^\d+ leaves? · \d+ blossoms?$/);
  assert.match(card.stats[1].value, /^\d+ of \d+ watered$/);
  const [watered, total] = (/(\d+) of (\d+)/.exec(card.stats[1].value) ?? []).slice(1).map(Number);
  assert.ok(watered <= total && total === data.roots.length);
  assert.equal(card.stats[2].value === "Not yet", data.reviews.length === 0);
  assert.equal(lifeCard({ ...data, reviews: [] }, null, TODAY).stats[2].value, "Not yet");
});

test("the Drills card summarizes progress against the bundled deck", () => {
  const deck = loadBundledDeck();
  const stats = parseDrillsStoreValue({ version: 1, cards: demo("drills").cards });
  const card = drillsCard(stats, deck);
  assert.match(card.stats[0].value, new RegExp(`^\\d+ of ${deck.length} seen$`));
  assert.match(card.badge, /accuracy$|Not started$/);
  assert.equal(drillsCard({ version: 1, cards: {} }, deck).badge, "Not started");
});

test("the Learn card leads with the first 'Now' item and says so when the queue is empty", () => {
  const card = learnCard(STARTER_LEARNING_ITEMS);
  const queued = STARTER_LEARNING_ITEMS.filter(i => i.status === "queued");
  assert.equal(card.upNext, (queued.find(i => i.priority === "now") ?? queued[0]).title);
  assert.match(card.badge, /^\d+ Now · \d+ queued$/);
  const done = learnCard(STARTER_LEARNING_ITEMS.map(i => ({ ...i, status: "done" as const })));
  assert.deepEqual([done.upNext, done.badge], [null, "Queue empty"]);
});

test("the Finance card carries raw numbers, so hidden amounts can never leak through preformatted text", () => {
  const data = toCoreFinanceData(parseFinanceData(demo("finance").data));
  const card = financeCard(data);
  for (const field of [card.postedCents, card.targetCents, card.netWorthCents]) assert.ok(field === null || Number.isInteger(field));
  assert.equal(card.netWorthCents, data.snapshot.net_worth_cents);
  assert.equal(card.reviewCount, data.review_inbox.total);
  assert.ok(card.tone === null || ["on_track", "ahead", "over"].includes(card.tone));
  assert.ok(Object.values(card).every(value => typeof value !== "string" || !/\$/.test(value)), "no formatted money in the model");
});

test("a card is loading until its workspace answers, then unavailable only if it failed with nothing to show", () => {
  assert.equal(cardStatus(true, true), "ready");
  assert.equal(cardStatus(true, false), "ready");
  assert.equal(cardStatus(false, true), "loading");
  assert.equal(cardStatus(false, false), "unavailable");
});

test("the sync strip stays hidden when all is well and says what is wrong otherwise", () => {
  assert.equal(syncMessage({ offline: false, pending: 0 }), null);
  assert.equal(syncMessage({ offline: false, pending: 1 })?.text, "1 change waiting to sync.");
  assert.equal(syncMessage({ offline: false, pending: 3 })?.text, "3 changes waiting to sync.");
  assert.equal(syncMessage({ offline: true, pending: 0 })?.text, "Offline. Showing saved data.");
  assert.equal(syncMessage({ offline: true, pending: 2 })?.text, "Offline. 2 changes waiting to sync.");
});
