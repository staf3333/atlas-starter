"use client";

import React, { useEffect, useRef, useState } from "react";
import Link from "next/link";
import {
  activeBranches, completedTasks, feedsBranch, isStale, lastTouchedLabel, openTasks, rootStatuses, shortDate,
  toggleTop3Pin, type RootStatus
} from "../../lib/life/analytics";
import { branchElementId, expandBranchInCollapsed } from "../../lib/life/deep-link";
import { branchFocusStats, effectiveBranchLastTouched, formatBranchFocusLabel } from "../../lib/life/focus-link";
import { LIFE_COLOR_KEYS, cssColor, rootRule, type LifeBranch, type LifeColor, type LifeData, type LifeTask } from "../../lib/life/types";
import { BranchForm, RootForm } from "./forms";
import { Dot, Grip, HydrationDots, Icon, IconButton, Star, useReorder, type LifeViewProps } from "./ui";
import { newId } from "./use-life-state";

const COLLAPSED_KEY = "atlas.life.collapsed.v1";

/** First palette color not already used, so new branches and roots stay distinguishable. */
export function unusedColor(used: readonly LifeColor[]): LifeColor {
  return LIFE_COLOR_KEYS.find(key => !used.includes(key)) ?? LIFE_COLOR_KEYS[used.length % LIFE_COLOR_KEYS.length];
}

export function waterRoot({ act, notify }: Pick<LifeViewProps, "act" | "notify">, status: RootStatus, today: string) {
  const { root } = status;
  const water = () => act({ action: "log_root", log: {
    id: newId("log"), root_id: root.id, date: today, note: "", created_at: new Date().toISOString()
  } });
  if (status.wateredToday) {
    if (act({ action: "unlog_root", root_id: root.id, date: today })) notify(`Unwatered ${root.name}`, water);
  } else water();
}

export function AutoBadge({ source }: { source: RootStatus["autoSource"] }) {
  if (!source) return null;
  const label = source === "focus" ? "Auto · Focus" : "Auto · Review";
  const title = source === "focus"
    ? "Automatically watered on any day with a Focus session"
    : "Automatically watered when you complete a Weekly Review";
  return <span className="lf-auto-badge" title={title}>{label}</span>;
}

export function WaterButton({ status, today, act, notify }: { status: RootStatus } & Pick<LifeViewProps, "today" | "act" | "notify">) {
  if (status.autoWateredToday) {
    const title = status.autoSource === "focus"
      ? "Auto-watered by a Focus session today"
      : "Auto-watered by a Weekly Review today";
    return <span className="lf-water on auto" role="status" title={title}
      style={{ "--c": cssColor(status.root.color) } as React.CSSProperties}>
      <Icon name="drop" />Auto-watered
    </span>;
  }
  return <button type="button" className={`lf-water${status.wateredToday ? " on" : ""}`} aria-pressed={status.wateredToday}
    style={{ "--c": cssColor(status.root.color) } as React.CSSProperties}
    aria-label={`${status.wateredToday ? "Watered today" : "Water today"}: ${status.root.name}`}
    onClick={() => waterRoot({ act, notify }, status, today)}>
    <Icon name="drop" />{status.wateredToday ? "Watered" : "Water today"}
  </button>;
}

