import { isoTimestamp, type Store } from "../db-store";
import { applyFocusOps, parseFocusData } from "./decoder";
import { MAX_FAILURES, MAX_RECEIPTS, type FocusData, type FocusOp } from "./types";

export const focusStore: Store<FocusData, FocusOp> = {
  lockKey: 72_011,
  receiptsTable: "focus_receipts",
  receiptLimit: MAX_RECEIPTS,
  failureLimit: MAX_FAILURES,
  tables: [
    {
      name: "focus_settings", key: "id", columns: {
        id: "smallint", focus_minutes: "integer", short_break_minutes: "integer", long_break_minutes: "integer",
        rounds_per_cycle: "integer", active_preset: "text", daily_goal_minutes: "integer",
        work_daily_goal_minutes: "integer", sprint_target_hours: "numeric", sprint_start_date: "date",
        sprint_end_date: "date", sprint_label: "text", categories: "jsonb", work_categories: "jsonb",
        ev_enabled: "boolean", ev_rate_per_hour: "numeric", sound_enabled: "boolean", chime_sound: "text",
        tick_enabled: "boolean", notifications_enabled: "boolean", auto_start_next: "boolean",
        updated_at: "timestamptz"
      }
    },
    {
      name: "focus_sessions", key: "id", columns: {
        id: "text", date: "date", started_at: "timestamptz", ended_at: "timestamptz", duration_minutes: "integer",
        category: "text", preset: "text", note: "text", source: "text"
      }
    }
  ],
  toRows: state => ({
    focus_settings: [{ id: 1, ...state.settings, updated_at: isoTimestamp(state.updated_at) }],
    focus_sessions: state.sessions.map(session => ({
      ...session, started_at: isoTimestamp(session.started_at), ended_at: isoTimestamp(session.ended_at)
    }))
  }),
  // The publication decoder validates every row, sanitizes text anomalies, and drops storage-only columns.
  fromRows: (rows, meta) => parseFocusData({
    version: 1,
    ...meta,
    settings: rows.focus_settings[0],
    sessions: rows.focus_sessions.map(row => ({
      ...row, started_at: isoTimestamp(row.started_at), ended_at: isoTimestamp(row.ended_at)
    }))
  }, { lenientText: true }),
  apply: applyFocusOps
};
