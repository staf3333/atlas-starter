import type { Metadata } from "next";
import { requireOwner } from "../../lib/access";
import { environmentConfig } from "../../lib/auth";
import { loadBundledDeck } from "../../lib/drills/deck";
import { readDrillsState } from "../../lib/drills/read-state";
import { emptyStatsStore } from "../../lib/drills/stats";
import { DrillsApp } from "../../components/drills/drills-app";
import "../../components/drills/drills.css";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Drills | Atlas",
  description: "Mobile-first interview prep flashcards synced across devices."
};

export default async function DrillsPage() {
  await requireOwner();
  const cards = loadBundledDeck();
  const initialState = await readDrillsState().catch(() => ({
    data: emptyStatsStore(),
    version: null,
    persisted: false
  }));
  const isLocal = environmentConfig().mode === "local";
  return <DrillsApp cards={cards} initialState={initialState} local={isLocal} />;
}
