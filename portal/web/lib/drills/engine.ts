import { getDeckCategories, type DrillCard } from "./deck";
import { summarizeStats, type DrillCardStats, type DrillStatsStore } from "./stats";

export type DrillSessionSize = 10 | 20 | "all";
export type DrillAnswerOutcome = "got_it" | "missed";

export const REQUEUE_OFFSET = 3;

export type DrillSessionCardRecord = {
  cardId: string;
  attempts: number;
  misses: number;
  firstTryGotIt: boolean | null;
  cleared: boolean;
};

export type DrillSessionState = {
  category: string;
  size: DrillSessionSize;
  initialCardIds: string[];
  queue: string[];
  records: Record<string, DrillSessionCardRecord>;
  totalAnswers: number;
  completed: boolean;
};

export type DrillSessionSummary = {
  totalUnique: number;
  clearedCount: number;
  firstTryGotItCount: number;
  firstTryAccuracyPct: number;
  totalAnswers: number;
  missedCards: Array<{ cardId: string; misses: number; attempts: number }>;
};

function parseTimestampMs(iso: string | null | undefined): number {
  if (!iso) return 0;
  const parsed = Date.parse(iso);
  return Number.isFinite(parsed) ? parsed : 0;
}

/**
 * Priority tier for weakest-first ordering:
 *   0 — Weak / needs review (seen > 0 and either streak === 0 or hit rate < 80%)
 *   1 — Unseen (seen === 0)
 *   2 — Strong / mastered (seen > 0, streak > 0, hit rate >= 80%)
 */
function cardStrengthTier(stats: DrillCardStats | undefined): 0 | 1 | 2 {
  if (!stats || stats.seen === 0) return 1;
  const hitRate = stats.gotIt / stats.seen;
  if (stats.streak === 0 || hitRate < 0.8) return 0;
  return 2;
}

export function filterCardsByCategory(cards: readonly DrillCard[], category: string): DrillCard[] {
  if (!category || category === "all") return [...cards];
  return cards.filter(card => card.category === category);
}

/** Categories that still have unmastered cards: least mastered first, then least accurate, then unseen. */
export function weakestCategories(cards: readonly DrillCard[], store: DrillStatsStore, limit: number) {
  return getDeckCategories(cards)
    .map(({ name }) => ({ name, stats: summarizeStats(filterCardsByCategory(cards, name), store) }))
    .filter(({ stats }) => stats.masteredCards < stats.totalCards)
    .sort((a, b) => a.stats.masteredCards / a.stats.totalCards - b.stats.masteredCards / b.stats.totalCards ||
      (a.stats.accuracyPct ?? 101) - (b.stats.accuracyPct ?? 101))
    .slice(0, limit);
}

export function rankCardsWeakestFirst(cards: readonly DrillCard[], store: DrillStatsStore): DrillCard[] {
  const indexed = cards.map((card, index) => ({
    card,
    index,
    stats: store.cards[card.id]
  }));

  indexed.sort((a, b) => {
    const tierA = cardStrengthTier(a.stats);
    const tierB = cardStrengthTier(b.stats);
    if (tierA !== tierB) return tierA - tierB;

    if (tierA === 1) {
      return a.index - b.index;
    }

    const statsA = a.stats!;
    const statsB = b.stats!;
    const hitRateA = statsA.gotIt / statsA.seen;
    const hitRateB = statsB.gotIt / statsB.seen;

    if (tierA === 0) {
      const brokenA = statsA.streak === 0 ? 0 : 1;
      const brokenB = statsB.streak === 0 ? 0 : 1;
      if (brokenA !== brokenB) return brokenA - brokenB;

      if (hitRateA !== hitRateB) return hitRateA - hitRateB;
      if (statsA.streak !== statsB.streak) return statsA.streak - statsB.streak;
      if (statsA.missed !== statsB.missed) return statsB.missed - statsA.missed;

      const missedAtA = parseTimestampMs(statsA.lastMissedAt);
      const missedAtB = parseTimestampMs(statsB.lastMissedAt);
      if (missedAtA !== missedAtB) return missedAtB - missedAtA;

      const seenAtA = parseTimestampMs(statsA.lastSeenAt);
      const seenAtB = parseTimestampMs(statsB.lastSeenAt);
      if (seenAtA !== seenAtB) return seenAtA - seenAtB;

      return a.index - b.index;
    }

    if (statsA.streak !== statsB.streak) return statsA.streak - statsB.streak;
    if (hitRateA !== hitRateB) return hitRateA - hitRateB;
    if (statsA.missed !== statsB.missed) return statsB.missed - statsA.missed;

    const seenAtA = parseTimestampMs(statsA.lastSeenAt);
    const seenAtB = parseTimestampMs(statsB.lastSeenAt);
    if (seenAtA !== seenAtB) return seenAtA - seenAtB;

    return a.index - b.index;
  });

  return indexed.map(item => item.card);
}

