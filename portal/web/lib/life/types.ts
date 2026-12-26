export const LIFE_COLORS = {
  ember: { label: "Ember", dark: "#ee7347", light: "#c94a1d" },
  moss: { label: "Moss", dark: "#4fbf8f", light: "#1f6f50" },
  amber: { label: "Amber", dark: "#e4b04a", light: "#99650a" },
  cyan: { label: "Cyan", dark: "#5cc0cd", light: "#1b7682" },
  rose: { label: "Rose", dark: "#e085a8", light: "#a8456a" },
  indigo: { label: "Indigo", dark: "#8ba1f2", light: "#3f56b0" },
  sky: { label: "Sky", dark: "#58c8ea", light: "#14779a" },
  mint: { label: "Mint", dark: "#68d8c3", light: "#17796a" },
  violet: { label: "Violet", dark: "#b795ee", light: "#7148b3" },
  lime: { label: "Lime", dark: "#abc96a", light: "#587420" },
  clay: { label: "Clay", dark: "#d39a78", light: "#8c5434" },
  steel: { label: "Steel", dark: "#a3b1c1", light: "#556577" }
} as const;

export type LifeColor = keyof typeof LIFE_COLORS;
export const LIFE_COLOR_KEYS = Object.keys(LIFE_COLORS) as LifeColor[];

/** Theme-aware CSS colour; `color-scheme` on :root picks the side. */
export function cssColor(color: LifeColor): string {
  return `light-dark(${LIFE_COLORS[color].light}, ${LIFE_COLORS[color].dark})`;
}

export const MAX_OPS = 25;
export const MAX_PAYLOAD_BYTES = 32000;
export const MAX_WORKER_ARG_CHARS = 45000;
export const MAX_RECEIPTS = 200;
export const MAX_FAILURES = 50;
export const MAX_ROOTS = 8;
export const MAX_BRANCHES = 24;
export const MAX_ACTIVE_BRANCHES = 12;
export const MAX_TASKS = 5000;
export const MAX_ROOT_LOGS = 12000;
export const MAX_PEOPLE = 1000;
export const MAX_REVIEWS = 520;
export const MAX_TOP3 = 3;
export const MAX_SAMPLE_TASKS = 400;
export const SAMPLE_PREFIX = "demo-";

export type TreeViewKind = "elevation" | "year_rings";
export type RootCadence = "daily" | "weekly";
export type PersonDirection = "reach_out" | "waiting_on";
export type Top3Scope = "daily" | "weekly";

export type LifeSettings = {
  default_tree_view: TreeViewKind;
  active_year: number;
  show_on_home: boolean;
};

export type LifeRoot = {
  id: string;
  name: string;
  rule: string;
  cadence: RootCadence;
  target_per_week: number;
  feeds_branch_ids: string[] | "all";
  color: LifeColor;
};

export type RootLog = { id: string; root_id: string; date: string; note: string; created_at: string };

export type LifeBranch = {
  id: string;
  name: string;
  color: LifeColor;
  portal_href: string | null;
  last_touched: string | null;
  notes: string;
  archived: boolean;
};

export type LifeTask = {
  id: string;
  branch_id: string;
  title: string;
  done: boolean;
  completed_date: string | null;
  due_date: string | null;
  is_milestone: boolean;
  order: number;
  created_at: string;
};

export type LifePriority = {
  task_id: string;
};

export type LifePerson = {
  id: string;
  name: string;
  direction: PersonDirection;
  branch_id: string | null;
  topic: string;
  follow_up_date: string;
  done: boolean;
  completed_date: string | null;
};

export type LifeReview = {
  id: string;
  date: string;
  week_of: string;
  wins: Record<string, string>;
  top3_titles: string[];
  notes: string;
};

export type LifeFailure = { request_id: string; error: string };

export type LifeData = {
  version: 1;
  updated_at: string;
  settings: LifeSettings;
  roots: LifeRoot[];
  root_logs: RootLog[];
  branches: LifeBranch[];
  tasks: LifeTask[];
  top3: LifePriority[];
  daily_top3: LifePriority[];
  people: LifePerson[];
  reviews: LifeReview[];
  receipts: string[];
  failures: LifeFailure[];
};

/** [branch_id, title, completed_date | null, is_milestone] */
export type SampleTask = [string, string, string | null, boolean];

export type SampleYear = {
  year: number;
  created_at: string;
  tasks: SampleTask[];
  /** One "0"/"1" character per day of the year, keyed by root id. */
  root_days: Record<string, string>;
  people: LifePerson[];
  top3: LifePriority[];
  reviews: LifeReview[];
};

