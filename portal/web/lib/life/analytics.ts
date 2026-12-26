import { autoRootSource, effectiveRootLogs, isAutoWateredOnDate, type AutoRootSource } from "./focus-link";
import {
  MAX_TOP3,
  type LifeAction, type LifeBranch, type LifeData, type LifeFocusSummary, type LifePerson, type LifePriority,
  type LifeReview, type LifeRoot, type LifeTask, type PersonDirection, type RootLog, type Top3Scope
} from "./types";

const DAY_MS = 86_400_000;
export const STALE_DAYS = 5;

const toMs = (key: string) => Date.parse(`${key}T00:00:00Z`);

export function localDateKey(date = new Date()): string {
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

export function addDays(key: string, days: number): string {
  return new Date(toMs(key) + days * DAY_MS).toISOString().slice(0, 10);
}

/** Whole days from `from` to `to`; negative when `to` is earlier. */
export function daysBetween(from: string, to: string): number {
  return Math.round((toMs(to) - toMs(from)) / DAY_MS);
}

/** Monday of the week containing `key`. */
export function weekStart(key: string): string {
  return addDays(key, -((new Date(toMs(key)).getUTCDay() + 6) % 7));
}

export function shortDate(key: string): string {
  return new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: "UTC" }).format(toMs(key));
}

export function weekdayDate(key: string): string {
  return new Intl.DateTimeFormat("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" })
    .format(toMs(key));
}

export function lastTouchedLabel(day: string | null, today: string): string {
  if (!day) return "Not yet";
  const ago = daysBetween(day, today);
  if (ago <= 0) return "Today";
  if (ago < 60) return `${ago}d ago`;
  return shortDate(day);
}

export function isStale(day: string | null, today: string): boolean {
  return day !== null && daysBetween(day, today) >= STALE_DAYS;
}

export const activeBranches = (data: LifeData): LifeBranch[] => data.branches.filter(branch => !branch.archived);

export function openTasks(data: LifeData, branchId: string): LifeTask[] {
  return data.tasks.filter(task => task.branch_id === branchId && !task.done).sort((a, b) => a.order - b.order);
}

export function completedTasks(data: LifeData, branchId: string): LifeTask[] {
  return data.tasks.filter(task => task.branch_id === branchId && task.done)
    .sort((a, b) => (b.completed_date ?? "").localeCompare(a.completed_date ?? "") || b.order - a.order);
}

export function nextAction(data: LifeData, branchId: string): LifeTask | null {
  return openTasks(data, branchId)[0] ?? null;
}

export type TodayTaskItem = {
  task: LifeTask;
  branch: LifeBranch;
  overdue: boolean;
};

/**
 * Open tasks across active (non-archived) branches due on or before `today`,
 * ordered overdue-first, then by due date, branch order, and task order.
 */
export function todayTasks(data: LifeData, today: string): TodayTaskItem[] {
  const branches = activeBranches(data);
  const byId = new Map(branches.map((branch, index) => [branch.id, { branch, index }]));
  const items: Array<TodayTaskItem & { branchIndex: number }> = [];
  for (const task of data.tasks) {
    if (task.done || task.due_date === null || task.due_date > today) continue;
    const match = byId.get(task.branch_id);
    if (!match) continue;
    items.push({
      task,
      branch: match.branch,
      overdue: task.due_date < today,
      branchIndex: match.index
    });
  }
  items.sort((a, b) =>
    Number(b.overdue) - Number(a.overdue)
    || a.task.due_date!.localeCompare(b.task.due_date!)
    || a.branchIndex - b.branchIndex
    || a.task.order - b.task.order
    || a.task.id.localeCompare(b.task.id)
  );
  return items.map(({ task, branch, overdue }) => ({ task, branch, overdue }));
}

export type ResolvedTop3Item = {
  task_id: string;
  task: LifeTask;
  branch: LifeBranch | null;
};

/** Select the Daily (`Today`) or Weekly (`This week`) Top 3 list from `LifeData`. */
export function top3ForScope(
  data: Pick<LifeData, "top3" | "daily_top3">,
  scope: Top3Scope = "weekly"
): LifePriority[] {
  return scope === "daily" ? data.daily_top3 : data.top3;
}

