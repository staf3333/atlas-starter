import test, { afterEach } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { Database, QueryExecutor } from "../lib/db";
import { SCHEMA_STATEMENTS } from "../lib/db-schema";
import { formatCategoryLabel, getDeckCategories, loadBundledDeck, parseDeck, type DrillCard } from "../lib/drills/deck";
import {
  answerCurrentCard,
  createDrillSession,
  createSessionFromCards,
  getSessionProgress,
  rankCardsWeakestFirst,
  selectSessionCards,
  summarizeSession
} from "../lib/drills/engine";
import {
  DRILLS_STATS_STORAGE_KEY,
  clearStatsFromStorage,
  emptyStatsStore,
  mergeCardStats,
  mergeStatsStores,
  parseStatsStore,
  readStatsFromStorage,
  recordCardResult,
  summarizeStats,
  writeStatsToStorage,
  type StorageLike
} from "../lib/drills/stats";
import {
  DRILLS_MIGRATED_KEY,
  DRILLS_PENDING_OPS_KEY,
  MAX_OPS,
  applyDrillOps,
  findUnsyncedLocalCards,
  isDrillsMigrated,
  markDrillsMigrated,
  readPendingDrillOps,
  validateDrillBatch,
  writePendingDrillOps,
  type DrillOp
} from "../lib/drills/sync";
import {
  DRILLS_WRITE_LOCK,
  applyDrillsOpsPostgres,
  parseDrillsCardRow,
  readDrillsStateFromPostgres
} from "../lib/drills/postgres";
import { DrillsApp } from "../components/drills/drills-app";
import { DrillsHomeCard } from "../components/drills/drills-home-card";
import { resolveDrillShortcut } from "../lib/drills/shortcuts";
import { ThemeProvider } from "../components/theme-provider";

function makeMemoryStorage(): StorageLike & { dump: () => Record<string, string> } {
  const data = new Map<string, string>();
  return {
    getItem: key => data.get(key) ?? null,
    setItem: (key, value) => {
      data.set(key, value);
    },
    removeItem: key => {
      data.delete(key);
    },
    dump: () => Object.fromEntries(data.entries())
  };
}

test("bundled deck loads all 12 sample cards across 3 categories and preserves newlines and indentation", () => {
  const deck = loadBundledDeck();
  assert.equal(deck.length, 12);
  assert.equal(deck[0]?.id, "sd-001");
  assert.equal(deck[deck.length - 1]?.id, "sd-012");

  const categories = getDeckCategories(deck);
  assert.deepEqual(categories, [
    { name: "python-fundamentals", count: 4 },
    { name: "system-design", count: 4 },
    { name: "algorithms", count: 4 }
  ]);

  // Verify newline preservation in bundled deck
  assert.ok(deck[0]!.front.includes("\n"), "front text should preserve \\n line breaks");
  assert.ok(deck[0]!.back.includes("\n"), "back text should preserve \\n line breaks");

  // Verify U+00A0 non-breaking space indentation and newlines on sample cards
  const asyncCard = deck.find(card => card.id === "sd-003");
  assert.ok(asyncCard, "expected async sample card sd-003");
  assert.equal(asyncCard.category, "python-fundamentals");
  assert.ok(
    asyncCard.front.includes("\n\u00a0\u00a0\u00a0\u00a0"),
    "async card front should preserve U+00A0 indentation after newline"
  );
  assert.ok(asyncCard.back.includes("\n"), "async card back should preserve \\n line breaks");

  const indexCard = deck.find(card => card.id === "sd-005");
  assert.ok(indexCard, "expected system design indexing card sd-005");
  assert.equal(indexCard.category, "system-design");
  assert.ok(
    indexCard.front.includes("\n\u00a0\u00a0AND "),
    "sd-005 front should preserve U+00A0 indentation after newline"
  );
  assert.ok(indexCard.back.includes("\n"), "sd-005 back should preserve \\n line breaks");
});

test("formatCategoryLabel formats slugs cleanly and preserves human-titled categories", () => {
  assert.equal(formatCategoryLabel("python-fundamentals"), "Python Fundamentals");
  assert.equal(formatCategoryLabel("system-design"), "System Design");
  assert.equal(formatCategoryLabel("algorithms"), "Algorithms");
  assert.equal(formatCategoryLabel("smell"), "Code smells");
  assert.equal(formatCategoryLabel("Python fluency"), "Python fluency");
  assert.equal(formatCategoryLabel("custom-slug-topic"), "Custom Slug Topic");
});

