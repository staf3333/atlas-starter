import { environmentConfig } from "../../../lib/auth";
import { ownerAccess } from "../../../lib/owner-access";
import { sameOrigin, logRejection } from "../../../lib/request";
import { isPostgresEnabled } from "../../../lib/db";
import { writeLocalDrillsOps, writePostgresDrillsOps } from "../../../lib/drills/read-state";
import { MAX_PAYLOAD_BYTES, validateDrillBatch, type DrillOp } from "../../../lib/drills/sync";

export async function POST(request: Request) {
  const config = environmentConfig();
  const access = await ownerAccess(request, config);
  if (!access) {
    logRejection("drills/save", "auth", request);
    return Response.json({ error: "Access denied." }, { status: 403 });
  }
  if (access === "easy-auth" && !sameOrigin(request)) {
    logRejection("drills/save", "origin", request);
    return Response.json({ error: "Cross-origin request rejected." }, { status: 403 });
  }

  let ops: DrillOp[];
  try {
    const text = await request.text();
    if (Buffer.byteLength(text, "utf8") > MAX_PAYLOAD_BYTES) {
      throw new Error("Drills save payload is too large.");
    }
    ops = validateDrillBatch(JSON.parse(text));
  } catch (error) {
    return Response.json(
      { error: error instanceof Error ? error.message : "Invalid drills payload." },
      { status: 400 }
    );
  }

  if (isPostgresEnabled()) {
    try {
      const result = await writePostgresDrillsOps(ops);
      return Response.json(
        { status: "saved", ...result, request_ids: ops.map(op => op.request_id) },
        { headers: { "Cache-Control": "no-store, private" } }
      );
    } catch (error) {
      console.error("Postgres drills save failed:", error instanceof Error ? error.name : "unknown");
      return Response.json(
        { error: "Could not reach the drills database." },
        { status: 503, headers: { "Cache-Control": "no-store, private" } }
      );
    }
  }

  if (config.mode === "local") {
    try {
      const result = await writeLocalDrillsOps(ops);
      return Response.json(
        { status: "saved", ...result, request_ids: ops.map(op => op.request_id) },
        { headers: { "Cache-Control": "no-store, private" } }
      );
    } catch (error) {
      console.error("Local drills save failed:", error instanceof Error ? error.name : "unknown");
      return Response.json(
        { error: "Could not save drills data locally." },
        { status: 500, headers: { "Cache-Control": "no-store, private" } }
      );
    }
  }

  return Response.json(
    { error: "Drills database is not configured." },
    { status: 503, headers: { "Cache-Control": "no-store, private" } }
  );
}
