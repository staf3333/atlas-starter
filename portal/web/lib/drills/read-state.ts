import "server-only";
import { mkdir, readFile, rename, unlink, writeFile } from "node:fs/promises";
import crypto from "node:crypto";
import path from "node:path";
import { getDatabase, isPostgresEnabled } from "../db";
import { localPublicationDir } from "../publication";
import { emptyStatsStore, type DrillCardStats, type DrillStatsStore } from "./stats";
import {
  MAX_LOCAL_RECEIPTS,
  applyDrillOps,
  parseDrillsStoreValue,
  validateDrillOp,
  type DrillOp,
  type DrillStateResponse
} from "./sync";
import { applyDrillsOpsPostgres, readDrillsStateFromPostgres } from "./postgres";

type LocalDrillsFile = {
  version: 1;
  updated_at: string;
  cards: Record<string, DrillCardStats>;
  receipts: string[];
};

let localWriteQueue: Promise<unknown> = Promise.resolve();

function parseLocalFile(raw: unknown): LocalDrillsFile | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  const store = parseDrillsStoreValue(obj);
  const updatedAt =
    typeof obj.updated_at === "string" && Number.isFinite(Date.parse(obj.updated_at))
      ? new Date(Date.parse(obj.updated_at)).toISOString()
      : new Date().toISOString();
  const receipts = Array.isArray(obj.receipts)
    ? obj.receipts.filter((id): id is string => typeof id === "string" && id.length >= 4 && id.length <= 80).slice(-MAX_LOCAL_RECEIPTS)
    : [];
  return {
    version: 1,
    updated_at: updatedAt,
    cards: store.cards,
    receipts
  };
}

async function readLocalDrillsFile(): Promise<LocalDrillsFile | null> {
  const target = path.join(localPublicationDir(), "drills.json");
  try {
    const text = await readFile(target, "utf8");
    return parseLocalFile(JSON.parse(text));
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") {
      return null;
    }
    // Corrupt local JSON should not crash /drills with 500.
    return null;
  }
}

export async function readDrillsState(): Promise<DrillStateResponse> {
  if (isPostgresEnabled()) {
    return readDrillsStateFromPostgres(await getDatabase());
  }
  const local = await readLocalDrillsFile();
  if (!local) {
    return { data: emptyStatsStore(), version: null, persisted: false };
  }
  return {
    data: { version: 1, cards: local.cards },
    version: local.updated_at,
    persisted: true
  };
}

/** Applies the batch atomically in Postgres under DRILLS_WRITE_LOCK. */
export async function writePostgresDrillsOps(ops: readonly DrillOp[]): Promise<DrillStateResponse> {
  return applyDrillsOpsPostgres(await getDatabase(), ops);
}

/** Local-mode direct writer for `drills.json`, serialized in-process with atomic rename. */
export async function writeLocalDrillsOps(rawOps: readonly DrillOp[]): Promise<DrillStateResponse> {
  const ops = rawOps.map(validateDrillOp);

  const run = async (): Promise<DrillStateResponse> => {
    const dir = localPublicationDir();
    await mkdir(dir, { recursive: true, mode: 0o700 });
    const target = path.join(dir, "drills.json");
    const current = await readLocalDrillsFile();
    const receiptSet = new Set<string>(current?.receipts ?? []);
    const fresh: DrillOp[] = [];
    for (const op of ops) {
      if (receiptSet.has(op.request_id)) continue;
      receiptSet.add(op.request_id);
      fresh.push(op);
    }

    const baseStore: DrillStatsStore = current
      ? { version: 1, cards: current.cards }
      : emptyStatsStore();

    if (fresh.length === 0 && current) {
      return {
        data: baseStore,
        version: current.updated_at,
        persisted: true
      };
    }

    const nextStore = applyDrillOps(baseStore, fresh);
    const prevMs = current ? Date.parse(current.updated_at) : NaN;
    const updatedAt = new Date(Math.max(Date.now(), Number.isFinite(prevMs) ? prevMs + 1 : 0)).toISOString();
    const nextReceipts = [...(current?.receipts ?? []), ...fresh.map(op => op.request_id)].slice(-MAX_LOCAL_RECEIPTS);
    const payload: LocalDrillsFile = {
      version: 1,
      updated_at: updatedAt,
      cards: nextStore.cards,
      receipts: nextReceipts
    };

    const temp = path.join(dir, `.drills.${crypto.randomUUID()}.tmp`);
    try {
      await writeFile(temp, JSON.stringify(payload), { encoding: "utf8", mode: 0o600 });
      await rename(temp, target);
    } catch (error) {
      await unlink(temp).catch(() => {});
      throw error;
    }

    return {
      data: nextStore,
      version: updatedAt,
      persisted: true
    };
  };

  const pending = localWriteQueue.then(run, run);
  localWriteQueue = pending.catch(() => {});
  return pending;
}