test("parseDeck validates shape, preserves newlines, and rejects malformed decks", () => {
  const valid = parseDeck([
    { id: " c-1 ", category: " Python ", front: "Line 1\nLine 2", back: "Ans 1\nAns 2" }
  ]);
  assert.deepEqual(valid, [
    { id: "c-1", category: "Python", front: "Line 1\nLine 2", back: "Ans 1\nAns 2" }
  ]);

  assert.throws(() => parseDeck("not-an-array"), /JSON array/);
  assert.throws(() => parseDeck([null]), /must be an object/);
  assert.throws(() => parseDeck([{ id: "", category: "A", front: "Q", back: "A" }]), /invalid "id"/);
  assert.throws(() => parseDeck([{ id: "1", category: "  ", front: "Q", back: "A" }]), /invalid "category"/);
  assert.throws(() => parseDeck([{ id: "1", category: "A", front: "", back: "A" }]), /invalid "front"/);
  assert.throws(() => parseDeck([{ id: "1", category: "A", front: "Q", back: 42 }]), /invalid "back"/);
  assert.throws(
    () =>
      parseDeck([
        { id: "dup", category: "A", front: "Q1", back: "A1" },
        { id: "dup", category: "A", front: "Q2", back: "A2" }
      ]),
    /Duplicate drill card id/
  );
});

test("weakest-first ranking prioritizes weak/missed cards, then unseen, then strongest mastered cards", () => {
  const sample: DrillCard[] = [
    { id: "mastered", category: "Cat", front: "Q1", back: "A1" },
    { id: "unseen-1", category: "Cat", front: "Q2", back: "A2" },
    { id: "weak-recovering", category: "Cat", front: "Q3", back: "A3" },
    { id: "weak-broken-low", category: "Cat", front: "Q4", back: "A4" },
    { id: "strong-once", category: "Cat", front: "Q5", back: "A5" },
    { id: "weak-broken-mid", category: "Cat", front: "Q6", back: "A6" },
    { id: "unseen-2", category: "Cat", front: "Q7", back: "A7" }
  ];

  const store = {
    version: 1 as const,
    cards: {
      mastered: {
        seen: 4,
        gotIt: 4,
        missed: 0,
        streak: 4,
        lastSeenAt: "2026-12-15T12:00:00Z",
        lastMissedAt: null
      },
      "strong-once": {
        seen: 1,
        gotIt: 1,
        missed: 0,
        streak: 1,
        lastSeenAt: "2026-12-15T10:00:00Z",
        lastMissedAt: null
      },
      "weak-recovering": {
        seen: 3,
        gotIt: 2,
        missed: 1,
        streak: 1,
        lastSeenAt: "2026-12-15T11:00:00Z",
        lastMissedAt: "2026-12-14T11:00:00Z"
      },
      "weak-broken-mid": {
        seen: 3,
        gotIt: 1,
        missed: 2,
        streak: 0,
        lastSeenAt: "2026-12-15T09:00:00Z",
        lastMissedAt: "2026-12-15T09:00:00Z"
      },
      "weak-broken-low": {
        seen: 2,
        gotIt: 0,
        missed: 2,
        streak: 0,
        lastSeenAt: "2026-12-15T08:00:00Z",
        lastMissedAt: "2026-12-15T08:00:00Z"
      }
    }
  };

  const orderedIds = rankCardsWeakestFirst(sample, store).map(c => c.id);
  assert.deepEqual(orderedIds, [
    "weak-broken-low",
    "weak-broken-mid",
    "weak-recovering",
    "unseen-1",
    "unseen-2",
    "strong-once",
    "mastered"
  ]);
});

test("category filtering and session sizing (10 / 20 / all) work cleanly on the 12-card sample deck", () => {
  const deck = loadBundledDeck();
  const empty = emptyStatsStore();

  assert.equal(selectSessionCards(deck, empty, { category: "all", size: 10 }).length, 10);
  // Requesting 20 caps cleanly at the 12-card deck size
  assert.equal(selectSessionCards(deck, empty, { category: "all", size: 20 }).length, 12);
  assert.equal(selectSessionCards(deck, empty, { category: "all", size: "all" }).length, 12);

  const sysDesign10 = selectSessionCards(deck, empty, { category: "system-design", size: 10 });
  assert.equal(sysDesign10.length, 4);
  assert.ok(sysDesign10.every(c => c.category === "system-design"));

  // Category with 4 cards capped cleanly when size is 20
  const sysDesign20 = selectSessionCards(deck, empty, { category: "system-design", size: 20 });
  assert.equal(sysDesign20.length, 4);

  const pythonAll = selectSessionCards(deck, empty, { category: "python-fundamentals", size: "all" });
  assert.equal(pythonAll.length, 4);
  assert.ok(pythonAll.every(c => c.category === "python-fundamentals"));

  const systemDesignAll = selectSessionCards(deck, empty, { category: "system-design", size: "all" });
  assert.equal(systemDesignAll.length, 4);
  assert.ok(systemDesignAll.every(c => c.category === "system-design"));

  const algorithmsAll = selectSessionCards(deck, empty, { category: "algorithms", size: "all" });
  assert.equal(algorithmsAll.length, 4);
  assert.ok(algorithmsAll.every(c => c.category === "algorithms"));
});

