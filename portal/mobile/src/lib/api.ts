import { ORIGIN } from "./config";
import { AuthError, HttpError } from "./http-errors";
import { tokenStore } from "./token-store";

export { AuthError, HttpError, isRejection } from "./http-errors";

/** Calls `/api/native/<path>` with the device token. A 401/403 means the token is missing, expired or revoked. */
export async function native<T>(path: string, init: { method?: "GET" | "POST"; body?: unknown } = {}): Promise<T> {
  const token = await tokenStore.token();
  // Without a token the server would treat this as a browser request, so never send one tokenless.
  if (!token) throw new AuthError("Not signed in");
  const response = await fetch(`${ORIGIN}/api/native/${path}`, {
    method: init.method ?? "GET",
    headers: { Authorization: `Bearer ${token}`, ...(init.body ? { "Content-Type": "application/json" } : {}) },
    body: init.body ? JSON.stringify(init.body) : undefined
  });
  if (response.status === 401 || response.status === 403) {
    await tokenStore.clear();
    throw new AuthError("Not signed in");
  }
  if (!response.ok) throw new HttpError(response.status);
  return response.json() as Promise<T>;
}
