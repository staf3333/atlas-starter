import { authorized, environmentConfig } from "../../../lib/auth";
import { readLifeState } from "../../../lib/life/read-state";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  if (!authorized(request.headers, environmentConfig())) {
    return new Response("Access denied", { status: 403 });
  }
  return Response.json(await readLifeState(), {
    headers: { "Cache-Control": "no-store, private" }
  });
}