test("missed cards re-queue later in the session and exit once answered Got it", () => {
  const sample: DrillCard[] = [
    { id: "a", category: "Cat", front: "A", back: "1" },
    { id: "b", category: "Cat", front: "B", back: "2" },
    { id: "c", category: "Cat", front: "C", back: "3" },
    { id: "d", category: "Cat", front: "D", back: "4" },
    { id: "e", category: "Cat", front: "E", back: "5" }
  ];

  let session = createSessionFromCards(sample, { category: "all", size: 10 });
  assert.deepEqual(session.queue, ["a", "b", "c", "d", "e"]);

  // Miss 'a': should re-insert 3 cards later -> after b, c, d
  session = answerCurrentCard(session, "missed");
  assert.deepEqual(session.queue, ["b", "c", "d", "a", "e"]);
  assert.equal(session.completed, false);
  assert.equal(session.records.a?.firstTryGotIt, false);
  assert.equal(session.records.a?.misses, 1);

  // Clear b, c, d
  session = answerCurrentCard(session, "got_it");
  session = answerCurrentCard(session, "got_it");
  session = answerCurrentCard(session, "got_it");
  assert.deepEqual(session.queue, ["a", "e"]);
  const midProgress = getSessionProgress(session);
  assert.equal(midProgress.clearedCount, 3);
  assert.equal(midProgress.isRetryCard, true);
  assert.equal(midProgress.currentCardMisses, 1);

  // Miss 'a' again when only 1 card ('e') remains -> goes to end of queue
  session = answerCurrentCard(session, "missed");
  assert.deepEqual(session.queue, ["e", "a"]);
  assert.equal(session.records.a?.misses, 2);

  // Clear 'e', then miss 'a' when it is the sole remaining card -> stays at front
  session = answerCurrentCard(session, "got_it");
  assert.deepEqual(session.queue, ["a"]);
  session = answerCurrentCard(session, "missed");
  assert.deepEqual(session.queue, ["a"]);
  assert.equal(session.completed, false);

  // Finally recall 'a' -> session completes
  session = answerCurrentCard(session, "got_it");
  assert.deepEqual(session.queue, []);
  assert.equal(session.completed, true);

  const summary = summarizeSession(session);
  assert.equal(summary.totalUnique, 5);
  assert.equal(summary.clearedCount, 5);
  assert.equal(summary.firstTryGotItCount, 4);
  assert.equal(summary.firstTryAccuracyPct, 80);
  assert.equal(summary.totalAnswers, 8);
  assert.deepEqual(summary.missedCards, [{ cardId: "a", misses: 3, attempts: 4 }]);
});

test("localStorage stats persist, summarize, recover from corruption, and reset cleanly", () => {
  const storage = makeMemoryStorage();
  const deck = loadBundledDeck();

  // Empty/missing storage returns empty store
  assert.deepEqual(readStatsFromStorage(storage), emptyStatsStore());

  let store = recordCardResult(emptyStatsStore(), "sd-001", "got_it", "2026-12-15T10:00:00Z");
  store = recordCardResult(store, "sd-001", "got_it", "2026-12-15T10:05:00Z");
  store = recordCardResult(store, "sd-002", "missed", "2026-12-15T10:06:00Z");

  assert.equal(writeStatsToStorage(store, storage), true);
  assert.ok(storage.dump()[DRILLS_STATS_STORAGE_KEY], "should store under atlas:drills:stats:v1");

  const reloaded = readStatsFromStorage(storage);
  assert.deepEqual(reloaded, store);

  const summary = summarizeStats(deck, reloaded);
  assert.equal(summary.totalCards, 12);
  assert.equal(summary.seenCards, 2);
  assert.equal(summary.masteredCards, 1);
  assert.equal(summary.totalAnswers, 3);
  assert.equal(summary.totalGotIt, 2);
  assert.equal(summary.totalMissed, 1);
  assert.equal(summary.accuracyPct, 67);

  // Corrupt JSON or bad schema falls back cleanly without throwing
  assert.deepEqual(parseStatsStore("{bad json"), emptyStatsStore());
  assert.deepEqual(parseStatsStore(JSON.stringify({ version: 99, cards: {} })), emptyStatsStore());
  const partial = parseStatsStore(
    JSON.stringify({
      version: 1,
      cards: {
        "pd-001": { seen: 2, gotIt: 2, missed: 0, streak: 2, lastSeenAt: "2026-12-15T10:00:00Z", lastMissedAt: null },
        "pd-bad": { seen: -1, gotIt: "oops", missed: 0, streak: 0 }
      }
    })
  );
  assert.deepEqual(Object.keys(partial.cards), ["pd-001"]);

  // Reset clears storage
  assert.equal(clearStatsFromStorage(storage), true);
  assert.deepEqual(readStatsFromStorage(storage), emptyStatsStore());

  // Throwing storage fails safely
  const throwingStorage: StorageLike = {
    getItem: () => {
      throw new Error("blocked");
    },
    setItem: () => {
      throw new Error("quota");
    },
    removeItem: () => {
      throw new Error("blocked");
    }
  };
  assert.deepEqual(readStatsFromStorage(throwingStorage), emptyStatsStore());
  assert.equal(writeStatsToStorage(store, throwingStorage), false);
  assert.equal(clearStatsFromStorage(throwingStorage), false);
});

