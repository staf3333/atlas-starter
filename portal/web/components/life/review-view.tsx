"use client";

import React, { useEffect, useState } from "react";
import {
  activeBranches, buildReview, isStale, lastTouchedLabel, nextAction, openTasks, peopleGroups, resolvedTop3,
  rootStatuses, shortDate, weekStart, type PriorityDraft
} from "../../lib/life/analytics";
import { effectiveBranchLastTouched } from "../../lib/life/focus-link";
import type { LifeAction, LifeReview } from "../../lib/life/types";
import { WaterButton } from "./branches-view";
import { PersonRow } from "./people-view";
import { ConfirmButton, Dot, HydrationDots, Icon, IconButton, InlineText, type LifeViewProps } from "./ui";
import { newId } from "./use-life-state";

const DRAFT_KEY = "atlas.life.reviewDraft.v1";
const EMPTY_SLOT: PriorityDraft = { title: "", branch_id: null, task_id: null };

type Draft = { wins: Record<string, string>; slots: PriorityDraft[]; notes: string };
const emptyDraft = (): Draft => ({ wins: {}, slots: [EMPTY_SLOT, EMPTY_SLOT, EMPTY_SLOT], notes: "" });

export function readDraft(raw: string | null): Draft {
  const base = emptyDraft();
  try {
    const value = JSON.parse(raw ?? "null") as Partial<Draft> | null;
    if (!value || typeof value !== "object") return base;
    const text = (item: unknown) => typeof item === "string" ? item : "";
    const wins = Object.fromEntries(Object.entries(value.wins ?? {}).filter(([, win]) => typeof win === "string"));
    const slots = base.slots.map((slot, index) => {
      const stored = Array.isArray(value.slots) ? value.slots[index] : null;
      return stored ? { title: text(stored.title), branch_id: text(stored.branch_id) || null, task_id: text(stored.task_id) || null } : slot;
    });
    return { wins, slots, notes: text(value.notes) };
  } catch {
    return base;
  }
}

function PastReview({ review, view }: { review: LifeReview; view: LifeViewProps }) {
  const { data, act } = view;
  const wins = Object.entries(review.wins);
  return <details className="lf-past">
    <summary><Icon name="chevron" /><span>Week of {shortDate(review.week_of)}</span>
      <small>{review.top3_titles.join(" · ") || "No priorities set"}</small></summary>
    <div>
      {review.top3_titles.length > 0 && <ol className="lf-past-top">{review.top3_titles.map((title, index) => <li key={index}>{title}</li>)}</ol>}
      {wins.length > 0 && <ul className="lf-past-wins">{wins.map(([id, win]) => {
        const branch = data.branches.find(item => item.id === id);
        return <li key={id}><Dot color={branch?.color} /><strong>{branch?.name ?? "Removed branch"}</strong><span>{win}</span></li>;
      })}</ul>}
      {review.notes && <p className="lf-past-notes">{review.notes}</p>}
      <ConfirmButton className="lf-btn quiet small" label="Delete review" confirm="Confirm delete" onConfirm={() => act({ action: "delete_review", id: review.id })} />
    </div>
  </details>;
}

