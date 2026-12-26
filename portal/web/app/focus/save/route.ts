import { environmentConfig } from "../../../lib/auth";
import { ownerAccess } from "../../../lib/owner-access";
import { sameOrigin, logRejection } from "../../../lib/request";
import { startWorker } from "../../../lib/jobs";
import { validateFocusBatch } from "../../../lib/focus/decoder";
import { isPostgresEnabled } from "../../../lib/db";
import { writeLocalFocusOps, writePostgresFocusOps } from "../../../lib/focus/read-state";
import { MAX_PAYLOAD_BYTES, MAX_WORKER_ARG_CHARS, type FocusOp } from "../../../lib/focus/types";

export async function POST(request: Request) {
  const config = environmentConfig();
  const access = await ownerAccess(request, config);
  if (!access) {
    logRejection("focus/save", "auth", request);
    return Response.json({ error: "Access denied." }, { status: 403 });
  }
  if (access === "easy-auth" && !sameOrigin(request)) {
    logRejection("focus/save", "origin", request);
    return Response.json({ error: "Cross-origin request rejected." }, { status: 403 });
  }

  let ops: FocusOp[];
  try {
    const text = await request.text();
    if (Buffer.byteLength(text, "utf8") > MAX_PAYLOAD_BYTES) {
      throw new Error("Focus save payload is too large.");
    }
    ops = validateFocusBatch(JSON.parse(text));
  } catch (error) {
    return Response.json(
      { error: error instanceof Error ? error.message : "Invalid focus payload." },
      { status: 400 }
    );
  }

  if (isPostgresEnabled()) {
    try {
      const data = await writePostgresFocusOps(ops);
      return Response.json(
        { status: "saved", data, request_ids: ops.map(op => op.request_id) },
        { headers: { "Cache-Control": "no-store, private" } }
      );
    } catch (error) {
      console.error("Postgres focus save failed:", error instanceof Error ? error.name : "unknown");
      return Response.json({ error: "Could not reach the focus database." }, { status: 503 });
    }
  }

  if (config.mode === "local") {
    try {
      const data = await writeLocalFocusOps(ops);
      return Response.json(
        { status: "saved", data, request_ids: ops.map(op => op.request_id) },
        { headers: { "Cache-Control": "no-store, private" } }
      );
    } catch (error) {
      console.error("Local focus save failed:", error instanceof Error ? error.name : "unknown");
      return Response.json({ error: "Could not save focus data locally." }, { status: 500 });
    }
  }

  const encoded = Buffer.from(JSON.stringify({ ops }), "utf8").toString("base64url");
  if (encoded.length > MAX_WORKER_ARG_CHARS) {
    return Response.json({ error: "Focus save payload exceeds worker argument limit." }, { status: 400 });
  }

  try {
    await startWorker(["focus", encoded]);
  } catch (error) {
    console.error("Focus worker could not start:", error instanceof Error ? error.name : "unknown");
    return Response.json({ error: "Could not start saving focus changes." }, { status: 503 });
  }
  return Response.json(
    { status: "queued", request_ids: ops.map(op => op.request_id) },
    { headers: { "Cache-Control": "no-store, private" } }
  );
}
