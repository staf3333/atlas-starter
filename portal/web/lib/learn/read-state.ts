import "server-only";
import { mkdir, readFile, rename, unlink, writeFile } from "node:fs/promises";
import crypto from "node:crypto";
import path from "node:path";
import { environmentConfig } from "../auth";
import { getDatabase, isPostgresEnabled } from "../db";
import { localPublicationDir } from "../publication";
import { applyLearnOpsPostgres, readLearnStateFromPostgres } from "./postgres";
import { STARTER_LEARNING_ITEMS, STARTER_SEED_RECEIPT_ID } from "./seed";
import {
  MAX_LOCAL_RECEIPTS,
  type LearningItem,
  type LearningOp,
  type LearningStateResponse
} from "./types";
import {
  applyLearningOps,
  sanitizeIsoTimestamp,
  sanitizeLearningItemRow,
  sortLearningItems,
  validateLearningOp
} from "./validation";

type LocalLearnFile = {
  version: 1;
  updated_at: string;
  items: LearningItem[];
  receipts: string[];
};

let localWriteQueue: Promise<unknown> = Promise.resolve();

function parseLocalFile(raw: unknown): LocalLearnFile | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  const rawItems = Array.isArray(obj.items) ? obj.items : [];
  const items: LearningItem[] = [];
  for (const row of rawItems) {
    const parsed = sanitizeLearningItemRow(row);
    if (parsed) items.push(parsed);
  }
  const updatedAt = sanitizeIsoTimestamp(obj.updated_at) ?? new Date().toISOString();
  const receipts = Array.isArray(obj.receipts)
    ? obj.receipts
      .filter((id): id is string => typeof id === "string" && id.length >= 4 && id.length <= 80)
      .slice(-MAX_LOCAL_RECEIPTS)
    : [];
  return {
    version: 1,
    updated_at: updatedAt,
    items: sortLearningItems(items),
    receipts
  };
}

async function readLocalLearnFile(): Promise<LocalLearnFile | null> {
  const target = path.join(localPublicationDir(), "learn.json");
  try {
    const text = await readFile(target, "utf8");
    return parseLocalFile(JSON.parse(text));
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") {
      return null;
    }
    return null;
  }
}

async function writeLocalLearnFileAtomic(payload: LocalLearnFile): Promise<void> {
  const dir = localPublicationDir();
  await mkdir(dir, { recursive: true, mode: 0o700 });
  const target = path.join(dir, "learn.json");
  const temp = path.join(dir, `.learn.${crypto.randomUUID()}.tmp`);
  try {
    await writeFile(temp, JSON.stringify(payload, null, 2), { encoding: "utf8", mode: 0o600 });
    await rename(temp, target);
  } catch (error) {
    await unlink(temp).catch(() => {});
    throw error;
  }
}

function starterLocalFile(): LocalLearnFile {
  return {
    version: 1,
    updated_at: new Date().toISOString(),
    items: sortLearningItems(STARTER_LEARNING_ITEMS),
    receipts: [STARTER_SEED_RECEIPT_ID]
  };
}

function enqueueLocal<T>(work: () => Promise<T>): Promise<T> {
  const pending = localWriteQueue.then(work, work);
  localWriteQueue = pending.catch(() => {});
  return pending;
}

export async function readLearnState(): Promise<LearningStateResponse> {
  if (isPostgresEnabled()) {
    return readLearnStateFromPostgres(await getDatabase());
  }
  if (environmentConfig().mode !== "local") {
    return { items: [], version: null, persisted: false };
  }
  const existing = await readLocalLearnFile();
  if (existing && (existing.items.length > 0 || existing.receipts.length > 0)) {
    return {
      items: existing.items,
      version: existing.updated_at,
      persisted: true
    };
  }
  return enqueueLocal(async () => {
    const rechecked = await readLocalLearnFile();
    if (rechecked && (rechecked.items.length > 0 || rechecked.receipts.length > 0)) {
      return {
        items: rechecked.items,
        version: rechecked.updated_at,
        persisted: true
      };
    }
    const seeded = starterLocalFile();
    await writeLocalLearnFileAtomic(seeded);
    return {
      items: seeded.items,
      version: seeded.updated_at,
      persisted: true
    };
  });
}

/** Applies the batch atomically in Postgres under LEARN_WRITE_LOCK. */
export async function writePostgresLearnOps(ops: readonly LearningOp[]): Promise<LearningStateResponse> {
  return applyLearnOpsPostgres(await getDatabase(), ops);
}

/** Local-mode direct writer for `learn.json`, serialized in-process with atomic rename. */
export async function writeLocalLearnOps(rawOps: readonly LearningOp[]): Promise<LearningStateResponse> {
  const nowIso = new Date().toISOString();
  const ops = rawOps.map(op => validateLearningOp(op, nowIso));

  return enqueueLocal(async () => {
    let current = await readLocalLearnFile();
    if (!current || (current.items.length === 0 && current.receipts.length === 0)) {
      current = starterLocalFile();
    }

    const receiptSet = new Set<string>(current.receipts);
    const fresh: LearningOp[] = [];
    for (const op of ops) {
      if (receiptSet.has(op.request_id)) continue;
      receiptSet.add(op.request_id);
      fresh.push(op);
    }

    if (fresh.length === 0) {
      return {
        items: current.items,
        version: current.updated_at,
        persisted: true
      };
    }

    const nextItems = applyLearningOps(current.items, fresh);
    const prevMs = Date.parse(current.updated_at);
    const updatedAt = new Date(Math.max(Date.now(), Number.isFinite(prevMs) ? prevMs + 1 : 0)).toISOString();
    const nextReceipts = [...current.receipts, ...fresh.map(op => op.request_id)].slice(-MAX_LOCAL_RECEIPTS);
    const payload: LocalLearnFile = {
      version: 1,
      updated_at: updatedAt,
      items: nextItems,
      receipts: nextReceipts
    };

    await writeLocalLearnFileAtomic(payload);

    return {
      items: nextItems,
      version: updatedAt,
      persisted: true
    };
  });
}
