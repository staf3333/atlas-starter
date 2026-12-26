import type { DrillCard } from "./deck";

export const DRILLS_STATS_STORAGE_KEY = "atlas:drills:stats:v1";

export type DrillCardStats = {
  seen: number;
  gotIt: number;
  missed: number;
  streak: number;
  lastSeenAt: string | null;
  lastMissedAt: string | null;
};

export type DrillStatsStore = {
  version: 1;
  cards: Record<string, DrillCardStats>;
};

export type DrillStatsSummary = {
  totalCards: number;
  seenCards: number;
  masteredCards: number;
  totalAnswers: number;
  totalGotIt: number;
  totalMissed: number;
  accuracyPct: number | null;
};

export type StorageLike = Pick<Storage, "getItem" | "setItem" | "removeItem">;

export const MASTERED_STREAK_THRESHOLD = 2;

export function emptyStatsStore(): DrillStatsStore {
  return { version: 1, cards: {} };
}

export function emptyCardStats(): DrillCardStats {
  return {
    seen: 0,
    gotIt: 0,
    missed: 0,
    streak: 0,
    lastSeenAt: null,
    lastMissedAt: null
  };
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function nonNegativeInt(value: unknown): number | null {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0 || !Number.isInteger(value)) {
    return null;
  }
  return value;
}

function nullableIsoString(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  return Number.isFinite(Date.parse(trimmed)) ? trimmed : null;
}

export function parseCardStats(raw: unknown): DrillCardStats | null {
  if (!isPlainObject(raw)) return null;
  const gotIt = nonNegativeInt(raw.gotIt);
  const missed = nonNegativeInt(raw.missed);
  const seen = nonNegativeInt(raw.seen);
  const streak = nonNegativeInt(raw.streak);
  if (gotIt === null || missed === null || seen === null || streak === null) {
    return null;
  }
  const normalizedSeen = Math.max(seen, gotIt + missed);
  const normalizedStreak = Math.min(streak, gotIt);
  return {
    seen: normalizedSeen,
    gotIt,
    missed,
    streak: normalizedStreak,
    lastSeenAt: nullableIsoString(raw.lastSeenAt),
    lastMissedAt: nullableIsoString(raw.lastMissedAt)
  };
}

function parseTimestampMs(value: string | null): number {
  if (!value) return -Infinity;
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? ms : -Infinity;
}

function laterTimestamp(a: string | null, b: string | null): string | null {
  const aMs = parseTimestampMs(a);
  const bMs = parseTimestampMs(b);
  if (aMs === -Infinity && bMs === -Infinity) return null;
  if (bMs > aMs) return b;
  return a ?? b;
}

/**
 * Merges two card stat records non-destructively across devices:
 * keeps max seen/gotIt/missed (preserving seen >= gotIt + missed),
 * takes the more recent lastSeenAt and its corresponding streak,
 * and keeps the more recent lastMissedAt.
 */
export function mergeCardStats(existing: DrillCardStats, incoming: DrillCardStats): DrillCardStats {
  const gotIt = Math.max(existing.gotIt, incoming.gotIt);
  const missed = Math.max(existing.missed, incoming.missed);
  const seen = Math.max(existing.seen, incoming.seen, gotIt + missed);

  const existingSeenMs = parseTimestampMs(existing.lastSeenAt);
  const incomingSeenMs = parseTimestampMs(incoming.lastSeenAt);
  let lastSeenAt: string | null;
  let streak: number;
  if (incomingSeenMs > existingSeenMs) {
    lastSeenAt = incoming.lastSeenAt;
    streak = incoming.streak;
  } else if (existingSeenMs > incomingSeenMs) {
    lastSeenAt = existing.lastSeenAt;
    streak = existing.streak;
  } else {
    lastSeenAt = existing.lastSeenAt ?? incoming.lastSeenAt;
    streak = Math.max(existing.streak, incoming.streak);
  }

  return {
    seen,
    gotIt,
    missed,
    streak: Math.min(streak, gotIt),
    lastSeenAt,
    lastMissedAt: laterTimestamp(existing.lastMissedAt, incoming.lastMissedAt)
  };
}

