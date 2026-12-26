import {
  emptyStatsStore,
  mergeStatsStores,
  parseCardStats,
  recordCardResult,
  type DrillCardStats,
  type DrillStatsStore,
  type StorageLike
} from "./stats";

export const MAX_OPS = 50;
export const MAX_PAYLOAD_BYTES = 256 * 1024;
export const MAX_MERGE_CARDS = 500;
export const MAX_STAT_COUNT = 1_000_000;
export const MAX_LOCAL_RECEIPTS = 500;

export const DRILLS_PENDING_OPS_KEY = "atlas:drills:pendingOps:v1";
export const DRILLS_MIGRATED_KEY = "atlas:drills:migrated:v1";

const REQUEST_ID_RE = /^[A-Za-z0-9._-]{4,80}$/;
const CARD_ID_RE = /^[A-Za-z0-9._-]{1,80}$/;
const ISO_TZ_RE = /(Z|[+-]\d{2}:\d{2})$/;
const CONTROL_RE = /[\x00-\x1f\x7f]/;

export type DrillRecordResultOp = {
  action: "record_result";
  request_id: string;
  card_id: string;
  outcome: "got_it" | "missed";
  at: string;
};

export type DrillMergeStatsOp = {
  action: "merge_stats";
  request_id: string;
  cards: Record<string, DrillCardStats>;
};

export type DrillResetStatsOp = {
  action: "reset_stats";
  request_id: string;
};

export type DrillOp = DrillRecordResultOp | DrillMergeStatsOp | DrillResetStatsOp;

export type DrillStateResponse = {
  data: DrillStatsStore;
  version: string | null;
  persisted: boolean;
};

function fail(message: string): never {
  throw new Error(message);
}

function asRecord(value: unknown, label: string): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    fail(`Invalid ${label}`);
  }
  return value as Record<string, unknown>;
}

function validateRequestId(value: unknown): string {
  if (typeof value !== "string" || !REQUEST_ID_RE.test(value)) {
    fail("Invalid request_id");
  }
  return value;
}

function validateCardId(value: unknown): string {
  if (typeof value !== "string" || !CARD_ID_RE.test(value)) {
    fail("Invalid card_id");
  }
  return value;
}

function validateTimestamp(value: unknown, field: string): string {
  if (typeof value !== "string" || value.length > 40 || CONTROL_RE.test(value) || !ISO_TZ_RE.test(value)) {
    fail(`Invalid ${field}`);
  }
  const ms = Date.parse(value);
  if (!Number.isFinite(ms)) {
    fail(`Invalid ${field}`);
  }
  return new Date(ms).toISOString();
}

function validateNullableTimestamp(value: unknown, field: string): string | null {
  if (value === null || value === undefined) return null;
  return validateTimestamp(value, field);
}

function validateCount(value: unknown, field: string): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0 || value > MAX_STAT_COUNT) {
    fail(`Invalid ${field}`);
  }
  return value;
}

function validateCardStatsEntry(value: unknown): DrillCardStats {
  const raw = asRecord(value, "card stats");
  const seen = validateCount(raw.seen, "seen");
  const gotIt = validateCount(raw.gotIt, "gotIt");
  const missed = validateCount(raw.missed, "missed");
  const streak = validateCount(raw.streak, "streak");
  const lastSeenAt = validateNullableTimestamp(raw.lastSeenAt, "lastSeenAt");
  const lastMissedAt = validateNullableTimestamp(raw.lastMissedAt, "lastMissedAt");
  return {
    seen: Math.max(seen, gotIt + missed),
    gotIt,
    missed,
    streak: Math.min(streak, gotIt),
    lastSeenAt,
    lastMissedAt
  };
}

export function validateDrillOp(value: unknown): DrillOp {
  const raw = asRecord(value, "drills operation");
  const request_id = validateRequestId(raw.request_id);
  const action = raw.action;

  if (action === "record_result") {
    const card_id = validateCardId(raw.card_id);
    if (raw.outcome !== "got_it" && raw.outcome !== "missed") {
      fail("Invalid outcome");
    }
    const at = validateTimestamp(raw.at, "at");
    return { action, request_id, card_id, outcome: raw.outcome, at };
  }

  if (action === "merge_stats") {
    const cardsRaw = asRecord(raw.cards, "cards");
    const entries = Object.entries(cardsRaw);
    if (entries.length > MAX_MERGE_CARDS) {
      fail(`merge_stats cannot exceed ${MAX_MERGE_CARDS} cards`);
    }
    const cards: Record<string, DrillCardStats> = {};
    for (const [cardId, entry] of entries) {
      const validId = validateCardId(cardId);
      cards[validId] = validateCardStatsEntry(entry);
    }
    return { action, request_id, cards };
  }

  if (action === "reset_stats") {
    return { action, request_id };
  }

  fail("Unknown drills action");
}

