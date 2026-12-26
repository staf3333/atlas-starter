"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { pickMealItem } from "../../lib/learn/picker";
import {
  LEARNING_PRIORITIES,
  MAX_REASON_LENGTH,
  MAX_TITLE_LENGTH,
  MAX_TOPIC_LENGTH,
  MAX_URL_LENGTH,
  TOPIC_PRESETS,
  type LearningItem,
  type LearningKind,
  type LearningPriority,
  type LearningStateResponse,
  type LearningStatus
} from "../../lib/learn/types";
import { detectLearningKind, validateLearningUrl } from "../../lib/learn/validation";
import { AtlasBrandMark } from "../app-icon";
import { HideValuesToggle } from "../hide-values-toggle";
import { QuickJumpTrigger } from "../quick-jump";
import { ThemeToggle } from "../theme-provider";
import { useLearnState } from "./use-learn-state";

type PriorityFilter = "all" | LearningPriority;
type KindFilter = "all" | LearningKind;
type Toast = { id: number; text: string; undo?: () => void };

const PRIORITY_LABELS: Record<LearningPriority, string> = {
  now: "Now",
  next: "Next",
  variation: "Variation"
};

const KIND_LABELS: Record<LearningKind, string> = {
  youtube: "YouTube",
  article: "Article"
};

function hostFromUrl(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return "";
  }
}

