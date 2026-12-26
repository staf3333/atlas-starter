import { createMcpHandler } from "@modelcontextprotocol/server";
import { SlidingWindowLimiter, verifyMuseAuth, type MuseScope } from "../../../lib/mcp/auth";
import { museDependencies } from "../../../lib/mcp/runtime";
import { createMuseServer } from "../../../lib/mcp/tools";
import { logRejection, publicOrigin, readBoundedBody } from "../../../lib/request";

export const dynamic = "force-dynamic";

const MAX_BODY_BYTES = 64 * 1024;
const HEADERS = { "Cache-Control": "no-store, private" };

const limiter = new SlidingWindowLimiter();
// Atlas never pushes changes, so clients may not hold subscription streams open.
const handlerFor = (scope: MuseScope) =>
  createMcpHandler(() => createMuseServer(scope, museDependencies), { maxSubscriptions: 0 });
const handlers = { read: handlerFor("read"), write: handlerFor("write"), finance: handlerFor("finance") };

const refuse = (status: number, error: string, headers?: Record<string, string>) =>
  Response.json({ error }, { status, headers: { ...HEADERS, ...headers } });
const rpcError = (code: number, message: string) =>
  Response.json({ jsonrpc: "2.0", id: null, error: { code, message } }, { status: 400, headers: HEADERS });

/**
 * Stateless MCP endpoint for Meta Muse. Easy Auth and the middleware both skip this exact path,
 * so the bearer check here is the only thing protecting it.
 */
export async function POST(request: Request): Promise<Response> {
  const auth = verifyMuseAuth(request.headers);
  if (!auth.ok) {
    if (auth.status === 503) return refuse(503, "Muse access is off.");
    logRejection("/api/mcp", "auth", request);
    return refuse(401, "Missing or invalid bearer token.", { "WWW-Authenticate": 'Bearer realm="atlas-mcp"' });
  }
  const origin = request.headers.get("origin");
  if (origin !== null && origin !== publicOrigin(request)) {
    logRejection("/api/mcp", "origin", request);
    return refuse(403, "Origin not allowed.");
  }
  const retryAfter = limiter.retryAfter();
  if (retryAfter > 0) return refuse(429, "Rate limit exceeded.", { "Retry-After": String(retryAfter) });

  const body = await readBoundedBody(request, MAX_BODY_BYTES);
  if (body === "too-large") return refuse(413, "Payload too large.");
  let parsedBody: unknown;
  try {
    parsedBody = JSON.parse(new TextDecoder().decode(body));
  } catch {
    return rpcError(-32700, "Parse error: Invalid JSON");
  }
  // The SDK would run every call in a batch, and the limiter counts requests. MCP dropped batching in 2025-06-18.
  if (Array.isArray(parsedBody)) return rpcError(-32600, "Batch requests are not supported.");

  const response = await handlers[auth.scope].fetch(request, { parsedBody });
  response.headers.set("Cache-Control", "no-store, private, no-transform");
  return response;
}

/** There are no server-sent streams to open and no sessions to delete. */
export const GET = () => refuse(405, "Use POST.", { Allow: "POST" });
export const DELETE = GET;
