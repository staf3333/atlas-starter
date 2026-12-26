import { NextResponse, type NextRequest } from "next/server";
import { environmentConfig } from "./auth";

type HeaderSource = { headers: Pick<Headers, "get"> };

export function publicOrigin(request: HeaderSource): string {
  const host = request.headers.get("x-forwarded-host") ?? request.headers.get("host") ?? "";
  const proto = environmentConfig().mode === "local" ? "http" : "https";
  return `${proto}://${host}`;
}

/** Cross-site form posts must never start worker jobs. */
export function sameOrigin(request: HeaderSource): boolean {
  const origin = request.headers.get("origin");
  if (origin && origin !== "null") return origin === publicOrigin(request);
  // Some navigations send no Origin (or "null"); Sec-Fetch-Site is browser-set and unforgeable by pages.
  return request.headers.get("sec-fetch-site") === "same-origin";
}

/** Logs why a write route refused a request, without leaking identity. */
export function logRejection(route: string, reason: "auth" | "origin", request: HeaderSource) {
  console.warn(`${route} rejected: ${reason}`, JSON.stringify({
    principal: request.headers.get("x-ms-client-principal") ? "present" : "missing",
    origin: request.headers.get("origin") ?? "missing",
    expected: publicOrigin(request),
    fetchSite: request.headers.get("sec-fetch-site") ?? "missing"
  }));
}

export function redirectTo(request: NextRequest, path: string, params: Record<string, string> = {}) {
  const url = new URL(path, publicOrigin(request));
  for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
  return NextResponse.redirect(url, 303);
}

/** Reads at most `maxBytes`, counting what actually arrives rather than trusting Content-Length. */
export async function readBoundedBody(request: Request, maxBytes: number): Promise<Uint8Array | "too-large"> {
  const lengthHeader = request.headers.get("content-length");
  if (lengthHeader !== null) {
    const parsed = Number(lengthHeader);
    if (!Number.isFinite(parsed) || parsed < 0) return new Uint8Array(0);
    if (parsed > maxBytes) return "too-large";
  }
  const stream = request.body;
  if (!stream) return new Uint8Array(0);
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value || value.byteLength === 0) continue;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => undefined);
        return "too-large";
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const combined = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    combined.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return combined;
}
