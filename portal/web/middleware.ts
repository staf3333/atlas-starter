import { NextResponse, type NextRequest } from "next/server";
import { authorized, deniedGoogleSubject, environmentConfig } from "./lib/auth";
import { IDLE_SECONDS, UNLOCK_COOKIE, cookieOptions, lockable, passkeys, unlockSecret, unlockToken, unlockedAt } from "./lib/unlock";
import { sitePolicy } from "./lib/content-security";

export async function middleware(request: NextRequest) {
  const nonce = btoa(crypto.randomUUID());
  const development = process.env.NODE_ENV === "development";
  const policy = sitePolicy(nonce, development);
  let response: NextResponse;
  let refresh: string | null = null;
  try {
    if (!authorized(request.headers, environmentConfig())) {
      const google = deniedGoogleSubject(request.headers);
      response = new NextResponse(google
        ? `Access denied. This Google account is not the Atlas owner.\nGoogle account ID: ${google}\nSign out: /.auth/logout`
        : "Access denied", { status: 403, headers: { "Content-Type": "text/plain; charset=utf-8" } });
    } else {
      const path = request.nextUrl.pathname;
      const secret = unlockSecret();
      // Face ID lock: on phones, once a passkey is configured, every page needs a recent unlock.
      const locked = secret && passkeys().length && lockable(request.headers.get("user-agent")) &&
        path !== "/unlock" && !path.startsWith("/unlock/") &&
        !(await unlockedAt(secret, request.cookies.get(UNLOCK_COOKIE)?.value));
      if (locked) {
        const page = request.method === "GET" && request.headers.get("sec-fetch-dest") !== "iframe" &&
          !["/finance/data", "/finance/transactions/activity", "/focus/data", "/life/data", "/drills/data", "/learn/data"].includes(path);
        response = page
          ? NextResponse.redirect(new URL(`/unlock?next=${encodeURIComponent(path + request.nextUrl.search)}`, request.url), 303)
          : new NextResponse("Locked", { status: 401 });
      } else {
        if (secret && lockable(request.headers.get("user-agent")) && request.cookies.has(UNLOCK_COOKIE) && !path.startsWith("/unlock")) {
          refresh = await unlockToken(secret);
        }
        const requestHeaders = new Headers(request.headers);
        requestHeaders.set("x-nonce", nonce);
        requestHeaders.set("Content-Security-Policy", policy);
        response = NextResponse.next({ request: { headers: requestHeaders } });
      }
    }
  } catch {
    console.error("Atlas authorization configuration invalid");
    response = new NextResponse("Service unavailable", { status: 503 });
  }
  if (refresh) response.cookies.set(UNLOCK_COOKIE, refresh, cookieOptions(IDLE_SECONDS));
  response.headers.set("Content-Security-Policy", policy);
  response.headers.set("Cache-Control", "no-store, private");
  return response;
}

export const config = {
  // The app manifest, icons, signed Plaid webhook, and bearer-authenticated Muse MCP endpoint and device-token /api/native routes are excluded from Easy Auth too.
  matcher: ["/((?!_next/static|_next/image|healthz|manifest\\.webmanifest|icon|apple-icon|finance/webhook$|api/mcp$|api/native/|\\.auth/).*)"]
};