function RootsBar({ data, focus, today, act, notify }: LifeViewProps) {
  const [editing, setEditing] = useState<string | null>(null);
  const statuses = rootStatuses(data, today, focus);
  const branches = activeBranches(data);
  const selected = data.roots.find(root => root.id === editing) ?? null;
  return <section className="lf-roots" aria-labelledby="lf-roots-title">
    <div className="lf-section-head">
      <h2 id="lf-roots-title">Roots</h2>
      <span className="lf-count">{statuses.filter(status => status.covered).length}/{statuses.length} watered today</span>
    </div>
    {statuses.length === 0
      ? <p className="lf-empty">No roots yet. Add the daily and weekly habits that feed everything else in Settings.</p>
      : <div className="lf-roots-grid">
        {statuses.map(status => {
          const { root } = status;
          const rule = rootRule(root);
          const fed = root.feeds_branch_ids === "all" ? "All branches"
            : branches.filter(branch => feedsBranch(root, branch.id)).map(branch => branch.name).join(", ") || "No branches";
          return <article key={root.id} className={`lf-root-card${status.dry ? " dry" : ""}`}>
            <header>
              <Dot color={root.color} />
              <h3>{root.name}</h3>
              <AutoBadge source={status.autoSource} />
              <IconButton icon="edit" label={`Edit ${root.name}`} pressed={editing === root.id}
                onClick={() => setEditing(editing === root.id ? null : root.id)} />
            </header>
            {rule && <p className="lf-root-rule" title={rule}>{rule}</p>}
            <p className="lf-root-meta">
              <span className="lf-num">{Math.round(status.hydration * 100)}%</span>
              <span title={fed}>{status.dry ? (status.daysSince === null ? "Not watered yet" : `Dry for ${status.daysSince}d`) : fed}</span>
            </p>
            <footer>
              <HydrationDots status={status} />
              <WaterButton status={status} today={today} act={act} notify={notify} />
            </footer>
          </article>;
        })}
      </div>}
    {selected && <div className="lf-panel"><RootForm key={selected.id} root={selected} branches={branches} color={selected.color}
      onSave={root => act({ action: "upsert_root", root })}
      onDelete={() => { if (act({ action: "delete_root", id: selected.id })) setEditing(null); }}
      onCancel={() => setEditing(null)} /></div>}
  </section>;
}

function AddTask({ branch, today, act }: { branch: LifeBranch; today: string } & Pick<LifeViewProps, "act">) {
  const [title, setTitle] = useState("");
  const [star, setStar] = useState(false);
  const [due, setDue] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const isDueToday = due === today;
  return <form className={`lf-add${title || star || due ? " open" : ""}`} onSubmit={event => {
    event.preventDefault();
    if (!title.trim()) return;
    if (!act({ action: "upsert_task", task: {
      id: newId("task"), branch_id: branch.id, title: title.trim(), done: false, completed_date: null,
      due_date: due || null, is_milestone: star, order: 0, created_at: new Date().toISOString()
    } })) return;
    setTitle("");
    setStar(false);
    setDue("");
    input.current?.focus();
  }}>
    <Icon name="plus" />
    <input ref={input} type="text" value={title} maxLength={160} placeholder="Add task" aria-label={`Add task to ${branch.name}`}
      enterKeyHint="done" onChange={event => setTitle(event.target.value)} />
    <div className="lf-add-options">
      <button type="button" className={`lf-star-toggle${star ? " on" : ""}`} aria-pressed={star} onClick={() => setStar(!star)}>
        <Star filled={star} />Milestone
      </button>
      <button
        type="button"
        className={`lf-today-toggle${isDueToday ? " on" : ""}`}
        aria-pressed={isDueToday}
        title={isDueToday ? "Clear today's due date" : "Set due date to today"}
        onClick={() => setDue(current => current === today ? "" : today)}
      >
        Today
      </button>
      <input type="date" value={due} aria-label="Due date (optional)" title="Due date (optional)" onChange={event => setDue(event.target.value)} />
      <button type="submit" className="lf-btn primary" disabled={!title.trim()}>Add</button>
    </div>
  </form>;
}

