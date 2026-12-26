import { branchHref } from "./life/deep-link";
import type { LifeBranch, LifeColor } from "./life/types";

export type QuickJumpGroup = "Portals" | "Branches" | "Actions";
export type QuickJumpAction = "toggle_privacy" | "toggle_theme";

export type QuickJumpItem = {
  id: string;
  label: string;
  group: QuickJumpGroup;
  keywords: readonly string[];
  href?: string;
  action?: QuickJumpAction;
  shortcut?: string;
  color?: LifeColor;
  meta?: string;
};

export const STATIC_QUICK_JUMP_ITEMS: readonly QuickJumpItem[] = [
  {
    id: "portal:home",
    label: "Home",
    group: "Portals",
    keywords: ["atlas", "dashboard", "index", "start", "next actions"],
    href: "/",
    meta: "Atlas"
  },
  {
    id: "portal:finance-spending",
    label: "Finance — Spending",
    group: "Portals",
    keywords: ["money", "budget", "categories", "expenses", "cash"],
    href: "/finance",
    meta: "/finance"
  },
  {
    id: "portal:finance-accounts",
    label: "Finance — Accounts",
    group: "Portals",
    keywords: ["net worth", "balances", "banks", "credit", "assets"],
    href: "/finance#accounts",
    meta: "/finance#accounts"
  },
  {
    id: "portal:finance-plan",
    label: "Finance — Plan",
    group: "Portals",
    keywords: ["cash readiness", "payroll", "stock", "scenarios", "planning"],
    href: "/finance#plan",
    meta: "/finance#plan"
  },
  {
    id: "portal:finance-flows",
    label: "Finance — Flows",
    group: "Portals",
    keywords: ["sankey", "income", "cashflow", "comparison"],
    href: "/finance#flows",
    meta: "/finance#flows"
  },
  {
    id: "portal:finance-transactions",
    label: "Finance — Transactions",
    group: "Portals",
    keywords: ["ledger", "purchases", "charges", "search"],
    href: "/finance#transactions",
    meta: "/finance#transactions"
  },
  {
    id: "portal:finance-review",
    label: "Finance — Review",
    group: "Portals",
    keywords: ["inbox", "triage", "categorize", "unclassified"],
    href: "/finance#review",
    meta: "/finance#review"
  },
  {
    id: "portal:focus",
    label: "Focus",
    group: "Portals",
    keywords: ["timer", "pomodoro", "deep work", "sessions", "ev"],
    href: "/focus",
    meta: "/focus"
  },
  {
    id: "portal:life-branches",
    label: "Life — Branches",
    group: "Portals",
    keywords: ["tasks", "roots", "todos", "habits"],
    href: "/life#branches",
    meta: "/life#branches"
  },
  {
    id: "portal:life-tree",
    label: "Life — Tree",
    group: "Portals",
    keywords: ["elevation", "rings", "poster", "year"],
    href: "/life#tree",
    meta: "/life#tree"
  },
  {
    id: "portal:life-people",
    label: "Life — People",
    group: "Portals",
    keywords: ["relationships", "follow up", "contacts", "reach out"],
    href: "/life#people",
    meta: "/life#people"
  },
  {
    id: "portal:life-review",
    label: "Life — Weekly Review",
    group: "Portals",
    keywords: ["top 3", "priorities", "wins", "sunday"],
    href: "/life#review",
    meta: "/life#review"
  },
  {
    id: "portal:drills",
    label: "Drills",
    group: "Portals",
    keywords: ["flashcards", "prep", "interview", "study"],
    href: "/drills",
    meta: "/drills"
  },
  {
    id: "portal:learn",
    label: "Learn — Learning Queue",
    group: "Portals",
    keywords: ["learn", "queue", "youtube", "videos", "articles", "watch", "read", "meal pick", "study"],
    href: "/learn",
    meta: "/learn"
  },
  {
    id: "action:privacy",
    label: "Toggle Privacy Lock",
    group: "Actions",
    keywords: ["hide", "mask", "amounts", "dollars", "blur", "stealth"],
    action: "toggle_privacy",
    shortcut: "P"
  },
  {
    id: "action:theme",
    label: "Toggle Theme (Dark / Daylight)",
    group: "Actions",
    keywords: ["light", "dark", "swiss", "appearance", "color", "mode"],
    action: "toggle_theme"
  }
];

