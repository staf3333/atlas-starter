import "server-only";
import { mkdir, readFile, rename, unlink, writeFile } from "node:fs/promises";
import crypto from "node:crypto";
import path from "node:path";
import { getDatabase } from "../db";
import { saveOps } from "../db-store";
import { localPublicationDir, readPublishedFocusVersion, readFocusVersion } from "../publication";
import { applyFocusOps, parseFocusData } from "./decoder";
import { focusStore } from "./postgres";
import { emptyFocusData, type FocusData, type FocusOp, type FocusStateResponse } from "./types";

let localWriteQueue: Promise<unknown> = Promise.resolve();

export async function readFocusState(): Promise<FocusStateResponse> {
  const published = await readFocusVersion();
  if (!published) {
    return { data: emptyFocusData(), version: null, persisted: false };
  }
  return { data: published.data, version: published.version, persisted: true };
}

/** Applies the batch in one transaction. The first save starts from the existing publication. */
export async function writePostgresFocusOps(ops: FocusOp[]): Promise<FocusData> {
  return saveOps(await getDatabase(), focusStore, ops, async () => (await readPublishedFocusVersion())?.data ?? null);
}

/** Local-mode direct writer for `focus.json`, serialized in-process with atomic rename. */
export async function writeLocalFocusOps(ops: FocusOp[]): Promise<FocusData> {
  const run = async (): Promise<FocusData> => {
    const dir = localPublicationDir();
    await mkdir(dir, { recursive: true, mode: 0o700 });
    const target = path.join(dir, "focus.json");
    let current: FocusData | null = null;
    try {
      const raw = await readFile(target, "utf8");
      current = parseFocusData(JSON.parse(raw));
    } catch (error) {
      if (!(error instanceof Error && "code" in error && error.code === "ENOENT")) throw error;
    }
    const next = applyFocusOps(current, ops, new Date().toISOString());
    const temp = path.join(dir, `.focus.${crypto.randomUUID()}.tmp`);
    try {
      await writeFile(temp, JSON.stringify(next), { encoding: "utf8", mode: 0o600 });
      await rename(temp, target);
    } catch (error) {
      await unlink(temp).catch(() => {});
      throw error;
    }
    return next;
  };
  const pending = localWriteQueue.then(run, run);
  localWriteQueue = pending.catch(() => {});
  return pending;
}