function TaskEditor({ task, today, branches, onSave, onDelete, onCancel }: {
  task: LifeTask; today: string; branches: LifeBranch[]; onSave: (change: Partial<LifeTask>) => boolean; onDelete: () => void; onCancel: () => void;
}) {
  const [form, setForm] = useState({ title: task.title, due_date: task.due_date ?? "", is_milestone: task.is_milestone,
    branch_id: task.branch_id, completed_date: task.completed_date ?? "" });
  const set = (change: Partial<typeof form>) => setForm(current => ({ ...current, ...change }));
  const isDueToday = form.due_date === today;
  return <form className="lf-form lf-task-form" onKeyDown={event => { if (event.key === "Escape") onCancel(); }} onSubmit={event => {
    event.preventDefault();
    if (onSave({ title: form.title.trim(), due_date: form.due_date || null, is_milestone: form.is_milestone, branch_id: form.branch_id,
      ...(task.done && form.completed_date ? { completed_date: form.completed_date } : {}) })) onCancel();
  }}>
    <div className="lf-fields">
      <label className="lf-field full"><span>Task</span>
        <input required autoFocus maxLength={160} value={form.title} onChange={event => set({ title: event.target.value })} />
      </label>
      <label className="lf-field"><span>Branch</span>
        <select value={form.branch_id} onChange={event => set({ branch_id: event.target.value })}>
          {branches.map(branch => <option key={branch.id} value={branch.id}>{branch.name}</option>)}
        </select>
      </label>
      {task.done
        ? <label className="lf-field"><span>Completed</span>
          <input type="date" required value={form.completed_date} onChange={event => set({ completed_date: event.target.value })} />
        </label>
        : <div className="lf-field"><span>Due</span>
          <div className="lf-due-row">
            <input type="date" aria-label="Due date" value={form.due_date} onChange={event => set({ due_date: event.target.value })} />
            <button
              type="button"
              className={`lf-today-toggle${isDueToday ? " on" : ""}`}
              aria-pressed={isDueToday}
              title={isDueToday ? "Clear today's due date" : "Set due date to today"}
              onClick={() => set({ due_date: isDueToday ? "" : today })}
            >
              Today
            </button>
          </div>
        </div>}
      <button type="button" className={`lf-star-toggle${form.is_milestone ? " on" : ""}`} aria-pressed={form.is_milestone}
        onClick={() => set({ is_milestone: !form.is_milestone })}><Star filled={form.is_milestone} />Milestone</button>
    </div>
    <div className="lf-form-actions">
      <button type="submit" className="lf-btn primary">Save</button>
      <button type="button" className="lf-btn quiet" onClick={onCancel}>Cancel</button>
      <span className="lf-form-extra"><button type="button" className="lf-btn quiet" onClick={onDelete}>Delete</button></span>
    </div>
  </form>;
}

export function toggleTask({ act, notify }: Pick<LifeViewProps, "act" | "notify">, task: LifeTask, today: string) {
  const set = (done: boolean) => act({ action: "complete_task", id: task.id, done, date: done ? task.completed_date ?? today : today });
  if (!set(!task.done)) return;
  notify(task.done ? "Reopened" : task.is_milestone ? "Blossom added to your tree" : "Leaf added to your tree", () => set(task.done));
}

