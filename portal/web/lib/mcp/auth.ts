import crypto from "node:crypto";

export const MIN_MUSE_TOKEN_LENGTH = 32;
const MAX_AUTH_HEADER_LENGTH = 1024;

/** `read` sees the Life overview and prep; `write` adds the Life writes; `finance` sees only spending pace. */
export type MuseScope = "read" | "write" | "finance";
export type MuseAuthResult = { ok: true; scope: MuseScope } | { ok: false; status: 401 | 503 };

type Env = Record<string, string | undefined>;

const digest = (value: string): Buffer => crypto.createHash("sha256").update(value, "utf8").digest();

function configuredTokens(env: Env): { scope: MuseScope; token: string }[] {
  if (env.ATLAS_MUSE_ENABLED?.trim().toLowerCase() !== "true") return [];
  const tokens = [
    { scope: "read" as const, token: env.ATLAS_MUSE_READ_TOKEN?.trim() ?? "" },
    { scope: "write" as const, token: env.ATLAS_MUSE_WRITE_TOKEN?.trim() ?? "" },
    { scope: "finance" as const, token: env.ATLAS_MUSE_FINANCE_TOKEN?.trim() ?? "" }
  ].filter(({ token }) => token.length >= MIN_MUSE_TOKEN_LENGTH);
  // One value shared by two scopes would silently give a token access it should not have.
  return new Set(tokens.map(({ token }) => token)).size === tokens.length ? tokens : [];
}

/**
 * Bearer check for `/api/mcp`. Fails closed (503) when disabled or when no usable token is configured.
 * Compares SHA-256 digests, and always every one of them, so timing reveals neither length nor scope.
 */
export function verifyMuseAuth(headers: Pick<Headers, "get">, env: Env = process.env): MuseAuthResult {
  const tokens = configuredTokens(env);
  if (tokens.length === 0) return { ok: false, status: 503 };
  const header = headers.get("authorization") ?? "";
  const candidate = header.length <= MAX_AUTH_HEADER_LENGTH ? /^Bearer +(\S+)$/i.exec(header.trim())?.[1] : undefined;
  if (!candidate) return { ok: false, status: 401 };
  const presented = digest(candidate);
  const matches = tokens.filter(({ token }) => crypto.timingSafeEqual(presented, digest(token)));
  return matches.length === 1 ? { ok: true, scope: matches[0].scope } : { ok: false, status: 401 };
}

/** In-memory, which is enough because `atlas-home` always runs exactly one replica. */
export class SlidingWindowLimiter {
  private timestamps: number[] = [];

  constructor(private readonly maxRequests = 30, private readonly windowMs = 60_000) {}

  /** Seconds to wait before retrying, or 0 when the request is allowed (and counted). */
  retryAfter(now = Date.now()): number {
    this.timestamps = this.timestamps.filter(time => time > now - this.windowMs);
    if (this.timestamps.length >= this.maxRequests) {
      return Math.max(1, Math.ceil((this.timestamps[0] + this.windowMs - now) / 1000));
    }
    this.timestamps.push(now);
    return 0;
  }
}
