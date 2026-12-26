import { Pool, type PoolConfig } from "pg";
import { ensureSchema } from "./db-schema";

/** The only surface repositories depend on, so tests can supply a fake. */
export interface QueryExecutor {
  query(text: string, values?: unknown[]): Promise<{ rows: Record<string, unknown>[] }>;
}

export interface Database extends QueryExecutor {
  /** Runs `work` between BEGIN and COMMIT on one connection, rolling back if it throws. */
  transaction<T>(work: (tx: QueryExecutor) => Promise<T>): Promise<T>;
}

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]", ""]);

export function isPostgresEnabled(env: Record<string, string | undefined> = process.env): boolean {
  return Boolean(env.DATABASE_URL?.trim());
}

/** Remote databases always use verified TLS. Only loopback, or an explicit `sslmode=disable`, is plaintext. */
export function poolConfig(databaseUrl: string): PoolConfig {
  let url: URL;
  try {
    url = new URL(databaseUrl.trim());
  } catch {
    throw new Error("DATABASE_URL is not a valid URL");
  }
  if (url.protocol !== "postgres:" && url.protocol !== "postgresql:") {
    throw new Error("DATABASE_URL must start with postgres:// or postgresql://");
  }
  const mode = url.searchParams.get("sslmode");
  const plaintext = mode === "disable" || (!mode && LOCAL_HOSTS.has(url.hostname));
  // pg lets sslmode in the URL override the `ssl` option, so it is removed once interpreted.
  url.searchParams.delete("sslmode");
  return {
    connectionString: url.href,
    ssl: plaintext ? false : { rejectUnauthorized: true },
    max: 5,
    connectionTimeoutMillis: 10_000,
    idleTimeoutMillis: 30_000,
    query_timeout: 15_000,
    keepAlive: true,
    application_name: "atlas-web"
  };
}

export function createDatabase(pool: Pick<Pool, "query" | "connect">): Database {
  return {
    query: (text, values) => pool.query(text, values),
    async transaction(work) {
      const client = await pool.connect();
      let broken: Error | undefined;
      try {
        await client.query("BEGIN");
        const result = await work({ query: (text, values) => client.query(text, values) });
        await client.query("COMMIT");
        return result;
      } catch (error) {
        await client.query("ROLLBACK").catch((failure: Error) => { broken = failure; });
        throw error;
      } finally {
        // A connection that could not roll back is discarded instead of returning to the pool.
        client.release(broken);
      }
    }
  };
}

type Shared = { url: string; pool: Pool; ready: Promise<Database> | null };
const shared = globalThis as typeof globalThis & { atlasPostgres?: Shared };

/** One pool per process (kept across hot reloads), with the schema ensured before first use. */
export async function getDatabase(): Promise<Database> {
  const url = process.env.DATABASE_URL?.trim();
  if (!url) throw new Error("DATABASE_URL is not set");
  if (shared.atlasPostgres?.url !== url) {
    void shared.atlasPostgres?.pool.end().catch(() => {});
    const pool = new Pool(poolConfig(url));
    // Without a listener, a dropped idle connection would crash the process.
    pool.on("error", error => console.error("Postgres idle connection dropped:", error.name));
    shared.atlasPostgres = { url, pool, ready: null };
  }
  const current = shared.atlasPostgres;
  current.ready ??= (async () => {
    const db = createDatabase(current.pool);
    await ensureSchema(db);
    return db;
  })().catch(error => {
    current.ready = null;
    throw error;
  });
  return current.ready;
}

export async function closeDatabase(): Promise<void> {
  const current = shared.atlasPostgres;
  shared.atlasPostgres = undefined;
  await current?.pool.end();
}
