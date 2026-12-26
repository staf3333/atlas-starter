/** Kept free of native imports so tests and pure modules can use it. */
export class AuthError extends Error {}
/** A non-auth failure response. */
export class HttpError extends Error { constructor(readonly status: number) { super(`Request failed (${status})`); } }
/** The server will never accept this request as sent (malformed or too large), unlike a 429 or 5xx, which are worth retrying. */
export const isRejection = (error: unknown) => error instanceof HttpError && [400, 413, 422].includes(error.status);
