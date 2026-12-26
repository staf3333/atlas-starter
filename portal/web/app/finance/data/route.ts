import { environmentConfig } from "../../../lib/auth";
import { ownerAccess } from "../../../lib/owner-access";
import { readFinanceSection, readFinanceState } from "../../../lib/finance/read-state";

export const dynamic = "force-dynamic";

const HEADERS = { "Cache-Control": "no-store, private" };

export async function GET(request: Request) {
  if (!await ownerAccess(request, environmentConfig())) return new Response("Access denied", { status: 403 });
  const section = new URL(request.url).searchParams.get("section");
  if (section === null || section === "" || section === "core") {
    return Response.json(await readFinanceState("core"), { headers: HEADERS });
  }
  if (section === "full") {
    return Response.json(await readFinanceState("full"), { headers: HEADERS });
  }
  if (section === "flows" || section === "transactions" || section === "review" || section === "plaid") {
    const payload = await readFinanceSection(section);
    if (!payload) return Response.json({ error: "Finance is not published yet." }, { status: 404, headers: HEADERS });
    return Response.json(payload, { headers: HEADERS });
  }
  return Response.json({ error: "Invalid section." }, { status: 400, headers: HEADERS });
}
