import { authorized, environmentConfig } from "../../../lib/auth";

export async function GET(request: Request) {
  if (!authorized(request.headers, environmentConfig())) return new Response("Access denied", { status: 403 });
  return Response.redirect(new URL("/finance", request.url), 307);
}
