"use client";

import React, { useEffect, useRef, useState } from "react";
import Link from "next/link";
import {
  activeBranches, addTop3Slot, buildQuickTask, buildRootToggleAction, buildSetTop3Action, clearDoneTop3, daysBetween,
  isStale, lastTouchedLabel, openTasks, parseTop3Scope, peopleCounts, removeTop3Slot, replaceTop3Slot, resolvedTop3,
  rootStatuses, shortDate, todayTasks, top3CandidateTasks, top3ForScope, type ResolvedTop3Item, type RootStatus,
  type Top3Candidate
} from "../../lib/life/analytics";
import { branchHref } from "../../lib/life/deep-link";
import { effectiveBranchLastTouched } from "../../lib/life/focus-link";
import {
  MAX_TOP3, cssColor, type LifeBranch, type LifeColor, type LifePriority, type LifeStateResponse, type LifeTask,
  type Top3Scope
} from "../../lib/life/types";
import { newId, useLifeState } from "./use-life-state";
import { useToday } from "./use-today";

export type HomeQueueTab = "branches" | "today";

const HOME_TOP3_SCOPE_KEY = "atlas.life.homeTop3Scope.v1";
const HOME_QUEUE_TAB_KEY = "atlas.life.homeQueueTab.v1";
const UNDO_TOAST_MS = 6000;

type UndoToast = {
  id: number;
  message: string;
  onUndo: () => void;
};

function Dot({ color }: { color: LifeColor | undefined }) {
  return <span className="hl-dot" style={{ background: color ? cssColor(color) : "var(--border-strong)" }} aria-hidden="true" />;
}

function CheckMark() {
  return <span className="hl-check" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M5 12.5l4.500 4.500L19 7.500" /></svg></span>;
}

function DropMark() {
  return <svg className="hl-drop" viewBox="0 0 24 24" aria-hidden="true">
    <path d="M12 3.5c3.6 4.3 5.8 7.2 5.8 10.2a5.8 5.8 0 0 1-11.6 0c0-3 2.2-5.9 5.8-10.2z" />
  </svg>;
}

function Top3Picker({
  heading,
  submitLabel,
  candidates,
  branches,
  today,
  highlightedTaskIds,
  highlightLabel,
  customTitle,
  customBranchId,
  onCustomTitleChange,
  onCustomBranchChange,
  onPickTask,
  onSubmitCustom,
  onClose
}: {
  heading: string;
  submitLabel: string;
  candidates: readonly Top3Candidate[];
  branches: readonly LifeBranch[];
  today: string;
  highlightedTaskIds?: ReadonlySet<string>;
  highlightLabel?: string;
  customTitle: string;
  customBranchId: string;
  onCustomTitleChange: (value: string) => void;
  onCustomBranchChange: (value: string) => void;
  onPickTask: (candidate: Top3Candidate) => void;
  onSubmitCustom: () => void;
  onClose: () => void;
}) {
  return <div
    className="hl-picker"
    role="region"
    aria-label={heading}
    onKeyDown={event => {
      if (event.key === "Escape") {
        event.stopPropagation();
        onClose();
      }
    }}
  >
    <div className="hl-picker-head">
      <span>{heading}</span>
      <button type="button" className="hl-icon-btn" aria-label="Close priority picker" onClick={onClose}>×</button>
    </div>

    {candidates.length > 0 ? (
      <ul className="hl-picker-list" aria-label="Open branch tasks">
        {candidates.map(candidate => {
          const { task, branch } = candidate;
          const isOverdue = task.due_date !== null && task.due_date < today;
          const isToday = task.due_date === today;
          const isHighlighted = highlightedTaskIds?.has(task.id) ?? false;
          return <li key={task.id}>
            <button type="button" className="hl-picker-item" onClick={() => onPickTask(candidate)}>
              <Dot color={branch.color} />
              <span className="hl-picker-title">{task.title}</span>
              <span className="hl-picker-meta">
                {isHighlighted && highlightLabel && (
                  <span className="hl-picker-week">{highlightLabel}</span>
                )}
                {(isOverdue || isToday) && (
                  <span className={`hl-picker-due${isOverdue ? " overdue" : ""}`}>
                    {isOverdue ? "Overdue" : "Today"}
                  </span>
                )}
                <span>{branch.name}</span>
              </span>
            </button>
          </li>;
        })}
      </ul>
    ) : (
      <p className="hl-picker-empty">No other open branch tasks. Add a new task below.</p>
    )}

    {branches.length > 0 && (
      <form
        className="hl-picker-custom"
        onSubmit={event => {
          event.preventDefault();
          onSubmitCustom();
        }}
      >
        <input
          type="text"
          maxLength={160}
          value={customTitle}
          placeholder="Or add a new task…"
          aria-label="New task title"
          onChange={event => onCustomTitleChange(event.target.value)}
        />
        <select
          className="hl-picker-branch"
          aria-label="Branch for new task"
          value={customBranchId}
          onChange={event => onCustomBranchChange(event.target.value)}
        >
          {branches.map(branch => (
            <option key={branch.id} value={branch.id}>{branch.name}</option>
          ))}
        </select>
        <button
          type="submit"
          className="hl-picker-submit"
          disabled={!customTitle.trim() || !customBranchId}
        >
          {submitLabel}
        </button>
      </form>
    )}
  </div>;
}

