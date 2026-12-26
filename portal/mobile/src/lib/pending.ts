import type { FocusOp } from "atlas-focus/types";

/** Ops waiting to reach the server, oldest first. The server dedupes by `request_id`, so resending is safe. */
export const MAX_BATCH = 25;
export const MAX_PENDING = 200;

export function enqueue(queue: FocusOp[], ...ops: FocusOp[]): FocusOp[] {
  const known = new Set(queue.map(op => op.request_id));
  return [...queue, ...ops.filter(op => !known.has(op.request_id))].slice(-MAX_PENDING);
}

export function dequeue(queue: FocusOp[], sent: FocusOp[]): FocusOp[] {
  const gone = new Set(sent.map(op => op.request_id));
  return queue.filter(op => !gone.has(op.request_id));
}

/** Sends the queue in batches. Stops at the first failure and returns what is still pending. */
export async function flush<T>(
  queue: FocusOp[], send: (batch: FocusOp[]) => Promise<T>
): Promise<{ pending: FocusOp[]; last: T | null }> {
  let pending = queue, last: T | null = null;
  while (pending.length > 0) {
    const batch = pending.slice(0, MAX_BATCH);
    try { last = await send(batch); } catch { return { pending, last }; }
    pending = dequeue(pending, batch);
  }
  return { pending, last };
}

export function parseQueue(raw: string | null): FocusOp[] {
  try {
    const parsed: unknown = JSON.parse(raw ?? "[]");
    return Array.isArray(parsed) ? parsed.filter(op => typeof op?.request_id === "string" && typeof op?.action === "string") : [];
  } catch {
    return [];
  }
}
