"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import {
  emptyStatsStore,
  isCardMastered,
  mergeStatsStores,
  readStatsFromStorage,
  type DrillStatsStore
} from "../../lib/drills/stats";
import { isDrillsMigrated } from "../../lib/drills/sync";

export function DrillsHomeCard({
  cardIds,
  categoryCount,
  initialStats = null
}: {
  cardIds: readonly string[];
  categoryCount: number;
  initialStats?: DrillStatsStore | null;
}) {
  const [stats, setStats] = useState<DrillStatsStore>(() => initialStats ?? emptyStatsStore());

  useEffect(() => {
    if (!initialStats) {
      setStats(readStatsFromStorage());
      return;
    }
    if (!isDrillsMigrated()) {
      const local = readStatsFromStorage();
      if (Object.keys(local.cards).length > 0) {
        setStats(mergeStatsStores(initialStats, local));
      }
    }
  }, [initialStats]);

  let seenCards = 0;
  let masteredCards = 0;
  let totalAnswers = 0;
  let totalGotIt = 0;
  for (const id of cardIds) {
    const s = stats.cards[id];
    if (!s || s.seen === 0) continue;
    seenCards += 1;
    if (isCardMastered(s)) masteredCards += 1;
    totalAnswers += s.seen;
    totalGotIt += s.gotIt;
  }
  const accuracyPct = totalAnswers > 0 ? Math.round((totalGotIt / totalAnswers) * 100) : null;

  return (
    <Link className="portal" href="/drills" prefetch={false}>
      <div className="portal-head">
        <div className="portal-title-wrap">
          <span className="portal-index" aria-hidden="true">04</span>
          <h2>Drills</h2>
        </div>
        <span className="status">
          <span className="status-dot" aria-hidden="true" />Sample Deck
        </span>
      </div>
      <p className="portal-desc">
        Mobile-first spaced-repetition flashcards with weakest-first ordering and cross-device progress sync.
      </p>
      <div className="portal-status-list" aria-label="Drills sync status">
        <div className="portal-status-row">
          <span>Deck coverage</span>
          <strong>{cardIds.length} cards · {categoryCount} categories</strong>
        </div>
        <div className="portal-status-row">
          <span>Progress</span>
          <strong>
            {seenCards > 0
              ? `${seenCards}/${cardIds.length} seen · ${masteredCards} mastered${accuracyPct !== null ? ` · ${accuracyPct}%` : ""}`
              : "Synced across devices · ready to drill"}
          </strong>
        </div>
      </div>
      <div className="portal-foot">
        <span className="portal-foot-meta">Synced across devices</span>
        <span className="open">Open Drills →</span>
      </div>
    </Link>
  );
}
