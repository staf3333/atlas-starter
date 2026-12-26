import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { getDeckCategories, loadBundledDeck } from "atlas-drills/deck";
import { answerCurrentCard, createDrillSession, getSessionProgress, rankCardsWeakestFirst, summarizeSession } from "atlas-drills/engine";
import { emptyStatsStore, summarizeStats, type DrillStatsStore } from "atlas-drills/stats";
import { applyDrillOps, parseDrillsStoreValue, validateDrillOp, type DrillOp } from "atlas-drills/sync";
import { drain } from "../src/lib/drain";

const deck = loadBundledDeck();
const record = (card_id: string, outcome: "got_it" | "missed", at = "2026-12-26T10:00:00.000Z"): DrillOp =>
  validateDrillOp({ action: "record_result", request_id: `req-${randomUUID()}`, card_id, outcome, at });

test("the bundled deck loads with categories the setup screen can offer", () => {
  assert.ok(deck.length >= 10);
  const categories = getDeckCategories(deck);
  assert.equal(categories.reduce((sum, c) => sum + c.count, 0), deck.length);
});

test("sessions start with weak cards, then unseen ones, then mastered ones", () => {
  const [weak, mastered, unseen] = deck;
  const stats: DrillStatsStore = {
    version: 1,
    cards: {
      [weak.id]: { seen: 4, gotIt: 1, missed: 3, streak: 0, lastSeenAt: "2026-12-25T00:00:00.000Z", lastMissedAt: "2026-12-25T00:00:00.000Z" },
      [mastered.id]: { seen: 5, gotIt: 5, missed: 0, streak: 5, lastSeenAt: "2026-12-25T00:00:00.000Z", lastMissedAt: null }
    }
  };
  const ranked = rankCardsWeakestFirst([mastered, unseen, weak], stats).map(c => c.id);
  assert.deepEqual(ranked, [weak.id, unseen.id, mastered.id]);
});

test("a missed card comes back three cards later and the session ends when every card is cleared", () => {
  let session = createDrillSession(deck, emptyStatsStore(), { category: "all", size: 10 });
  const first = session.queue[0];
  session = answerCurrentCard(session, "missed");
  assert.equal(session.queue[3], first, "requeued after three others");
  assert.equal(getSessionProgress(session).clearedCount, 0);
  while (!session.completed) session = answerCurrentCard(session, "got_it");
  const summary = summarizeSession(session);
  assert.equal(summary.clearedCount, summary.totalUnique);
  assert.equal(summary.missedCards[0].cardId, first);
  assert.equal(summary.firstTryGotItCount, summary.totalUnique - 1);
});

test("answers are projected onto server stats immediately and accepted by the server's validator", () => {
  const card = deck[0].id;
  const ops = [record(card, "missed"), record(card, "got_it", "2026-12-26T10:05:00.000Z")];
  const view = applyDrillOps(emptyStatsStore(), ops);
  assert.deepEqual([view.cards[card].seen, view.cards[card].gotIt, view.cards[card].missed, view.cards[card].streak], [2, 1, 1, 1]);
  assert.equal(summarizeStats(deck, view).seenCards, 1);
  assert.equal(parseDrillsStoreValue(view).cards[card].seen, 2);
  assert.throws(() => validateDrillOp({ action: "record_result", request_id: "req-x1234", card_id: card, outcome: "maybe", at: "2026-12-26T10:00:00.000Z" }));
  assert.throws(() => validateDrillOp({ action: "record_result", request_id: "req-x1234", card_id: card, outcome: "got_it", at: "yesterday" }));
});

test("answers given offline are all sent, in order, once the connection returns", async () => {
  const card = deck[1].id;
  let queue = [record(card, "got_it"), record(card, "missed"), record(card, "got_it")];
  const ids = queue.map(op => op.request_id);
  let online = false;
  const received: string[] = [];
  const source = {
    read: () => queue, write: async (ops: DrillOp[]) => { queue = ops; }, onResult: () => undefined,
    send: async (batch: DrillOp[]) => { if (!online) throw new Error("offline"); received.push(...batch.map(op => op.request_id)); }
  };
  assert.equal((await drain(source)).stalled, true);
  assert.equal(queue.length, 3, "nothing lost while offline");
  online = true;
  assert.equal((await drain(source)).stalled, false);
  assert.deepEqual(received, ids);
  assert.equal(queue.length, 0);
});
