import type { Database, QueryExecutor } from "./db";

type Row = Record<string, unknown>;
type Failure = { request_id: string; error: string };
type StoredState = { updated_at: string; receipts: string[]; failures: Failure[] };

export type TableSpec = {
  name: string;
  /** Primary key column. */
  key: string;
  /** Column name to Postgres type. Names come only from these constants, never from input. */
  columns: Readonly<Record<string, string>>;
  /**
   * When true, any diff clears and re-inserts the table instead of row-by-row upserts.
   * Needed for tiny tables with a secondary UNIQUE constraint (e.g. `life_top3.task_id`)
   * where shifting or swapping primary-key slots would otherwise hit transient duplicates.
   */
  replaceOnChange?: boolean;
};

/** How one Atlas document maps onto its tables. The first table holds the singleton settings row. */
export type Store<State extends StoredState, Op extends { request_id: string }> = {
  lockKey: number;
  receiptsTable: string;
  receiptLimit: number;
  failureLimit: number;
  tables: readonly TableSpec[];
  toRows(state: State): Record<string, Row[]>;
  fromRows(tables: Record<string, Row[]>, meta: StoredState): State;
  apply(state: State | null, ops: Op[], timestamp: string): State;
};

const quote = (name: string) => `"${name}"`;

export const isoTimestamp = (value: unknown): string => new Date(String(value)).toISOString();

export function selectStateSql(store: Pick<Store<never, never>, "tables" | "receiptsTable">): string {
  const tables = store.tables.map(({ name }) =>
    `'${name}', (SELECT COALESCE(json_agg(to_json(t)), '[]'::json) FROM ${name} t)`);
  const recent = (condition: string, limit: string) =>
    `(SELECT COALESCE(json_agg(json_build_object('request_id', r.request_id, 'error', r.error) ORDER BY r.seq), '[]'::json)
    FROM (SELECT * FROM ${store.receiptsTable} WHERE error ${condition} ORDER BY seq DESC LIMIT ${limit}) r)`;
  return `SELECT json_build_object(
  ${tables.join(",\n  ")},
  'receipts', ${recent("IS NULL", "$1")},
  'failures', ${recent("IS NOT NULL", "$2")}
) AS state`;
}

export function upsertSql(table: TableSpec): string {
  const names = Object.keys(table.columns);
  const updates = names.filter(name => name !== table.key).map(name => `${quote(name)} = EXCLUDED.${quote(name)}`);
  return `INSERT INTO ${table.name} (${names.map(quote).join(", ")})
SELECT ${names.map(quote).join(", ")}
FROM jsonb_to_recordset($1::jsonb) AS incoming(${names.map(name => `${quote(name)} ${table.columns[name]}`).join(", ")})
ON CONFLICT (${quote(table.key)}) DO UPDATE SET ${updates.join(", ")}`;
}

/** Null until the first save or import has written the settings row. One statement, so one consistent snapshot. */
export async function readState<State extends StoredState, Op extends { request_id: string }>(
  db: QueryExecutor, store: Store<State, Op>
): Promise<State | null> {
  const { rows } = await db.query(selectStateSql(store), [store.receiptLimit, store.failureLimit]);
  const state = rows[0]?.state as (Record<string, Row[]> & { receipts: Row[]; failures: Row[] }) | undefined;
  const settings = state?.[store.tables[0].name]?.[0];
  if (!state || !settings) return null;
  return store.fromRows(state, {
    updated_at: isoTimestamp(settings.updated_at),
    receipts: state.receipts.map(row => String(row.request_id)),
    failures: state.failures.map(row => ({ request_id: String(row.request_id), error: String(row.error) }))
  });
}

