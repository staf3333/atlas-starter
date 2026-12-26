/** Pure logic for the Life > Branches and People screens, ported from the web app's `branches-view.tsx` and `people-view.tsx`. */
import {
  addDays, completedTasks, daysBetween, isStale, lastTouchedLabel, openTasks, shortDate, toggleTop3Pin, weekdayDate
} from "atlas-life/analytics";
import { branchFocusStats, effectiveBranchLastTouched, formatBranchFocusLabel } from "atlas-life/focus-link";
import type { LifeAction, LifeBranch, LifeData, LifeFocusSummary, LifePerson, LifeTask } from "atlas-life/types";

/** "3d overdue", "Today", "Tomorrow", a weekday within the week, otherwise a short date. */
export function dueLabel(day: string, today: string): string {
  const ahead = daysBetween(today, day);
  if (ahead < 0) return `${-ahead}d overdue`;
  if (ahead === 0) return "Today";
  if (ahead === 1) return "Tomorrow";
  return ahead <= 7 ? weekdayDate(day) : shortDate(day);
}

export type BranchHeader = { open: number; touched: string; stale: boolean; focusLabel: string | null; peek: string | null };

export function branchHeader(data: LifeData, branch: LifeBranch, focus: LifeFocusSummary | null, today: string): BranchHeader {
  const open = openTasks(data, branch.id);
  const touched = effectiveBranchLastTouched(branch, focus);
  return {
    open: open.length, touched: lastTouchedLabel(touched, today), stale: isStale(touched, today),
    focusLabel: formatBranchFocusLabel(branchFocusStats(branch.id, focus, today)) || null, peek: open[0]?.title ?? null
  };
}

export type TaskTag = { text: string; tone: "neutral" | "bad" | "accent" };

/** The small tags on a task row: next action, milestone, pinned, and its due or completed date. */
export function taskTags(data: LifeData, task: LifeTask, today: string, next: boolean): TaskTag[] {
  const tags: TaskTag[] = [];
  if (next) tags.push({ text: "Next", tone: "accent" });
  if (!task.done && data.daily_top3.some(item => item.task_id === task.id)) tags.push({ text: "Top 3 today", tone: "accent" });
  else if (!task.done && data.top3.some(item => item.task_id === task.id)) tags.push({ text: "Top 3 week", tone: "neutral" });
  if (task.is_milestone) tags.push({ text: "★ Milestone", tone: "accent" });
  if (task.done && task.completed_date) tags.push({ text: shortDate(task.completed_date), tone: "neutral" });
  if (!task.done && task.due_date) {
    const late = task.due_date < today;
    tags.push({ text: `${late ? "Overdue " : "Due "}${shortDate(task.due_date)}`, tone: late ? "bad" : "neutral" });
  }
  return tags;
}

export const COMPLETED_PAGE = 12;
export const completedFor = (data: LifeData, branchId: string) => completedTasks(data, branchId);

/** A new open task for `branch`, or null for an empty title. Matches what the web's "Add task" form creates. */
export function newTask(input: { id: string; branchId: string; title: string; milestone: boolean; dueToday: boolean; today: string; nowIso: string }): LifeTask | null {
  const title = input.title.trim().slice(0, 160);
  if (!title) return null;
  return {
    id: input.id, branch_id: input.branchId, title, done: false, completed_date: null,
    due_date: input.dueToday ? input.today : null, is_milestone: input.milestone, order: 0, created_at: input.nowIso
  };
}

export const reopenTask = (task: LifeTask, today: string): LifeAction => ({ action: "complete_task", id: task.id, done: false, date: today });
export const completeTask = (task: LifeTask, today: string): LifeAction => ({ action: "complete_task", id: task.id, done: true, date: task.completed_date ?? today });

/** Pin or unpin a task on today's Top 3, with the message to show. A full list of open priorities refuses rather than dropping one. */
export function pinToToday(data: LifeData, task: LifeTask): { action: LifeAction | null; message: string } {
  const result = toggleTop3Pin(data, task.id, "daily");
  if (result.status === "full") return { action: null, message: "Today's Top 3 is full. Unpin one to make room." };
  const message = result.status === "unpinned" ? `Unpinned from Today's Top 3`
    : result.status === "replaced_done" ? `Pinned to Today's Top 3 (replaced the completed "${result.replacedTask?.title}")` : `Pinned to Today's Top 3`;
  return { action: { action: "set_daily_top3", top3: result.top3 }, message };
}

/** Follow-up date choices for the add-person form, as the web's date field would give but one tap each. */
export function followUpChoices(today: string): { label: string; date: string }[] {
  return [["Tomorrow", 1], ["In 3 days", 3], ["In a week", 7], ["In 2 weeks", 14], ["In a month", 30]].map(([label, days]) => ({ label: label as string, date: addDays(today, days as number) }));
}

export function newPerson(input: { id: string; name: string; direction: LifePerson["direction"]; topic: string; branchId: string | null; followUp: string }): LifePerson | null {
  const name = input.name.trim().slice(0, 80);
  if (!name) return null;
  return { id: input.id, name, direction: input.direction, branch_id: input.branchId, topic: input.topic.trim().slice(0, 200), follow_up_date: input.followUp, done: false, completed_date: null };
}

/** Checking a person off, or reopening them, is one upsert (so it can be undone, unlike the quick-complete action). */
export const togglePerson = (person: LifePerson, today: string): LifePerson => ({ ...person, done: !person.done, completed_date: person.done ? null : today });
