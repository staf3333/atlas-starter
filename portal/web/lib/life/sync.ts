import { MAX_OPS, MAX_PAYLOAD_BYTES, type LifeData, type LifeOp } from "./types";

const encoder = new TextEncoder();

/**
 * Next batch that is safe to send. Life operations touch overlapping records (a task also moves its
 * branch and a linked priority), and worker jobs can take the lease out of order, so nothing new is
 * dispatched while any earlier operation is still unconfirmed.
 */
export function selectDispatchableOps(queue: readonly LifeOp[], submittedIds: ReadonlySet<string>): LifeOp[] {
  if (queue.some(op => submittedIds.has(op.request_id))) return [];
  const batch: LifeOp[] = [];
  let bytes = encoder.encode('{"ops":[]}').length;
  for (const op of queue) {
    const size = encoder.encode(JSON.stringify(op)).length + 1;
    if (batch.length >= MAX_OPS || (batch.length > 0 && bytes + size > MAX_PAYLOAD_BYTES)) break;
    batch.push(op);
    bytes += size;
  }
  return batch;
}

/** True for a late or cached read that would roll back changes this tab has already seen confirmed. */
export function isStaleLifeSnapshot(
  next: LifeData, confirmedReceipts: readonly string[], lastConfirmedUpdatedAt: string | null
): boolean {
  if (!lastConfirmedUpdatedAt) return false;
  const nextMs = Date.parse(next.updated_at);
  const lastMs = Date.parse(lastConfirmedUpdatedAt);
  if (!Number.isFinite(nextMs) || !Number.isFinite(lastMs) || nextMs > lastMs) return false;
  if (nextMs < lastMs) return true;
  const receipts = new Set(next.receipts);
  return confirmedReceipts.some(id => !receipts.has(id));
}
