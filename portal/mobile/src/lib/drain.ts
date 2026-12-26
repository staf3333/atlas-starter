import { AuthError } from "./http-errors";
import { flush, type Queued } from "./pending";

export type DrainSource<Op extends Queued, R> = {
  read: () => Op[];
  write: (ops: Op[]) => Promise<void>;
  send: (batch: Op[]) => Promise<R>;
  rejected?: (error: unknown) => boolean;
  /** Called with the server's latest answer after each pass that got something through. */
  onResult: (last: R) => void;
};

/**
 * Sends a persisted op queue in order until it is empty or a send fails. `read` is consulted again after every
 * network call, so ops added while a send was in flight stay queued and go out on the next pass; only ops that
 * were in the pass's snapshot and actually went out are removed.
 */
export async function drain<Op extends Queued, R>(source: DrainSource<Op, R>): Promise<{ stalled: boolean; signedOut: boolean }> {
  while (source.read().length > 0) {
    const snapshot = source.read();
    let signedOut = false;
    const outcome = await flush(snapshot, async batch => {
      try { return await source.send(batch); }
      catch (error) { signedOut ||= error instanceof AuthError; throw error; }
    }, source.rejected);
    if (outcome.last !== null) source.onResult(outcome.last);
    const left = new Set(outcome.pending.map(op => op.request_id));
    const sent = new Set(snapshot.filter(op => !left.has(op.request_id)).map(op => op.request_id));
    await source.write(source.read().filter(op => !sent.has(op.request_id)));
    if (signedOut) return { stalled: true, signedOut: true };
    if (outcome.pending.length > 0) return { stalled: true, signedOut: false };
  }
  return { stalled: false, signedOut: false };
}