/** Home shows Daily & Weekly Top 3 plus next actions per branch with 1-click check-off and a Today queue. */
export function HomeLifeOverview({
  initial,
  local,
  initialToday,
  initialTop3Scope = "daily",
  initialQueueTab = "branches",
  initialPickerTarget = null
}: {
  initial: LifeStateResponse;
  local: boolean;
  initialToday: string;
  initialTop3Scope?: Top3Scope;
  initialQueueTab?: HomeQueueTab;
  initialPickerTarget?: "add" | string | null;
}) {
  const { data, focus, syncStatus, syncError, act, actBatch, retrySync } = useLifeState(initial, local);
  const today = useToday(initialToday);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<UndoToast | null>(null);
  const [top3Scope, setTop3Scope] = useState<Top3Scope>(initialTop3Scope);
  const [queueTab, setQueueTab] = useState<HomeQueueTab>(initialQueueTab);
  const [pickerTarget, setPickerTarget] = useState<"add" | string | null>(initialPickerTarget);
  const [customTitle, setCustomTitle] = useState("");
  const [customBranchId, setCustomBranchId] = useState(() =>
    activeBranches(initial.data)[0]?.id ?? initial.data.branches[0]?.id ?? ""
  );
  const [quickTitle, setQuickTitle] = useState("");
  const [quickBranchId, setQuickBranchId] = useState(() =>
    activeBranches(initial.data)[0]?.id ?? initial.data.branches[0]?.id ?? ""
  );
  const [quickDueToday, setQuickDueToday] = useState(false);
  const quickInputRef = useRef<HTMLInputElement>(null);
  const toastSeqRef = useRef(0);

  useEffect(() => {
    if (!error) return;
    const timer = window.setTimeout(() => setError(null), 8000);
    return () => window.clearTimeout(timer);
  }, [error]);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), UNDO_TOAST_MS);
    return () => window.clearTimeout(timer);
  }, [toast]);

  useEffect(() => {
    if (initialTop3Scope !== "daily") return;
    try {
      const saved = window.localStorage.getItem(HOME_TOP3_SCOPE_KEY);
      if (saved !== null) setTop3Scope(parseTop3Scope(saved));
    } catch {
      // Ignore private mode / storage failures.
    }
  }, [initialTop3Scope]);

  useEffect(() => {
    if (initialQueueTab !== "branches") return;
    try {
      const saved = window.localStorage.getItem(HOME_QUEUE_TAB_KEY);
      if (saved === "branches" || saved === "today") setQueueTab(saved);
    } catch {
      // Ignore private mode / storage failures.
    }
  }, [initialQueueTab]);

  useEffect(() => {
    if (!pickerTarget) return;
    const activeSlots = top3ForScope(data, top3Scope);
    if (pickerTarget === "add") {
      if (activeSlots.length >= MAX_TOP3) setPickerTarget(null);
    } else {
      const target = resolvedTop3(data, top3Scope).find(item => item.task_id === pickerTarget);
      if (!target || !target.task.done) setPickerTarget(null);
    }
  }, [data, pickerTarget, top3Scope]);

  if (!data.settings.show_on_home) return null;

  const branches = activeBranches(data);
  const pickableBranches = branches.length > 0 ? branches : data.branches;
  const effectiveBranchId = pickableBranches.some(branch => branch.id === customBranchId)
    ? customBranchId
    : (pickableBranches[0]?.id ?? "");
  const effectiveQuickBranchId = pickableBranches.some(branch => branch.id === quickBranchId)
    ? quickBranchId
    : (pickableBranches[0]?.id ?? "");
  const dailyTop3Items = resolvedTop3(data, "daily");
  const weeklyTop3Items = resolvedTop3(data, "weekly");
  const dailyDoneCount = dailyTop3Items.filter(item => item.task.done).length;
  const weeklyDoneCount = weeklyTop3Items.filter(item => item.task.done).length;
  const activeTop3 = top3ForScope(data, top3Scope);
  const top3Items = top3Scope === "daily" ? dailyTop3Items : weeklyTop3Items;
  const doneTop3Count = top3Scope === "daily" ? dailyDoneCount : weeklyDoneCount;
  const scopeLabel = top3Scope === "daily" ? "Today's Top 3" : "This week's Top 3";
  const weeklyPinnedIds = top3Scope === "daily" ? new Set(data.top3.map(item => item.task_id)) : undefined;
  const roots = rootStatuses(data, today, focus);
  const people = peopleCounts(data.people, today);
  const todayQueue = todayTasks(data, today);
  const overdueTodayCount = todayQueue.filter(item => item.overdue).length;
  const candidates = pickerTarget ? top3CandidateTasks(data, top3Scope) : [];
  const problem = error ?? (syncStatus === "error" ? syncError ?? "Your last change has not synced." : null);

  const top3CountClass = (done: number, total: number) =>
    done === MAX_TOP3 || (done > 0 && done === total) ? " done" : done > 0 ? " due" : "";

  function showToast(message: string, onUndo: () => void) {
    setToast({ id: ++toastSeqRef.current, message, onUndo });
  }

  function selectTop3Scope(next: Top3Scope) {
    setTop3Scope(next);
    setPickerTarget(null);
    try {
      window.localStorage.setItem(HOME_TOP3_SCOPE_KEY, next);
    } catch {
      // Ignore storage failures.
    }
  }

  function selectQueueTab(next: HomeQueueTab) {
    setQueueTab(next);
    try {
      window.localStorage.setItem(HOME_QUEUE_TAB_KEY, next);
    } catch {
      // Ignore storage failures.
    }
  }

  function openPicker(target: "add" | string) {
    setCustomTitle("");
    setPickerTarget(current => current === target ? null : target);
  }

  function completeTask(task: LifeTask) {
    const err = act({ action: "complete_task", id: task.id, done: true, date: today });
    if (err) {
      setError(err);
      return;
    }
    setError(null);
    showToast(`Completed "${task.title}"`, () => {
      const undoErr = act({ action: "complete_task", id: task.id, done: false, date: today });
      if (undoErr) setError(undoErr);
    });
  }

  function applyTop3Change(nextTop3: LifePriority[], toastMessage: string) {
    const scope = top3Scope;
    const previousTop3 = top3ForScope(data, scope).map(item => ({ ...item }));
    const err = act(buildSetTop3Action(scope, nextTop3));
    if (err) {
      setError(err);
      return false;
    }
    setError(null);
    showToast(toastMessage, () => {
      const undoErr = act(buildSetTop3Action(scope, previousTop3));
      if (undoErr) setError(undoErr);
    });
    return true;
  }

  function handleClearDoneTop3() {
    if (doneTop3Count === 0) return;
    const next = clearDoneTop3(data, top3Scope);
    const label = doneTop3Count === 1
      ? `Cleared 1 completed item from ${scopeLabel}`
      : `Cleared ${doneTop3Count} completed items from ${scopeLabel}`;
    if (applyTop3Change(next, label)) {
      if (pickerTarget && pickerTarget !== "add" && !next.some(item => item.task_id === pickerTarget)) {
        setPickerTarget(null);
      }
    }
  }

  function handleRemoveTop3(item: ResolvedTop3Item) {
    const next = removeTop3Slot(activeTop3, item.task_id);
    if (applyTop3Change(next, `Removed "${item.task.title}" from ${scopeLabel}`) && pickerTarget === item.task_id) {
      setPickerTarget(null);
    }
  }

  function handlePickExistingTask(target: "add" | string, task: LifeTask) {
    const next = target === "add"
      ? addTop3Slot(activeTop3, task.id)
      : replaceTop3Slot(activeTop3, target, task.id);
    if (next.length === activeTop3.length && next.every((item, idx) => item.task_id === activeTop3[idx]?.task_id)) {
      return;
    }
    const label = target === "add" ? `Added "${task.title}" to ${scopeLabel}` : `Swapped ${scopeLabel} to "${task.title}"`;
    if (applyTop3Change(next, label)) {
      setPickerTarget(null);
      setCustomTitle("");
    }
  }

  function handleCreateAndPinTask(target: "add" | string) {
    const cleaned = customTitle.trim();
    if (!cleaned || !effectiveBranchId) return;
    const scope = top3Scope;
    const current = top3ForScope(data, scope);
    const newTask: LifeTask = {
      id: newId("task"),
      branch_id: effectiveBranchId,
      title: cleaned,
      done: false,
      completed_date: null,
      due_date: null,
      is_milestone: false,
      order: 0,
      created_at: new Date().toISOString()
    };
    const next = target === "add"
      ? addTop3Slot(current, newTask.id)
      : replaceTop3Slot(current, target, newTask.id);
    if (next.length === current.length && next.every((item, idx) => item.task_id === current[idx]?.task_id)) {
      return;
    }
    const previousTop3 = current.map(item => ({ ...item }));
    const err = actBatch([
      { action: "upsert_task", task: newTask },
      buildSetTop3Action(scope, next)
    ]);
    if (err) {
      setError(err);
      return;
    }
    setError(null);
    setPickerTarget(null);
    setCustomTitle("");
    const label = target === "add" ? `Added "${cleaned}" to ${scopeLabel}` : `Swapped ${scopeLabel} to "${cleaned}"`;
    showToast(label, () => {
      const undoErr = actBatch([
        buildSetTop3Action(scope, previousTop3),
        { action: "delete_task", id: newTask.id }
      ]);
      if (undoErr) setError(undoErr);
    });
  }

  function handleUndo() {
    if (!toast) return;
    const undo = toast.onUndo;
    setToast(null);
    undo();
  }

  function handleToggleRoot(status: RootStatus) {
    const plan = buildRootToggleAction(status, today, newId("log"), new Date().toISOString());
    if (!plan) return;
    const err = act(plan.action);
    if (err) {
      setError(err);
      return;
    }
    setError(null);
    showToast(plan.message, () => {
      const undoErr = act(plan.undo);
      if (undoErr) setError(undoErr);
    });
  }

  function handleQuickAdd(event: React.FormEvent) {
    event.preventDefault();
    const created = buildQuickTask({
      id: newId("task"),
      title: quickTitle,
      branchId: effectiveQuickBranchId,
      dueToday: quickDueToday,
      today,
      nowIso: new Date().toISOString()
    });
    if (!created) return;
    const err = act({ action: "upsert_task", task: created });
    if (err) {
      setError(err);
      return;
    }
    setError(null);
    setQuickTitle("");
    setQuickDueToday(false);
    const branchName = pickableBranches.find(branch => branch.id === created.branch_id)?.name ?? "Life";
    showToast(`Added "${created.title}" to ${branchName}`, () => {
      const undoErr = act({ action: "delete_task", id: created.id });
      if (undoErr) setError(undoErr);
    });
    quickInputRef.current?.focus();
  }

  return <section className="hl" aria-labelledby="hl-title">
    <header className="hl-head">
      <h2 id="hl-title">Next actions</h2>
      {syncStatus === "offline" && <span className="hl-sync">Offline, changes queued</span>}
      <Link href="/life" prefetch={false}>Open Life →</Link>
    </header>
    {problem && <p className="hl-error" role="alert">{problem}
      {!error && <button type="button" onClick={retrySync}>Retry</button>}</p>}

    <div className="hl-body">
      <div className="hl-top">
        <div className="hl-sub">
          <div className="hl-sub-head">
            <h3 className="hl-sr">Top 3 priorities</h3>
            <div className="hl-seg hl-top-seg" role="tablist" aria-label="Top 3 scope">
              <button
                type="button"
                role="tab"
                aria-selected={top3Scope === "daily"}
                className={top3Scope === "daily" ? "active" : undefined}
                onClick={() => selectTop3Scope("daily")}
              >
                Today
                <span className={`hl-seg-count${top3CountClass(dailyDoneCount, dailyTop3Items.length)}`}>
                  {dailyDoneCount}/{MAX_TOP3}
                </span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={top3Scope === "weekly"}
                className={top3Scope === "weekly" ? "active" : undefined}
                onClick={() => selectTop3Scope("weekly")}
              >
                This week
                <span className={`hl-seg-count${top3CountClass(weeklyDoneCount, weeklyTop3Items.length)}`}>
                  {weeklyDoneCount}/{MAX_TOP3}
                </span>
              </button>
            </div>
          </div>
          <div className="hl-sub-actions">
            {doneTop3Count > 0 && (
              <button type="button" className="hl-text-btn" onClick={handleClearDoneTop3}>
                Clear done
              </button>
            )}
            <Link href="/life#review" prefetch={false}>Weekly review →</Link>
          </div>
        </div>
        {top3Items.length === 0
          ? <p className="hl-empty">
            {top3Scope === "daily"
              ? "Nothing set for today. Pick up to 3 moves to execute."
              : "Nothing set for this week. Pick an open task or run your weekly review."}
          </p>
          : <ol>{top3Items.map(item => <li key={item.task_id}>
            <div className="hl-top-row">
              <label className={item.task.done ? "done" : undefined}>
                <input type="checkbox" checked={item.task.done}
                  onChange={() => setError(act({ action: "complete_task", id: item.task.id, done: !item.task.done, date: today }))} />
                <CheckMark />
                <span className="hl-title">{item.task.title}</span>
              </label>
              {item.branch && !item.branch.archived ? (
                <Link
                  className="hl-top-branch"
                  href={branchHref(item.branch.id)}
                  prefetch={false}
                  aria-label={`Open ${item.branch.name} in Life`}
                  title={`Open ${item.branch.name} in Life`}
                >
                  <Dot color={item.branch.color} />
                </Link>
              ) : (
                <span className="hl-top-branch" aria-hidden="true">
                  <Dot color={item.branch?.color} />
                </span>
              )}
              {item.task.done && (
                <div className="hl-top-actions">
                  <button
                    type="button"
                    className={`hl-chip-btn${pickerTarget === item.task_id ? " active" : ""}`}
                    aria-expanded={pickerTarget === item.task_id}
                    aria-label={`Replace "${item.task.title}"`}
                    onClick={() => openPicker(item.task_id)}
                  >
                    Replace
                  </button>
                  <button
                    type="button"
                    className="hl-icon-btn"
                    aria-label={`Remove "${item.task.title}" from ${scopeLabel}`}
                    title={`Remove from ${scopeLabel}`}
                    onClick={() => handleRemoveTop3(item)}
                  >
                    ×
                  </button>
                </div>
              )}
            </div>
            {pickerTarget === item.task_id && (
              <Top3Picker
                heading={top3Scope === "daily" ? "Replace today's priority" : "Replace weekly priority"}
                submitLabel="Replace"
                candidates={candidates}
                branches={pickableBranches}
                today={today}
                highlightedTaskIds={weeklyPinnedIds}
                highlightLabel="This week"
                customTitle={customTitle}
                customBranchId={effectiveBranchId}
                onCustomTitleChange={setCustomTitle}
                onCustomBranchChange={setCustomBranchId}
                onPickTask={({ task }) => handlePickExistingTask(item.task_id, task)}
                onSubmitCustom={() => handleCreateAndPinTask(item.task_id)}
                onClose={() => setPickerTarget(null)}
              />
            )}
          </li>)}</ol>}
        {top3Items.length < MAX_TOP3 && (
          <div className="hl-top-foot">
            <button
              type="button"
              className={`hl-pick-btn${pickerTarget === "add" ? " active" : ""}`}
              aria-expanded={pickerTarget === "add"}
              onClick={() => openPicker("add")}
            >
              + Pick{top3Items.length === 0 ? " priority" : ""}
            </button>
            {pickerTarget === "add" && (
              <Top3Picker
                heading={top3Scope === "daily" ? "Add to Today's Top 3" : "Add to this week's Top 3"}
                submitLabel="Add"
                candidates={candidates}
                branches={pickableBranches}
                today={today}
                highlightedTaskIds={weeklyPinnedIds}
                highlightLabel="This week"
                customTitle={customTitle}
                customBranchId={effectiveBranchId}
                onCustomTitleChange={setCustomTitle}
                onCustomBranchChange={setCustomBranchId}
                onPickTask={({ task }) => handlePickExistingTask("add", task)}
                onSubmitCustom={() => handleCreateAndPinTask("add")}
                onClose={() => setPickerTarget(null)}
              />
            )}
          </div>
        )}
      </div>

      <div className="hl-queue">
        <div className="hl-queue-head">
          <div className="hl-seg" role="tablist" aria-label="Home task queue view">
            <button
              type="button"
              role="tab"
              aria-selected={queueTab === "branches"}
              className={queueTab === "branches" ? "active" : undefined}
              onClick={() => selectQueueTab("branches")}
            >
              Branches
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={queueTab === "today"}
              className={queueTab === "today" ? "active" : undefined}
              onClick={() => selectQueueTab("today")}
            >
              Today
              <span className={`hl-seg-count${overdueTodayCount > 0 ? " late" : todayQueue.length > 0 ? " due" : ""}`}>
                {todayQueue.length}
              </span>
            </button>
          </div>
          <Link className="hl-queue-link" href="/life#branches" prefetch={false}>All tasks →</Link>
        </div>

        {queueTab === "branches" ? (
          <ul className="hl-branches" aria-label="Branches">
            {branches.map(branch => {
              const queue = openTasks(data, branch.id);
              const task = queue[0] ?? null;
              const remaining = Math.max(0, queue.length - 1);
              const touched = effectiveBranchLastTouched(branch, focus);
              const targetHref = branchHref(branch.id);
              return <li key={branch.id} className="hl-branch-card">
                <div className="hl-branch-head">
                  <Link className="hl-branch-link" href={targetHref} prefetch={false}>
                    <span className="hl-name"><Dot color={branch.color} />{branch.name}</span>
                  </Link>
                  {branch.portal_href?.startsWith("/") && (
                    <Link className="hl-portal" href={branch.portal_href} prefetch={false}
                      aria-label={`Open ${branch.name} portal`} title={`Open ${branch.name}`}>
                      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 16L17 7 M10 7h7v7" /></svg>
                    </Link>
                  )}
                </div>
                <div className="hl-branch-task">
                  {task ? (
                    <>
                      <button
                        type="button"
                        className="hl-task-check-btn"
                        aria-label={`Complete "${task.title}"`}
                        title={`Complete "${task.title}"`}
                        onClick={() => completeTask(task)}
                      >
                        <CheckMark />
                      </button>
                      <Link className="hl-next" href={targetHref} prefetch={false}>
                        {task.title}
                      </Link>
                    </>
                  ) : (
                    <Link className="hl-next none" href={targetHref} prefetch={false}>
                      No next action
                    </Link>
                  )}
                </div>
                <Link className="hl-branch-foot" href={targetHref} prefetch={false}>
                  <span className={`hl-touched${isStale(touched, today) ? " stale" : ""}`}>
                    {lastTouchedLabel(touched, today)}
                  </span>
                  {remaining > 0 && (
                    <span
                      className="hl-more"
                      title={`${remaining} more open ${remaining === 1 ? "task" : "tasks"} in ${branch.name}`}
                    >
                      +{remaining}
                    </span>
                  )}
                </Link>
              </li>;
            })}
          </ul>
        ) : todayQueue.length === 0 ? (
          <div className="hl-today-empty">
            <p>All clear for today</p>
            <Link href="/life#branches" prefetch={false}>View all open tasks in Life →</Link>
          </div>
        ) : (
          <ul className="hl-today" aria-label="Tasks due today">
            {todayQueue.map(({ task, branch, overdue }) => {
              const overdueDays = overdue ? daysBetween(task.due_date!, today) : 0;
              return <li key={task.id} className={overdue ? "overdue" : undefined}>
                <button
                  type="button"
                  className="hl-task-check-btn"
                  aria-label={`Complete "${task.title}"`}
                  title={`Complete "${task.title}"`}
                  onClick={() => completeTask(task)}
                >
                  <CheckMark />
                </button>
                <Link className="hl-today-main" href={branchHref(branch.id)} prefetch={false}>
                  <span className="hl-today-title">{task.title}</span>
                  <span className="hl-today-meta">
                    <Dot color={branch.color} />
                    <span>{branch.name}</span>
                  </span>
                </Link>
                <span
                  className={`hl-due-badge${overdue ? " overdue" : ""}`}
                  title={`Due ${shortDate(task.due_date!)}`}
                >
                  {overdue ? `${overdueDays}d overdue` : "Today"}
                </span>
              </li>;
            })}
          </ul>
        )}

        {pickableBranches.length > 0 && (
          <form className="hl-quick-add" onSubmit={handleQuickAdd}>
            <input
              ref={quickInputRef}
              type="text"
              maxLength={160}
              value={quickTitle}
              placeholder="+ Quick task…"
              aria-label="Quick add task"
              enterKeyHint="done"
              onChange={event => setQuickTitle(event.target.value)}
            />
            <div className="hl-quick-controls">
              <select
                className="hl-quick-branch"
                aria-label="Branch for quick task"
                value={effectiveQuickBranchId}
                onChange={event => setQuickBranchId(event.target.value)}
              >
                {pickableBranches.map(branch => (
                  <option key={branch.id} value={branch.id}>{branch.name}</option>
                ))}
              </select>
              <button
                type="button"
                className={`hl-quick-today${quickDueToday ? " on" : ""}`}
                aria-pressed={quickDueToday}
                title="Set due date to today"
                onClick={() => setQuickDueToday(current => !current)}
              >
                Today
              </button>
              <button
                type="submit"
                className="hl-quick-submit"
                disabled={!quickTitle.trim() || !effectiveQuickBranchId}
              >
                Add
              </button>
            </div>
          </form>
        )}
      </div>
    </div>

    {toast && (
      <div className="hl-toast" role="status" aria-live="polite">
        <span className="hl-toast-dot" aria-hidden="true" />
        <span className="hl-toast-msg">{toast.message}</span>
        <button type="button" className="hl-toast-undo" onClick={handleUndo}>Undo</button>
        <button type="button" className="hl-toast-close" aria-label="Dismiss" onClick={() => setToast(null)}>×</button>
      </div>
    )}

    <nav className="hl-strip" aria-label="Life at a glance">
      <div className="hl-roots-bar">
        <Link className="hl-roots-summary" href="/life#branches" prefetch={false}>
          Roots today <b>{roots.filter(root => root.covered).length}/{roots.length}</b>
        </Link>
        {roots.length > 0 && (
          <div className="hl-root-pills" role="group" aria-label="Quick root watering">
            {roots.map(status => {
              const { root } = status;
              const style = { "--c": cssColor(root.color) } as React.CSSProperties;
              if (status.autoSource !== null) {
                const autoLabel = status.autoSource === "focus" ? "Focus" : "Review";
                if (status.covered) {
                  return <span
                    key={root.id}
                    className="hl-root-pill on auto"
                    style={style}
                    role="status"
                    title={status.autoWateredToday
                      ? `${root.name}: auto-watered today via ${autoLabel}`
                      : `${root.name}: weekly target covered`}
                  >
                    <DropMark />
                    <span>{root.name}</span>
                  </span>;
                }
                return <Link
                  key={root.id}
                  className="hl-root-pill auto"
                  style={style}
                  href={status.autoSource === "focus" ? "/focus" : "/life#review"}
                  prefetch={false}
                  title={`${root.name}: auto-waters via ${autoLabel}`}
                >
                  <DropMark />
                  <span>{root.name}</span>
                </Link>;
              }
              return <button
                key={root.id}
                type="button"
                className={`hl-root-pill${status.wateredToday ? " on" : ""}`}
                style={style}
                aria-pressed={status.wateredToday}
                aria-label={`${status.wateredToday ? "Unwater" : "Water"} ${root.name} today`}
                title={status.wateredToday ? `${root.name}: watered today (click to undo)` : `Water ${root.name} today`}
                onClick={() => handleToggleRoot(status)}
              >
                <DropMark />
                <span>{root.name}</span>
              </button>;
            })}
          </div>
        )}
      </div>
      <div className="hl-strip-meta">
        <Link href="/life#people" prefetch={false}>People <b className={people.overdue > 0 ? "late" : undefined}>{people.overdue} overdue</b>
          <b>{people.soon} this week</b></Link>
        <Link className="hl-strip-tree" href="/life#tree" prefetch={false}>Tree →</Link>
      </div>
    </nav>
  </section>;
}

