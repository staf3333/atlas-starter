import type { QueryExecutor } from "../db";
import type { MuseScope } from "./auth";

/** Deliberately has no room for titles, names, topics, notes, or error text. */
export type MuseAuditEntry = {
  tool: string;
  scope: MuseScope;
  outcome: "ok" | "rejected" | "error";
  /** IDs of the records Atlas changed; never values supplied by the caller. */
  entity_ids: string[];
};

/** Appends one row and drops rows past the 90-day retention window in the same statement. */
export async function recordMuseAudit(db: QueryExecutor, entry: MuseAuditEntry): Promise<void> {
  await db.query(
    `WITH pruned AS (DELETE FROM mcp_audit_log WHERE created_at < now() - INTERVAL '90 days')
INSERT INTO mcp_audit_log (tool, scope, outcome, entity_ids) VALUES ($1, $2, $3, $4::text[])`,
    [entry.tool, entry.scope, entry.outcome, entry.entity_ids]
  );
}
