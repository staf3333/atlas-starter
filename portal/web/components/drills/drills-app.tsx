"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { formatCategoryLabel, getDeckCategories, type DrillCard } from "../../lib/drills/deck";
import {
  answerCurrentCard,
  createDrillSession,
  createSessionFromCards,
  filterCardsByCategory,
  getSessionProgress,
  summarizeSession,
  type DrillAnswerOutcome,
  type DrillSessionSize,
  type DrillSessionState
} from "../../lib/drills/engine";
import {
  emptyStatsStore,
  isCardMastered,
  summarizeStats,
  type DrillCardStats,
  type DrillStatsStore
} from "../../lib/drills/stats";
import { resolveDrillShortcut } from "../../lib/drills/shortcuts";
import type { DrillStateResponse } from "../../lib/drills/sync";
import { ThemeToggle } from "../theme-provider";
import { useDrillsState } from "./use-drills-state";

const SESSION_SIZES: readonly DrillSessionSize[] = [10, 20, "all"];
const DEFAULT_INITIAL_STATE: DrillStateResponse = {
  data: emptyStatsStore(),
  version: null,
  persisted: false
};

function formatHistoryBadge(stats: DrillCardStats | undefined): {
  label: string;
  tone: "new" | "mastered" | "weak" | "neutral";
} {
  if (!stats || stats.seen === 0) {
    return { label: "New", tone: "new" };
  }
  const ratio = `${stats.gotIt}/${stats.seen}`;
  if (isCardMastered(stats)) {
    return { label: `Mastered · ${ratio}`, tone: "mastered" };
  }
  if (stats.streak === 0 && stats.missed > 0) {
    return { label: `Weak · ${ratio}`, tone: "weak" };
  }
  return { label: `${ratio} prior`, tone: "neutral" };
}

function sizeLabel(size: DrillSessionSize): string {
  return size === "all" ? "All" : String(size);
}