/** Build the scope-specific Top 3 replacement action (`set_daily_top3` or `set_top3`). */
export function buildSetTop3Action(scope: Top3Scope, top3: LifePriority[]): LifeAction {
  return scope === "daily" ? { action: "set_daily_top3", top3 } : { action: "set_top3", top3 };
}

/** Parse a persisted Home Top 3 scope preference, defaulting to `"daily"` (`Today`). */
export function parseTop3Scope(raw: string | null | undefined): Top3Scope {
  return raw === "weekly" ? "weekly" : "daily";
}

/** Resolves each pinned Top 3 slot directly against its live LifeTask and branch (single source of truth). */
export function resolvedTop3(
  data: Pick<LifeData, "top3" | "daily_top3" | "tasks" | "branches">,
  scope: Top3Scope = "weekly"
): ResolvedTop3Item[] {
  const tasksById = new Map(data.tasks.map(task => [task.id, task]));
  const branchesById = new Map(data.branches.map(branch => [branch.id, branch]));
  const items: ResolvedTop3Item[] = [];
  for (const entry of top3ForScope(data, scope)) {
    const task = tasksById.get(entry.task_id);
    if (!task) continue;
    items.push({
      task_id: entry.task_id,
      task,
      branch: branchesById.get(task.branch_id) ?? null
    });
  }
  return items;
}

export type Top3Candidate = { task: LifeTask; branch: LifeBranch };

/** Open tasks across active branches not already pinned in the active Top 3 scope, in branch & task order. */
export function top3CandidateTasks(data: LifeData, scope: Top3Scope = "weekly"): Top3Candidate[] {
  const linked = new Set(top3ForScope(data, scope).map(item => item.task_id));
  return activeBranches(data).flatMap(branch =>
    openTasks(data, branch.id)
      .filter(task => !linked.has(task.id))
      .map(task => ({ task, branch }))
  );
}

/** Replace one pinned Top 3 task in-place, preserving slot order and MAX_TOP3 cap. */
export function replaceTop3Slot(
  top3: readonly LifePriority[],
  targetTaskId: string,
  nextTaskId: string
): LifePriority[] {
  const cleaned = nextTaskId.trim();
  if (!cleaned) return [...top3];
  const index = top3.findIndex(item => item.task_id === targetTaskId);
  if (index < 0) return [...top3];
  if (top3.some((item, at) => at !== index && item.task_id === cleaned)) return [...top3];
  return top3.map((item, at) => at === index ? { task_id: cleaned } : item).slice(0, MAX_TOP3);
}

/** Append a pinned task to Top 3 when fewer than MAX_TOP3 slots are filled. */
export function addTop3Slot(
  top3: readonly LifePriority[],
  nextTaskId: string
): LifePriority[] {
  const cleaned = nextTaskId.trim();
  if (!cleaned || top3.length >= MAX_TOP3) return [...top3];
  if (top3.some(item => item.task_id === cleaned)) return [...top3];
  return [...top3, { task_id: cleaned }];
}

/** Remove one Top 3 item by task_id, preserving the remaining order. */
export function removeTop3Slot(top3: readonly LifePriority[], targetTaskId: string): LifePriority[] {
  return top3.filter(item => item.task_id !== targetTaskId);
}

/** Remove all completed Top 3 items in the given scope (resolved from `data.tasks`), preserving open order. */
export function clearDoneTop3(
  data: Pick<LifeData, "top3" | "daily_top3" | "tasks">,
  scope: Top3Scope = "weekly"
): LifePriority[] {
  const doneIds = new Set(data.tasks.filter(task => task.done).map(task => task.id));
  return top3ForScope(data, scope).filter(item => !doneIds.has(item.task_id));
}

export type Top3PinResult =
  | { status: "unpinned"; top3: LifePriority[]; replacedTask: null }
  | { status: "pinned"; top3: LifePriority[]; replacedTask: null }
  | { status: "replaced_done"; top3: LifePriority[]; replacedTask: LifeTask }
  | { status: "full"; top3: LifePriority[]; replacedTask: null };

/**
 * Toggle a task's Top 3 pin state for the chosen scope:
 * - Already pinned -> unpins it.
 * - Open slot available -> appends it.
 * - Full with at least one completed slot -> replaces the first completed slot in-place.
 * - Full with all 3 open -> returns "full" without silently dropping an open priority.
 */