test("DrillsApp and DrillsHomeCard SSR cleanly without localStorage or unsafe HTML", () => {
  const deck = loadBundledDeck();
  const appHtml = renderToStaticMarkup(
    React.createElement(ThemeProvider, {
      initial: "dark",
      children: React.createElement(DrillsApp, { cards: deck })
    })
  );
  assert.match(appHtml, />Atlas</);
  assert.match(appHtml, />Drills</);
  assert.match(appHtml, /class="dr-setup collapsed"/);
  assert.match(appHtml, /aria-expanded="false"[^>]*aria-controls="dr-setup-body"/);
  assert.match(appHtml, /10 cards · All · Filters/);
  assert.match(appHtml, /id="dr-setup-body" class="dr-setup-body" hidden=""/);
  assert.match(appHtml, /Python Fundamentals/);
  assert.match(appHtml, /System Design/);
  assert.match(appHtml, /Algorithms/);
  assert.match(appHtml, /Card 1 \/ 10/);
  assert.match(appHtml, /Reveal answer/);

  // Verify HTML-like text in cards is escaped safely, never injected as raw HTML
  const xssCards = parseDeck([
    { id: "x1", category: "Test", front: "<script>alert(1)</script>\nLine 2", back: "<b>bold</b>" }
  ]);
  const xssHtml = renderToStaticMarkup(
    React.createElement(ThemeProvider, {
      initial: "dark",
      children: React.createElement(DrillsApp, { cards: xssCards })
    })
  );
  assert.doesNotMatch(xssHtml, /<script>alert\(1\)<\/script>/);
  assert.match(xssHtml, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);

  const initialStats = recordCardResult(
    recordCardResult(emptyStatsStore(), "sd-001", "got_it", "2026-12-20T10:00:00.000Z"),
    "sd-001",
    "got_it",
    "2026-12-20T10:05:00.000Z"
  );
  const hydratedAppHtml = renderToStaticMarkup(
    React.createElement(ThemeProvider, {
      initial: "dark",
      children: React.createElement(DrillsApp, {
        cards: deck,
        initialState: { data: initialStats, version: "2026-12-20T10:05:00.000Z", persisted: true }
      })
    })
  );
  assert.match(hydratedAppHtml, />Synced</);
  assert.doesNotMatch(hydratedAppHtml, /Device-only stats/);
  assert.match(hydratedAppHtml, /1\/12/);

  const homeHtml = renderToStaticMarkup(
    React.createElement(DrillsHomeCard, {
      cardIds: deck.map(c => c.id),
      categoryCount: getDeckCategories(deck).length,
      initialStats
    })
  );
  assert.match(homeHtml, /href="\/drills"/);
  assert.match(homeHtml, /Sample Deck/);
  assert.match(homeHtml, /12 cards · 3 categories/);
  assert.match(homeHtml, /1\/12 seen · 1 mastered · 100%/);
  assert.match(homeHtml, /Synced across devices/);
  assert.doesNotMatch(homeHtml, /Browser localStorage only/);

  // Empty session creation handles unknown category gracefully
  const emptySession = createDrillSession(deck, emptyStatsStore(), { category: "Nonexistent", size: 10 });
  assert.equal(emptySession.completed, true);
  assert.equal(emptySession.queue.length, 0);
});

test("Drills keyboard shortcut resolver handles Space/Enter reveal and 1/Left/2/Right grading cleanly", () => {
  const unrevealed = { revealed: false, completed: false, hasActiveCard: true };
  const revealed = { revealed: true, completed: false, hasActiveCard: true };

  // Reveal shortcuts
  assert.equal(resolveDrillShortcut({ key: " ", code: "Space" }, unrevealed), "reveal");
  assert.equal(resolveDrillShortcut({ key: "Enter" }, unrevealed), "reveal");
  assert.equal(resolveDrillShortcut({ key: "1" }, unrevealed), null);
  assert.equal(resolveDrillShortcut({ key: "2" }, unrevealed), null);

  // Card button allows Space/Enter, but unrelated toolbar buttons let browser handle Space/Enter
  assert.equal(
    resolveDrillShortcut(
      { key: " ", target: { tagName: "BUTTON", classList: { contains: (c: string) => c === "dr-card" } } },
      unrevealed
    ),
    "reveal"
  );
  assert.equal(
    resolveDrillShortcut(
      { key: "Enter", target: { tagName: "BUTTON", classList: { contains: () => false } } },
      unrevealed
    ),
    null
  );

  // Grading shortcuts when revealed
  assert.equal(resolveDrillShortcut({ key: "1" }, revealed), "missed");
  assert.equal(resolveDrillShortcut({ key: "ArrowLeft" }, revealed), "missed");
  assert.equal(resolveDrillShortcut({ key: "2" }, revealed), "got_it");
  assert.equal(resolveDrillShortcut({ key: "ArrowRight" }, revealed), "got_it");
  assert.equal(resolveDrillShortcut({ key: " " }, revealed), null);

  // Ignores form inputs, contenteditable, modifiers, key repeats, and completed sessions
  for (const tagName of ["INPUT", "TEXTAREA", "SELECT"]) {
    assert.equal(resolveDrillShortcut({ key: " ", target: { tagName } }, unrevealed), null);
    assert.equal(resolveDrillShortcut({ key: "1", target: { tagName } }, revealed), null);
  }
  assert.equal(resolveDrillShortcut({ key: " ", target: { isContentEditable: true } }, unrevealed), null);
  assert.equal(resolveDrillShortcut({ key: " ", repeat: true }, unrevealed), null);
  assert.equal(resolveDrillShortcut({ key: "1", metaKey: true }, revealed), null);
  assert.equal(resolveDrillShortcut({ key: " ", completed: false } as never, { revealed: false, completed: true, hasActiveCard: true }), null);
});