export function DrillsApp({
  cards,
  initialState = DEFAULT_INITIAL_STATE,
  local = false
}: {
  cards: readonly DrillCard[];
  initialState?: DrillStateResponse;
  local?: boolean;
}) {
  const categories = useMemo(() => getDeckCategories(cards), [cards]);
  const cardsById = useMemo(() => {
    const map = new Map<string, DrillCard>();
    for (const card of cards) map.set(card.id, card);
    return map;
  }, [cards]);

  const {
    stats,
    pendingCount,
    syncStatus,
    syncTone,
    syncLabel,
    syncError,
    recordResult,
    resetStats,
    retrySync
  } = useDrillsState(initialState, local);

  const [size, setSize] = useState<DrillSessionSize>(10);
  const [category, setCategory] = useState<string>("all");
  const [session, setSession] = useState<DrillSessionState>(() =>
    createDrillSession(cards, initialState.data, { category: "all", size: 10 })
  );
  const [revealed, setRevealed] = useState(false);
  const [setupOpen, setSetupOpen] = useState(false);
  const [confirmReset, setConfirmReset] = useState(false);
  const prevStatsRef = useRef<DrillStatsStore>(stats);

  // Re-rank an unstarted session if stats update from localStorage migration or cross-device refresh.
  useEffect(() => {
    if (prevStatsRef.current === stats) return;
    prevStatsRef.current = stats;
    setSession(current => {
      if (current.totalAnswers > 0) return current;
      return createDrillSession(cards, stats, {
        category: current.category,
        size: current.size
      });
    });
  }, [cards, stats]);

  const scopedCards = useMemo(() => filterCardsByCategory(cards, category), [cards, category]);
  const deckStats = useMemo(() => summarizeStats(scopedCards, stats), [scopedCards, stats]);
  const progress = useMemo(() => getSessionProgress(session), [session]);
  const sessionSummary = useMemo(() => summarizeSession(session), [session]);

  const activeCardId = session.queue[0] ?? null;
  const activeCard = activeCardId ? (cardsById.get(activeCardId) ?? null) : null;
  const activeCardStats = activeCard ? stats.cards[activeCard.id] : undefined;
  const historyBadge = formatHistoryBadge(activeCardStats);

  const startSession = useCallback(
    (nextCategory: string, nextSize: DrillSessionSize, nextStats: DrillStatsStore = stats) => {
      setCategory(nextCategory);
      setSize(nextSize);
      setSession(createDrillSession(cards, nextStats, { category: nextCategory, size: nextSize }));
      setRevealed(false);
      setConfirmReset(false);
    },
    [cards, stats]
  );

  const handleSelectSize = useCallback(
    (nextSize: DrillSessionSize) => {
      startSession(category, nextSize);
    },
    [category, startSession]
  );

  const handleSelectCategory = useCallback(
    (nextCategory: string) => {
      startSession(nextCategory, size);
    },
    [size, startSession]
  );

  const handleAnswer = useCallback(
    (outcome: DrillAnswerOutcome) => {
      if (!activeCard || session.completed) return;
      recordResult(activeCard.id, outcome);
      setSession(current => answerCurrentCard(current, outcome));
      setRevealed(false);
      setSetupOpen(false);
    },
    [activeCard, recordResult, session.completed]
  );

  const handleDrillMissed = useCallback(() => {
    const missed = sessionSummary.missedCards
      .map(item => cardsById.get(item.cardId))
      .filter((card): card is DrillCard => Boolean(card));
    if (missed.length === 0) return;
    setSession(createSessionFromCards(missed, { category, size: "all" }));
    setRevealed(false);
    setSetupOpen(false);
  }, [cardsById, category, sessionSummary.missedCards]);

  const handleResetStats = useCallback(() => {
    resetStats();
    const empty = emptyStatsStore();
    setConfirmReset(false);
    setSession(createDrillSession(cards, empty, { category, size }));
    setRevealed(false);
  }, [cards, category, resetStats, size]);

  // Desktop keyboard shortcuts: Space/Enter reveals; 1/ArrowLeft = Missed, 2/ArrowRight = Got it.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const action = resolveDrillShortcut(event, {
        revealed,
        completed: session.completed,
        hasActiveCard: Boolean(activeCard)
      });
      if (!action) return;
      event.preventDefault();
      if (action === "reveal") {
        setRevealed(true);
      } else {
        handleAnswer(action);
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [activeCard, handleAnswer, revealed, session.completed]);

  return (
    <div className="dr-root">
      <header className="dr-header">
        <div className="dr-topbar">
          <div className="dr-brand">
            <Link href="/" prefetch={false} className="dr-home-link" aria-label="Back to Atlas home" title="Atlas home">
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <path d="M14 6l-6 6 6 6" />
              </svg>
              <span>Atlas</span>
            </Link>
            <span className="dr-workspace">Drills</span>
            <span
              className={`dr-sync-pill ${syncTone}`}
              title={syncError ?? (local ? "Saved locally" : "Synced across devices")}
              aria-label={syncLabel}
            >
              <span className="dr-sync-dot" aria-hidden="true" />
              <span className="dr-sync-label">{syncLabel}</span>
              {(syncStatus === "error" || syncStatus === "offline") && pendingCount > 0 && (
                <button type="button" onClick={retrySync}>Retry</button>
              )}
            </span>
          </div>
          <div className="dr-header-actions">
            <ThemeToggle iconOnly className="dr-icon-action" />
          </div>
        </div>
      </header>

      <main className="dr-main">
        <section className={`dr-setup${setupOpen ? "" : " collapsed"}`} aria-label="Session setup and flashcard stats">
          <div className="dr-setup-bar">
            <div className="dr-stats-inline" aria-label="Flashcard stats">
              <span className="dr-stat-item">
                <span>Seen</span>
                <strong>{deckStats.seenCards}/{deckStats.totalCards}</strong>
              </span>
              <span className="dr-stat-item good">
                <span>Mastered</span>
                <strong>{deckStats.masteredCards}</strong>
              </span>
              <span className="dr-stat-item">
                <span>Accuracy</span>
                <strong>{deckStats.accuracyPct === null ? "—" : `${deckStats.accuracyPct}%`}</strong>
              </span>
            </div>
            <div className="dr-setup-bar-actions">
              <button
                type="button"
                className="dr-mini-btn"
                aria-expanded={setupOpen}
                aria-controls="dr-setup-body"
                onClick={() => {
                  setSetupOpen(open => !open);
                  setConfirmReset(false);
                }}
              >
                {setupOpen
                  ? "Hide filters"
                  : `${size === "all" ? "All cards" : `${size} cards`} · ${category === "all" ? "All" : formatCategoryLabel(category)} · Filters`}
              </button>
            </div>
          </div>

          <div id="dr-setup-body" className="dr-setup-body" hidden={!setupOpen}>
              <div className="dr-control-row">
                <span className="dr-control-label">Session size</span>
                <div className="dr-size-group" role="group" aria-label="Session size">
                  {SESSION_SIZES.map(option => (
                    <button
                      key={String(option)}
                      type="button"
                      className={`dr-size-btn${size === option ? " active" : ""}`}
                      aria-pressed={size === option}
                      onClick={() => handleSelectSize(option)}
                    >
                      {sizeLabel(option)}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <div className="dr-control-row" style={{ marginBottom: 8 }}>
                  <span className="dr-control-label">Category</span>
                </div>
                <div className="dr-categories" role="group" aria-label="Category filter">
                  <button
                    type="button"
                    className={`dr-cat-pill${category === "all" ? " active" : ""}`}
                    aria-pressed={category === "all"}
                    onClick={() => handleSelectCategory("all")}
                  >
                    <span>All</span>
                    <span className="dr-cat-count">{cards.length}</span>
                  </button>
                  {categories.map(cat => (
                    <button
                      key={cat.name}
                      type="button"
                      className={`dr-cat-pill${category === cat.name ? " active" : ""}`}
                      aria-pressed={category === cat.name}
                      onClick={() => handleSelectCategory(cat.name)}
                    >
                      <span>{formatCategoryLabel(cat.name)}</span>
                      <span className="dr-cat-count">{cat.count}</span>
                    </button>
                  ))}
                </div>
              </div>

              <div className="dr-setup-foot">
                <div className="dr-reset-group">
                  {!confirmReset ? (
                    <button
                      type="button"
                      className="dr-mini-btn"
                      disabled={Object.keys(stats.cards).length === 0}
                      onClick={() => setConfirmReset(true)}
                    >
                      Reset stats
                    </button>
                  ) : (
                    <>
                      <span className="dr-reset-prompt">Reset synced stats?</span>
                      <button type="button" className="dr-mini-btn danger" onClick={handleResetStats}>
                        Confirm reset
                      </button>
                      <button type="button" className="dr-mini-btn" onClick={() => setConfirmReset(false)}>
                        Cancel
                      </button>
                    </>
                  )}
                </div>

                <button
                  type="button"
                  className="primary dr-start-btn"
                  onClick={() => {
                    startSession(category, size);
                    setSetupOpen(false);
                  }}
                >
                  {session.totalAnswers > 0 || session.completed ? "Restart session" : "Start session"}
                </button>
              </div>
            </div>
        </section>

        {cards.length === 0 ? (
          <div className="dr-empty">No flashcards found in the bundled deck.</div>
        ) : session.completed ? (
          <section className="dr-complete" aria-label="Session summary">
            <div className="dr-complete-head">
              <h2>Session complete</h2>
              <span className="dr-badge">
                {category === "all" ? "All categories" : formatCategoryLabel(category)} · {sessionSummary.clearedCount} cards
              </span>
            </div>

            <div className="dr-complete-grid">
              <div className="dr-metric-box">
                <span className="dr-metric-label">First-try accuracy</span>
                <span className={`dr-metric-value${sessionSummary.firstTryAccuracyPct >= 80 ? " good" : ""}`}>
                  {sessionSummary.firstTryAccuracyPct}%
                </span>
                <span className="dr-metric-sub">
                  {sessionSummary.firstTryGotItCount}/{sessionSummary.totalUnique} clean
                </span>
              </div>
              <div className="dr-metric-box">
                <span className="dr-metric-label">Cards cleared</span>
                <span className="dr-metric-value">
                  {sessionSummary.clearedCount}/{sessionSummary.totalUnique}
                </span>
                <span className="dr-metric-sub">All recalled</span>
              </div>
              <div className="dr-metric-box">
                <span className="dr-metric-label">Total reps</span>
                <span className="dr-metric-value">{sessionSummary.totalAnswers}</span>
                <span className="dr-metric-sub">
                  {sessionSummary.totalAnswers - sessionSummary.totalUnique} re-queued
                </span>
              </div>
            </div>

            {sessionSummary.missedCards.length > 0 ? (
              <div className="dr-missed-section">
                <h3>Most missed this run</h3>
                <ul className="dr-missed-list">
                  {sessionSummary.missedCards.map(item => {
                    const card = cardsById.get(item.cardId);
                    if (!card) return null;
                    return (
                      <li key={item.cardId} className="dr-missed-row">
                        <div>
                          <div className="dr-missed-front">{card.front}</div>
                          <span className="dr-missed-cat">{formatCategoryLabel(card.category)}</span>
                        </div>
                        <span className="dr-badge weak">{item.misses}× missed</span>
                      </li>
                    );
                  })}
                </ul>
              </div>
            ) : (
              <div className="dr-clean-sweep">Clean sweep — zero misses this run.</div>
            )}

            <div className="dr-complete-actions">
              {sessionSummary.missedCards.length > 0 && (
                <button type="button" className="primary" onClick={handleDrillMissed}>
                  Drill missed cards ({sessionSummary.missedCards.length})
                </button>
              )}
              <button
                type="button"
                className={sessionSummary.missedCards.length === 0 ? "primary" : undefined}
                onClick={() => {
                  startSession(category, size);
                  setSetupOpen(false);
                }}
              >
                New session
              </button>
              <button
                type="button"
                onClick={() => {
                  setSetupOpen(true);
                  startSession(category, size);
                }}
              >
                Change filter
              </button>
            </div>
          </section>
        ) : activeCard ? (
          <section className="dr-stage" aria-label="Active flashcard">
            <div className="dr-progress-wrap">
              <div className="dr-progress-meta">
                <span className="dr-progress-count">
                  Card {progress.currentCardNumber} / {progress.totalUnique}
                </span>
                <span className="dr-progress-sub">
                  {progress.clearedCount} cleared · {progress.remainingInQueue} left
                </span>
              </div>
              <div
                className="dr-progress-track"
                role="progressbar"
                aria-valuemin={0}
                aria-valuemax={progress.totalUnique}
                aria-valuenow={progress.clearedCount}
                aria-label="Session progress"
              >
                <div
                  className="dr-progress-fill"
                  style={{ transform: `scaleX(${Math.min(1, Math.max(0, progress.pct / 100))})` }}
                />
              </div>
            </div>

            {!revealed ? (
              <button
                type="button"
                className="dr-card dr-card-interactive"
                onClick={() => setRevealed(true)}
                aria-label="Reveal flashcard answer"
              >
                <div className="dr-card-head">
                  <div className="dr-card-badges">
                    <span className="dr-badge category">{formatCategoryLabel(activeCard.category)}</span>
                    {progress.isRetryCard && (
                      <span className="dr-badge retry">Retry · missed {progress.currentCardMisses}×</span>
                    )}
                  </div>
                  <span
                    className={`dr-badge${historyBadge.tone === "mastered" ? " mastered" : historyBadge.tone === "weak" ? " weak" : ""}`}
                  >
                    {historyBadge.label}
                  </span>
                </div>

                <div className="dr-card-body">
                  <div>
                    <span className="dr-face-label">Prompt</span>
                    <p className="dr-front-text">{activeCard.front}</p>
                  </div>
                </div>

                <div className="dr-tap-hint">
                  <span>Tap card to reveal answer</span>
                  <span className="dr-kbd">Space</span>
                </div>
              </button>
            ) : (
              <div className="dr-card revealed" role="region" aria-label="Flashcard answer revealed">
                <div className="dr-card-head">
                  <div className="dr-card-badges">
                    <span className="dr-badge category">{formatCategoryLabel(activeCard.category)}</span>
                    {progress.isRetryCard && (
                      <span className="dr-badge retry">Retry · missed {progress.currentCardMisses}×</span>
                    )}
                  </div>
                  <span
                    className={`dr-badge${historyBadge.tone === "mastered" ? " mastered" : historyBadge.tone === "weak" ? " weak" : ""}`}
                  >
                    {historyBadge.label}
                  </span>
                </div>

                <div className="dr-card-body">
                  <div>
                    <span className="dr-face-label">Prompt</span>
                    <p className="dr-front-text">{activeCard.front}</p>
                  </div>
                  <div className="dr-answer-block">
                    <span className="dr-face-label">Answer</span>
                    <p className="dr-back-text">{activeCard.back}</p>
                  </div>
                </div>
              </div>
            )}

            <div className="dr-action-dock">
              {!revealed ? (
                <button type="button" className="primary dr-reveal-btn" onClick={() => setRevealed(true)}>
                  <span>Reveal answer</span>
                  <span className="dr-kbd">Space</span>
                </button>
              ) : (
                <div className="dr-grade-row">
                  <button
                    type="button"
                    className="dr-grade-btn missed"
                    onClick={() => handleAnswer("missed")}
                  >
                    <span className="dr-grade-btn-title">
                      <span>Missed</span>
                      <span className="dr-kbd">1</span>
                    </span>
                    <span className="dr-grade-btn-sub">Comes back soon</span>
                  </button>
                  <button
                    type="button"
                    className="dr-grade-btn got-it"
                    onClick={() => handleAnswer("got_it")}
                  >
                    <span className="dr-grade-btn-title">
                      <span>Got it</span>
                      <span className="dr-kbd">2</span>
                    </span>
                    <span className="dr-grade-btn-sub">Clear card</span>
                  </button>
                </div>
              )}
            </div>
          </section>
        ) : null}
      </main>
    </div>
  );
}
