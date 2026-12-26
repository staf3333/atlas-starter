import { environmentConfig } from "../../../lib/auth";
import { ownerAccess } from "../../../lib/owner-access";
import { readFocusState } from "../../../lib/focus/read-state";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  if (!await ownerAccess(request, environmentConfig())) {
    return new Response("Access denied", { status: 403 });
  }
  return Response.json(await readFocusState(), {
    headers: { "Cache-Control": "no-store, private" }
  });
}
