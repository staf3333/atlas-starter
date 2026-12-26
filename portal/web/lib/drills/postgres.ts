import type { Database, QueryExecutor } from "../db";
import { emptyStatsStore, mergeCardStats, recordCardResult, type DrillCardStats, type DrillStatsStore } from "./stats";
import { MAX_STAT_COUNT, validateDrillOp, type DrillOp, type DrillStateResponse } from "./sync";

export const DRILLS_WRITE_LOCK = 72_014;

type Row = Record<string, unknown>;

function clampCount(value: unknown): number {
  const num = typeof value === "number" ? value : typeof value === "string" ? Number(value) : NaN;
  if (!Number.isFinite(num) || num <= 0) return 0;
  return Math.min(Math.floor(num), MAX_STAT_COUNT);
}

function sanitizeIso(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  if (value instanceof Date) {
    return Number.isFinite(value.getTime()) ? value.toISOString() : null;
  }
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  const ms = Date.parse(trimmed);
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
}

function maxIso(a: string | null, b: string | null): string | null {
  if (!a) return b;
  if (!b) return a;
  return Date.parse(b) > Date.parse(a) ? b : a;
}

/** Resiliently parses a `drills_card_stats` row, clamping anomalies instead of failing `/drills` with 500. */
export function parseDrillsCardRow(row: Row): { cardId: string; stats: DrillCardStats; updatedAt: string | null } | null {
  if (!row || typeof row !== "object") return null;
  const rawId = typeof row.card_id === "string" ? row.card_id.trim() : "";
  if (!rawId) return null;
  const gotIt = clampCount(row.got_it);
  const missed = clampCount(row.missed);
  const seen = Math.max(clampCount(row.seen), gotIt + missed);
  const streak = Math.min(clampCount(row.streak), gotIt);
  return {
    cardId: rawId,
    stats: {
      seen,
      gotIt,
      missed,
      streak,
      lastSeenAt: sanitizeIso(row.last_seen_at),
      lastMissedAt: sanitizeIso(row.last_missed_at)
    },
    updatedAt: sanitizeIso(row.updated_at)
  };
}

function sameCardStats(a: DrillCardStats | undefined, b: DrillCardStats): boolean {
  if (!a) return false;
  return (
    a.seen === b.seen &&
    a.gotIt === b.gotIt &&
    a.missed === b.missed &&
    a.streak === b.streak &&
    a.lastSeenAt === b.lastSeenAt &&
    a.lastMissedAt === b.lastMissedAt
  );
}

const READ_STATE_SQL = `SELECT json_build_object(
  'cards', (SELECT COALESCE(json_agg(to_json(c)), '[]'::json) FROM drills_card_stats c),
  'receipt_count', (SELECT COUNT(*)::int FROM drills_receipts WHERE error IS NULL),
  'latest_receipt_at', (SELECT MAX(created_at) FROM drills_receipts WHERE error IS NULL)
) AS state`;

const UPSERT_CARDS_SQL = `INSERT INTO drills_card_stats ("card_id", "seen", "got_it", "missed", "streak", "last_seen_at", "last_missed_at", "updated_at")
SELECT "card_id", "seen", "got_it", "missed", "streak", "last_seen_at", "last_missed_at", "updated_at"
FROM jsonb_to_recordset($1::jsonb) AS incoming(
  "card_id" text,
  "seen" integer,
  "got_it" integer,
  "missed" integer,
  "streak" integer,
  "last_seen_at" timestamptz,
  "last_missed_at" timestamptz,
  "updated_at" timestamptz
)
ON CONFLICT ("card_id") DO UPDATE SET
  "seen" = EXCLUDED."seen",
  "got_it" = EXCLUDED."got_it",
  "missed" = EXCLUDED."missed",
  "streak" = EXCLUDED."streak",
  "last_seen_at" = EXCLUDED."last_seen_at",
  "last_missed_at" = EXCLUDED."last_missed_at",
  "updated_at" = EXCLUDED."updated_at"`;

const INSERT_RECEIPTS_SQL = `INSERT INTO drills_receipts (request_id, error)
SELECT o.request_id, NULL FROM unnest($1::text[]) WITH ORDINALITY AS o(request_id, position)
ORDER BY o.position
ON CONFLICT (request_id) DO UPDATE SET error = NULL, created_at = now(), seq = DEFAULT
WHERE drills_receipts.error IS NOT NULL`;