function TaskRow({ task, next, today, branches, reorder, view }: {
  task: LifeTask; next: boolean; today: string; branches: LifeBranch[];
  reorder: ReturnType<typeof useReorder> | null; view: LifeViewProps;
}) {
  const [editing, setEditing] = useState(false);
  const { data, act, notify } = view;
  function remove() {
    const order = openTasks(data, task.branch_id).map(item => item.id);
    if (!act({ action: "delete_task", id: task.id })) return;
    notify("Task deleted", () => {
      if (act({ action: "upsert_task", task }) && !task.done) act({ action: "reorder_tasks", branch_id: task.branch_id, ids: order });
    });
  }
  if (editing) {
    return <li className="lf-task editing">
      <TaskEditor task={task} today={today} branches={branches} onCancel={() => setEditing(false)} onDelete={remove}
        onSave={change => act({ action: "upsert_task", task: { ...task, ...change } })} />
    </li>;
  }
  const late = !task.done && task.due_date !== null && task.due_date < today;
  const pinnedToday = !task.done && data.daily_top3.some(item => item.task_id === task.id);
  const pinnedWeek = !task.done && data.top3.some(item => item.task_id === task.id);
  function handlePin() {
    const previousDaily = data.daily_top3.map(item => ({ ...item }));
    const result = toggleTop3Pin(data, task.id, "daily");
    if (result.status === "full") {
      notify("Today's Top 3 is full (3 open). Unpin one to make room.");
      return;
    }
    if (!act({ action: "set_daily_top3", top3: result.top3 })) return;
    const undo = () => { act({ action: "set_daily_top3", top3: previousDaily }); };
    if (result.status === "unpinned") {
      notify(`Unpinned "${task.title}" from Today's Top 3`, undo);
    } else if (result.status === "replaced_done") {
      notify(`Pinned "${task.title}" to Today's Top 3 (replaced completed "${result.replacedTask.title}")`, undo);
    } else {
      notify(`Pinned "${task.title}" to Today's Top 3`, undo);
    }
  }
  return <li className={`lf-task${task.done ? " done" : ""}${pinnedToday ? " pinned" : ""}`} {...(reorder ? reorder.row(task.id) : {})}>
    {reorder && <Grip {...reorder.handle(task.id)} />}
    <label className="lf-check">
      <input type="checkbox" checked={task.done} onChange={() => toggleTask({ act, notify }, task, today)}
        aria-label={`${task.done ? "Reopen" : "Complete"}: ${task.title}`} />
      <span aria-hidden="true"><Icon name="check" /></span>
    </label>
    <button type="button" className="lf-task-title" onClick={() => setEditing(true)} aria-label={`Edit task: ${task.title}`}>
      <span>{task.title}</span>
    </button>
    <span className="lf-task-tags">
      {next && <span className="lf-tag next" title="Shown on Home as this branch's next action">Next</span>}
      {pinnedWeek && <span className="lf-tag week" title="In this week's Top 3">Week</span>}
      {task.is_milestone && <span className="lf-tag star" title="Milestone"><Star /><span className="lf-sr">Milestone</span></span>}
      {task.done && task.completed_date && <span className="lf-tag">{shortDate(task.completed_date)}</span>}
      {!task.done && task.due_date && <span className={`lf-tag${late ? " late" : ""}`}>{late ? "Overdue " : "Due "}{shortDate(task.due_date)}</span>}
    </span>
    {!task.done && (
      <IconButton
        icon="pin"
        className={`lf-pin-btn${pinnedToday ? " on" : ""}`}
        pressed={pinnedToday}
        label={pinnedToday ? `Unpin from Today's Top 3: ${task.title}` : `Pin to Today's Top 3: ${task.title}`}
        onClick={handlePin}
      />
    )}
    {reorder && <span className="lf-moves">
      <IconButton icon="up" label={`Move up: ${task.title}`} off={reorder.first(task.id)} onClick={() => reorder.step(task.id, -1)} />
      <IconButton icon="down" label={`Move down: ${task.title}`} off={reorder.last(task.id)} onClick={() => reorder.step(task.id, 1)} />
    </span>}
  </li>;
}

const COMPLETED_PAGE = 12;

function CompletedDrawer({ tasks, branches, view }: { tasks: LifeTask[]; branches: LifeBranch[]; view: LifeViewProps }) {
  const [open, setOpen] = useState(false);
  const [limit, setLimit] = useState(COMPLETED_PAGE);
  if (tasks.length === 0) return null;
  return <div className="lf-drawer">
    <button type="button" className="lf-disclosure" aria-expanded={open} onClick={() => setOpen(!open)}>
      <Icon name="chevron" />Completed<span className="lf-num">{tasks.length}</span>
    </button>
    {open && <>
      <ul className="lf-tasks">
        {tasks.slice(0, limit).map(task => <TaskRow key={task.id} task={task} next={false} today={view.today}
          branches={branches} reorder={null} view={view} />)}
      </ul>
      {tasks.length > limit && <button type="button" className="lf-btn quiet" onClick={() => setLimit(limit + 50)}>
        Show {Math.min(50, tasks.length - limit)} more
      </button>}
    </>}
  </div>;
}