type Row = Record<string, unknown>;
type ReceiptRow = { request_id: string; error: string | null; created_at: string };

class FakeDrillsDatabase implements Database {
  cards = new Map<string, Row>();
  receipts: ReceiptRow[] = [];
  locks: number[] = [];
  log: string[] = [];
  failOn: RegExp | null = null;

  async query(text: string, values: unknown[] = []) {
    this.log.push(text);
    if (this.failOn?.test(text)) throw new Error("db error");

    if (text.startsWith("SELECT pg_advisory_xact_lock")) {
      this.locks.push(Number(values[0]));
      return { rows: [] };
    }
    if (text.startsWith("SELECT json_build_object")) {
      const okReceipts = this.receipts.filter(r => r.error === null);
      const latest = okReceipts.length > 0 ? okReceipts[okReceipts.length - 1]!.created_at : null;
      return {
        rows: [
          structuredClone({
            state: {
              cards: [...this.cards.values()],
              receipt_count: okReceipts.length,
              latest_receipt_at: latest
            }
          })
        ]
      };
    }
    if (text.startsWith("SELECT request_id FROM drills_receipts")) {
      const wanted = values[0] as string[];
      return {
        rows: this.receipts
          .filter(r => r.error === null && wanted.includes(r.request_id))
          .map(r => ({ request_id: r.request_id }))
      };
    }
    if (text.startsWith("DELETE FROM drills_card_stats")) {
      this.cards.clear();
      return { rows: [] };
    }
    if (text.startsWith("INSERT INTO drills_card_stats")) {
      for (const row of JSON.parse(values[0] as string) as Row[]) {
        this.cards.set(String(row.card_id), row);
      }
      return { rows: [] };
    }
    if (text.startsWith("INSERT INTO drills_receipts")) {
      const ids = values[0] as string[];
      const now = new Date().toISOString();
      for (const id of ids) {
        const existing = this.receipts.find(r => r.request_id === id);
        if (existing?.error === null) continue;
        this.receipts = [...this.receipts.filter(r => r !== existing), { request_id: id, error: null, created_at: now }];
      }
      return { rows: [] };
    }
    throw new Error(`Unexpected SQL: ${text}`);
  }

  async transaction<T>(work: (tx: QueryExecutor) => Promise<T>): Promise<T> {
    const savedCards = structuredClone(this.cards);
    const savedReceipts = structuredClone(this.receipts);
    try {
      return await work(this);
    } catch (error) {
      this.cards = savedCards;
      this.receipts = savedReceipts;
      throw error;
    }
  }

  writes(): string[] {
    return this.log.filter(sql => /^(INSERT|DELETE)/.test(sql));
  }
}

test("db-schema defines idempotent drills_card_stats and drills_receipts tables", () => {
  const cardTable = SCHEMA_STATEMENTS.find(s => s.startsWith("CREATE TABLE IF NOT EXISTS drills_card_stats ("));
  const receiptTable = SCHEMA_STATEMENTS.find(s => s.startsWith("CREATE TABLE IF NOT EXISTS drills_receipts ("));
  assert.ok(cardTable, "drills_card_stats DDL missing");
  assert.ok(receiptTable, "drills_receipts DDL missing");
  for (const col of ["card_id", "seen", "got_it", "missed", "streak", "last_seen_at", "last_missed_at", "updated_at"]) {
    assert.match(cardTable, new RegExp(`\\b${col}\\b`));
  }
});