/** Convert active (non-archived) Life branches into Quick Jump targets. */
export function buildBranchJumpItems(branches: readonly LifeBranch[]): QuickJumpItem[] {
  return branches
    .filter(branch => !branch.archived)
    .map(branch => ({
      id: `branch:${branch.id}`,
      label: branch.name,
      group: "Branches" as const,
      keywords: ["life", "branch", "tasks", branch.name, branch.id],
      href: branchHref(branch.id),
      color: branch.color,
      meta: "Life branch"
    }));
}

/** Combine static portal/action targets with dynamic active branches in display order. */
export function allQuickJumpItems(branches: readonly LifeBranch[]): QuickJumpItem[] {
  const portals = STATIC_QUICK_JUMP_ITEMS.filter(item => item.group === "Portals");
  const actions = STATIC_QUICK_JUMP_ITEMS.filter(item => item.group === "Actions");
  return [...portals, ...buildBranchJumpItems(branches), ...actions];
}

function isSubsequence(needle: string, haystack: string): boolean {
  let pos = 0;
  for (let index = 0; index < haystack.length && pos < needle.length; index += 1) {
    if (haystack[index] === needle[pos]) pos += 1;
  }
  return pos === needle.length;
}

function scoreToken(token: string, label: string, searchBlob: string): number {
  if (label === token) return 100;
  if (label.startsWith(token)) return 85;
  const wordIndex = label.indexOf(token);
  if (wordIndex > 0) {
    const prev = label[wordIndex - 1];
    if (prev === " " || prev === "—" || prev === "-" || prev === "/") return 72;
    return 58;
  }
  if (searchBlob.includes(token)) return 40;
  if (token.length >= 2 && isSubsequence(token, label)) return 22;
  return 0;
}

/** Filter and rank Quick Jump items against a user query. */
export function filterQuickJumpItems(items: readonly QuickJumpItem[], query: string): QuickJumpItem[] {
  const cleaned = query.trim().toLowerCase();
  if (!cleaned) return [...items];
  const tokens = cleaned.split(/\s+/).filter(Boolean);
  const scored: Array<{ item: QuickJumpItem; score: number; index: number }> = [];

  items.forEach((item, index) => {
    const label = item.label.toLowerCase();
    const searchBlob = `${label} ${item.group.toLowerCase()} ${(item.meta ?? "").toLowerCase()} ${item.keywords.join(" ").toLowerCase()}`;
    let total = 0;
    for (const token of tokens) {
      const score = scoreToken(token, label, searchBlob);
      if (score === 0) return;
      total += score;
    }
    scored.push({ item, score: total, index });
  });

  scored.sort((a, b) => b.score - a.score || a.index - b.index);
  return scored.map(entry => entry.item);
}

export type QuickJumpKeyEventLike = {
  key: string;
  metaKey?: boolean;
  ctrlKey?: boolean;
  altKey?: boolean;
  shiftKey?: boolean;
  repeat?: boolean;
};

/** Returns true when a keydown event is Cmd+K or Ctrl+K (unmodified by Alt/Shift). */
export function shouldOpenQuickJumpKey(event: QuickJumpKeyEventLike): boolean {
  if (!(event.metaKey || event.ctrlKey)) return false;
  if (event.altKey || event.shiftKey || event.repeat) return false;
  return event.key.toLowerCase() === "k";
}

/** Quick Jump stays inactive on lock/unlock screens so anonymous/locked surfaces remain clean. */
export function isQuickJumpDisabledPath(pathname: string): boolean {
  return pathname === "/unlock" || pathname.startsWith("/unlock/");
}

/** Cyclic selection movement for keyboard Up/Down inside the command list. */
export function nextQuickJumpIndex(current: number, delta: -1 | 1, total: number): number {
  if (total <= 0) return -1;
  if (current < 0 || current >= total) return delta > 0 ? 0 : total - 1;
  return (current + delta + total) % total;
}

export type QuickJumpNavigationPlan =
  | { mode: "same-path-hash"; href: string }
  | { mode: "router"; href: string };

/**
 * Decide whether a target URL can switch tabs in-place via hash/history (instant tab switch on
 * Finance/Life when pathname & query match) or requires a Next.js App Router navigation.
 */
export function resolveQuickJumpNavigation(
  current: { pathname: string; search: string; hash: string },
  targetHref: string
): QuickJumpNavigationPlan {
  const parsed = new URL(targetHref, "https://atlas.local");
  if (parsed.pathname === current.pathname && parsed.search === current.search) {
    return { mode: "same-path-hash", href: targetHref };
  }
  return { mode: "router", href: targetHref };
}