export type LifeAction =
  | { action: "update_settings"; settings: LifeSettings }
  | { action: "upsert_root"; root: LifeRoot }
  | { action: "delete_root"; id: string }
  | { action: "reorder_roots"; ids: string[] }
  | { action: "log_root"; log: RootLog }
  | { action: "unlog_root"; root_id: string; date: string }
  | { action: "upsert_branch"; branch: LifeBranch }
  | { action: "delete_branch"; id: string }
  | { action: "reorder_branches"; ids: string[] }
  | { action: "upsert_task"; task: LifeTask }
  | { action: "complete_task"; id: string; done: boolean; date: string }
  | { action: "delete_task"; id: string }
  | { action: "reorder_tasks"; branch_id: string; ids: string[] }
  | { action: "set_top3"; top3: LifePriority[] }
  | { action: "set_daily_top3"; top3: LifePriority[] }
  | { action: "toggle_top3"; id: string; done: boolean; date: string }
  | { action: "upsert_person"; person: LifePerson }
  | { action: "complete_person"; id: string; date: string }
  | { action: "delete_person"; id: string }
  | { action: "complete_review"; review: LifeReview; top3: LifePriority[] }
  | { action: "delete_review"; id: string }
  | ({ action: "load_sample" } & SampleYear)
  | { action: "clear_slate"; scope: "sample" | "all"; active_year: number };

export type LifeOp = LifeAction & { request_id: string };

export type LifeFocusDay = {
  date: string;
  prep_minutes: number;
  work_minutes: number;
  sessions: number;
};

export type LifeFocusSummary = {
  days: LifeFocusDay[];
};

export type LifeStateResponse = {
  data: LifeData;
  version: string | null;
  persisted: boolean;
  focus?: LifeFocusSummary | null;
};

export const DEFAULT_ROOT_RULES: Record<string, string> = {
  "root-sleep": "7h+ sleep · consistent bedtime",
  "root-body": "30m movement, gym, or mobility",
  "root-focus": "Auto · any Focus session today",
  "root-review": "Auto · weekly review completed"
};

export function rootRule(root: Pick<LifeRoot, "id" | "rule">): string {
  return root.rule.trim() || DEFAULT_ROOT_RULES[root.id] || "";
}

export const DEFAULT_ROOTS: LifeRoot[] = [
  { id: "root-sleep", name: "Sleep & Recovery", rule: DEFAULT_ROOT_RULES["root-sleep"], cadence: "daily", target_per_week: 7, feeds_branch_ids: "all", color: "sky" },
  { id: "root-body", name: "Body & Durability", rule: DEFAULT_ROOT_RULES["root-body"], cadence: "daily", target_per_week: 4,
    feeds_branch_ids: ["branch-gym", "branch-work"], color: "moss" },
  { id: "root-focus", name: "Deep Focus", rule: DEFAULT_ROOT_RULES["root-focus"], cadence: "daily", target_per_week: 5,
    feeds_branch_ids: ["branch-work", "branch-coding", "branch-trading"], color: "indigo" },
  { id: "root-review", name: "Weekly Review & People", rule: DEFAULT_ROOT_RULES["root-review"], cadence: "weekly", target_per_week: 1,
    feeds_branch_ids: ["branch-finance", "branch-relationships", "branch-trading"], color: "mint" }
];

function starter(key: string, name: string, color: LifeColor, portal_href: string | null = null): LifeBranch {
  return { id: `branch-${key}`, name, color, portal_href, last_touched: null, notes: "", archived: false };
}

export const DEFAULT_BRANCHES: LifeBranch[] = [
  starter("work", "Work / Career", "ember"),
  starter("gym", "Gym", "moss"),
  starter("finance", "Personal Finance", "amber", "/finance"),
  starter("coding", "Coding", "cyan", "/focus"),
  starter("relationships", "Relationships", "rose"),
  starter("trading", "Trading", "indigo")
];

export function emptyLifeData(timestamp = new Date().toISOString()): LifeData {
  return {
    version: 1,
    updated_at: timestamp,
    settings: { default_tree_view: "elevation", active_year: Number(timestamp.slice(0, 4)), show_on_home: true },
    roots: structuredClone(DEFAULT_ROOTS),
    root_logs: [],
    branches: structuredClone(DEFAULT_BRANCHES),
    tasks: [],
    top3: [],
    daily_top3: [],
    people: [],
    reviews: [],
    receipts: [],
    failures: []
  };
}