test("Postgres drills store handles record_result idempotency, merge_stats, reset_stats, rollback, and malformed rows", async () => {
  const db = new FakeDrillsDatabase();

  const initial = await readDrillsStateFromPostgres(db);
  assert.deepEqual(initial, { data: emptyStatsStore(), version: null, persisted: false });

  // 1. record_result applies atomically under lock 72_014
  const afterFirst = await applyDrillsOpsPostgres(db, [
    { action: "record_result", request_id: "req-0001", card_id: "pd-001", outcome: "got_it", at: "2026-12-20T10:00:00.000Z" },
    { action: "record_result", request_id: "req-0002", card_id: "pd-001", outcome: "got_it", at: "2026-12-20T10:05:00.000Z" },
    // Duplicate request_id inside same batch must not double-count
    { action: "record_result", request_id: "req-0002", card_id: "pd-001", outcome: "got_it", at: "2026-12-20T10:05:00.000Z" }
  ]);
  assert.equal(db.locks[0], DRILLS_WRITE_LOCK);
  assert.equal(afterFirst.persisted, true);
  assert.deepEqual(afterFirst.data.cards["pd-001"], {
    seen: 2,
    gotIt: 2,
    missed: 0,
    streak: 2,
    lastSeenAt: "2026-12-20T10:05:00.000Z",
    lastMissedAt: null
  });

  // 2. Retrying an already-applied request_id performs zero writes and does not double-count
  db.log = [];
  const retried = await applyDrillsOpsPostgres(db, [
    { action: "record_result", request_id: "req-0001", card_id: "pd-001", outcome: "got_it", at: "2026-12-20T10:00:00.000Z" }
  ]);
  assert.deepEqual(db.writes(), []);
  assert.equal(retried.data.cards["pd-001"]?.seen, 2);

  // 3. merge_stats merges cross-device stats non-destructively and is idempotent on retry
  const merged = await applyDrillsOpsPostgres(db, [
    {
      action: "merge_stats",
      request_id: "req-merge-1",
      cards: {
        // Newer activity on phone with a miss resets streak to 0 while keeping max gotIt=2, missed=1 -> seen>=3
        "pd-001": {
          seen: 2,
          gotIt: 1,
          missed: 1,
          streak: 0,
          lastSeenAt: "2026-12-20T12:00:00.000Z",
          lastMissedAt: "2026-12-20T12:00:00.000Z"
        },
        // Card only present on phone gets inserted
        "pd-002": {
          seen: 3,
          gotIt: 3,
          missed: 0,
          streak: 3,
          lastSeenAt: "2026-12-20T11:00:00.000Z",
          lastMissedAt: null
        }
      }
    }
  ]);
  assert.deepEqual(merged.data.cards["pd-001"], {
    seen: 3,
    gotIt: 2,
    missed: 1,
    streak: 0,
    lastSeenAt: "2026-12-20T12:00:00.000Z",
    lastMissedAt: "2026-12-20T12:00:00.000Z"
  });
  assert.equal(merged.data.cards["pd-002"]?.streak, 3);

  // Retrying merge_stats does zero writes
  db.log = [];
  await applyDrillsOpsPostgres(db, [
    {
      action: "merge_stats",
      request_id: "req-merge-1",
      cards: {
        "pd-002": { seen: 99, gotIt: 99, missed: 0, streak: 99, lastSeenAt: "2026-12-21T00:00:00.000Z", lastMissedAt: null }
      }
    }
  ]);
  assert.deepEqual(db.writes(), []);
  assert.equal((await readDrillsStateFromPostgres(db)).data.cards["pd-002"]?.seen, 3);

  // 4. Failed write rolls back cleanly
  db.failOn = /^INSERT INTO drills_receipts/;
  await assert.rejects(
    applyDrillsOpsPostgres(db, [
      { action: "record_result", request_id: "req-fail", card_id: "pd-003", outcome: "missed", at: "2026-12-20T13:00:00.000Z" }
    ]),
    /db error/
  );
  db.failOn = null;
  assert.equal(db.cards.has("pd-003"), false);

  // 5. reset_stats clears drills_card_stats cleanly (and keeps persisted=true via receipts)
  const afterReset = await applyDrillsOpsPostgres(db, [{ action: "reset_stats", request_id: "req-reset-1" }]);
  assert.deepEqual(afterReset.data, emptyStatsStore());
  assert.equal(afterReset.persisted, true);
  assert.equal(db.cards.size, 0);

  // 6. Resilient read-time parsing clamps/sanitizes malformed Postgres rows instead of crashing
  db.cards.set("pd-malformed", {
    card_id: "pd-malformed",
    seen: 1,
    got_it: 4,
    missed: -3,
    streak: 10,
    last_seen_at: "not-a-date",
    last_missed_at: "2026-12-20T14:00:00Z",
    updated_at: "2026-12-20T14:00:00Z"
  });
  db.cards.set("bad-empty", { card_id: "   ", seen: 5, got_it: 5, missed: 0, streak: 5 });
  const sanitized = await readDrillsStateFromPostgres(db);
  assert.deepEqual(Object.keys(sanitized.data.cards), ["pd-malformed"]);
  assert.deepEqual(sanitized.data.cards["pd-malformed"], {
    seen: 4,
    gotIt: 4,
    missed: 0,
    streak: 4,
    lastSeenAt: null,
    lastMissedAt: "2026-12-20T14:00:00.000Z"
  });
  assert.equal(parseDrillsCardRow({ card_id: "" }), null);
});