export function mergeStatsStores(base: DrillStatsStore, incoming: DrillStatsStore): DrillStatsStore {
  const merged: Record<string, DrillCardStats> = { ...base.cards };
  for (const [cardId, rawStats] of Object.entries(incoming.cards)) {
    const id = cardId.trim();
    if (!id) continue;
    if (rawStats.seen === 0 && rawStats.gotIt === 0 && rawStats.missed === 0) continue;
    const prev = merged[id];
    merged[id] = prev ? mergeCardStats(prev, rawStats) : {
      seen: Math.max(rawStats.seen, rawStats.gotIt + rawStats.missed),
      gotIt: rawStats.gotIt,
      missed: rawStats.missed,
      streak: Math.min(rawStats.streak, rawStats.gotIt),
      lastSeenAt: rawStats.lastSeenAt,
      lastMissedAt: rawStats.lastMissedAt
    };
  }
  return { version: 1, cards: merged };
}

export function parseStatsStore(raw: string | null): DrillStatsStore {
  if (!raw) return emptyStatsStore();
  let decoded: unknown;
  try {
    decoded = JSON.parse(raw);
  } catch {
    return emptyStatsStore();
  }
  if (!isPlainObject(decoded) || decoded.version !== 1 || !isPlainObject(decoded.cards)) {
    return emptyStatsStore();
  }
  const cards: Record<string, DrillCardStats> = {};
  for (const [id, entry] of Object.entries(decoded.cards)) {
    if (!id.trim()) continue;
    const parsed = parseCardStats(entry);
    if (parsed) cards[id] = parsed;
  }
  return { version: 1, cards };
}

function browserStorage(): StorageLike | null {
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

export function readStatsFromStorage(storage: StorageLike | null = browserStorage()): DrillStatsStore {
  if (!storage) return emptyStatsStore();
  try {
    return parseStatsStore(storage.getItem(DRILLS_STATS_STORAGE_KEY));
  } catch {
    return emptyStatsStore();
  }
}

export function writeStatsToStorage(
  store: DrillStatsStore,
  storage: StorageLike | null = browserStorage()
): boolean {
  if (!storage) return false;
  try {
    storage.setItem(DRILLS_STATS_STORAGE_KEY, JSON.stringify(store));
    return true;
  } catch {
    return false;
  }
}

export function clearStatsFromStorage(storage: StorageLike | null = browserStorage()): boolean {
  if (!storage) return false;
  try {
    storage.removeItem(DRILLS_STATS_STORAGE_KEY);
    return true;
  } catch {
    return false;
  }
}

export function recordCardResult(
  store: DrillStatsStore,
  cardId: string,
  outcome: "got_it" | "missed",
  nowIso: string = new Date().toISOString()
): DrillStatsStore {
  const prev = store.cards[cardId] ?? emptyCardStats();
  const next: DrillCardStats =
    outcome === "got_it"
      ? {
          seen: prev.seen + 1,
          gotIt: prev.gotIt + 1,
          missed: prev.missed,
          streak: prev.streak + 1,
          lastSeenAt: nowIso,
          lastMissedAt: prev.lastMissedAt
        }
      : {
          seen: prev.seen + 1,
          gotIt: prev.gotIt,
          missed: prev.missed + 1,
          streak: 0,
          lastSeenAt: nowIso,
          lastMissedAt: nowIso
        };

  return {
    version: 1,
    cards: {
      ...store.cards,
      [cardId]: next
    }
  };
}

export function isCardMastered(stats: DrillCardStats | undefined): boolean {
  return Boolean(stats && stats.streak >= MASTERED_STREAK_THRESHOLD);
}

export function summarizeStats(cards: readonly DrillCard[], store: DrillStatsStore): DrillStatsSummary {
  let seenCards = 0;
  let masteredCards = 0;
  let totalAnswers = 0;
  let totalGotIt = 0;
  let totalMissed = 0;

  for (const card of cards) {
    const s = store.cards[card.id];
    if (!s || s.seen === 0) continue;
    seenCards += 1;
    if (isCardMastered(s)) masteredCards += 1;
    totalAnswers += s.seen;
    totalGotIt += s.gotIt;
    totalMissed += s.missed;
  }

  return {
    totalCards: cards.length,
    seenCards,
    masteredCards,
    totalAnswers,
    totalGotIt,
    totalMissed,
    accuracyPct: totalAnswers > 0 ? Math.round((totalGotIt / totalAnswers) * 100) : null
  };
}
