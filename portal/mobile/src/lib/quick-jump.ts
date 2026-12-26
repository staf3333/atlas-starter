/** The mobile quick-jump list: destinations and actions, searched with the web app's own ranked matcher. */
import { filterQuickJumpItems, type QuickJumpItem } from "atlas-lib/quick-jump";
import type { LifeBranch } from "atlas-life/types";

export { filterQuickJumpItems, type QuickJumpItem };

export type TimerStatus = "idle" | "running" | "paused";

const go = (id: string, label: string, href: string, keywords: string[], meta?: string): QuickJumpItem => ({ id, label, group: "Portals", keywords, href, ...(meta ? { meta } : {}) });

export const MOBILE_PORTALS: readonly QuickJumpItem[] = [
  go("portal:home", "Home", "/", ["atlas", "today", "dashboard", "start", "next actions"]),
  go("portal:focus", "Focus", "/focus", ["timer", "pomodoro", "deep work", "sessions"]),
  go("portal:life-tree", "Life — Tree", "/life?tab=tree", ["elevation", "rings", "year", "leaves", "growth"]),
  go("portal:life-branches", "Life — Branches", "/life?tab=branches", ["tasks", "roots", "todos", "habits", "water"]),
  go("portal:life-people", "Life — People", "/life?tab=people", ["relationships", "follow up", "contacts", "reach out", "waiting on"]),
  go("portal:drills", "Drills", "/drills", ["flashcards", "prep", "interview", "study", "practice"]),
  go("portal:learn", "Learn — Learning Queue", "/learn", ["learn", "queue", "youtube", "videos", "articles", "watch", "read", "meal pick"]),
  go("portal:finance", "Finance", "/finance", ["money", "overview", "summary", "at a glance"]),
  go("portal:finance-spending", "Finance — Spending", "/finance/spending", ["money", "budget", "categories", "expenses", "cash", "pace"]),
  go("portal:finance-accounts", "Finance — Accounts", "/finance/accounts", ["net worth", "balances", "banks", "credit", "assets"]),
  go("portal:finance-transactions", "Finance — Transactions", "/finance/transactions", ["ledger", "purchases", "charges", "review", "triage", "unclassified"]),
  go("portal:finance-plan", "Finance — Plan", "/finance/plan", ["cash readiness", "payroll", "stock", "travel", "planning"]),
  go("portal:finance-flows", "Finance — Flows", "/finance/flows", ["income", "cashflow", "comparison", "where the money goes"]),
  go("portal:account", "Account", "/account", ["settings", "server", "pairing", "appearance", "sign out", "notifications", "cache", "settings"])
];

export const ADD_TASK_ID = "action:add-task";
export const TIMER_ID = "action:timer";

const timerLabel: Record<TimerStatus, string> = { idle: "Start focus timer", running: "Pause focus timer", paused: "Resume focus timer" };

/** Everything the sheet can offer, in display order: actions, destinations, then the active Life branches. */
export function mobileJumpItems(branches: readonly LifeBranch[], timer: TimerStatus): QuickJumpItem[] {
  const actions: QuickJumpItem[] = [
    { id: ADD_TASK_ID, label: "Add a task", group: "Actions", keywords: ["new", "todo", "capture", "quick", "create", "task"], meta: "Quick add" },
    { id: TIMER_ID, label: timerLabel[timer], group: "Actions", keywords: ["start", "stop", "pause", "resume", "pomodoro", "timer", "focus"], meta: "Focus" },
    { id: "action:privacy", label: "Hide or show amounts", group: "Actions", keywords: ["hide", "mask", "privacy", "dollars", "blur", "stealth"], action: "toggle_privacy" },
    { id: "action:theme", label: "Switch theme (Dark / Light)", group: "Actions", keywords: ["light", "dark", "swiss", "appearance", "color", "mode"], action: "toggle_theme" }
  ];
  const branchItems: QuickJumpItem[] = branches.filter(branch => !branch.archived).map(branch => ({
    id: `branch:${branch.id}`, label: branch.name, group: "Branches", keywords: ["life", "branch", "tasks", branch.name, branch.id],
    href: "/life?tab=branches", color: branch.color, meta: "Life branch"
  }));
  return [...actions, ...MOBILE_PORTALS, ...branchItems];
}

/** Ranked matches for `query`. An empty query returns everything in display order. */
export const searchJump = (items: readonly QuickJumpItem[], query: string) => filterQuickJumpItems(items, query);
