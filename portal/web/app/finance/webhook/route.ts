import { validateWorkerUrl } from "../../../lib/jobs";
import { readBoundedBody } from "../../../lib/request";

export const dynamic = "force-dynamic";

const MAX_WEBHOOK_BYTES = 64 * 1024;
const MAX_SIGNATURE_LEN = 8192;
const HEADERS = { "Cache-Control": "no-store" };

function json(body: Record<string, unknown>, status: number): Response {
  return Response.json(body, { status, headers: HEADERS });
}

/**
 * Publicly reachable Plaid webhook relay (Easy Auth excluded).
 * Never returns user data; forwards raw bytes + Plaid-Verification to the internal Python worker
 * for ES256 JWT + SHA-256 verification and debounced background sync.
 */
export async function POST(request: Request): Promise<Response> {
  const signature = request.headers.get("plaid-verification")?.trim();
  if (!signature || signature.length > MAX_SIGNATURE_LEN) {
    return json({ error: "Missing webhook signature" }, 401);
  }

  const rawBody = await readBoundedBody(request, MAX_WEBHOOK_BYTES);
  if (rawBody === "too-large") {
    return json({ error: "Payload too large" }, 413);
  }
  if (rawBody.byteLength === 0) {
    return json({ error: "Empty body" }, 400);
  }

  const rawWorkerUrl = process.env.ATLAS_WORKER_URL?.trim();
  const workerToken = process.env.ATLAS_WORKER_TOKEN?.trim();
  if (!rawWorkerUrl || !workerToken) {
    return json({ error: "Webhook receiver unavailable" }, 503);
  }

  let workerBaseUrl: string;
  try {
    workerBaseUrl = validateWorkerUrl(rawWorkerUrl);
  } catch {
    return json({ error: "Webhook receiver unavailable" }, 503);
  }

  try {
    const forwarded = await fetch(`${workerBaseUrl}/webhook`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${workerToken}`,
        "Content-Type": "application/json",
        "Plaid-Verification": signature,
        "Content-Length": String(rawBody.byteLength)
      },
      body: Buffer.from(rawBody),
      cache: "no-store"
    });

    if (forwarded.status === 200) {
      const payload = await forwarded.json().catch(() => null);
      const ignored = Boolean(payload && typeof payload === "object" && (payload as Record<string, unknown>).ignored === true);
      return json(ignored ? { ok: true, ignored: true } : { ok: true }, 200);
    }
    if (forwarded.status === 401) return json({ error: "Invalid webhook signature" }, 401);
    if (forwarded.status === 400) return json({ error: "Invalid webhook payload" }, 400);
    if (forwarded.status === 413) return json({ error: "Payload too large" }, 413);
    return json({ error: "Webhook delivery unavailable" }, 503);
  } catch {
    return json({ error: "Webhook delivery unavailable" }, 503);
  }
}