export function selectSessionCards(
  cards: readonly DrillCard[],
  store: DrillStatsStore,
  options: { category: string; size: DrillSessionSize }
): DrillCard[] {
  const filtered = filterCardsByCategory(cards, options.category);
  const ranked = rankCardsWeakestFirst(filtered, store);
  if (options.size === "all") return ranked;
  return ranked.slice(0, Math.min(options.size, ranked.length));
}

export function createSessionFromCards(
  selectedCards: readonly DrillCard[],
  options: { category: string; size: DrillSessionSize }
): DrillSessionState {
  const initialCardIds = selectedCards.map(card => card.id);
  const records: Record<string, DrillSessionCardRecord> = {};
  for (const id of initialCardIds) {
    records[id] = {
      cardId: id,
      attempts: 0,
      misses: 0,
      firstTryGotIt: null,
      cleared: false
    };
  }
  return {
    category: options.category,
    size: options.size,
    initialCardIds,
    queue: [...initialCardIds],
    records,
    totalAnswers: 0,
    completed: initialCardIds.length === 0
  };
}

export function createDrillSession(
  cards: readonly DrillCard[],
  store: DrillStatsStore,
  options: { category: string; size: DrillSessionSize }
): DrillSessionState {
  const selected = selectSessionCards(cards, store, options);
  return createSessionFromCards(selected, options);
}

export function answerCurrentCard(
  session: DrillSessionState,
  outcome: DrillAnswerOutcome,
  requeueOffset: number = REQUEUE_OFFSET
): DrillSessionState {
  if (session.completed || session.queue.length === 0) {
    return session;
  }

  const [currentId, ...rest] = session.queue;
  const prevRecord = session.records[currentId] ?? {
    cardId: currentId,
    attempts: 0,
    misses: 0,
    firstTryGotIt: null,
    cleared: false
  };

  const isFirstAttempt = prevRecord.firstTryGotIt === null;

  if (outcome === "got_it") {
    const nextRecord: DrillSessionCardRecord = {
      ...prevRecord,
      attempts: prevRecord.attempts + 1,
      firstTryGotIt: isFirstAttempt ? true : prevRecord.firstTryGotIt,
      cleared: true
    };
    const nextQueue = rest;
    return {
      ...session,
      queue: nextQueue,
      records: {
        ...session.records,
        [currentId]: nextRecord
      },
      totalAnswers: session.totalAnswers + 1,
      completed: nextQueue.length === 0
    };
  }

  const safeOffset = Math.max(1, requeueOffset);
  const insertIndex = Math.min(safeOffset, rest.length);
  const nextQueue = [...rest.slice(0, insertIndex), currentId, ...rest.slice(insertIndex)];

  const nextRecord: DrillSessionCardRecord = {
    ...prevRecord,
    attempts: prevRecord.attempts + 1,
    misses: prevRecord.misses + 1,
    firstTryGotIt: isFirstAttempt ? false : prevRecord.firstTryGotIt,
    cleared: false
  };

  return {
    ...session,
    queue: nextQueue,
    records: {
      ...session.records,
      [currentId]: nextRecord
    },
    totalAnswers: session.totalAnswers + 1,
    completed: false
  };
}

export function getSessionProgress(session: DrillSessionState): {
  clearedCount: number;
  totalUnique: number;
  currentCardNumber: number;
  remainingInQueue: number;
  pct: number;
  isRetryCard: boolean;
  currentCardMisses: number;
} {
  const totalUnique = session.initialCardIds.length;
  let clearedCount = 0;
  for (const id of session.initialCardIds) {
    if (session.records[id]?.cleared) clearedCount += 1;
  }
  const activeId = session.queue[0];
  const activeRecord = activeId ? session.records[activeId] : undefined;
  const currentCardMisses = activeRecord?.misses ?? 0;

  return {
    clearedCount,
    totalUnique,
    currentCardNumber: totalUnique === 0 ? 0 : Math.min(clearedCount + 1, totalUnique),
    remainingInQueue: session.queue.length,
    pct: totalUnique === 0 ? 100 : Math.round((clearedCount / totalUnique) * 100),
    isRetryCard: currentCardMisses > 0,
    currentCardMisses
  };
}

export function summarizeSession(session: DrillSessionState): DrillSessionSummary {
  const totalUnique = session.initialCardIds.length;
  let clearedCount = 0;
  let firstTryGotItCount = 0;
  const missedCards: Array<{ cardId: string; misses: number; attempts: number }> = [];

  for (const id of session.initialCardIds) {
    const rec = session.records[id];
    if (!rec) continue;
    if (rec.cleared) clearedCount += 1;
    if (rec.firstTryGotIt === true) firstTryGotItCount += 1;
    if (rec.misses > 0) {
      missedCards.push({ cardId: id, misses: rec.misses, attempts: rec.attempts });
    }
  }

  missedCards.sort((a, b) => b.misses - a.misses || b.attempts - a.attempts);

  return {
    totalUnique,
    clearedCount,
    firstTryGotItCount,
    firstTryAccuracyPct: totalUnique > 0 ? Math.round((firstTryGotItCount / totalUnique) * 100) : 0,
    totalAnswers: session.totalAnswers,
    missedCards
  };
}
