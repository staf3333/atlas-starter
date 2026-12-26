import type { Metadata } from "next";
import { requireOwner } from "../../lib/access";
import { environmentConfig } from "../../lib/auth";
import { readBranchParam } from "../../lib/life/deep-link";
import { readLifeState } from "../../lib/life/read-state";
import { LifeApp } from "../../components/life/life-app";
import "../../components/life/life.css";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Atlas Life | Atlas",
  description: "Roots, branches, people, and the weekly review that feeds next week."
};

function defaultTodayKey(): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/New_York",
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  }).format(new Date());
}

export default async function LifePage({
  searchParams
}: {
  searchParams?: Promise<Record<string, string | string[] | undefined>>;
}) {
  await requireOwner();
  const [initial, params] = await Promise.all([
    readLifeState(),
    searchParams ?? Promise.resolve(undefined)
  ]);
  const initialBranch = readBranchParam(params);
  return (
    <LifeApp
      initial={initial}
      local={environmentConfig().mode === "local"}
      initialToday={defaultTodayKey()}
      initialBranch={initialBranch}
    />
  );
}