export function toggleTop3Pin(
  data: Pick<LifeData, "top3" | "daily_top3" | "tasks">,
  taskId: string,
  scope: Top3Scope = "weekly"
): Top3PinResult {
  const current = top3ForScope(data, scope);
  const cleaned = taskId.trim();
  if (!cleaned) return { status: "full", top3: [...current], replacedTask: null };
  if (current.some(item => item.task_id === cleaned)) {
    return { status: "unpinned", top3: removeTop3Slot(current, cleaned), replacedTask: null };
  }
  if (current.length < MAX_TOP3) {
    return { status: "pinned", top3: addTop3Slot(current, cleaned), replacedTask: null };
  }
  const tasksById = new Map(data.tasks.map(task => [task.id, task]));
  const doneEntry = current.find(entry => tasksById.get(entry.task_id)?.done);
  if (doneEntry) {
    const replacedTask = tasksById.get(doneEntry.task_id)!;
    return {
      status: "replaced_done",
      top3: replaceTop3Slot(current, doneEntry.task_id, cleaned),
      replacedTask
    };
  }
  return { status: "full", top3: [...current], replacedTask: null };
}

export type RootTogglePlan = {
  action: LifeAction;
  undo: LifeAction;
  message: string;
  wateredNext: boolean;
};

/** Build a 1-tap log/unlog root action + Undo inverse for a manual root. Returns null for auto-managed roots. */
export function buildRootToggleAction(
  status: RootStatus,
  today: string,
  logId: string,
  nowIso: string
): RootTogglePlan | null {
  if (status.autoWateredToday) return null;
  if (status.autoSource !== null && !status.wateredToday) return null;
  const logEntry: RootLog = {
    id: logId,
    root_id: status.root.id,
    date: today,
    note: "",
    created_at: nowIso
  };
  if (status.wateredToday) {
    return {
      action: { action: "unlog_root", root_id: status.root.id, date: today },
      undo: { action: "log_root", log: logEntry },
      message: `Unwatered "${status.root.name}"`,
      wateredNext: false
    };
  }
  return {
    action: { action: "log_root", log: logEntry },
    undo: { action: "unlog_root", root_id: status.root.id, date: today },
    message: `Watered "${status.root.name}"`,
    wateredNext: true
  };
}

/** Build a new open LifeTask from an inline Home quick-add bar. Returns null if title or branch is empty. */
export function buildQuickTask(input: {
  id: string;
  title: string;
  branchId: string;
  dueToday: boolean;
  today: string;
  nowIso: string;
}): LifeTask | null {
  const title = input.title.trim();
  const branchId = input.branchId.trim();
  if (!title || !branchId) return null;
  return {
    id: input.id,
    branch_id: branchId,
    title,
    done: false,
    completed_date: null,
    due_date: input.dueToday ? input.today : null,
    is_milestone: false,
    order: 0,
    created_at: input.nowIso
  };
}

/** Order with one item moved a single step; the same array when it cannot move. */
export function moved(ids: readonly string[], id: string, step: -1 | 1): string[] {
  const from = ids.indexOf(id);
  const to = from + step;
  if (from < 0 || to < 0 || to >= ids.length) return [...ids];
  const next = [...ids];
  [next[from], next[to]] = [next[to], next[from]];
  return next;
}

/** Move `id` into the slot currently held by `target` (drag and drop). */
export function movedTo(ids: readonly string[], id: string, target: string): string[] {
  const from = ids.indexOf(id);
  const to = ids.indexOf(target);
  if (from < 0 || to < 0 || from === to) return [...ids];
  const next = ids.filter(item => item !== id);
  next.splice(to, 0, id);
  return next;
}

export type RootStatus = {
  root: LifeRoot;
  days: { date: string; watered: boolean }[];
  wateredToday: boolean;
  /** Waterings in the trailing week against the weekly target, capped at 1. */
  hydration: number;
  dry: boolean;
  daysSince: number | null;
  /** Counts toward "roots today": watered today, or a weekly root already at target this week. */
  covered: boolean;
  /** Live source that can auto-water this root ("focus" or "review"), or null for manual-only roots. */
  autoSource: AutoRootSource | null;
  /** True when today's watering is satisfied automatically by Focus or Weekly Review. */
  autoWateredToday: boolean;
};