export function ReviewView(view: LifeViewProps) {
  const { data, focus, today, act, actBatch, notify } = view;
  const [draft, setDraft] = useState<Draft>(emptyDraft);
  const [published, setPublished] = useState(false);
  useEffect(() => {
    try { setDraft(readDraft(window.localStorage.getItem(DRAFT_KEY))); } catch { /* Private mode. */ }
  }, []);
  function update(change: (current: Draft) => Draft) {
    setPublished(false);
    const next = change(draft);
    setDraft(next);
    try { window.localStorage.setItem(DRAFT_KEY, JSON.stringify(next)); } catch { /* The draft still lives in memory. */ }
  }
  const setSlot = (index: number, slot: PriorityDraft) =>
    update(current => ({ ...current, slots: current.slots.map((item, at) => at === index ? slot : item) }));

  const branches = activeBranches(data);
  const pickableBranches = branches.length > 0 ? branches : data.branches;
  const defaultBranchId = pickableBranches[0]?.id ?? null;
  const branchOf = (id: string | null) => data.branches.find(branch => branch.id === id);
  const due = peopleGroups(data.people, "all", today).filter(group => group.key !== "later").flatMap(group => group.people);
  const takenTaskIds = new Set(draft.slots.map(slot => slot.task_id).filter((id): id is string => id !== null));
  const takenTitles = new Set(draft.slots.map(slot => slot.title.trim().toLowerCase()).filter(Boolean));
  const free = draft.slots.findIndex(slot => !slot.title.trim());
  const top3Items = resolvedTop3(data);
  const carry = top3Items.filter(item =>
    !item.task.done && !takenTaskIds.has(item.task_id) && !takenTitles.has(item.task.title.toLowerCase())
  );
  const promote = branches.flatMap(branch => {
    const task = nextAction(data, branch.id);
    return task && !takenTaskIds.has(task.id) && !takenTitles.has(task.title.toLowerCase())
      && !carry.some(item => item.task_id === task.id) ? [{ branch, task }] : [];
  });
  const openByBranch = branches
    .map(branch => ({
      branch,
      tasks: openTasks(data, branch.id).filter(task => !takenTaskIds.has(task.id))
    }))
    .filter(group => group.tasks.length > 0);
  const filled = draft.slots.filter(slot => slot.title.trim()).length;
  const reviews = [...data.reviews].sort((a, b) => b.date.localeCompare(a.date) || b.id.localeCompare(a.id));

  function publish() {
    const { review, top3, createdTasks } = buildReview({
      id: newId("review"),
      today,
      wins: draft.wins,
      slots: draft.slots,
      notes: draft.notes,
      data,
      newTaskId: () => newId("task")
    });
    const ops: LifeAction[] = [
      ...createdTasks.map((task): LifeAction => ({ action: "upsert_task", task })),
      { action: "complete_review", review, top3 }
    ];
    const ok = actBatch ? actBatch(ops) : ops.every(action => act(action));
    if (!ok) return;
    setDraft(emptyDraft());
    try { window.localStorage.removeItem(DRAFT_KEY); } catch { /* Private mode. */ }
    setPublished(true);
    notify("Review saved. Weekly Top 3 is on Home.");
  }

  return <div className="lf-stack lf-narrow">
    <div className="lf-section-head">
      <h2>Week of {shortDate(weekStart(today))}</h2>
      {reviews[0] && <span className="lf-count">Last review {lastTouchedLabel(reviews[0].date, today).toLowerCase()}</span>}
    </div>

    <section className="lf-step" aria-labelledby="lf-step-1">
      <header><span className="lf-step-no">1</span><h3 id="lf-step-1">Sweep roots and branches</h3></header>
      <ul className="lf-sweep-roots">
        {rootStatuses(data, today, focus).map(status => <li key={status.root.id}>
          <Dot color={status.root.color} /><strong>{status.root.name}</strong>
          <span className={`lf-num${status.dry ? " stale" : ""}`}>{Math.round(status.hydration * 100)}%</span>
          <HydrationDots status={status} />
          <WaterButton status={status} today={today} act={act} notify={notify} />
        </li>)}
      </ul>
      <ul className="lf-sweep">
        {branches.map(branch => {
          const task = nextAction(data, branch.id);
          const touched = effectiveBranchLastTouched(branch, focus);
          return <li key={branch.id}>
            <div className="lf-sweep-name"><Dot color={branch.color} /><strong>{branch.name}</strong>
              <span className={`lf-touched${isStale(touched, today) ? " stale" : ""}`}>{lastTouchedLabel(touched, today)}</span></div>
            <label><span>Win</span>
              <input type="text" maxLength={200} placeholder="One line" value={draft.wins[branch.id] ?? ""}
                aria-label={`${branch.name} win`}
                onChange={event => { const win = event.target.value; update(current => ({ ...current, wins: { ...current.wins, [branch.id]: win } })); }} />
            </label>
            <label><span>Next</span>
              <InlineText key={task?.id ?? "none"} value={task?.title ?? ""} maxLength={160} placeholder="Set the next action"
                label={`${branch.name} next action`}
                onCommit={title => act({ action: "upsert_task", task: task ? { ...task, title } : {
                  id: newId("task"), branch_id: branch.id, title, done: false, completed_date: null, due_date: null,
                  is_milestone: false, order: 0, created_at: new Date().toISOString()
                } })} />
            </label>
          </li>;
        })}
      </ul>
    </section>

    <section className="lf-step" aria-labelledby="lf-step-2">
      <header><span className="lf-step-no">2</span><h3 id="lf-step-2">Sweep people</h3></header>
      {due.length === 0 ? <p className="lf-empty">No one is due this week.</p>
        : <ul className="lf-people">{due.map(person => <PersonRow key={person.id} person={person} view={view}
          branch={branchOf(person.branch_id)} />)}</ul>}
    </section>

    <section className="lf-step" aria-labelledby="lf-step-3">
      <header><span className="lf-step-no">3</span><h3 id="lf-step-3">Set next week&apos;s Top 3</h3></header>
      <ol className="lf-slots">
        {draft.slots.map((slot, index) => {
          const effectiveBranchId = slot.branch_id && branchOf(slot.branch_id) ? slot.branch_id : defaultBranchId;
          return <li key={index}>
            <span className="lf-num">{index + 1}</span>
            <Dot color={branchOf(effectiveBranchId)?.color} />
            <input type="text" maxLength={160} value={slot.title} placeholder="Type a new task or pick one below" aria-label={`Priority ${index + 1}`}
              onChange={event => setSlot(index, {
                title: event.target.value,
                branch_id: effectiveBranchId,
                task_id: null
              })} />
            {pickableBranches.length > 0 && (
              <select
                className="lf-slot-branch"
                aria-label={`Priority ${index + 1} branch`}
                value={effectiveBranchId ?? ""}
                disabled={slot.task_id !== null}
                onChange={event => setSlot(index, { ...slot, branch_id: event.target.value || null })}
              >
                {pickableBranches.map(branch => (
                  <option key={branch.id} value={branch.id}>{branch.name}</option>
                ))}
              </select>
            )}
            {slot.title && <IconButton icon="close" label={`Clear priority ${index + 1}`} onClick={() => setSlot(index, EMPTY_SLOT)} />}
          </li>;
        })}
      </ol>
      {(carry.length > 0 || promote.length > 0) && <div className="lf-promote" role="group" aria-label="Promote from branch">
        {carry.map(item => <button key={item.task_id} type="button" disabled={free < 0}
          onClick={() => setSlot(free, { title: item.task.title, branch_id: item.task.branch_id, task_id: item.task_id })}>
          <Dot color={item.branch?.color} /><span>{item.task.title}</span><small>Carry over</small></button>)}
        {promote.map(({ branch, task }) => <button key={task.id} type="button" disabled={free < 0}
          onClick={() => setSlot(free, { title: task.title, branch_id: branch.id, task_id: task.id })}>
          <Dot color={branch.color} /><span>{task.title}</span><small>{branch.name}</small></button>)}
      </div>}
      {openByBranch.length > 0 && (
        <select
          className="lf-slot-pick"
          aria-label="Pick an open task for Top 3"
          value=""
          disabled={free < 0}
          onChange={event => {
            const taskId = event.target.value;
            if (!taskId || free < 0) return;
            const task = data.tasks.find(item => item.id === taskId);
            if (!task) return;
            setSlot(free, { title: task.title, branch_id: task.branch_id, task_id: task.id });
          }}
        >
          <option value="">Pick any open task…</option>
          {openByBranch.map(({ branch, tasks }) => (
            <optgroup key={branch.id} label={branch.name}>
              {tasks.map(task => (
                <option key={task.id} value={task.id}>{task.title}</option>
              ))}
            </optgroup>
          ))}
        </select>
      )}
      <label className="lf-field full"><span>Notes (optional)</span>
        <textarea rows={3} maxLength={2000} value={draft.notes}
          onChange={event => { const notes = event.target.value; update(current => ({ ...current, notes })); }} />
      </label>
      <div className="lf-publish">
        <button type="button" className="lf-btn primary large" disabled={filled === 0} onClick={publish}>Complete Review &amp; Publish Top 3 to Home</button>
        {published ? <span className="lf-published" role="status"><Icon name="check" />Published</span>
          : filled === 0 && <span className="lf-count">Set at least one priority</span>}
      </div>
    </section>

    {reviews.length > 0 && <section className="lf-group" aria-label="Past reviews">
      <h3>Past Reviews<span className="lf-num">{reviews.length}</span></h3>
      <div className="lf-past-list">{reviews.slice(0, 60).map(review => <PastReview key={review.id} review={review} view={view} />)}</div>
    </section>}
  </div>;
}
