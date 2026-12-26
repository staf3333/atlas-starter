import type { LifeData } from "../life/types";

export const LINKED_TASK_STORAGE_KEY = "atlas.focus.linked-task.v1";

export type FocusLinkedTask = {
  id: string;
  title: string;
  branchId: string;
  branchName: string;
  dueDate: string | null;
  isTop3: boolean;
  done: boolean;
};

export type FocusLinkedTaskGroup = {
  label: string;
  tasks: FocusLinkedTask[];
};

export type StorageLike = Pick<Storage, "getItem" | "setItem" | "removeItem">;

const PRIORITY_BRANCH_PATTERNS: readonly RegExp[] = [
  /interview|prep/i,
  /work|career/i,
  /coding|engineering/i
];

function branchPriorityRank(branchName: string, originalIndex: number): [number, number] {
  for (let i = 0; i < PRIORITY_BRANCH_PATTERNS.length; i += 1) {
    if (PRIORITY_BRANCH_PATTERNS[i]!.test(branchName)) {
      return [i, originalIndex];
    }
  }
  return [PRIORITY_BRANCH_PATTERNS.length, originalIndex];
}

export function extractOpenFocusTasks(life: LifeData | null | undefined): FocusLinkedTask[] {
  if (!life) return [];
  const branches = new Map<string, { name: string; archived: boolean; index: number }>();
  life.branches.forEach((branch, index) => {
    branches.set(branch.id, { name: branch.name, archived: branch.archived, index });
  });
  const top3Order = new Map<string, number>();
  let rank = 0;
  for (const entry of [...(life.daily_top3 ?? []), ...life.top3]) {
    if (!top3Order.has(entry.task_id)) top3Order.set(entry.task_id, rank++);
  }

  const open: Array<FocusLinkedTask & { branchIndex: number; taskOrder: number; top3Rank: number }> = [];
  for (const task of life.tasks) {
    if (task.done) continue;
    const branch = branches.get(task.branch_id);
    if (branch?.archived) continue;
    const isTop3 = top3Order.has(task.id);
    open.push({
      id: task.id,
      title: task.title,
      branchId: task.branch_id,
      branchName: branch?.name ?? "General",
      dueDate: task.due_date,
      isTop3,
      done: false,
      branchIndex: branch?.index ?? Number.MAX_SAFE_INTEGER,
      taskOrder: task.order,
      top3Rank: top3Order.get(task.id) ?? Number.MAX_SAFE_INTEGER
    });
  }

  open.sort((a, b) => {
    if (a.isTop3 !== b.isTop3) return a.isTop3 ? -1 : 1;
    if (a.isTop3 && b.isTop3) return a.top3Rank - b.top3Rank;
    const [aPri, aIdx] = branchPriorityRank(a.branchName, a.branchIndex);
    const [bPri, bIdx] = branchPriorityRank(b.branchName, b.branchIndex);
    if (aPri !== bPri) return aPri - bPri;
    if (aIdx !== bIdx) return aIdx - bIdx;
    if (a.taskOrder !== b.taskOrder) return a.taskOrder - b.taskOrder;
    return a.title.localeCompare(b.title);
  });

  return open.map(({ branchIndex: _bi, taskOrder: _to, top3Rank: _tr, ...item }) => item);
}

export function groupFocusLinkedTasks(tasks: readonly FocusLinkedTask[]): FocusLinkedTaskGroup[] {
  const open = tasks.filter(task => !task.done);
  if (open.length === 0) return [];

  const groups: FocusLinkedTaskGroup[] = [];
  const top3 = open.filter(task => task.isTop3);
  if (top3.length > 0) {
    groups.push({ label: "Top 3", tasks: top3 });
  }

  const byBranch = new Map<string, FocusLinkedTask[]>();
  for (const task of open) {
    if (task.isTop3) continue;
    const list = byBranch.get(task.branchName) ?? [];
    list.push(task);
    byBranch.set(task.branchName, list);
  }
  for (const [label, list] of byBranch.entries()) {
    groups.push({ label, tasks: list });
  }
  return groups;
}

export function readLinkedTaskId(storage?: StorageLike | null): string | null {
  const store = storage === undefined ? (typeof window !== "undefined" ? window.localStorage : null) : storage;
  if (!store) return null;
  try {
    const raw = store.getItem(LINKED_TASK_STORAGE_KEY)?.trim();
    return raw ? raw : null;
  } catch {
    return null;
  }
}

export function writeLinkedTaskId(taskId: string | null, storage?: StorageLike | null): void {
  const store = storage === undefined ? (typeof window !== "undefined" ? window.localStorage : null) : storage;
  if (!store) return;
  try {
    if (taskId && taskId.trim()) {
      store.setItem(LINKED_TASK_STORAGE_KEY, taskId.trim());
    } else {
      store.removeItem(LINKED_TASK_STORAGE_KEY);
    }
  } catch {
    // Ignore private mode / storage quota errors.
  }
}

const INTERACTIVE_TAGS = new Set(["INPUT", "TEXTAREA", "SELECT", "BUTTON", "A", "SUMMARY"]);
const INTERACTIVE_SELECTOR = "input, textarea, select, button, a, summary, [role='button'], [role='tab'], [contenteditable]";

export type FocusShortcutTarget = {
  tagName?: string;
  isContentEditable?: boolean;
  getAttribute?: (name: string) => string | null;
  closest?: (selector: string) => unknown;
};

export type FocusShortcutEvent = {
  key?: string;
  code?: string;
  metaKey?: boolean;
  ctrlKey?: boolean;
  altKey?: boolean;
  repeat?: boolean;
  target?: unknown;
};

export function isInteractiveFocusTarget(target: unknown): boolean {
  if (!target || typeof target !== "object") return false;
  const el = target as FocusShortcutTarget;
  if (el.isContentEditable) return true;
  if (typeof el.closest === "function" && el.closest(INTERACTIVE_SELECTOR)) return true;
  const tag = typeof el.tagName === "string" ? el.tagName.toUpperCase() : "";
  if (INTERACTIVE_TAGS.has(tag)) return true;
  if (typeof el.getAttribute === "function") {
    const role = el.getAttribute("role");
    if (role === "button" || role === "tab") return true;
    const editable = el.getAttribute("contenteditable");
    if (editable !== null && editable !== "false") return true;
  }
  return false;
}

export function resolveFocusShortcut(event: FocusShortcutEvent): "toggle" | "reset" | null {
  if (event.metaKey || event.ctrlKey || event.altKey || event.repeat) return null;
  if (isInteractiveFocusTarget(event.target)) return null;
  if (event.code === "Space" || event.key === " ") return "toggle";
  if (event.key === "r" || event.key === "R") return "reset";
  return null;
}