function BranchSection({ branch, branches, reorder, collapsed, highlighted, onToggle, view }: {
  branch: LifeBranch; branches: LifeBranch[]; reorder: ReturnType<typeof useReorder>;
  collapsed: boolean; highlighted: boolean; onToggle: () => void; view: LifeViewProps;
}) {
  const { data, focus, today, act, notify } = view;
  const [editing, setEditing] = useState(false);
  const open = openTasks(data, branch.id);
  const order = useReorder(`tasks:${branch.id}`, open.map(task => task.id),
    ids => act({ action: "reorder_tasks", branch_id: branch.id, ids }));
  const bodyId = `lf-branch-${branch.id}`;
  const touched = effectiveBranchLastTouched(branch, focus);
  const focusLabel = formatBranchFocusLabel(branchFocusStats(branch.id, focus, today));
  return <section
    id={branchElementId(branch.id)}
    className={`lf-branch${collapsed ? " collapsed" : ""}${highlighted ? " highlighted" : ""}`}
    aria-label={branch.name}
    style={{ "--c": cssColor(branch.color) } as React.CSSProperties}
    {...reorder.row(branch.id)}
  >
    <header className="lf-branch-head">
      <Grip {...reorder.handle(branch.id)} />
      <button type="button" className="lf-branch-toggle" aria-expanded={!collapsed} aria-controls={bodyId} onClick={onToggle}>
        <Icon name="chevron" />
        <Dot color={branch.color} />
        <h3>{branch.name}</h3>
        <span className="lf-num">{open.length}</span>
      </button>
      {collapsed && open[0] && <span className="lf-branch-peek">{open[0].title}</span>}
      <span className="lf-branch-meta">
        {focusLabel && <span className="lf-branch-focus" title="Live Focus hours for this track">{focusLabel}</span>}
        <span className={`lf-touched${isStale(touched, today) ? " stale" : ""}`}>
          <span className="lf-touched-label">Last touched </span>{lastTouchedLabel(touched, today)}
        </span>
      </span>
      {branch.portal_href && (branch.portal_href.startsWith("/")
        ? <Link className="lf-portal" href={branch.portal_href} prefetch={false} aria-label={`Open ${branch.name} portal`}><Icon name="link" /></Link>
        : <a className="lf-portal" href={branch.portal_href} target="_blank" rel="noreferrer" aria-label={`Open ${branch.name} link`}><Icon name="link" /></a>)}
      <span className="lf-moves">
        <IconButton icon="edit" label={`Edit ${branch.name}`} pressed={editing} onClick={() => setEditing(!editing)} />
        <IconButton icon="up" label={`Move ${branch.name} up`} off={reorder.first(branch.id)} onClick={() => reorder.step(branch.id, -1)} />
        <IconButton icon="down" label={`Move ${branch.name} down`} off={reorder.last(branch.id)} onClick={() => reorder.step(branch.id, 1)} />
      </span>
    </header>
    {editing && <div className="lf-branch-edit"><BranchForm branch={branch} color={branch.color}
      onSave={next => act({ action: "upsert_branch", branch: next })}
      onArchive={() => {
        if (act({ action: "upsert_branch", branch: { ...branch, archived: true } })) {
          notify(`${branch.name} archived`, () => act({ action: "upsert_branch", branch }));
        }
      }}
      onDelete={() => act({ action: "delete_branch", id: branch.id })}
      onCancel={() => setEditing(false)} /></div>}
    <div id={bodyId} hidden={collapsed} className="lf-branch-body">
      {branch.notes && <p className="lf-branch-notes">{branch.notes}</p>}
      {open.length > 0 && <ul className="lf-tasks">
        {open.map((task, index) => <TaskRow key={task.id} task={task} next={index === 0} today={today}
          branches={branches} reorder={order} view={view} />)}
      </ul>}
      <AddTask branch={branch} today={today} act={act} />
      <CompletedDrawer tasks={completedTasks(data, branch.id)} branches={branches} view={view} />
    </div>
  </section>;
}

export function reorderActive(data: LifeData, ids: string[]): string[] {
  return [...ids, ...data.branches.filter(branch => branch.archived).map(branch => branch.id)];
}

