/** Pure Life helpers: build and validate ops, and project pending ops onto server data for instant UI. */
import { applyLifeOps, validateLifeOp } from "atlas-life/decoder";
import type { LifeAction, LifeData, LifeOp } from "atlas-life/types";

/** Validates an action the way the server will. Throws a readable message when it is malformed. */
export const makeOp = (action: LifeAction, requestId: string): LifeOp => validateLifeOp({ ...action, request_id: requestId });

/** What the screen shows: the server's data with every still-unsent change applied on top. */
export const project = (server: LifeData, pending: readonly LifeOp[]): LifeData => (pending.length ? applyLifeOps(server, pending) : server);

/** The reason `op` would be rejected on top of `view` (for example, its task was deleted elsewhere), or null. */
export function rejection(view: LifeData, op: LifeOp): string | null {
  const next = applyLifeOps({ ...view, failures: [] }, [op]);
  return next.failures.find(item => item.request_id === op.request_id)?.error ?? null;
}
