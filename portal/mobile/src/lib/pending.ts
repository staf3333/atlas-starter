/** Ops waiting to reach the server, oldest first. The server dedupes by `request_id`, so resending is safe. */
export type Queued = { request_id: string; action: string };

export const MAX_BATCH = 25;
export const MAX_PENDING = 200;

export function enqueue<Op extends Queued>(queue: Op[], ...ops: Op[]): Op[] {
  const known = new Set(queue.map(op => op.request_id));
  return [...queue, ...ops.filter(op => !known.has(op.request_id))].slice(-MAX_PENDING);
}

export function dequeue<Op extends Queued>(queue: Op[], sent: Op[]): Op[] {
  const gone = new Set(sent.map(op => op.request_id));
  return queue.filter(op => !gone.has(op.request_id));
}

/**
 * Sends the queue in order, in batches. Stops at the first failure and returns what is still pending, except
 * when `rejected(error)` says the server will never accept that batch: it is dropped and counted so one bad
 * op cannot block everything behind it.
 */
export async function flush<Op extends Queued, T>(
  queue: Op[], send: (batch: Op[]) => Promise<T>, rejected: (error: unknown) => boolean = () => false
): Promise<{ pending: Op[]; last: T | null; dropped: number }> {
  let pending = queue, last: T | null = null, dropped = 0;
  while (pending.length > 0) {
    const batch = pending.slice(0, MAX_BATCH);
    try { last = await send(batch); }
    catch (error) {
      if (!rejected(error)) return { pending, last, dropped };
      dropped += batch.length;
    }
    pending = dequeue(pending, batch);
  }
  return { pending, last, dropped };
}

export function parseQueue<Op extends Queued>(raw: string | null): Op[] {
  try {
    const parsed: unknown = JSON.parse(raw ?? "[]");
    return Array.isArray(parsed) ? parsed.filter(op => typeof op?.request_id === "string" && typeof op?.action === "string") : [];
  } catch {
    return [];
  }
}
