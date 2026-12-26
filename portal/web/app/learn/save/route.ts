import { environmentConfig } from "../../../lib/auth";
import { ownerAccess } from "../../../lib/owner-access";
import { isPostgresEnabled } from "../../../lib/db";
import { writeLocalLearnOps, writePostgresLearnOps } from "../../../lib/learn/read-state";
import { MAX_PAYLOAD_BYTES, type LearningOp } from "../../../lib/learn/types";
import { validateLearningBatch } from "../../../lib/learn/validation";
import { logRejection, readBoundedBody, sameOrigin } from "../../../lib/request";

export async function POST(request: Request) {
  const config = environmentConfig();
  const access = await ownerAccess(request, config);
  if (!access) {
    logRejection("learn/save", "auth", request);
    return Response.json({ error: "Access denied." }, { status: 403 });
  }
  if (access === "easy-auth" && !sameOrigin(request)) {
    logRejection("learn/save", "origin", request);
    return Response.json({ error: "Cross-origin request rejected." }, { status: 403 });
  }

  const rawBody = await readBoundedBody(request, MAX_PAYLOAD_BYTES);
  if (rawBody === "too-large") {
    return Response.json({ error: "Learning save payload is too large." }, { status: 413 });
  }

  let ops: LearningOp[];
  try {
    const text = new TextDecoder().decode(rawBody);
    ops = validateLearningBatch(JSON.parse(text));
  } catch (error) {
    return Response.json(
      { error: error instanceof Error ? error.message : "Invalid learning payload." },
      { status: 400 }
    );
  }

  if (isPostgresEnabled()) {
    try {
      const result = await writePostgresLearnOps(ops);
      return Response.json(
        { status: "saved", ...result, request_ids: ops.map(op => op.request_id) },
        { headers: { "Cache-Control": "no-store, private" } }
      );
    } catch (error) {
      console.error("Postgres learn save failed:", error instanceof Error ? error.name : "unknown");
      return Response.json(
        { error: "Could not reach the learning queue database." },
        { status: 503, headers: { "Cache-Control": "no-store, private" } }
      );
    }
  }

  if (config.mode === "local") {
    try {
      const result = await writeLocalLearnOps(ops);
      return Response.json(
        { status: "saved", ...result, request_ids: ops.map(op => op.request_id) },
        { headers: { "Cache-Control": "no-store, private" } }
      );
    } catch (error) {
      console.error("Local learn save failed:", error instanceof Error ? error.name : "unknown");
      return Response.json(
        { error: "Could not save learning queue locally." },
        { status: 500, headers: { "Cache-Control": "no-store, private" } }
      );
    }
  }

  return Response.json(
    { error: "Learning queue database is not configured." },
    { status: 503, headers: { "Cache-Control": "no-store, private" } }
  );
}
