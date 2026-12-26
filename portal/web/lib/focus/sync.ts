import type { FocusData, FocusOp } from "./types";

/**
 * Logical target key for serializing concurrent remote saves that mutate the
 * same session or settings object, preventing an earlier job from overwriting
 * a later edit if jobs acquire the storage lease out of order.
 */
export function opConflictKey(op: FocusOp): string {
  if (op.action === "upsert_session") return `session:${op.session.id}`;
  if (op.action === "delete_session") return `session:${op.id}`;
  return "settings";
}

/**
 * Returns unsent operations that are safe to dispatch right now without racing
 * an already-submitted remote operation targeting the same session or settings.
 * Multiple unsent operations for the same unblocked target remain eligible
 * together because a single batch executes strictly in array order.
 */
export function selectDispatchableOps(
  queue: readonly FocusOp[],
  submittedIds: ReadonlySet<string>
): FocusOp[] {
  const blockedKeys = new Set<string>();
  for (const op of queue) {
    if (submittedIds.has(op.request_id)) {
      blockedKeys.add(opConflictKey(op));
    }
  }
  return queue.filter(
    op => !submittedIds.has(op.request_id) && !blockedKeys.has(opConflictKey(op))
  );
}

/**
 * Detects a stale server snapshot that would regress state already confirmed
 * in this session (for example, an older in-flight read or cached response
 * missing a receipt that was already reconciled at a newer or equal timestamp).
 */
export function isStaleFocusSnapshot(
  nextServer: FocusData,
  confirmedReceipts: readonly string[],
  lastConfirmedUpdatedAt: string | null
): boolean {
  if (confirmedReceipts.length === 0 || !lastConfirmedUpdatedAt) return false;
  const nextMs = Date.parse(nextServer.updated_at);
  const lastMs = Date.parse(lastConfirmedUpdatedAt);
  if (!Number.isFinite(nextMs) || !Number.isFinite(lastMs)) return false;
  if (nextMs > lastMs) return false;
  const nextReceipts = new Set(nextServer.receipts);
  return confirmedReceipts.some(id => !nextReceipts.has(id));
}
