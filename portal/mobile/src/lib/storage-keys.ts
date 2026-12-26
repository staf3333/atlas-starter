/** Every AsyncStorage key the app owns, in one place so "clear the cache" can never touch unsent changes, the timer or settings. */
export const KEYS = {
  life: { cache: "atlas.life.cache.v1", pending: "atlas.life.pendingOps.v1" },
  drills: { cache: "atlas.drills.cache.v1", pending: "atlas.drills.pendingOps.v1" },
  learn: { cache: "atlas.learn.cache.v1", pending: "atlas.learn.pendingOps.v1" },
  focus: { timer: "atlas.focus.timer.v1", pending: "atlas.focus.pendingOps.v1", notification: "atlas.focus.notification.v1" },
  finance: { core: "atlas.finance.core.v1", review: "atlas.finance.review.v1", flows: "atlas.finance.flows.v1", hidden: "atlas.finance.hidden.v1" },
  theme: "atlas.theme.v1"
} as const;

/** Copies of server data that are safe to throw away: they are fetched again on the next refresh. */
export const CACHE_KEYS: readonly string[] = [KEYS.life.cache, KEYS.drills.cache, KEYS.learn.cache, KEYS.finance.core, KEYS.finance.review, KEYS.finance.flows];

/** Everything that holds something the owner did on this phone and the server may not have yet, or a preference. Never cleared. */
export const PROTECTED_KEYS: readonly string[] = [
  KEYS.life.pending, KEYS.drills.pending, KEYS.learn.pending, KEYS.focus.timer, KEYS.focus.pending, KEYS.focus.notification, KEYS.finance.hidden, KEYS.theme
];
