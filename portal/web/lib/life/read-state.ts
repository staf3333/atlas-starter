import "server-only";
import { mkdir, readFile, rename, unlink, writeFile } from "node:fs/promises";
import crypto from "node:crypto";
import path from "node:path";
import { getDatabase } from "../db";
import { saveOps } from "../db-store";
import { localPublicationDir, readFocusVersion, readPublishedLifeVersion, readLifeVersion } from "../publication";
import { applyLifeOps, parseLifeData } from "./decoder";
import { summarizeFocusForLife } from "./focus-link";
import { lifeStore } from "./postgres";
import { emptyLifeData, type LifeData, type LifeOp, type LifeStateResponse } from "./types";

let localWriteQueue: Promise<unknown> = Promise.resolve();

export async function readLifeState(options?: { includeFocus?: boolean }): Promise<LifeStateResponse> {
  const includeFocus = options?.includeFocus ?? true;
  const [published, focusPublished] = await Promise.all([
    readLifeVersion(),
    includeFocus ? readFocusVersion().catch(() => null) : Promise.resolve(null)
  ]);
  const focus = includeFocus ? summarizeFocusForLife(focusPublished?.data ?? null) : null;
  if (!published) {
    return { data: emptyLifeData(), version: null, persisted: false, focus };
  }
  return { data: published.data, version: published.version, persisted: true, focus };
}

/** Applies the batch in one transaction. The first save starts from the existing publication. */
export async function writePostgresLifeOps(ops: LifeOp[], apply: typeof lifeStore.apply = applyLifeOps): Promise<LifeData> {
  return saveOps(await getDatabase(), { ...lifeStore, apply }, ops, async () => (await readPublishedLifeVersion())?.data ?? null);
}

/** Local-mode direct writer for `life.json`, serialized in-process with atomic rename. */
export async function writeLocalLifeOps(ops: LifeOp[], apply: typeof lifeStore.apply = applyLifeOps): Promise<LifeData> {
  const run = async (): Promise<LifeData> => {
    const dir = localPublicationDir();
    await mkdir(dir, { recursive: true, mode: 0o700 });
    const target = path.join(dir, "life.json");
    let current: LifeData | null = null;
    try {
      const raw = await readFile(target, "utf8");
      current = parseLifeData(JSON.parse(raw));
    } catch (error) {
      if (!(error instanceof Error && "code" in error && error.code === "ENOENT")) throw error;
    }
    const next = apply(current, ops, new Date().toISOString());
    const temp = path.join(dir, `.life.${crypto.randomUUID()}.tmp`);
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
