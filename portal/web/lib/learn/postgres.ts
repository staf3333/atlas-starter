import type { Database, QueryExecutor } from "../db";
import { STARTER_LEARNING_ITEMS, STARTER_SEED_RECEIPT_ID } from "./seed";
import type { LearningItem, LearningOp, LearningStateResponse } from "./types";
import {
  applyLearningOps,
  sanitizeIsoTimestamp,
  sanitizeLearningItemRow,
  sortLearningItems,
  validateLearningOp
} from "./validation";

export const LEARN_WRITE_LOCK = 72_015;

const READ_STATE_SQL = `SELECT json_build_object(
  'items', (SELECT COALESCE(json_agg(to_json(i)), '[]'::json) FROM learning_items i),
  'receipt_count', (SELECT COUNT(*)::int FROM learning_receipts WHERE error IS NULL),
  'latest_receipt_at', (SELECT MAX(created_at) FROM learning_receipts WHERE error IS NULL)
) AS state`;

const UPSERT_ITEMS_SQL = `INSERT INTO learning_items ("id", "title", "url", "kind", "priority", "topic", "reason", "status", "created_at", "completed_at")
SELECT "id", "title", "url", "kind", "priority", "topic", "reason", "status", "created_at", "completed_at"
FROM jsonb_to_recordset($1::jsonb) AS incoming(
  "id" text,
  "title" text,
  "url" text,
  "kind" text,
  "priority" text,
  "topic" text,
  "reason" text,
  "status" text,
  "created_at" timestamptz,
  "completed_at" timestamptz
)
ON CONFLICT ("id") DO UPDATE SET
  "title" = EXCLUDED."title",
  "url" = EXCLUDED."url",
  "kind" = EXCLUDED."kind",
  "priority" = EXCLUDED."priority",
  "topic" = EXCLUDED."topic",
  "reason" = EXCLUDED."reason",
  "status" = EXCLUDED."status",
  "created_at" = EXCLUDED."created_at",
  "completed_at" = EXCLUDED."completed_at"`;

const DELETE_ITEMS_SQL = `DELETE FROM learning_items WHERE id = ANY($1::text[])`;

const INSERT_RECEIPTS_SQL = `INSERT INTO learning_receipts (request_id, error)
SELECT o.request_id, NULL FROM unnest($1::text[]) WITH ORDINALITY AS o(request_id, position)
ORDER BY o.position
ON CONFLICT (request_id) DO UPDATE SET error = NULL, created_at = now(), seq = DEFAULT
WHERE learning_receipts.error IS NOT NULL`;

type RawSnapshot = {
  items: LearningItem[];
  rawItemCount: number;
  receiptCount: number;
  version: string | null;
};

function maxIso(a: string | null, b: string | null): string | null {
  if (!a) return b;
  if (!b) return a;
  return Date.parse(b) > Date.parse(a) ? b : a;
}

function nextTimestamp(previous: string | null): string {
  const prevMs = previous ? Date.parse(previous) : NaN;
  const nowMs = Date.now();
  return new Date(Math.max(nowMs, Number.isFinite(prevMs) ? prevMs + 1 : 0)).toISOString();
}

async function readRawSnapshot(db: QueryExecutor): Promise<RawSnapshot> {
  const { rows } = await db.query(READ_STATE_SQL);
  const rawState = rows[0]?.state as {
    items?: unknown;
    receipt_count?: unknown;
    latest_receipt_at?: unknown;
  } | undefined;

  const rawRows = Array.isArray(rawState?.items) ? rawState.items : [];
  const items: LearningItem[] = [];
  let version = sanitizeIsoTimestamp(rawState?.latest_receipt_at);

  for (const row of rawRows) {
    const parsed = sanitizeLearningItemRow(row);
    if (!parsed) continue;
    items.push(parsed);
    version = maxIso(version, parsed.completed_at ?? parsed.created_at);
  }

  const rawReceiptCount = Number(rawState?.receipt_count ?? 0);
  const receiptCount = Number.isFinite(rawReceiptCount) && rawReceiptCount > 0 ? Math.floor(rawReceiptCount) : 0;

  return {
    items: sortLearningItems(items),
    rawItemCount: rawRows.length,
    receiptCount,
    version
  };
}

function snapshotToResponse(snapshot: RawSnapshot): LearningStateResponse {
  return {
    items: snapshot.items,
    version: snapshot.version,
    persisted: snapshot.receiptCount > 0 || snapshot.items.length > 0
  };
}

