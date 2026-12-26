import { environmentConfig } from "../../../lib/auth";
import { ownerAccess } from "../../../lib/owner-access";
import { readLifeState } from "../../../lib/life/read-state";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  if (!await ownerAccess(request, environmentConfig())) {
    return new Response("Access denied", { status: 403 });
  }
  return Response.json(await readLifeState(), {
    headers: { "Cache-Control": "no-store, private" }
  });
}
