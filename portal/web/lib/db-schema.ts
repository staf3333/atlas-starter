import type { Database } from "./db";

const SCHEMA_LOCK = 72_010;

/**
 * Receipts double as the rejection log: `error` is null for an applied operation.
 * `seq` keeps them in the order they were applied.
 */
const receipts = (name: string) => `CREATE TABLE IF NOT EXISTS ${name} (
  request_id TEXT PRIMARY KEY,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  error TEXT,
  seq BIGINT GENERATED ALWAYS AS IDENTITY
)`;

/** Every statement is safe to repeat. Later changes should append `ALTER TABLE ... IF NOT EXISTS`. */
export const SCHEMA_STATEMENTS: readonly string[] = [
  `CREATE TABLE IF NOT EXISTS focus_settings (
  id SMALLINT PRIMARY KEY CHECK (id = 1),
  focus_minutes INTEGER NOT NULL,
  short_break_minutes INTEGER NOT NULL,
  long_break_minutes INTEGER NOT NULL,
  rounds_per_cycle INTEGER NOT NULL,
  active_preset TEXT NOT NULL,
  daily_goal_minutes INTEGER NOT NULL,
  work_daily_goal_minutes INTEGER NOT NULL,
  sprint_target_hours NUMERIC(10, 2) NOT NULL,
  sprint_start_date DATE NOT NULL,
  sprint_end_date DATE NOT NULL,
  sprint_label TEXT NOT NULL,
  categories JSONB NOT NULL,
  work_categories JSONB NOT NULL,
  ev_enabled BOOLEAN NOT NULL,
  ev_rate_per_hour NUMERIC(10, 2) NOT NULL,
  sound_enabled BOOLEAN NOT NULL,
  chime_sound TEXT NOT NULL,
  tick_enabled BOOLEAN NOT NULL,
  notifications_enabled BOOLEAN NOT NULL,
  auto_start_next BOOLEAN NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL
)`,
  `CREATE TABLE IF NOT EXISTS focus_sessions (
  id TEXT PRIMARY KEY,
  date DATE NOT NULL,
  started_at TIMESTAMPTZ NOT NULL,
  ended_at TIMESTAMPTZ NOT NULL,
  duration_minutes INTEGER NOT NULL,
  category TEXT NOT NULL,
  preset TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  source TEXT NOT NULL
)`,
  "CREATE INDEX IF NOT EXISTS focus_sessions_recent ON focus_sessions (date DESC, started_at DESC)",
  receipts("focus_receipts"),
  `CREATE TABLE IF NOT EXISTS life_settings (
  id SMALLINT PRIMARY KEY CHECK (id = 1),
  default_tree_view TEXT NOT NULL,
  active_year INTEGER NOT NULL,
  show_on_home BOOLEAN NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL
)`,
  `CREATE TABLE IF NOT EXISTS life_roots (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  rule TEXT NOT NULL DEFAULT '',
  cadence TEXT NOT NULL,
  target_per_week INTEGER NOT NULL,
  feeds_branch_ids JSONB NOT NULL,
  color TEXT NOT NULL,
  sort_order INTEGER NOT NULL
)`,
  "ALTER TABLE life_roots ADD COLUMN IF NOT EXISTS rule TEXT NOT NULL DEFAULT ''",
  `CREATE TABLE IF NOT EXISTS life_root_logs (
  id TEXT PRIMARY KEY,
  root_id TEXT NOT NULL,
  date DATE NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL
)`,
  "CREATE INDEX IF NOT EXISTS life_root_logs_recent ON life_root_logs (date DESC)",
  `CREATE TABLE IF NOT EXISTS life_branches (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  color TEXT NOT NULL,
  portal_href TEXT,
  last_touched DATE,
  notes TEXT NOT NULL DEFAULT '',
  archived BOOLEAN NOT NULL DEFAULT false,
  sort_order INTEGER NOT NULL
)`,
  `CREATE TABLE IF NOT EXISTS life_tasks (
  id TEXT PRIMARY KEY,
  branch_id TEXT NOT NULL,
  title TEXT NOT NULL,
  done BOOLEAN NOT NULL,
  completed_date DATE,
  due_date DATE,
  is_milestone BOOLEAN NOT NULL,
  sort_order INTEGER NOT NULL,
  created_at TIMESTAMPTZ NOT NULL
)`,
  "CREATE INDEX IF NOT EXISTS life_tasks_branch ON life_tasks (branch_id, sort_order)",
  `CREATE TABLE IF NOT EXISTS life_top3 (
  slot SMALLINT PRIMARY KEY CHECK (slot BETWEEN 1 AND 3),
  task_id TEXT NOT NULL UNIQUE REFERENCES life_tasks(id) ON DELETE CASCADE
)`,
  `DO $$
BEGIN
  DELETE FROM life_top3
  WHERE slot NOT BETWEEN 1 AND 3
     OR task_id IS NULL
     OR NOT EXISTS (SELECT 1 FROM life_tasks t WHERE t.id = life_top3.task_id);
  DELETE FROM life_top3 a
  USING life_top3 b
  WHERE a.task_id = b.task_id AND a.slot > b.slot;
  ALTER TABLE life_top3 ALTER COLUMN task_id SET NOT NULL;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'life_top3'::regclass AND conname = 'life_top3_slot_check'
  ) THEN
    ALTER TABLE life_top3 ADD CONSTRAINT life_top3_slot_check CHECK (slot BETWEEN 1 AND 3);
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'life_top3'::regclass AND conname = 'life_top3_task_id_key'
  ) THEN
    ALTER TABLE life_top3 ADD CONSTRAINT life_top3_task_id_key UNIQUE (task_id);
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'life_top3'::regclass AND conname = 'life_top3_task_id_fkey'
  ) THEN
    ALTER TABLE life_top3
      ADD CONSTRAINT life_top3_task_id_fkey
      FOREIGN KEY (task_id) REFERENCES life_tasks(id) ON DELETE CASCADE;
  END IF;
  ALTER TABLE life_top3
    DROP COLUMN IF EXISTS id,
    DROP COLUMN IF EXISTS title,
    DROP COLUMN IF EXISTS branch_id,
    DROP COLUMN IF EXISTS done;
END;
$$`,
  `CREATE TABLE IF NOT EXISTS life_daily_top3 (
  slot SMALLINT PRIMARY KEY CHECK (slot BETWEEN 1 AND 3),
  task_id TEXT NOT NULL UNIQUE REFERENCES life_tasks(id) ON DELETE CASCADE
)`,
  `CREATE TABLE IF NOT EXISTS life_people (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  direction TEXT NOT NULL,
  branch_id TEXT,
  topic TEXT NOT NULL DEFAULT '',
  follow_up_date DATE NOT NULL,
  done BOOLEAN NOT NULL,
  completed_date DATE
)`,
  `CREATE TABLE IF NOT EXISTS life_reviews (
  id TEXT PRIMARY KEY,
  date DATE NOT NULL,
  week_of DATE NOT NULL,
  wins JSONB NOT NULL,
  top3_titles JSONB NOT NULL,
  notes TEXT NOT NULL DEFAULT ''
)`,
  receipts("life_receipts"),
  `CREATE TABLE IF NOT EXISTS finance_metadata (
  key TEXT PRIMARY KEY,
  value JSONB NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
)`,
  `CREATE TABLE IF NOT EXISTS finance_connections (
  id TEXT PRIMARY KEY,
  institution TEXT NOT NULL,
  products JSONB NOT NULL,
  connected_at TIMESTAMPTZ,
  last_success TIMESTAMPTZ,
  last_attempt TIMESTAMPTZ,
  error TEXT,
  payload JSONB NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
)`,
  `CREATE TABLE IF NOT EXISTS finance_accounts (
  connection_id TEXT NOT NULL REFERENCES finance_connections(id) ON DELETE CASCADE,
  id TEXT NOT NULL,
  name TEXT NOT NULL DEFAULT '',
  official_name TEXT,
  type TEXT,
  subtype TEXT,
  mask TEXT,
  current_balance NUMERIC(14, 2),
  available_balance NUMERIC(14, 2),
  iso_currency_code TEXT,
  payload JSONB NOT NULL,
  PRIMARY KEY (connection_id, id)
)`,
  `CREATE TABLE IF NOT EXISTS finance_transactions (
  connection_id TEXT NOT NULL REFERENCES finance_connections(id) ON DELETE CASCADE,
  id TEXT NOT NULL,
  account_id TEXT NOT NULL,
  date DATE NOT NULL,
  amount NUMERIC(14, 2),
  name TEXT NOT NULL DEFAULT '',
  merchant_name TEXT,
  pending BOOLEAN NOT NULL DEFAULT false,
  payload JSONB NOT NULL,
  PRIMARY KEY (connection_id, id)
)`,
  "CREATE INDEX IF NOT EXISTS finance_transactions_date_idx ON finance_transactions (date DESC, connection_id)",
  `CREATE TABLE IF NOT EXISTS finance_publications (
  name TEXT PRIMARY KEY,
  version TEXT NOT NULL,
  payload JSONB NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
)`,
  `CREATE TABLE IF NOT EXISTS drills_card_stats (
  card_id TEXT PRIMARY KEY,
  seen INTEGER NOT NULL DEFAULT 0,
  got_it INTEGER NOT NULL DEFAULT 0,
  missed INTEGER NOT NULL DEFAULT 0,
  streak INTEGER NOT NULL DEFAULT 0,
  last_seen_at TIMESTAMPTZ,
  last_missed_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
)`,
  receipts("drills_receipts"),
  `CREATE TABLE IF NOT EXISTS learning_items (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  url TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('youtube', 'article')),
  priority TEXT NOT NULL CHECK (priority IN ('now', 'next', 'variation')),
  topic TEXT NOT NULL,
  reason TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'done')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  completed_at TIMESTAMPTZ
)`,
  "CREATE INDEX IF NOT EXISTS learning_items_queue_idx ON learning_items (status, priority, created_at DESC)",
  receipts("learning_receipts"),
  `CREATE TABLE IF NOT EXISTS mcp_audit_log (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  tool TEXT NOT NULL,
  scope TEXT NOT NULL,
  outcome TEXT NOT NULL,
  entity_ids TEXT[] NOT NULL DEFAULT '{}'
)`,
  "CREATE INDEX IF NOT EXISTS mcp_audit_log_recent ON mcp_audit_log (created_at DESC)"
];

export async function ensureSchema(db: Database): Promise<void> {
  await db.transaction(async tx => {
    // Concurrent CREATE TABLE IF NOT EXISTS can still collide, so migrations take turns.
    await tx.query("SELECT pg_advisory_xact_lock($1)", [SCHEMA_LOCK]);
    for (const statement of SCHEMA_STATEMENTS) await tx.query(statement);
  });
}