/** Writes only what differs between the two states. */
async function writeChanges<State extends StoredState, Op extends { request_id: string }>(
  tx: QueryExecutor, store: Store<State, Op>, before: State | null, after: State
): Promise<void> {
  const oldRows: Record<string, Row[]> = before ? store.toRows(before) : {};
  const newRows = store.toRows(after);
  for (const table of store.tables) {
    const previous = new Map((oldRows[table.name] ?? []).map(row => [row[table.key], JSON.stringify(row)]));
    const changed: Row[] = [];
    for (const row of newRows[table.name]) {
      if (previous.get(row[table.key]) !== JSON.stringify(row)) changed.push(row);
      previous.delete(row[table.key]);
    }
    if (table.replaceOnChange) {
      if (previous.size > 0 || changed.length > 0) {
        await tx.query(`DELETE FROM ${table.name}`);
        if (newRows[table.name].length > 0) {
          await tx.query(upsertSql(table), [JSON.stringify(newRows[table.name])]);
        }
      }
      continue;
    }
    if (previous.size > 0) {
      await tx.query(
        `DELETE FROM ${table.name} WHERE ${quote(table.key)} = ANY($1::${table.columns[table.key]}[])`,
        [[...previous.keys()]]
      );
    }
    if (changed.length > 0) await tx.query(upsertSql(table), [JSON.stringify(changed)]);
  }

  const knownReceipts = new Set(before?.receipts);
  const knownFailures = new Set(before?.failures.map(item => JSON.stringify([item.request_id, item.error])));
  const outcomes = [
    ...after.failures.filter(item => !knownFailures.has(JSON.stringify([item.request_id, item.error]))),
    ...after.receipts.filter(id => !knownReceipts.has(id)).map(request_id => ({ request_id, error: null }))
  ];
  if (outcomes.length === 0) return;
  await tx.query(
    `INSERT INTO ${store.receiptsTable} (request_id, error)
SELECT o.request_id, o.error FROM unnest($1::text[], $2::text[]) WITH ORDINALITY AS o(request_id, error, position)
ORDER BY o.position
ON CONFLICT (request_id) DO UPDATE SET error = EXCLUDED.error, created_at = now(), seq = DEFAULT
WHERE ${store.receiptsTable}.error IS NOT NULL`,
    [outcomes.map(item => item.request_id), outcomes.map(item => item.error)]
  );
}

/** Clients discard snapshots older than the last one they confirmed, so this must only move forward. */
function nextTimestamp(previous: string | undefined): string {
  return new Date(Math.max(Date.now(), previous ? Date.parse(previous) + 1 : 0)).toISOString();
}

/**
 * Applies a validated batch atomically. `seed` supplies the state to start from when
 * the database has never been written, so switching backends cannot lose history.
 */
export async function saveOps<State extends StoredState, Op extends { request_id: string }>(
  db: Database, store: Store<State, Op>, ops: Op[], seed: () => Promise<State | null>
): Promise<State> {
  return db.transaction(async tx => {
    // One writer at a time per document; released automatically at COMMIT or ROLLBACK.
    await tx.query("SELECT pg_advisory_xact_lock($1)", [store.lockKey]);
    const stored = await readState(tx, store);
    const base = stored ?? await seed();
    const { rows } = await tx.query(
      `SELECT request_id FROM ${store.receiptsTable} WHERE request_id = ANY($1::text[]) AND error IS NULL`,
      [ops.map(op => op.request_id)]
    );
    const applied = new Set([...rows.map(row => String(row.request_id)), ...(base?.receipts ?? [])]);
    const fresh = ops.filter(op => !applied.has(op.request_id));
    let next = base;
    if (!next || !stored || fresh.length > 0) {
      next = store.apply(base, fresh, nextTimestamp(base?.updated_at));
      await writeChanges(tx, store, stored, next);
    }
    // A very late retry may have aged out of the recent list, but its client still needs the confirmation.
    const listed = new Set(next.receipts);
    const late = ops.map(op => op.request_id).filter(id => applied.has(id) && !listed.has(id));
    return late.length > 0 ? { ...next, receipts: [...next.receipts, ...late] } : next;
  });
}

/** Loads a whole document. Does nothing when data exists already, unless `replace` is set. */
export async function importState<State extends StoredState, Op extends { request_id: string }>(
  db: Database, store: Store<State, Op>, incoming: State, replace = false
): Promise<"imported" | "replaced" | "skipped"> {
  return db.transaction(async tx => {
    await tx.query("SELECT pg_advisory_xact_lock($1)", [store.lockKey]);
    const stored = await readState(tx, store);
    if (stored && !replace) return "skipped";
    await writeChanges(tx, store, stored, { ...incoming, updated_at: nextTimestamp(stored?.updated_at) });
    return stored ? "replaced" : "imported";
  });
}
