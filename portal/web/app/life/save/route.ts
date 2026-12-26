import { environmentConfig } from "../../../lib/auth";
import { ownerAccess } from "../../../lib/owner-access";
import { sameOrigin, logRejection } from "../../../lib/request";
import { startWorker } from "../../../lib/jobs";
import { validateLifeBatch } from "../../../lib/life/decoder";
import { isPostgresEnabled } from "../../../lib/db";
import { writeLocalLifeOps, writePostgresLifeOps } from "../../../lib/life/read-state";
import { MAX_PAYLOAD_BYTES, MAX_WORKER_ARG_CHARS, type LifeOp } from "../../../lib/life/types";

export async function POST(request: Request) {
  const config = environmentConfig();
  const access = await ownerAccess(request, config);
  if (!access) {
    logRejection("life/save", "auth", request);
    return Response.json({ error: "Access denied." }, { status: 403 });
  }
  if (access === "easy-auth" && !sameOrigin(request)) {
    logRejection("life/save", "origin", request);
    return Response.json({ error: "Cross-origin request rejected." }, { status: 403 });
  }

  let ops: LifeOp[];
  try {
    const text = await request.text();
    if (Buffer.byteLength(text, "utf8") > MAX_PAYLOAD_BYTES) {
      throw new Error("Life save payload is too large.");
    }
    ops = validateLifeBatch(JSON.parse(text));
  } catch (error) {
    return Response.json(
      { error: error instanceof Error ? error.message : "Invalid life payload." },
      { status: 400 }
    );
  }

  if (isPostgresEnabled()) {
    try {
      const data = await writePostgresLifeOps(ops);
      return Response.json(
        { status: "saved", data, request_ids: ops.map(op => op.request_id) },
        { headers: { "Cache-Control": "no-store, private" } }
      );
    } catch (error) {
      console.error("Postgres life save failed:", error instanceof Error ? error.name : "unknown");
      return Response.json({ error: "Could not reach the life database." }, { status: 503 });
    }
  }

  if (config.mode === "local") {
    try {
      const data = await writeLocalLifeOps(ops);
      return Response.json(
        { status: "saved", data, request_ids: ops.map(op => op.request_id) },
        { headers: { "Cache-Control": "no-store, private" } }
      );
    } catch (error) {
      console.error("Local life save failed:", error instanceof Error ? error.name : "unknown");
      return Response.json({ error: "Could not save life data locally." }, { status: 500 });
    }
  }

  const encoded = Buffer.from(JSON.stringify({ ops }), "utf8").toString("base64url");
  if (encoded.length > MAX_WORKER_ARG_CHARS) {
    return Response.json({ error: "Life save payload exceeds worker argument limit." }, { status: 400 });
  }

  try {
    await startWorker(["life", encoded]);
  } catch (error) {
    console.error("Life worker could not start:", error instanceof Error ? error.name : "unknown");
    return Response.json({ error: "Could not start saving life changes." }, { status: 503 });
  }
  return Response.json(
    { status: "queued", request_ids: ops.map(op => op.request_id) },
    { headers: { "Cache-Control": "no-store, private" } }
  );
}