test("client localStorage merge, migration detection, and offline queue helpers work cleanly", () => {
  // mergeCardStats takes more recent lastSeenAt + its corresponding streak, and max counts/lastMissedAt
  const mergedNewerWin = mergeCardStats(
    { seen: 3, gotIt: 2, missed: 1, streak: 0, lastSeenAt: "2026-12-20T09:00:00.000Z", lastMissedAt: "2026-12-20T09:00:00.000Z" },
    { seen: 4, gotIt: 3, missed: 1, streak: 2, lastSeenAt: "2026-12-20T11:00:00.000Z", lastMissedAt: "2026-12-19T09:00:00.000Z" }
  );
  assert.deepEqual(mergedNewerWin, {
    seen: 4,
    gotIt: 3,
    missed: 1,
    streak: 2,
    lastSeenAt: "2026-12-20T11:00:00.000Z",
    lastMissedAt: "2026-12-20T09:00:00.000Z"
  });

  // findUnsyncedLocalCards picks only cards with progress missing from server
  const server = {
    version: 1 as const,
    cards: {
      "pd-001": { seen: 3, gotIt: 3, missed: 0, streak: 3, lastSeenAt: "2026-12-20T12:00:00.000Z", lastMissedAt: null },
      "pd-002": { seen: 1, gotIt: 1, missed: 0, streak: 1, lastSeenAt: "2026-12-20T10:00:00.000Z", lastMissedAt: null }
    }
  };
  const local = {
    version: 1 as const,
    cards: {
      "pd-001": { seen: 2, gotIt: 2, missed: 0, streak: 2, lastSeenAt: "2026-12-20T11:00:00.000Z", lastMissedAt: null },
      "pd-002": { seen: 2, gotIt: 2, missed: 0, streak: 2, lastSeenAt: "2026-12-20T12:00:00.000Z", lastMissedAt: null },
      "pd-003": { seen: 1, gotIt: 0, missed: 1, streak: 0, lastSeenAt: "2026-12-20T08:00:00.000Z", lastMissedAt: "2026-12-20T08:00:00.000Z" }
    }
  };
  const unsynced = findUnsyncedLocalCards(local, server);
  assert.deepEqual(Object.keys(unsynced).sort(), ["pd-002", "pd-003"]);

  const mergedStore = mergeStatsStores(server, { version: 1, cards: unsynced });
  assert.equal(mergedStore.cards["pd-001"]?.seen, 3);
  assert.equal(mergedStore.cards["pd-002"]?.seen, 2);
  assert.equal(mergedStore.cards["pd-003"]?.missed, 1);

  // Offline queue + migration flag round-trip and corrupt-entry resilience
  const storage = makeMemoryStorage();
  assert.equal(isDrillsMigrated(storage), false);
  assert.equal(markDrillsMigrated(storage), true);
  assert.equal(isDrillsMigrated(storage), true);
  assert.equal(storage.dump()[DRILLS_MIGRATED_KEY], "1");

  const ops: DrillOp[] = [
    { action: "record_result", request_id: "req-q1", card_id: "pd-001", outcome: "got_it", at: "2026-12-20T12:00:00.000Z" },
    { action: "record_result", request_id: "req-q2", card_id: "pd-002", outcome: "missed", at: "2026-12-20T12:01:00.000Z" }
  ];
  assert.equal(writePendingDrillOps(ops, storage), true);
  assert.deepEqual(readPendingDrillOps(storage), ops);

  // Optimistic applyDrillOps produces immediate merged stats
  const optimistic = applyDrillOps(emptyStatsStore(), [
    ...ops,
    { action: "reset_stats", request_id: "req-q3" },
    { action: "record_result", request_id: "req-q4", card_id: "pd-009", outcome: "got_it", at: "2026-12-20T12:02:00.000Z" }
  ]);
  assert.deepEqual(Object.keys(optimistic.cards), ["pd-009"]);
  assert.equal(optimistic.cards["pd-009"]?.gotIt, 1);

  // Corrupted entries in queue are skipped safely without breaking valid entries
  storage.setItem(DRILLS_PENDING_OPS_KEY, JSON.stringify([ops[0], { action: "bogus" }]));
  assert.deepEqual(readPendingDrillOps(storage), [ops[0]]);
  assert.equal(writePendingDrillOps([], storage), true);
  assert.equal(storage.dump()[DRILLS_PENDING_OPS_KEY], undefined);

  // Batch validation rejects > MAX_OPS
  const tooMany = Array.from({ length: MAX_OPS + 1 }, (_, i) => ({
    action: "reset_stats",
    request_id: `req-${String(i).padStart(4, "0")}`
  }));
  assert.throws(() => validateDrillBatch({ ops: tooMany }), /1 to 50/);
});

const originalEnv = { ...process.env };
afterEach(() => {
  process.env = { ...originalEnv };
});

