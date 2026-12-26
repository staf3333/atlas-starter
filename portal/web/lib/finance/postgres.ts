import type { BlobCache, Version } from "../blob-cache";
import type { QueryExecutor } from "../db";

export type FinancePublicationName = "finance" | "review" | "link";

const PUBLICATION_NAMES: Readonly<Record<string, FinancePublicationName>> = {
  "finance.json": "finance",
  "review.json": "review",
  "link.json": "link"
};

export function financePublicationName(file: string): FinancePublicationName | null {
  return Object.hasOwn(PUBLICATION_NAMES, file) ? PUBLICATION_NAMES[file] : null;
}

/**
 * Reads one published Finance document from `finance_publications`, fetching the full JSONB
 * payload only when `version` changes. Returns `null` when the row has not been seeded yet.
 */
export async function readFinancePublication(
  db: QueryExecutor,
  cache: BlobCache,
  name: FinancePublicationName
): Promise<Version | null> {
  return cache.read(`pg:${name}`, {
    etag: async () => {
      const { rows } = await db.query(
        "SELECT version FROM finance_publications WHERE name = $1",
        [name]
      );
      const version = rows[0]?.version;
      return typeof version === "string" ? version : null;
    },
    download: async () => {
      const { rows } = await db.query(
        "SELECT version, payload::text AS payload FROM finance_publications WHERE name = $1",
        [name]
      );
      const row = rows[0];
      if (!row || typeof row.version !== "string" || row.payload === undefined || row.payload === null) {
        throw new Error(`Finance publication ${name} disappeared during read`);
      }
      const text = typeof row.payload === "string" ? row.payload : JSON.stringify(row.payload);
      return { etag: row.version, text };
    }
  });
}