export function rootStatus(
  root: LifeRoot,
  logs: readonly RootLog[],
  today: string,
  options?: { autoWateredToday?: boolean }
): RootStatus {
  const dates = new Set(logs.filter(log => log.root_id === root.id && log.date <= today).map(log => log.date));
  const days = Array.from({ length: 7 }, (_, index) => addDays(today, index - 6))
    .map(date => ({ date, watered: dates.has(date) }));
  // A weekly ritual done last Sunday should still read as full this Sunday before it is repeated.
  const carried = root.cadence === "weekly" && dates.has(addDays(today, -7)) ? 1 : 0;
  const count = days.filter(day => day.watered).length;
  const latest = [...dates].reduce<string | null>((max, date) => max === null || date > max ? date : max, null);
  const daysSince = latest === null ? null : daysBetween(latest, today);
  const wateredToday = dates.has(today);
  const monday = weekStart(today);
  const thisWeek = [...dates].filter(date => date >= monday).length;
  return {
    root, days, wateredToday, daysSince,
    hydration: Math.min(1, (count + carried) / root.target_per_week),
    dry: daysSince === null || daysSince >= (root.cadence === "daily" ? 3 : 10),
    covered: root.cadence === "weekly" ? wateredToday || thisWeek >= root.target_per_week : wateredToday,
    autoSource: autoRootSource(root.id),
    autoWateredToday: options?.autoWateredToday ?? false
  };
}

export const rootStatuses = (data: LifeData, today: string, focus?: LifeFocusSummary | null): RootStatus[] => {
  const logs = effectiveRootLogs(data, focus);
  return data.roots.map(root =>
    rootStatus(root, logs, today, {
      autoWateredToday: isAutoWateredOnDate(root.id, today, data, focus)
    })
  );
};

export const feedsBranch = (root: LifeRoot, branchId: string): boolean =>
  root.feeds_branch_ids === "all" || root.feeds_branch_ids.includes(branchId);

export type PeopleFilter = "all" | PersonDirection;
export type PeopleGroup = { key: "overdue" | "today" | "week" | "later"; label: string; people: LifePerson[] };

export function peopleGroups(people: readonly LifePerson[], filter: PeopleFilter, today: string): PeopleGroup[] {
  const groups: PeopleGroup[] = [
    { key: "overdue", label: "Overdue", people: [] },
    { key: "today", label: "Due today", people: [] },
    { key: "week", label: "This week", people: [] },
    { key: "later", label: "Later", people: [] }
  ];
  const open = people.filter(person => !person.done && (filter === "all" || person.direction === filter))
    .sort((a, b) => a.follow_up_date.localeCompare(b.follow_up_date) || a.name.localeCompare(b.name));
  for (const person of open) {
    const ahead = daysBetween(today, person.follow_up_date);
    groups[ahead < 0 ? 0 : ahead === 0 ? 1 : ahead <= 7 ? 2 : 3].people.push(person);
  }
  return groups;
}

export function peopleCounts(people: readonly LifePerson[], today: string): { overdue: number; soon: number } {
  const groups = peopleGroups(people, "all", today);
  return { overdue: groups[0].people.length, soon: groups[1].people.length + groups[2].people.length };
}

/** Snoozing something overdue counts from today, so it always lands in the future. */
export function snoozed(person: LifePerson, days: number, today: string): LifePerson {
  const from = person.follow_up_date > today ? person.follow_up_date : today;
  return { ...person, follow_up_date: addDays(from, days) };
}

export const flipped = (person: LifePerson): LifePerson =>
  ({ ...person, direction: person.direction === "reach_out" ? "waiting_on" : "reach_out" });

export type PriorityDraft = { title: string; branch_id: string | null; task_id: string | null };