async function seedStarterInsideTx(tx: QueryExecutor, snapshot: RawSnapshot): Promise<RawSnapshot> {
  if (snapshot.rawItemCount > 0 || snapshot.receiptCount > 0) {
    return snapshot;
  }
  const seedRows = STARTER_LEARNING_ITEMS.map(item => ({ ...item }));
  await tx.query(UPSERT_ITEMS_SQL, [JSON.stringify(seedRows)]);
  await tx.query(INSERT_RECEIPTS_SQL, [[STARTER_SEED_RECEIPT_ID]]);
  return {
    items: sortLearningItems(seedRows),
    rawItemCount: seedRows.length,
    receiptCount: 1,
    version: nextTimestamp(snapshot.version)
  };
}

/**
 * Reads the learning queue from Postgres.
 * On a brand-new database (`learning_items` empty AND `learning_receipts` empty),
 * idempotently auto-seeds the 11 starter items under advisory lock `LEARN_WRITE_LOCK`
 * and records `'seed-starter-v1'` so user deletions are never overwritten.
 */
export async function readLearnStateFromPostgres(db: Database): Promise<LearningStateResponse> {
  const initial = await readRawSnapshot(db);
  if (initial.rawItemCount > 0 || initial.receiptCount > 0) {
    return snapshotToResponse(initial);
  }
  return db.transaction(async tx => {
    await tx.query("SELECT pg_advisory_xact_lock($1)", [LEARN_WRITE_LOCK]);
    const current = await readRawSnapshot(tx);
    const seeded = await seedStarterInsideTx(tx, current);
    return snapshotToResponse(seeded);
  });
}

function sameItem(a: LearningItem | undefined, b: LearningItem): boolean {
  if (!a) return false;
  return (
    a.title === b.title &&
    a.url === b.url &&
    a.kind === b.kind &&
    a.priority === b.priority &&
    a.topic === b.topic &&
    a.reason === b.reason &&
    a.status === b.status &&
    a.created_at === b.created_at &&
    a.completed_at === b.completed_at
  );
}

/**
 * Applies a validated batch of learning queue operations atomically and idempotently
 * under advisory lock `LEARN_WRITE_LOCK`.
 */
export async function applyLearnOpsPostgres(
  db: Database,
  rawOps: readonly LearningOp[]
): Promise<LearningStateResponse> {
  const nowIso = new Date().toISOString();
  const ops = rawOps.map(op => validateLearningOp(op, nowIso));

  return db.transaction(async tx => {
    await tx.query("SELECT pg_advisory_xact_lock($1)", [LEARN_WRITE_LOCK]);

    const initial = await readRawSnapshot(tx);
    const base = await seedStarterInsideTx(tx, initial);

    const { rows: receiptRows } = await tx.query(
      "SELECT request_id FROM learning_receipts WHERE request_id = ANY($1::text[]) AND error IS NULL",
      [ops.map(op => op.request_id)]
    );
    const applied = new Set<string>(receiptRows.map(row => String(row.request_id)));

    const freshOps: LearningOp[] = [];
    for (const op of ops) {
      if (applied.has(op.request_id)) continue;
      applied.add(op.request_id);
      freshOps.push(op);
    }

    if (freshOps.length === 0) {
      return snapshotToResponse(base);
    }

    const beforeById = new Map<string, LearningItem>(base.items.map(item => [item.id, item]));
    const nextItems = applyLearningOps(base.items, freshOps);
    const afterById = new Map<string, LearningItem>(nextItems.map(item => [item.id, item]));

    const deletedIds: string[] = [];
    for (const id of beforeById.keys()) {
      if (!afterById.has(id)) deletedIds.push(id);
    }

    const changedRows: LearningItem[] = [];
    for (const item of nextItems) {
      if (!sameItem(beforeById.get(item.id), item)) {
        changedRows.push(item);
      }
    }

    if (deletedIds.length > 0) {
      await tx.query(DELETE_ITEMS_SQL, [deletedIds]);
    }
    if (changedRows.length > 0) {
      await tx.query(UPSERT_ITEMS_SQL, [JSON.stringify(changedRows)]);
    }

    await tx.query(INSERT_RECEIPTS_SQL, [freshOps.map(op => op.request_id)]);

    const version = nextTimestamp(base.version);
    return {
      items: nextItems,
      version,
      persisted: true
    };
  });
}