export function LearnApp({
  initialState,
  local = false,
  initialHidden = false
}: {
  initialState: LearningStateResponse;
  local?: boolean;
  initialHidden?: boolean;
}) {
  const {
    items,
    syncTone,
    syncLabel,
    syncError,
    addItem,
    setStatus,
    setPriority,
    deleteItem,
    retrySync
  } = useLearnState(initialState, local);

  const [statusFilter, setStatusFilter] = useState<LearningStatus>("queued");
  const [priorityFilter, setPriorityFilter] = useState<PriorityFilter>("all");
  const [topicFilter, setTopicFilter] = useState<string>("all");
  const [kindFilter, setKindFilter] = useState<KindFilter>("all");
  const [mealPickId, setMealPickId] = useState<string | null>(null);
  const [addOpen, setAddOpen] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [toast, setToast] = useState<Toast | null>(null);
  const toastCounter = useRef(0);

  // Add form state
  const [formTitle, setFormTitle] = useState("");
  const [formUrl, setFormUrl] = useState("");
  const [formKind, setFormKind] = useState<LearningKind>("youtube");
  const [kindTouched, setKindTouched] = useState(false);
  const [formPriority, setFormPriority] = useState<LearningPriority>("now");
  const [formTopic, setFormTopic] = useState("SD");
  const [formReason, setFormReason] = useState("");
  const [formError, setFormError] = useState<string | null>(null);

  const queuedItems = useMemo(() => items.filter(item => item.status === "queued"), [items]);
  const doneItems = useMemo(() => items.filter(item => item.status === "done"), [items]);
  const nowCount = useMemo(
    () => queuedItems.filter(item => item.priority === "now").length,
    [queuedItems]
  );

  const statusScoped = statusFilter === "queued" ? queuedItems : doneItems;

  const priorityCounts = useMemo(() => {
    const counts: Record<LearningPriority, number> = { now: 0, next: 0, variation: 0 };
    for (const item of statusScoped) counts[item.priority] += 1;
    return counts;
  }, [statusScoped]);

  const topics = useMemo(() => {
    const set = new Set<string>();
    for (const item of items) {
      if (item.topic) set.add(item.topic);
    }
    return [...set];
  }, [items]);

  // Reset topic filter if that topic no longer exists.
  useEffect(() => {
    if (topicFilter !== "all" && !topics.includes(topicFilter)) {
      setTopicFilter("all");
    }
  }, [topicFilter, topics]);

  const visibleItems = useMemo(
    () =>
      statusScoped.filter(item => {
        if (priorityFilter !== "all" && item.priority !== priorityFilter) return false;
        if (topicFilter !== "all" && item.topic !== topicFilter) return false;
        if (kindFilter !== "all" && item.kind !== kindFilter) return false;
        return true;
      }),
    [statusScoped, priorityFilter, topicFilter, kindFilter]
  );

  const mealPick = useMemo(
    () => (mealPickId ? (queuedItems.find(item => item.id === mealPickId) ?? null) : null),
    [mealPickId, queuedItems]
  );

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), 6000);
    return () => window.clearTimeout(timer);
  }, [toast]);

  const showToast = useCallback((text: string, undo?: () => void) => {
    toastCounter.current += 1;
    setToast({ id: toastCounter.current, text, undo });
  }, []);

  const handlePickMeal = useCallback(() => {
    const next = pickMealItem(queuedItems, { excludeId: mealPick?.id ?? null });
    setMealPickId(next?.id ?? null);
  }, [queuedItems, mealPick]);

  const handleToggleStatus = useCallback(
    (item: LearningItem) => {
      const nextStatus: LearningStatus = item.status === "queued" ? "done" : "queued";
      setStatus(item.id, nextStatus);
      setConfirmDeleteId(null);
      if (mealPickId === item.id && nextStatus === "done") {
        setMealPickId(null);
      }
      showToast(
        nextStatus === "done" ? `Marked done: ${item.title}` : `Back in queue: ${item.title}`,
        () => setStatus(item.id, item.status)
      );
    },
    [mealPickId, setStatus, showToast]
  );

  const handleChangePriority = useCallback(
    (item: LearningItem, nextPriority: LearningPriority) => {
      if (item.priority === nextPriority) return;
      setPriority(item.id, nextPriority);
    },
    [setPriority]
  );

  const handleDelete = useCallback(
    (item: LearningItem) => {
      deleteItem(item.id);
      setConfirmDeleteId(null);
      if (mealPickId === item.id) {
        setMealPickId(null);
      }
      showToast(`Removed: ${item.title}`);
    },
    [deleteItem, mealPickId, showToast]
  );

  const handleUrlChange = useCallback(
    (value: string) => {
      setFormUrl(value);
      setFormError(null);
      if (!kindTouched) {
        setFormKind(detectLearningKind(value));
      }
    },
    [kindTouched]
  );

  const resetForm = useCallback(() => {
    setFormTitle("");
    setFormUrl("");
    setFormKind("youtube");
    setKindTouched(false);
    setFormPriority("now");
    setFormTopic("SD");
    setFormReason("");
    setFormError(null);
  }, []);

  const handleAddSubmit = useCallback(
    (event: React.FormEvent) => {
      event.preventDefault();
      const title = formTitle.trim();
      const topic = formTopic.trim();
      const reason = formReason.trim();
      if (!title) {
        setFormError("Enter a title.");
        return;
      }
      if (title.length > MAX_TITLE_LENGTH) {
        setFormError(`Title must be ${MAX_TITLE_LENGTH} characters or fewer.`);
        return;
      }
      let safeUrl: string;
      try {
        safeUrl = validateLearningUrl(formUrl);
      } catch (error) {
        setFormError(error instanceof Error ? error.message : "Enter a valid https:// URL.");
        return;
      }
      if (!topic) {
        setFormError("Pick or enter a topic.");
        return;
      }
      if (topic.length > MAX_TOPIC_LENGTH) {
        setFormError(`Topic must be ${MAX_TOPIC_LENGTH} characters or fewer.`);
        return;
      }
      if (reason.length > MAX_REASON_LENGTH) {
        setFormError(`Reason must be ${MAX_REASON_LENGTH} characters or fewer.`);
        return;
      }

      addItem({
        title,
        url: safeUrl,
        kind: formKind,
        priority: formPriority,
        topic,
        reason
      });
      resetForm();
      setAddOpen(false);
      setStatusFilter("queued");
      showToast(`Added to queue: ${title}`);
    },
    [formTitle, formUrl, formKind, formPriority, formTopic, formReason, addItem, resetForm, showToast]
  );

  const hasActiveFilters = priorityFilter !== "all" || topicFilter !== "all" || kindFilter !== "all";

  return (
    <div className="ln-root">
      <header className="ln-header">
        <div className="ln-topbar">
          <div className="ln-brand">
            <Link href="/" prefetch={false} className="ln-home-link" aria-label="Back to Atlas home" title="Atlas home">
              <span className="ln-brand-mark" aria-hidden="true"><AtlasBrandMark size={16} /></span>
              <span>Atlas</span>
            </Link>
            <span className="ln-workspace">Learn</span>
            <span className={`ln-sync-pill ${syncTone}`} title={syncError ?? syncLabel}>
              <span className="ln-sync-dot" aria-hidden="true" />
              <span>{syncLabel}</span>
              {syncTone === "error" && (
                <button type="button" onClick={() => void retrySync()}>Retry</button>
              )}
            </span>
          </div>
          <div className="ln-header-actions">
            <QuickJumpTrigger />
            <HideValuesToggle initial={initialHidden} iconOnly />
            <ThemeToggle />
          </div>
        </div>
      </header>

      <main className="ln-main">
        {/* Title + Meal Pick Action Bar */}
        <section className="ln-hero" aria-label="Meal Pick selector">
          <div className="ln-hero-top">
            <div className="ln-hero-heading">
              <h1>Learning Queue</h1>
              <p className="ln-hero-sub">
                <span className="ln-num">{nowCount} Now</span>
                <span aria-hidden="true"> · </span>
                <span className="ln-num">{queuedItems.length} queued</span>
                <span aria-hidden="true"> · </span>
                <span className="ln-num">{doneItems.length} done</span>
              </p>
            </div>
            <div className="ln-hero-actions">
              <button
                type="button"
                className="ln-pick-btn"
                onClick={handlePickMeal}
                disabled={queuedItems.length === 0}
              >
                <svg viewBox="0 0 24 24" aria-hidden="true">
                  <path d="M4 7h12l-3-3m3 3l-3 3M20 17H8l3-3m-3 3l3 3" />
                </svg>
                <span>{mealPick ? "Pick another" : "Meal Pick"}</span>
              </button>
              <button
                type="button"
                className={`ln-add-toggle${addOpen ? " active" : ""}`}
                aria-expanded={addOpen}
                aria-controls="ln-add-panel"
                onClick={() => {
                  setAddOpen(open => !open);
                  setFormError(null);
                }}
              >
                {addOpen ? "Close" : "+ Add"}
              </button>
            </div>
          </div>

          {mealPick ? (
            <div className="ln-spotlight" aria-live="polite">
              <div className="ln-spotlight-meta">
                <span className="ln-spotlight-tag">Meal Pick</span>
                <span className={`ln-priority-badge ${mealPick.priority}`}>{PRIORITY_LABELS[mealPick.priority]}</span>
                <span className={`ln-kind-badge ${mealPick.kind}`}>{KIND_LABELS[mealPick.kind]}</span>
                <span className="ln-topic-badge">{mealPick.topic}</span>
                <span className="ln-host">{hostFromUrl(mealPick.url)}</span>
              </div>
              <a
                className="ln-spotlight-title"
                href={mealPick.url}
                target="_blank"
                rel="noopener noreferrer"
              >
                {mealPick.title}
                <span className="ln-ext-arrow" aria-hidden="true"> ↗</span>
              </a>
              {mealPick.reason && <p className="ln-spotlight-reason">{mealPick.reason}</p>}
              <div className="ln-spotlight-actions">
                <a
                  className="ln-btn-primary"
                  href={mealPick.url}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  Open ↗
                </a>
                <button
                  type="button"
                  className="ln-btn-done"
                  onClick={() => handleToggleStatus(mealPick)}
                >
                  Mark Done
                </button>
                <button
                  type="button"
                  className="ln-btn-secondary"
                  onClick={handlePickMeal}
                  disabled={queuedItems.length <= 1}
                >
                  Pick another
                </button>
              </div>
            </div>
          ) : (
            <p className="ln-hero-hint">
              {queuedItems.length > 0
                ? "Tap Meal Pick for a 70% Now / 30% Next & Variation weighted recommendation while eating or between blocks."
                : "Your queue is clear. Add a video or article, or re-queue something from Done."}
            </p>
          )}
        </section>

        {/* Collapsible Quick Add Form */}
        {addOpen && (
          <section id="ln-add-panel" className="ln-add-panel" aria-label="Add learning item">
            <form className="ln-add-form" onSubmit={handleAddSubmit} noValidate>
              <div className="ln-form-grid">
                <label className="ln-field ln-field-wide">
                  <span>URL (https://)</span>
                  <input
                    type="url"
                    required
                    maxLength={MAX_URL_LENGTH}
                    placeholder="https://www.youtube.com/watch?v=... or article link"
                    value={formUrl}
                    onChange={e => handleUrlChange(e.target.value)}
                  />
                </label>

                <label className="ln-field ln-field-wide">
                  <span>Title</span>
                  <input
                    type="text"
                    required
                    maxLength={MAX_TITLE_LENGTH}
                    placeholder="Video or article title"
                    value={formTitle}
                    onChange={e => {
                      setFormTitle(e.target.value);
                      setFormError(null);
                    }}
                  />
                </label>

                <div className="ln-field">
                  <span>Kind</span>
                  <div className="ln-seg-group" role="group" aria-label="Kind">
                    {(["youtube", "article"] as const).map(kind => (
                      <button
                        key={kind}
                        type="button"
                        className={`ln-seg-btn${formKind === kind ? " active" : ""}`}
                        aria-pressed={formKind === kind}
                        onClick={() => {
                          setFormKind(kind);
                          setKindTouched(true);
                        }}
                      >
                        {KIND_LABELS[kind]}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="ln-field">
                  <span>Priority</span>
                  <div className="ln-seg-group" role="group" aria-label="Priority">
                    {LEARNING_PRIORITIES.map(priority => (
                      <button
                        key={priority}
                        type="button"
                        className={`ln-seg-btn priority-${priority}${formPriority === priority ? " active" : ""}`}
                        aria-pressed={formPriority === priority}
                        onClick={() => setFormPriority(priority)}
                      >
                        {PRIORITY_LABELS[priority]}
                      </button>
                    ))}
                  </div>
                </div>

                <label className="ln-field ln-field-wide">
                  <span>Topic</span>
                  <div className="ln-topic-input-wrap">
                    <div className="ln-topic-presets">
                      {TOPIC_PRESETS.map(preset => (
                        <button
                          key={preset}
                          type="button"
                          className={`ln-chip${formTopic === preset ? " active" : ""}`}
                          onClick={() => {
                            setFormTopic(preset);
                            setFormError(null);
                          }}
                        >
                          {preset}
                        </button>
                      ))}
                    </div>
                    <input
                      type="text"
                      required
                      maxLength={MAX_TOPIC_LENGTH}
                      placeholder="Custom topic (e.g. SD, AI, Backend)"
                      value={formTopic}
                      onChange={e => {
                        setFormTopic(e.target.value);
                        setFormError(null);
                      }}
                    />
                  </div>
                </label>

                <label className="ln-field ln-field-wide">
                  <span>Why this is on your list (optional)</span>
                  <input
                    type="text"
                    maxLength={MAX_REASON_LENGTH}
                    placeholder="Short note tying it to what you're practicing or curious about"
                    value={formReason}
                    onChange={e => setFormReason(e.target.value)}
                  />
                </label>
              </div>

              {formError && <p className="ln-form-error" role="alert">{formError}</p>}

              <div className="ln-form-actions">
                <button type="submit" className="ln-btn-primary">Add to queue</button>
                <button
                  type="button"
                  className="ln-btn-secondary"
                  onClick={() => {
                    resetForm();
                    setAddOpen(false);
                  }}
                >
                  Cancel
                </button>
              </div>
            </form>
          </section>
        )}

        {/* Filter Bar */}
        <section className="ln-filters" aria-label="Filter learning queue">
          <div className="ln-filter-row">
            <div className="ln-status-tabs" role="tablist" aria-label="Queue status">
              <button
                type="button"
                role="tab"
                aria-selected={statusFilter === "queued"}
                className={`ln-status-tab${statusFilter === "queued" ? " active" : ""}`}
                onClick={() => setStatusFilter("queued")}
              >
                Queued <span className="ln-count">{queuedItems.length}</span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={statusFilter === "done"}
                className={`ln-status-tab${statusFilter === "done" ? " active" : ""}`}
                onClick={() => setStatusFilter("done")}
              >
                Done <span className="ln-count">{doneItems.length}</span>
              </button>
            </div>

            <div className="ln-pill-group" role="group" aria-label="Priority filter">
              <button
                type="button"
                className={`ln-pill${priorityFilter === "all" ? " active" : ""}`}
                aria-pressed={priorityFilter === "all"}
                onClick={() => setPriorityFilter("all")}
              >
                All
              </button>
              {LEARNING_PRIORITIES.map(priority => (
                <button
                  key={priority}
                  type="button"
                  className={`ln-pill priority-${priority}${priorityFilter === priority ? " active" : ""}`}
                  aria-pressed={priorityFilter === priority}
                  onClick={() => setPriorityFilter(priority)}
                >
                  {PRIORITY_LABELS[priority]} <span className="ln-count">{priorityCounts[priority]}</span>
                </button>
              ))}
            </div>
          </div>

          <div className="ln-filter-row ln-filter-row-secondary">
            <div className="ln-pill-group" role="group" aria-label="Topic filter">
              <button
                type="button"
                className={`ln-pill${topicFilter === "all" ? " active" : ""}`}
                aria-pressed={topicFilter === "all"}
                onClick={() => setTopicFilter("all")}
              >
                All topics
              </button>
              {topics.map(topic => (
                <button
                  key={topic}
                  type="button"
                  className={`ln-pill${topicFilter === topic ? " active" : ""}`}
                  aria-pressed={topicFilter === topic}
                  onClick={() => setTopicFilter(topic)}
                >
                  {topic}
                </button>
              ))}
            </div>

            <div className="ln-pill-group" role="group" aria-label="Kind filter">
              {(["all", "youtube", "article"] as const).map(kind => (
                <button
                  key={kind}
                  type="button"
                  className={`ln-pill${kindFilter === kind ? " active" : ""}`}
                  aria-pressed={kindFilter === kind}
                  onClick={() => setKindFilter(kind)}
                >
                  {kind === "all" ? "All formats" : KIND_LABELS[kind]}
                </button>
              ))}
            </div>
          </div>
        </section>

        {/* Queue List */}
        <section className="ln-list" aria-label={statusFilter === "queued" ? "Queued items" : "Completed items"}>
          {visibleItems.length === 0 ? (
            <div className="ln-empty">
              <p>
                {hasActiveFilters
                  ? "No items match the current filters."
                  : statusFilter === "queued"
                    ? "Nothing queued yet. Tap + Add to drop in a YouTube talk or article."
                    : "Nothing marked done yet."}
              </p>
              {hasActiveFilters && (
                <button
                  type="button"
                  className="ln-btn-secondary"
                  onClick={() => {
                    setPriorityFilter("all");
                    setTopicFilter("all");
                    setKindFilter("all");
                  }}
                >
                  Clear filters
                </button>
              )}
            </div>
          ) : (
            visibleItems.map(item => {
              const isSpotlight = mealPick?.id === item.id;
              const isConfirmingDelete = confirmDeleteId === item.id;
              return (
                <article
                  key={item.id}
                  className={`ln-card priority-${item.priority}${item.status === "done" ? " done" : ""}${isSpotlight ? " spotlighted" : ""}`}
                >
                  <div className="ln-card-meta">
                    <span className={`ln-priority-badge ${item.priority}`}>{PRIORITY_LABELS[item.priority]}</span>
                    <span className={`ln-kind-badge ${item.kind}`}>{KIND_LABELS[item.kind]}</span>
                    <span className="ln-topic-badge">{item.topic}</span>
                    <span className="ln-host">{hostFromUrl(item.url)}</span>
                  </div>

                  <h2 className="ln-card-title">
                    <a href={item.url} target="_blank" rel="noopener noreferrer">
                      {item.title}
                      <span className="ln-ext-arrow" aria-hidden="true"> ↗</span>
                    </a>
                  </h2>

                  {item.reason && <p className="ln-card-reason">{item.reason}</p>}

                  <div className="ln-card-actions">
                    <button
                      type="button"
                      className={`ln-status-action${item.status === "done" ? " requeue" : ""}`}
                      onClick={() => handleToggleStatus(item)}
                    >
                      {item.status === "queued" ? "✓ Done" : "↺ Re-queue"}
                    </button>

                    <div className="ln-priority-switch" role="group" aria-label={`Priority for ${item.title}`}>
                      {LEARNING_PRIORITIES.map(priority => (
                        <button
                          key={priority}
                          type="button"
                          className={`ln-prio-opt priority-${priority}${item.priority === priority ? " active" : ""}`}
                          aria-pressed={item.priority === priority}
                          onClick={() => handleChangePriority(item, priority)}
                        >
                          {PRIORITY_LABELS[priority]}
                        </button>
                      ))}
                    </div>

                    <div className="ln-delete-wrap">
                      {isConfirmingDelete ? (
                        <>
                          <button
                            type="button"
                            className="ln-delete-confirm"
                            onClick={() => handleDelete(item)}
                          >
                            Delete
                          </button>
                          <button
                            type="button"
                            className="ln-delete-cancel"
                            onClick={() => setConfirmDeleteId(null)}
                          >
                            Cancel
                          </button>
                        </>
                      ) : (
                        <button
                          type="button"
                          className="ln-delete-btn"
                          aria-label={`Delete ${item.title}`}
                          title="Delete item"
                          onClick={() => setConfirmDeleteId(item.id)}
                        >
                          ×
                        </button>
                      )}
                    </div>
                  </div>
                </article>
              );
            })
          )}
        </section>
      </main>

      {toast && (
        <div className="ln-toast" role="status" aria-live="polite">
          <span className="ln-toast-text">{toast.text}</span>
          {toast.undo && (
            <button
              type="button"
              className="ln-toast-undo"
              onClick={() => {
                toast.undo?.();
                setToast(null);
              }}
            >
              Undo
            </button>
          )}
          <button
            type="button"
            className="ln-toast-close"
            aria-label="Dismiss notification"
            onClick={() => setToast(null)}
          >
            ×
          </button>
        </div>
      )}
    </div>
  );
}
