// Loads existing JSON publications into Postgres. Safe to repeat: a document that is already
// stored is left alone unless --replace is passed.
// Usage: DATABASE_URL=... node scripts/import-focus-to-postgres.mjs focus.json [life.json] [--replace]
import { readFile } from "node:fs/promises";
import { parseArgs } from "node:util";
import { require as loadTs } from "tsx/cjs/api";

const { closeDatabase, getDatabase } = loadTs("../lib/db.ts", import.meta.url);
const { importState } = loadTs("../lib/db-store.ts", import.meta.url);
const { focusStore } = loadTs("../lib/focus/postgres.ts", import.meta.url);
const { parseFocusData } = loadTs("../lib/focus/decoder.ts", import.meta.url);
const { lifeStore } = loadTs("../lib/life/postgres.ts", import.meta.url);
const { parseLifeData } = loadTs("../lib/life/decoder.ts", import.meta.url);

try {
  const { values, positionals } = parseArgs({ allowPositionals: true, options: { replace: { type: "boolean" } } });
  const [focusPath, lifePath] = positionals;
  if (!focusPath || positionals.length > 2) {
    throw new Error("Usage: node scripts/import-focus-to-postgres.mjs focus.json [life.json] [--replace]");
  }
  // Both files are validated before anything is written.
  const focus = parseFocusData(JSON.parse(await readFile(focusPath, "utf8")));
  const life = lifePath ? parseLifeData(JSON.parse(await readFile(lifePath, "utf8"))) : null;

  const db = await getDatabase();
  const report = (name, outcome, detail) => console.log(outcome === "skipped"
    ? `${name}: already in Postgres, left unchanged (use --replace to overwrite it with this file).`
    : `${name}: ${outcome} ${detail}.`);
  report("Focus", await importState(db, focusStore, focus, values.replace), `${focus.sessions.length} sessions`);
  if (life) {
    report("Life", await importState(db, lifeStore, life, values.replace),
      `${life.branches.length} branches, ${life.tasks.length} tasks, ${life.root_logs.length} root logs`);
  }
} catch (error) {
  console.error(`Import failed: ${error.message || error.code}`);
  process.exitCode = 1;
} finally {
  await closeDatabase();
}
