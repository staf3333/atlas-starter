import { nativeSecret, redeemPairingCode } from "../../../../lib/native-auth";
import { SlidingWindowLimiter } from "../../../../lib/mcp/auth";

export const dynamic = "force-dynamic";
const limiter = new SlidingWindowLimiter(10, 60_000);

export async function POST(request: Request) {
  const secret = nativeSecret();
  if (!secret) return Response.json({ error: "Native access is not configured." }, { status: 503 });
  const wait = limiter.retryAfter();
  if (wait) return Response.json({ error: "Too many requests." }, { status: 429, headers: { "Retry-After": String(wait) } });
  const body = await request.json().catch(() => null);
  const issued = await redeemPairingCode(secret, body?.code, body?.verifier);
  if (!issued) return Response.json({ error: "Invalid or expired pairing code." }, { status: 401 });
  return Response.json({ token: issued.token, expires_at: issued.expiresAt }, { headers: { "Cache-Control": "no-store, private" } });
}
