import { isoTimestamp, type Store } from "../db-store";
import { applyLifeOps, parseLifeData } from "./decoder";
import { MAX_FAILURES, MAX_RECEIPTS, type LifeData, type LifeOp } from "./types";

type Row = Record<string, unknown>;

const bySortOrder = (rows: Row[]) => [...rows].sort((a, b) => Number(a.sort_order) - Number(b.sort_order));
const withCreatedAt = (row: Row): Row => ({ ...row, created_at: isoTimestamp(row.created_at) });

export const lifeStore: Store<LifeData, LifeOp> = {
  lockKey: 72_012,
  receiptsTable: "life_receipts",
  receiptLimit: MAX_RECEIPTS,
  failureLimit: MAX_FAILURES,
  tables: [
    {
      name: "life_settings", key: "id", columns: {
        id: "smallint", default_tree_view: "text", active_year: "integer", show_on_home: "boolean",
        updated_at: "timestamptz"
      }
    },
    {
      name: "life_roots", key: "id", columns: {
        id: "text", name: "text", rule: "text", cadence: "text", target_per_week: "integer", feeds_branch_ids: "jsonb",
        color: "text", sort_order: "integer"
      }
    },
    {
      name: "life_root_logs", key: "id", columns: {
        id: "text", root_id: "text", date: "date", note: "text", created_at: "timestamptz"
      }
    },
    {
      name: "life_branches", key: "id", columns: {
        id: "text", name: "text", color: "text", portal_href: "text", last_touched: "date", notes: "text",
        archived: "boolean", sort_order: "integer"
      }
    },
    {
      name: "life_tasks", key: "id", columns: {
        id: "text", branch_id: "text", title: "text", done: "boolean", completed_date: "date", due_date: "date",
        is_milestone: "boolean", sort_order: "integer", created_at: "timestamptz"
      }
    },
    {
      name: "life_top3", key: "slot", replaceOnChange: true, columns: {
        slot: "smallint", task_id: "text"
      }
    },
    {
      name: "life_daily_top3", key: "slot", replaceOnChange: true, columns: {
        slot: "smallint", task_id: "text"
      }
    },
    {
      name: "life_people", key: "id", columns: {
        id: "text", name: "text", direction: "text", branch_id: "text", topic: "text", follow_up_date: "date",
        done: "boolean", completed_date: "date"
      }
    },
    {
      name: "life_reviews", key: "id", columns: {
        id: "text", date: "date", week_of: "date", wins: "jsonb", top3_titles: "jsonb", notes: "text"
      }
    }
  ],
  toRows: state => ({
    life_settings: [{ id: 1, ...state.settings, updated_at: isoTimestamp(state.updated_at) }],
    life_roots: state.roots.map((root, sort_order) => ({ ...root, sort_order })),
    life_root_logs: state.root_logs.map(withCreatedAt),
    life_branches: state.branches.map((branch, sort_order) => ({ ...branch, sort_order })),
    life_tasks: state.tasks.map(({ order, ...task }) => withCreatedAt({ ...task, sort_order: order })),
    life_top3: state.top3.map((priority, index) => ({ slot: index + 1, task_id: priority.task_id })),
    life_daily_top3: state.daily_top3.map((priority, index) => ({ slot: index + 1, task_id: priority.task_id })),
    life_people: state.people.map(person => ({ ...person })),
    life_reviews: state.reviews.map(review => ({ ...review }))
  }),
  // The publication decoder validates every row, sanitizes text anomalies, drops storage-only columns, and restores list order.
  fromRows: (rows, meta) => parseLifeData({
    version: 1,
    ...meta,
    settings: rows.life_settings[0],
    roots: bySortOrder(rows.life_roots),
    root_logs: rows.life_root_logs.map(withCreatedAt),
    branches: bySortOrder(rows.life_branches),
    tasks: rows.life_tasks.map(row => ({ ...withCreatedAt(row), order: row.sort_order })),
    top3: [...rows.life_top3].sort((a, b) => Number(a.slot) - Number(b.slot)),
    daily_top3: [...(rows.life_daily_top3 ?? [])].sort((a, b) => Number(a.slot) - Number(b.slot)),
    people: rows.life_people,
    reviews: rows.life_reviews
  }, { lenientText: true }),
  apply: applyLifeOps
};