export function validateDrillBatch(value: unknown): DrillOp[] {
  const raw = asRecord(value, "drills payload");
  if (!Array.isArray(raw.ops) || raw.ops.length < 1 || raw.ops.length > MAX_OPS) {
    fail(`Drills payload must contain 1 to ${MAX_OPS} operations`);
  }
  return raw.ops.map(validateDrillOp);
}

/** Resilient parser for server JSON responses (`DrillStatsStore`). */
export function parseDrillsStoreValue(value: unknown): DrillStatsStore {
  if (!value || typeof value !== "object" || Array.isArray(value)) return emptyStatsStore();
  const raw = value as Record<string, unknown>;
  if (raw.version !== 1 || !raw.cards || typeof raw.cards !== "object" || Array.isArray(raw.cards)) {
    return emptyStatsStore();
  }
  const cards: Record<string, DrillCardStats> = {};
  for (const [id, entry] of Object.entries(raw.cards as Record<string, unknown>)) {
    const trimmed = id.trim();
    if (!trimmed) continue;
    const parsed = parseCardStats(entry);
    if (parsed) cards[trimmed] = parsed;
  }
  return { version: 1, cards };
}

/** Applies a sequence of validated ops to a DrillStatsStore cleanly (pure, client & server safe). */
export function applyDrillOps(base: DrillStatsStore, ops: readonly DrillOp[]): DrillStatsStore {
  let state: DrillStatsStore = { version: 1, cards: { ...base.cards } };
  for (const op of ops) {
    if (op.action === "record_result") {
      state = recordCardResult(state, op.card_id, op.outcome, op.at);
    } else if (op.action === "merge_stats") {
      state = mergeStatsStores(state, { version: 1, cards: op.cards });
    } else if (op.action === "reset_stats") {
      state = emptyStatsStore();
    }
  }
  return state;
}

/**
 * Returns localStorage cards that contain progress not yet reflected in `server`.
 * Used for one-time automatic cross-device migration on mount.
 */
export function findUnsyncedLocalCards(
  local: DrillStatsStore,
  server: DrillStatsStore
): Record<string, DrillCardStats> {
  const unsynced: Record<string, DrillCardStats> = {};
  for (const [cardId, localCard] of Object.entries(local.cards)) {
    if (!CARD_ID_RE.test(cardId)) continue;
    if (localCard.seen === 0 && localCard.gotIt === 0 && localCard.missed === 0) continue;
    const serverCard = server.cards[cardId];
    if (!serverCard) {
      unsynced[cardId] = localCard;
      continue;
    }
    const localSeenMs = localCard.lastSeenAt ? Date.parse(localCard.lastSeenAt) : -Infinity;
    const serverSeenMs = serverCard.lastSeenAt ? Date.parse(serverCard.lastSeenAt) : -Infinity;
    const localMissedMs = localCard.lastMissedAt ? Date.parse(localCard.lastMissedAt) : -Infinity;
    const serverMissedMs = serverCard.lastMissedAt ? Date.parse(serverCard.lastMissedAt) : -Infinity;
    if (
      localCard.seen > serverCard.seen ||
      localCard.gotIt > serverCard.gotIt ||
      localCard.missed > serverCard.missed ||
      (Number.isFinite(localSeenMs) && (!Number.isFinite(serverSeenMs) || localSeenMs > serverSeenMs)) ||
      (Number.isFinite(localMissedMs) && (!Number.isFinite(serverMissedMs) || localMissedMs > serverMissedMs))
    ) {
      unsynced[cardId] = localCard;
    }
  }
  return unsynced;
}

function browserStorage(): StorageLike | null {
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

export function readPendingDrillOps(storage: StorageLike | null = browserStorage()): DrillOp[] {
  if (!storage) return [];
  try {
    const raw = storage.getItem(DRILLS_PENDING_OPS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const valid: DrillOp[] = [];
    for (const item of parsed) {
      try {
        valid.push(validateDrillOp(item));
      } catch {
        // Drop corrupted queue entry safely.
      }
    }
    return valid;
  } catch {
    return [];
  }
}

export function writePendingDrillOps(
  ops: readonly DrillOp[],
  storage: StorageLike | null = browserStorage()
): boolean {
  if (!storage) return false;
  try {
    if (ops.length === 0) storage.removeItem(DRILLS_PENDING_OPS_KEY);
    else storage.setItem(DRILLS_PENDING_OPS_KEY, JSON.stringify(ops));
    return true;
  } catch {
    return false;
  }
}

export function isDrillsMigrated(storage: StorageLike | null = browserStorage()): boolean {
  if (!storage) return false;
  try {
    return storage.getItem(DRILLS_MIGRATED_KEY) === "1";
  } catch {
    return false;
  }
}

export function markDrillsMigrated(storage: StorageLike | null = browserStorage()): boolean {
  if (!storage) return false;
  try {
    storage.setItem(DRILLS_MIGRATED_KEY, "1");
    return true;
  } catch {
    return false;
  }
}

export function newDrillRequestId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return `req-${crypto.randomUUID()}`;
  }
  return `req-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}