export function buildReview(input: {
  id: string;
  today: string;
  wins: Record<string, string>;
  slots: readonly PriorityDraft[];
  notes: string;
  data: LifeData;
  newTaskId?: (index: number) => string;
  now?: string;
}): { review: LifeReview; top3: LifePriority[]; createdTasks: LifeTask[] } {
  const tasksById = new Map(input.data.tasks.map(task => [task.id, task]));
  const branchesById = new Map(input.data.branches.map(branch => [branch.id, branch]));
  const defaultBranchId = activeBranches(input.data)[0]?.id ?? input.data.branches[0]?.id ?? null;
  const createdAt = input.now ?? new Date().toISOString();

  const chosen = input.slots
    .map(slot => ({ ...slot, title: slot.title.trim() }))
    .filter(slot => slot.title)
    .slice(0, MAX_TOP3);

  const top3: LifePriority[] = [];
  const top3_titles: string[] = [];
  const createdTasks: LifeTask[] = [];
  const seen = new Set<string>();

  chosen.forEach((slot, index) => {
    const linked = slot.task_id ? tasksById.get(slot.task_id) : undefined;
    if (linked) {
      if (seen.has(linked.id)) return;
      seen.add(linked.id);
      top3.push({ task_id: linked.id });
      top3_titles.push(linked.title);
      return;
    }
    const branchId = (slot.branch_id && branchesById.has(slot.branch_id)) ? slot.branch_id : defaultBranchId;
    if (!branchId) return;
    const taskId = input.newTaskId ? input.newTaskId(index) : `task-${input.id}-${index + 1}`;
    if (seen.has(taskId)) return;
    seen.add(taskId);
    createdTasks.push({
      id: taskId,
      branch_id: branchId,
      title: slot.title,
      done: false,
      completed_date: null,
      due_date: null,
      is_milestone: false,
      order: 0,
      created_at: createdAt
    });
    top3.push({ task_id: taskId });
    top3_titles.push(slot.title);
  });

  const wins = Object.fromEntries(Object.entries(input.wins)
    .map(([key, win]) => [key, win.trim()] as const).filter(([, win]) => win));
  return {
    review: {
      id: input.id,
      date: input.today,
      week_of: weekStart(input.today),
      wins,
      top3_titles,
      notes: input.notes.trim()
    },
    top3,
    createdTasks
  };
}

export const daysInYear = (year: number): number => daysBetween(`${year}-01-01`, `${year + 1}-01-01`);

/** Share of the year elapsed on `today`: 0 before it starts, 1 once it is over. */
export function yearProgress(year: number, today: string): number {
  const elapsed = daysBetween(`${year}-01-01`, today) + 1;
  return Math.min(1, Math.max(0, elapsed / daysInYear(year)));
}

export function dateAtProgress(year: number, progress: number): string {
  const days = daysInYear(year);
  return addDays(`${year}-01-01`, Math.min(days, Math.max(1, Math.round(progress * days))) - 1);
}

export type TreeEvent = { id: string; title: string; date: string; at: number; milestone: boolean };
export type TreeBranch = { branch: LifeBranch; events: TreeEvent[] };
export type TreeRoot = { root: LifeRoot; monthly: number[]; total: number };
export type TreeModel = { year: number; branches: TreeBranch[]; roots: TreeRoot[] };

export function buildTreeModel(data: LifeData, year: number, today: string, focus?: LifeFocusSummary | null): TreeModel {
  const start = `${year}-01-01`;
  const days = daysInYear(year);
  const inYear = (date: string | null): date is string => date !== null && date.startsWith(`${year}-`);
  const allRootLogs = effectiveRootLogs(data, focus);
  return {
    year,
    branches: activeBranches(data).map(branch => ({
      branch,
      events: data.tasks.filter(task => task.branch_id === branch.id && task.done && inYear(task.completed_date))
        .map(task => ({ id: task.id, title: task.title, date: task.completed_date!, milestone: task.is_milestone,
          at: (daysBetween(start, task.completed_date!) + 0.5) / days }))
        .sort((a, b) => a.at - b.at || a.id.localeCompare(b.id))
    })),
    roots: data.roots.map(root => {
      const logs = allRootLogs.filter(log => log.root_id === root.id && inYear(log.date));
      const monthly = Array.from({ length: 12 }, (_, month) => {
        const first = `${year}-${String(month + 1).padStart(2, "0")}-01`;
        const last = addDays(month === 11 ? `${year + 1}-01-01` : `${year}-${String(month + 2).padStart(2, "0")}-01`, -1);
        const through = today < last ? today : last;
        if (through < first) return 0;
        const expected = root.target_per_week * (daysBetween(first, through) + 1) / 7;
        const count = logs.filter(log => log.date >= first && log.date <= through).length;
        return Math.min(1, count / Math.max(1, expected));
      });
      return { root, monthly, total: logs.length };
    })
  };
}

export const hasYearLog = (data: LifeData, focus?: LifeFocusSummary | null): boolean =>
  effectiveRootLogs(data, focus).length > 0 || data.tasks.some(task => task.done);
