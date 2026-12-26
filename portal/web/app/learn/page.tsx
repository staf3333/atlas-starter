import type { Metadata } from "next";
import { cookies } from "next/headers";
import { requireOwner } from "../../lib/access";
import { environmentConfig } from "../../lib/auth";
import { HIDE_COOKIE } from "../../lib/hide-values";
import { readLearnState } from "../../lib/learn/read-state";
import { LearnApp } from "../../components/learn/learn-app";
import "../../components/learn/learn.css";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Learn | Atlas",
  description: "Prioritized YouTube videos and articles with weighted Meal Pick synced across devices."
};

export default async function LearnPage() {
  await requireOwner();
  const [initialState, jar] = await Promise.all([
    readLearnState().catch(() => ({
      items: [],
      version: null,
      persisted: false
    })),
    cookies()
  ]);
  const isLocal = environmentConfig().mode === "local";
  const hidden = jar.get(HIDE_COOKIE)?.value === "1";
  return <LearnApp initialState={initialState} local={isLocal} initialHidden={hidden} />;
}
