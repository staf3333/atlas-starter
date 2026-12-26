import { cookies } from "next/headers";
import { requireOwner } from "../../lib/access";
import { environmentConfig } from "../../lib/auth";
import { HIDE_COOKIE } from "../../lib/hide-values";
import { readFinanceState } from "../../lib/finance/read-state";
import { financeLocation } from "../../lib/finance/navigation";
import { FinanceApp } from "../../components/finance/finance-app";

export const dynamic = "force-dynamic";
const NOTICES: Record<string, string> = {
  started: "Sync started. Updated data appears here without a page reload.",
  failed: "Atlas could not start a sync. Try again shortly.",
  unavailable: "Sync runs only in hosted Atlas."
};

export default async function Finance({ searchParams }: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await requireOwner();
  const [initial, params, jar] = await Promise.all([
    readFinanceState("core", { includeJobStatus: false }),
    searchParams,
    cookies()
  ]);
  const query = new URLSearchParams(Object.entries(params).flatMap(([key, value]) =>
    typeof value === "string" ? [[key, value]] : []));
  return <FinanceApp initial={initial} initialLocation={financeLocation("", query.toString())}
    hidden={jar.get(HIDE_COOKIE)?.value === "1"} local={environmentConfig().mode === "local"}
    settings={{ error: query.get("error") ?? undefined, cancelled: query.get("cancelled") ?? undefined, go: query.get("go") ?? undefined }}
    syncNotice={NOTICES[query.get("sync") ?? ""]} />;
}