/** Reads the full drills state in one consistent snapshot query. */
export async function readDrillsStateFromPostgres(db: QueryExecutor): Promise<DrillStateResponse> {
  const { rows } = await db.query(READ_STATE_SQL);
  const rawState = rows[0]?.state as {
    cards?: unknown;
    receipt_count?: unknown;
    latest_receipt_at?: unknown;
  } | undefined;

  const cards: Record<string, DrillCardStats> = {};
  let version: string | null = sanitizeIso(rawState?.latest_receipt_at);
  const cardRows = Array.isArray(rawState?.cards) ? (rawState.cards as Row[]) : [];
  for (const row of cardRows) {
    const parsed = parseDrillsCardRow(row);
    if (!parsed) continue;
    cards[parsed.cardId] = parsed.stats;
    version = maxIso(version, parsed.updatedAt);
  }
  const receiptCount = clampCount(rawState?.receipt_count);
  const persisted = receiptCount > 0 || Object.keys(cards).length > 0;
  return {
    data: { version: 1, cards },
    version,
    persisted
  };
}

function nextTimestamp(previous: string | null): string {
  const prevMs = previous ? Date.parse(previous) : NaN;
  const nowMs = Date.now();
  return new Date(Math.max(nowMs, Number.isFinite(prevMs) ? prevMs + 1 : 0)).toISOString();
}

/**
 * Applies a validated batch of drill operations atomically and idempotently
 * under advisory lock `DRILLS_WRITE_LOCK`.
 */
export async function applyDrillsOpsPostgres(
  db: Database,
  rawOps: readonly DrillOp[]
): Promise<DrillStateResponse> {
  const ops = rawOps.map(validateDrillOp);

  return db.transaction(async tx => {
    await tx.query("SELECT pg_advisory_xact_lock($1)", [DRILLS_WRITE_LOCK]);

    const { rows: receiptRows } = await tx.query(
      "SELECT request_id FROM drills_receipts WHERE request_id = ANY($1::text[]) AND error IS NULL",
      [ops.map(op => op.request_id)]
    );
    const applied = new Set<string>(receiptRows.map(row => String(row.request_id)));
    const current = await readDrillsStateFromPostgres(tx);

    const freshOps: DrillOp[] = [];
    for (const op of ops) {
      if (applied.has(op.request_id)) continue;
      applied.add(op.request_id);
      freshOps.push(op);
    }

    if (freshOps.length === 0) {
      return current;
    }

    let state: DrillStatsStore = { version: 1, cards: { ...current.data.cards } };
    let didReset = false;
    const dirtyIds = new Set<string>();

    for (const op of freshOps) {
      if (op.action === "record_result") {
        state = recordCardResult(state, op.card_id, op.outcome, op.at);
        dirtyIds.add(op.card_id);
      } else if (op.action === "merge_stats") {
        for (const [cardId, incoming] of Object.entries(op.cards)) {
          if (incoming.seen === 0 && incoming.gotIt === 0 && incoming.missed === 0) continue;
          const prev = state.cards[cardId];
          const merged = prev ? mergeCardStats(prev, incoming) : {
            seen: Math.max(incoming.seen, incoming.gotIt + incoming.missed),
            gotIt: incoming.gotIt,
            missed: incoming.missed,
            streak: Math.min(incoming.streak, incoming.gotIt),
            lastSeenAt: incoming.lastSeenAt,
            lastMissedAt: incoming.lastMissedAt
          };
          if (!sameCardStats(prev, merged)) {
            state = { version: 1, cards: { ...state.cards, [cardId]: merged } };
            dirtyIds.add(cardId);
          }
        }
      } else if (op.action === "reset_stats") {
        state = emptyStatsStore();
        didReset = true;
        dirtyIds.clear();
      }
    }

    const updatedAt = nextTimestamp(current.version);

    if (didReset) {
      await tx.query("DELETE FROM drills_card_stats");
    }

    if (dirtyIds.size > 0) {
      const changedRows = [...dirtyIds]
        .map(cardId => {
          const card = state.cards[cardId];
          if (!card) return null;
          return {
            card_id: cardId,
            seen: card.seen,
            got_it: card.gotIt,
            missed: card.missed,
            streak: card.streak,
            last_seen_at: card.lastSeenAt,
            last_missed_at: card.lastMissedAt,
            updated_at: updatedAt
          };
        })
        .filter((row): row is NonNullable<typeof row> => row !== null);

      if (changedRows.length > 0) {
        await tx.query(UPSERT_CARDS_SQL, [JSON.stringify(changedRows)]);
      }
    }

    await tx.query(INSERT_RECEIPTS_SQL, [freshOps.map(op => op.request_id)]);

    return {
      data: state,
      version: updatedAt,
      persisted: true
    };
  });
}
