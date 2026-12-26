import { environmentConfig } from "../../../lib/auth";
import { ownerAccess } from "../../../lib/owner-access";
import { readLearnState } from "../../../lib/learn/read-state";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  if (!await ownerAccess(request, environmentConfig())) {
    return new Response("Access denied", { status: 403 });
  }
  try {
    return Response.json(await readLearnState(), {
      headers: { "Cache-Control": "no-store, private" }
    });
  } catch (error) {
    console.error("Learn read failed:", error instanceof Error ? error.name : "unknown");
    return Response.json(
      { error: "Could not reach the learning queue database." },
      { status: 503, headers: { "Cache-Control": "no-store, private" } }
    );
  }
}