test("/drills/data and /drills/save enforce auth, same-origin, validation, and local persistence", async () => {
  const require = createRequire(__filename);
  const serverOnlyId = require.resolve("server-only");
  require.cache[serverOnlyId] = { id: serverOnlyId, filename: serverOnlyId, loaded: true, exports: {} } as never;

  const dataRoute = await import("../app/drills/data/route");
  const saveRoute = await import("../app/drills/save/route");

  // 1. Azure mode rejects unauthenticated callers with 403
  process.env.ATLAS_MODE = "azure";
  process.env.ATLAS_TENANT_ID = "11111111-1111-4111-8111-111111111111";
  process.env.ATLAS_OWNER_OBJECT_ID = "22222222-2222-4222-8222-222222222222";
  process.env.ATLAS_AUTH_PROXY = "container-apps-easy-auth";
  delete process.env.DATABASE_URL;

  const unauthGet = await dataRoute.GET(new Request("https://atlas.example/drills/data"));
  assert.equal(unauthGet.status, 403);

  const unauthPost = await saveRoute.POST(
    new Request("https://atlas.example/drills/save", {
      method: "POST",
      headers: { host: "atlas.example", origin: "https://atlas.example" },
      body: JSON.stringify({ ops: [{ action: "reset_stats", request_id: "req-unauth" }] })
    })
  );
  assert.equal(unauthPost.status, 403);

  // 2. Local mode enforces same-origin and strict schema validation
  const dir = await mkdtemp(path.join(tmpdir(), "atlas-drills-"));
  process.env.ATLAS_MODE = "local";
  process.env.ATLAS_PUBLICATION_DIR = dir;
  try {
    const crossOrigin = await saveRoute.POST(
      new Request("http://localhost/drills/save", {
        method: "POST",
        headers: { host: "localhost", origin: "https://evil.example" },
        body: JSON.stringify({ ops: [{ action: "reset_stats", request_id: "req-cors" }] })
      })
    );
    assert.equal(crossOrigin.status, 403);

    const badOutcome = await saveRoute.POST(
      new Request("http://localhost/drills/save", {
        method: "POST",
        headers: { host: "localhost", origin: "http://localhost" },
        body: JSON.stringify({
          ops: [{ action: "record_result", request_id: "req-bad1", card_id: "pd-001", outcome: "maybe", at: "2026-12-20T10:00:00Z" }]
        })
      })
    );
    assert.equal(badOutcome.status, 400);

    const badCardId = await saveRoute.POST(
      new Request("http://localhost/drills/save", {
        method: "POST",
        headers: { host: "localhost", origin: "http://localhost" },
        body: JSON.stringify({
          ops: [{ action: "record_result", request_id: "req-bad2", card_id: "bad card id!", outcome: "got_it", at: "2026-12-20T10:00:00Z" }]
        })
      })
    );
    assert.equal(badCardId.status, 400);

    // 3. Valid POST persists to drills.json and returns Cache-Control: no-store, private + updated store
    const saveRes = await saveRoute.POST(
      new Request("http://localhost/drills/save", {
        method: "POST",
        headers: { host: "localhost", origin: "http://localhost" },
        body: JSON.stringify({
          ops: [
            { action: "record_result", request_id: "req-save-1", card_id: "pd-001", outcome: "got_it", at: "2026-12-20T10:00:00.000Z" },
            { action: "record_result", request_id: "req-save-2", card_id: "pd-002", outcome: "missed", at: "2026-12-20T10:01:00.000Z" }
          ]
        })
      })
    );
    assert.equal(saveRes.status, 200);
    assert.equal(saveRes.headers.get("cache-control"), "no-store, private");
    const saveBody = await saveRes.json();
    assert.equal(saveBody.status, "saved");
    assert.equal(saveBody.persisted, true);
    assert.equal(typeof saveBody.version, "string");
    assert.equal(saveBody.data.cards["pd-001"].gotIt, 1);
    assert.equal(saveBody.data.cards["pd-002"].missed, 1);

    // Duplicate request_id does not double-count locally
    const retryRes = await saveRoute.POST(
      new Request("http://localhost/drills/save", {
        method: "POST",
        headers: { host: "localhost", origin: "http://localhost" },
        body: JSON.stringify({
          ops: [{ action: "record_result", request_id: "req-save-1", card_id: "pd-001", outcome: "got_it", at: "2026-12-20T10:00:00.000Z" }]
        })
      })
    );
    assert.equal(retryRes.status, 200);
    assert.equal((await retryRes.json()).data.cards["pd-001"].gotIt, 1);

    // GET /drills/data returns the persisted stats with no-store, private
    const getRes = await dataRoute.GET(
      new Request("http://localhost/drills/data", { headers: { host: "localhost" } })
    );
    assert.equal(getRes.status, 200);
    assert.equal(getRes.headers.get("cache-control"), "no-store, private");
    const getBody = await getRes.json();
    assert.equal(getBody.persisted, true);
    assert.equal(getBody.data.cards["pd-001"].gotIt, 1);
    assert.equal(getBody.data.cards["pd-002"].missed, 1);

    const onDisk = JSON.parse(await readFile(path.join(dir, "drills.json"), "utf8"));
    assert.deepEqual(onDisk.receipts, ["req-save-1", "req-save-2"]);

    // reset_stats clears persisted stats
    const resetRes = await saveRoute.POST(
      new Request("http://localhost/drills/save", {
        method: "POST",
        headers: { host: "localhost", origin: "http://localhost" },
        body: JSON.stringify({ ops: [{ action: "reset_stats", request_id: "req-reset-local" }] })
      })
    );
    assert.equal(resetRes.status, 200);
    assert.deepEqual((await resetRes.json()).data, emptyStatsStore());
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
