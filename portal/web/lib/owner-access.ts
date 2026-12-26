import { authorized, type AuthConfig } from "./auth";
import { NATIVE_PREFIX, bearerToken, nativeDevOpen, nativeSecret, verifyDeviceToken } from "./native-auth";

export type OwnerAccess = "easy-auth" | "native";

/**
 * Who is calling an owner-only route. A bearer token is honoured only under /api/native/, which Easy Auth
 * excludes; there it must be a valid device token, and nothing falls back to the cookie path. Bearer
 * requests are not ambient credentials, so callers skip the same-origin check for "native".
 */
export async function ownerAccess(request: Request, config: AuthConfig): Promise<OwnerAccess | null> {
  if (nativeDevOpen() && new URL(request.url).pathname.startsWith(NATIVE_PREFIX)) return "native";
  const bearer = bearerToken(request.headers);
  if (bearer !== null) {
    const secret = nativeSecret();
    const native = new URL(request.url).pathname.startsWith(NATIVE_PREFIX);
    return secret && native && await verifyDeviceToken(secret, bearer) ? "native" : null;
  }
  return authorized(request.headers, config) ? "easy-auth" : null;
}
