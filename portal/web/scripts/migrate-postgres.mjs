// Creates any missing Focus, Life, and Finance tables. Usage: DATABASE_URL=... node scripts/migrate-postgres.mjs
import { require as loadTs } from "tsx/cjs/api";

const { closeDatabase, getDatabase } = loadTs("../lib/db.ts", import.meta.url);

try {
  await getDatabase();
  console.log("Focus, Life, and Finance tables are ready.");
} catch (error) {
  console.error(`Migration failed: ${error.message || error.code}`);
  process.exitCode = 1;
} finally {
  await closeDatabase();
}