export function BranchesView({
  visible = true,
  targetBranchId = null,
  onTargetBranchHandled,
  ...view
}: LifeViewProps & {
  visible?: boolean;
  targetBranchId?: string | null;
  onTargetBranchHandled?: () => void;
}) {
  const { data, act } = view;
  const branches = activeBranches(data);
  const [collapsed, setCollapsed] = useState<string[]>([]);
  const [collapsedLoaded, setCollapsedLoaded] = useState(false);
  const [highlighted, setHighlighted] = useState<{ id: string; seq: number } | null>(null);
  const highlightSeq = useRef(0);
  const [adding, setAdding] = useState(false);
  useEffect(() => {
    try {
      const stored: unknown = JSON.parse(window.localStorage.getItem(COLLAPSED_KEY) ?? "[]");
      if (Array.isArray(stored)) setCollapsed(stored.filter((item): item is string => typeof item === "string"));
    } catch { /* Collapsed state is a convenience only. */ }
    setCollapsedLoaded(true);
  }, []);
  useEffect(() => {
    if (!highlighted) return;
    const timer = window.setTimeout(() => setHighlighted(null), 1900);
    return () => window.clearTimeout(timer);
  }, [highlighted]);

  const hasTargetBranch = targetBranchId !== null && branches.some(branch => branch.id === targetBranchId);
  const targetIsCollapsed = targetBranchId !== null && collapsed.includes(targetBranchId);
  useEffect(() => {
    if (!visible || !collapsedLoaded || !targetBranchId) return;
    if (!hasTargetBranch) {
      onTargetBranchHandled?.();
      return;
    }
    if (targetIsCollapsed) {
      setCollapsed(current => {
        const next = expandBranchInCollapsed(current, targetBranchId);
        if (next !== current) {
          try { window.localStorage.setItem(COLLAPSED_KEY, JSON.stringify(next)); } catch { /* Private mode. */ }
        }
        return next;
      });
      return;
    }
    setHighlighted({ id: targetBranchId, seq: ++highlightSeq.current });
    const raf = window.requestAnimationFrame(() => {
      const element = document.getElementById(branchElementId(targetBranchId));
      if (element) {
        const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
        element.scrollIntoView({ behavior: reduced ? "auto" : "smooth", block: "start" });
      }
      onTargetBranchHandled?.();
    });
    return () => window.cancelAnimationFrame(raf);
  }, [visible, collapsedLoaded, targetBranchId, hasTargetBranch, targetIsCollapsed, onTargetBranchHandled]);

  function update(next: string[]) {
    setCollapsed(next);
    try { window.localStorage.setItem(COLLAPSED_KEY, JSON.stringify(next)); } catch { /* Private mode. */ }
  }
  const reorder = useReorder("branches", branches.map(branch => branch.id),
    ids => act({ action: "reorder_branches", ids: reorderActive(data, ids) }));
  const all = branches.length > 0 && branches.every(branch => collapsed.includes(branch.id));
  return <div className="lf-stack">
    <RootsBar {...view} />
    <div className="lf-section-head">
      <h2>Branches</h2>
      <span className="lf-head-actions">
        {branches.length > 0 && <button type="button" className="lf-btn quiet" onClick={() => update(all ? [] : branches.map(branch => branch.id))}>
          {all ? "Expand all" : "Collapse all"}
        </button>}
        <button type="button" className="lf-btn" onClick={() => setAdding(true)}><Icon name="plus" />Branch</button>
      </span>
    </div>
    {adding && <div className="lf-panel"><BranchForm branch={null} color={unusedColor(branches.map(branch => branch.color))}
      onSave={branch => act({ action: "upsert_branch", branch })} onCancel={() => setAdding(false)} /></div>}
    {branches.length === 0 && !adding && <p className="lf-empty">No active branches. Add one, or restore an archived branch in Settings.</p>}
    <div className="lf-branches">
      {branches.map(branch => <BranchSection key={branch.id} branch={branch} branches={branches} reorder={reorder} view={view}
        collapsed={collapsed.includes(branch.id)}
        highlighted={highlighted?.id === branch.id}
        onToggle={() => update(collapsed.includes(branch.id) ? collapsed.filter(id => id !== branch.id) : [...collapsed, branch.id])} />)}
    </div>
  </div>;
}
