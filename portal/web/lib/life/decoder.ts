import {
  LIFE_COLORS, MAX_ACTIVE_BRANCHES, MAX_BRANCHES, MAX_FAILURES, MAX_OPS, MAX_PEOPLE, MAX_RECEIPTS, MAX_REVIEWS,
  MAX_ROOTS, MAX_ROOT_LOGS, MAX_SAMPLE_TASKS, MAX_TASKS, MAX_TOP3, SAMPLE_PREFIX, emptyLifeData,
  type LifeBranch, type LifeColor, type LifeData, type LifeFailure, type LifeOp, type LifePerson,
  type LifePriority, type LifeReview, type LifeRoot, type LifeSettings, type LifeTask, type RootLog,
  type SampleTask, type SampleYear
} from "./types";

// Mirrors portal/life.py. Both suites replay tests/fixtures/life-parity.json.

const ID_RE = /^[A-Za-z0-9._-]{4,80}$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const ISO_TZ_RE = /(Z|[+-]\d{2}:\d{2})$/;
const CONTROL_RE = /[\x00-\x1f\x7f]/;
const HREF_RE = /^(\/|\/[A-Za-z0-9][A-Za-z0-9/_#?=&.-]*|https:\/\/[^\s<>"'\\]+)$/;

type Raw = Record<string, unknown>;

function fail(message: string): never {
  throw new Error(message);
}

function record(value: unknown, label: string): Raw {
  if (!value || typeof value !== "object" || Array.isArray(value)) fail(`Invalid ${label}`);
  return value as Raw;
}

function list(value: unknown, label: string, limit: number): unknown[] {
  if (!Array.isArray(value) || value.length > limit) fail(`Invalid ${label}`);
  return value;
}

function id(value: unknown, field: string): string {
  if (typeof value !== "string" || !ID_RE.test(value)) fail(`Invalid ${field}`);
  return value;
}

function sanitizeText(value: unknown, max: number, allowEmpty: boolean, fallback = "Untitled"): string {
  const raw = typeof value === "string" ? value : value === null || value === undefined ? "" : String(value);
  const singleLine = raw
    .replace(/[\r\n\t]+/g, " ")
    .replace(/[\x00-\x1f\x7f]/g, "")
    .trim();
  const chars = [...singleLine];
  const clamped = chars.length > max ? chars.slice(0, max).join("").trimEnd() : singleLine;
  if (!clamped && !allowEmpty) return fallback;
  return clamped;
}

function sanitizeNotes(value: unknown, max: number): string {
  const raw = typeof value === "string" ? value : value === null || value === undefined ? "" : String(value);
  const cleaned = raw
    .replace(/\r\n?/g, "\n")
    .replace(/\t+/g, " ")
    .replace(/[\x00-\x09\x0b-\x1f\x7f]/g, "")
    .trim();
  const chars = [...cleaned];
  return chars.length > max ? chars.slice(0, max).join("").trimEnd() : cleaned;
}

function text(value: unknown, field: string, max: number, allowEmpty = false, lenient = false): string {
  if (lenient) return sanitizeText(value, max, allowEmpty);
  if (typeof value !== "string") fail(`Invalid ${field}`);
  const cleaned = value.trim();
  if (CONTROL_RE.test(cleaned)) fail(`Invalid characters in ${field}`);
  // Count code points, as Python does, so emoji cannot pass one validator and fail the other.
  if ([...cleaned].length > max || (!allowEmpty && !cleaned)) fail(`Invalid ${field} length`);
  return cleaned;
}

function notes(value: unknown, field: string, max: number, lenient = false): string {
  if (lenient) return sanitizeNotes(value, max);
  if (typeof value !== "string") fail(`Invalid ${field}`);
  const cleaned = value.replace(/\r\n?/g, "\n").trim();
  text(cleaned.replace(/\n/g, " "), field, max, true);
  return cleaned;
}

function dateKey(value: unknown, field: string): string {
  if (typeof value !== "string" || !DATE_RE.test(value)) fail(`Invalid ${field}`);
  const parsed = new Date(`${value}T12:00:00Z`);
  if (!Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== value) fail(`Invalid ${field}`);
  return value;
}

function timestamp(value: unknown, field: string): string {
  if (typeof value !== "string" || value.length > 40 || CONTROL_RE.test(value) || !ISO_TZ_RE.test(value) ||
      !Number.isFinite(Date.parse(value))) fail(`Invalid ${field}`);
  return value;
}

function int(value: unknown, field: string, lo: number, hi: number): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < lo || value > hi) fail(`Invalid ${field}`);
  return value;
}

function bool(value: unknown, field: string): boolean {
  if (typeof value !== "boolean") fail(`Invalid ${field}`);
  return value;
}

function choice<T extends string>(value: unknown, field: string, choices: readonly T[]): T {
  if (typeof value !== "string" || !choices.includes(value as T)) fail(`Invalid ${field}`);
  return value as T;
}

function color(value: unknown, field: string): LifeColor {
  if (typeof value !== "string" || !Object.hasOwn(LIFE_COLORS, value)) fail(`Invalid ${field}`);
  return value as LifeColor;
}

const optionalId = (value: unknown, field: string) => value === null || value === undefined ? null : id(value, field);
const optionalDate = (value: unknown, field: string) =>
  value === null || value === undefined ? null : dateKey(value, field);

function ids(value: unknown, label: string, limit: number): string[] {
  const result = list(value, label, limit).map(item => id(item, label));
  if (new Set(result).size !== result.length) fail(`Duplicate ${label}`);
  return result;
}

function completion(raw: Raw, label: string): { done: boolean; completed_date: string | null } {
  const done = bool(raw.done, `${label} done`);
  const completed_date = optionalDate(raw.completed_date, `${label} completed_date`);
  if (done !== (completed_date !== null)) fail(`Invalid ${label} completion`);
  return { done, completed_date };
}

export function validateSettings(value: unknown): LifeSettings {
  const raw = record(value, "settings");
  return {
    default_tree_view: choice(raw.default_tree_view, "default_tree_view", ["elevation", "year_rings"]),
    active_year: int(raw.active_year, "active_year", 2020, 2100),
    show_on_home: bool(raw.show_on_home, "show_on_home")
  };
}

function decodeRoot(value: unknown, lenient: boolean): LifeRoot {
  const raw = record(value, "root");
  return {
    id: id(raw.id, "root id"),
    name: text(raw.name, "root name", 40, false, lenient),
    rule: text(raw.rule ?? "", "root rule", 120, true, lenient),
    cadence: choice(raw.cadence, "root cadence", ["daily", "weekly"]),
    target_per_week: int(raw.target_per_week, "target_per_week", 1, 7),
    feeds_branch_ids: raw.feeds_branch_ids === "all" ? "all" : ids(raw.feeds_branch_ids, "feeds_branch_ids", MAX_BRANCHES),
    color: color(raw.color, "root color")
  };
}

export function validateRoot(value: unknown): LifeRoot {
  return decodeRoot(value, false);
}

function decodeRootLog(value: unknown, lenient: boolean): RootLog {
  const raw = record(value, "root log");
  return {
    id: id(raw.id, "root log id"),
    root_id: id(raw.root_id, "root id"),
    date: dateKey(raw.date, "root log date"),
    note: text(raw.note ?? "", "root log note", 200, true, lenient),
    created_at: timestamp(raw.created_at, "created_at")
  };
}

export function validateRootLog(value: unknown): RootLog {
  return decodeRootLog(value, false);
}

function decodeBranch(value: unknown, lenient: boolean): LifeBranch {
  const raw = record(value, "branch");
  let href: unknown = raw.portal_href ?? null;
  if (lenient && typeof href === "string") {
    const trimmed = href.trim();
    href = trimmed && trimmed.length <= 200 && HREF_RE.test(trimmed) ? trimmed : null;
  } else if (href !== null && (typeof href !== "string" || href.length > 200 || !HREF_RE.test(href))) {
    fail("Portal link must be an Atlas path or https URL");
  }
  return {
    id: id(raw.id, "branch id"),
    name: text(raw.name, "branch name", 40, false, lenient),
    color: color(raw.color, "branch color"),
    portal_href: href as string | null,
    last_touched: optionalDate(raw.last_touched, "last_touched"),
    notes: notes(raw.notes ?? "", "branch notes", 2000, lenient),
    archived: bool(raw.archived ?? false, "archived")
  };
}

export function validateBranch(value: unknown): LifeBranch {
  return decodeBranch(value, false);
}

function decodeTask(value: unknown, lenient: boolean): LifeTask {
  const raw = record(value, "task");
  const { done, completed_date } = completion(raw, "task");
  return {
    id: id(raw.id, "task id"),
    branch_id: id(raw.branch_id, "branch id"),
    title: text(raw.title, "task title", 160, false, lenient),
    done,
    completed_date,
    due_date: optionalDate(raw.due_date, "due_date"),
    is_milestone: bool(raw.is_milestone, "is_milestone"),
    order: int(raw.order, "task order", 0, 1000000),
    created_at: timestamp(raw.created_at, "created_at")
  };
}

export function validateTask(value: unknown): LifeTask {
  return decodeTask(value, false);
}

export function validateTop3(value: unknown): LifePriority[] {
  const items = list(value, "top3", MAX_TOP3).map(item => {
    const raw = record(item, "top3 item");
    return { task_id: id(raw.task_id, "task id") };
  });
  if (new Set(items.map(item => item.task_id)).size !== items.length) fail("Duplicate top3 task_id");
  return items;
}

/**
 * Decodes persisted Top 3 rows against `knownTasks`.
 * Drops legacy unlinked (`task_id: null`) or orphaned references cleanly without failing.
 */
function parseTop3(value: unknown, knownTasks: ReadonlySet<string>, lenient: boolean): LifePriority[] {
  const items: LifePriority[] = [];
  const seen = new Set<string>();
  for (const entry of list(value, "top3", MAX_TOP3)) {
    const raw = record(entry, "top3 item");
    if (raw.task_id === null || raw.task_id === undefined) continue;
    const task_id = id(raw.task_id, "task id");
    if (!knownTasks.has(task_id)) continue;
    if (seen.has(task_id)) {
      if (lenient) continue;
      fail("Duplicate top3 task_id");
    }
    seen.add(task_id);
    items.push({ task_id });
  }
  return items;
}

function decodePerson(value: unknown, lenient: boolean): LifePerson {
  const raw = record(value, "person");
  const { done, completed_date } = completion(raw, "person");
  return {
    id: id(raw.id, "person id"),
    name: text(raw.name, "person name", 80, false, lenient),
    direction: choice(raw.direction, "direction", ["reach_out", "waiting_on"]),
    branch_id: optionalId(raw.branch_id, "branch id"),
    topic: text(raw.topic ?? "", "topic", 200, true, lenient),
    follow_up_date: dateKey(raw.follow_up_date, "follow_up_date"),
    done,
    completed_date
  };
}

export function validatePerson(value: unknown): LifePerson {
  return decodePerson(value, false);
}

function decodeReview(value: unknown, lenient: boolean): LifeReview {
  const raw = record(value, "review");
  const wins = Object.entries(record(raw.wins, "wins"));
  if (wins.length > MAX_BRANCHES) fail("Invalid wins");
  const decodedWins: Record<string, string> = {};
  for (const [key, win] of wins) {
    const branchId = id(key, "branch id");
    if (!lenient) {
      decodedWins[branchId] = text(win, "win", 200);
    } else {
      const cleaned = sanitizeText(win, 200, true);
      if (cleaned) decodedWins[branchId] = cleaned;
    }
  }
  const rawTitles = list(raw.top3_titles, "top3_titles", MAX_TOP3);
  const top3_titles = lenient
    ? rawTitles.map(title => sanitizeText(title, 160, true)).filter(Boolean)
    : rawTitles.map(title => text(title, "priority title", 160));
  return {
    id: id(raw.id, "review id"),
    date: dateKey(raw.date, "review date"),
    week_of: dateKey(raw.week_of, "week_of"),
    wins: decodedWins,
    top3_titles,
    notes: notes(raw.notes ?? "", "review notes", 2000, lenient)
  };
}

export function validateReview(value: unknown): LifeReview {
  return decodeReview(value, false);
}

function sampleIds<T extends { id: string }>(items: T[]): T[] {
  if (items.some(item => !item.id.startsWith(SAMPLE_PREFIX))) fail("Sample records must use sample ids");
  return items;
}

function validateSample(raw: Raw): SampleYear {
  const year = int(raw.year, "year", 2020, 2100);
  const days = Math.round((Date.UTC(year + 1, 0, 1) - Date.UTC(year, 0, 1)) / 86400000);
  const tasks = list(raw.tasks, "sample tasks", MAX_SAMPLE_TASKS).map((row): SampleTask => {
    if (!Array.isArray(row) || row.length !== 4) fail("Invalid sample task");
    const completed = optionalDate(row[2], "sample date");
    if (completed && !completed.startsWith(`${year}-`)) fail("Invalid sample date");
    return [id(row[0], "branch id"), text(row[1], "task title", 160), completed, bool(row[3], "is_milestone")];
  });
  const rootDays = Object.entries(record(raw.root_days, "root_days"));
  if (rootDays.length > MAX_ROOTS) fail("Invalid root_days");
  for (const [rootId, bitmap] of rootDays) {
    id(rootId, "root id");
    if (typeof bitmap !== "string" || bitmap.length !== days || /[^01]/.test(bitmap)) fail("Invalid root_days");
  }
  const top3 = validateTop3(raw.top3);
  if (top3.some(item => !item.task_id.startsWith(SAMPLE_PREFIX))) fail("Sample records must use sample ids");
  return {
    year,
    created_at: timestamp(raw.created_at, "created_at"),
    tasks,
    root_days: Object.fromEntries(rootDays) as Record<string, string>,
    people: sampleIds(list(raw.people, "sample people", 20).map(validatePerson)),
    top3,
    reviews: sampleIds(list(raw.reviews, "sample reviews", 12).map(validateReview))
  };
}

export function validateLifeOp(value: unknown): LifeOp {
  const raw = record(value, "life operation");
  const request_id = id(raw.request_id, "request_id");
  const action = raw.action;
  switch (action) {
    case "update_settings": return { request_id, action, settings: validateSettings(raw.settings) };
    case "upsert_root": return { request_id, action, root: validateRoot(raw.root) };
    case "log_root": return { request_id, action, log: validateRootLog(raw.log) };
    case "unlog_root":
      return { request_id, action, root_id: id(raw.root_id, "root id"), date: dateKey(raw.date, "root log date") };
    case "upsert_branch": return { request_id, action, branch: validateBranch(raw.branch) };
    case "upsert_task": return { request_id, action, task: validateTask(raw.task) };
    case "complete_task":
    case "toggle_top3":
      return { request_id, action, id: id(raw.id, "id"), done: bool(raw.done, "done"), date: dateKey(raw.date, "date") };
    case "upsert_person": return { request_id, action, person: validatePerson(raw.person) };
    case "complete_person": return { request_id, action, id: id(raw.id, "id"), date: dateKey(raw.date, "date") };
    case "delete_root":
    case "delete_branch":
    case "delete_task":
    case "delete_person":
    case "delete_review":
      return { request_id, action, id: id(raw.id, "id") };
    case "reorder_roots": return { request_id, action, ids: ids(raw.ids, "root ids", MAX_ROOTS) };
    case "reorder_branches": return { request_id, action, ids: ids(raw.ids, "branch ids", MAX_BRANCHES) };
    case "reorder_tasks":
      return { request_id, action, branch_id: id(raw.branch_id, "branch id"), ids: ids(raw.ids, "task ids", 400) };
    case "set_top3":
    case "set_daily_top3":
      return { request_id, action, top3: validateTop3(raw.top3) };
    case "complete_review":
      return { request_id, action, review: validateReview(raw.review), top3: validateTop3(raw.top3) };
    case "load_sample": return { request_id, action, ...validateSample(raw) };
    case "clear_slate":
      return { request_id, action, scope: choice(raw.scope, "scope", ["sample", "all"]),
        active_year: int(raw.active_year, "active_year", 2020, 2100) };
    default: return fail("Unknown life action");
  }
}

export function validateLifeBatch(value: unknown): LifeOp[] {
  const ops = record(value, "life payload").ops;
  if (!Array.isArray(ops) || ops.length < 1 || ops.length > MAX_OPS) {
    fail(`Life payload must contain 1 to ${MAX_OPS} operations`);
  }
  return ops.map(validateLifeOp);
}

const compare = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0;

function sortState(state: LifeData): LifeData {
  const position = new Map(state.branches.map((branch, index) => [branch.id, index]));
  const at = (branchId: string) => position.get(branchId) ?? position.size;
  state.tasks.sort((a, b) => at(a.branch_id) - at(b.branch_id) || a.order - b.order || compare(a.id, b.id));
  state.root_logs.sort((a, b) => compare(a.date, b.date) || compare(a.root_id, b.root_id));
  state.people.sort((a, b) => compare(a.follow_up_date, b.follow_up_date) || compare(a.id, b.id));
  state.reviews.sort((a, b) => compare(b.date, a.date) || compare(b.id, a.id));
  return state;
}

export function parseLifeData(value: unknown, options?: { lenientText?: boolean }): LifeData {
  const raw = record(value, "life publication");
  if (raw.version !== 1) fail("Unsupported life publication version");
  const lenient = options?.lenientText ?? false;
  const base = emptyLifeData();
  function rows<T extends { id: string }>(key: keyof LifeData, fallback: T[], validate: (v: unknown) => T, limit: number): T[] {
    const items = list(raw[key] ?? fallback, key, limit).map(validate);
    if (new Set(items.map(item => item.id)).size !== items.length) fail(`Duplicate ${key} id`);
    return items;
  }
  const receipts = (Array.isArray(raw.receipts) ? raw.receipts : [])
    .filter((item): item is string => typeof item === "string" && ID_RE.test(item));
  const failures = (Array.isArray(raw.failures) ? raw.failures : []).flatMap((item: unknown): LifeFailure[] => {
    const failure = item as Partial<LifeFailure> | null;
    return failure && typeof failure.request_id === "string" && ID_RE.test(failure.request_id)
      ? [{ request_id: failure.request_id, error: String(failure.error ?? "").slice(0, 200) }] : [];
  });
  const tasks = rows("tasks", [], item => decodeTask(item, lenient), MAX_TASKS);
  const knownTasks = new Set(tasks.map(task => task.id));
  return sortState({
    version: 1,
    updated_at: typeof raw.updated_at === "string" ? raw.updated_at : base.updated_at,
    settings: validateSettings({ ...base.settings, ...(raw.settings as object | undefined) }),
    roots: rows("roots", base.roots, item => decodeRoot(item, lenient), MAX_ROOTS),
    root_logs: rows("root_logs", [], item => decodeRootLog(item, lenient), MAX_ROOT_LOGS),
    branches: rows("branches", base.branches, item => decodeBranch(item, lenient), MAX_BRANCHES),
    tasks,
    top3: parseTop3(raw.top3 ?? [], knownTasks, lenient),
    daily_top3: parseTop3(raw.daily_top3 ?? [], knownTasks, lenient),
    people: rows("people", [], item => decodePerson(item, lenient), MAX_PEOPLE),
    reviews: rows("reviews", [], item => decodeReview(item, lenient), MAX_REVIEWS),
    receipts: receipts.slice(-MAX_RECEIPTS),
    failures: failures.slice(-MAX_FAILURES)
  });
}

function put<T extends { id: string }>(items: T[], item: T, limit: number, label: string): void {
  const index = items.findIndex(existing => existing.id === item.id);
  if (index >= 0) items[index] = item;
  else if (items.length >= limit) fail(`${label} limit (${limit}) reached`);
  else items.push(item);
}

/** Requested ids first; anything the client did not know about keeps its relative order after them. */
function reordered<T extends { id: string }>(items: T[], order: readonly string[]): T[] {
  const byId = new Map(items.map(item => [item.id, item]));
  const wanted = new Set(order);
  return [...order.flatMap(key => byId.get(key) ?? []), ...items.filter(item => !wanted.has(item.id))];
}

const nextOrder = (state: LifeData, branchId: string) =>
  state.tasks.reduce((max, task) => task.branch_id === branchId ? Math.max(max, task.order) : max, -1) + 1;

function touch(state: LifeData, branchId: string, day: string): void {
  const branch = state.branches.find(item => item.id === branchId);
  if (branch && (branch.last_touched === null || branch.last_touched < day)) branch.last_touched = day;
}

/** Roll last_touched back only when the removed completion is what set it. */
function untouch(state: LifeData, branchId: string, day: string | null): void {
  const branch = state.branches.find(item => item.id === branchId);
  if (!branch || !day || branch.last_touched !== day) return;
  branch.last_touched = state.tasks.reduce<string | null>((latest, task) =>
    task.branch_id === branchId && task.completed_date && (latest === null || task.completed_date > latest)
      ? task.completed_date : latest, null);
}

function setTaskDone(state: LifeData, task: LifeTask, done: boolean, day: string | null): void {
  const previous = task.completed_date;
  task.done = done;
  task.completed_date = done ? day : null;
  if (previous && previous !== task.completed_date) untouch(state, task.branch_id, previous);
  if (done && day) touch(state, task.branch_id, day);
}

function linkedTop3(state: LifeData, items: LifePriority[]): LifePriority[] {
  const tasks = new Set(state.tasks.map(item => item.id));
  const seen = new Set<string>();
  const result: LifePriority[] = [];
  for (const item of items) {
    if (!tasks.has(item.task_id) || seen.has(item.task_id)) continue;
    seen.add(item.task_id);
    result.push({ task_id: item.task_id });
  }
  return result.slice(0, MAX_TOP3);
}

function dropTasks(state: LifeData, removed: Set<string>): void {
  state.tasks = state.tasks.filter(task => !removed.has(task.id));
  state.top3 = state.top3.filter(item => !removed.has(item.task_id));
  state.daily_top3 = state.daily_top3.filter(item => !removed.has(item.task_id));
}

const isReal = (item: { id: string }) => !item.id.startsWith(SAMPLE_PREFIX);

function clearSample(state: LifeData): void {
  const sample = state.tasks.filter(task => !isReal(task));
  dropTasks(state, new Set(sample.map(task => task.id)));
  state.root_logs = state.root_logs.filter(isReal);
  state.top3 = state.top3.filter(item => !item.task_id.startsWith(SAMPLE_PREFIX));
  state.daily_top3 = state.daily_top3.filter(item => !item.task_id.startsWith(SAMPLE_PREFIX));
  state.people = state.people.filter(isReal);
  state.reviews = state.reviews.filter(isReal);
  for (const task of sample) untouch(state, task.branch_id, task.completed_date);
}

function loadSample(state: LifeData, op: SampleYear): void {
  clearSample(state);
  const branches = new Set(state.branches.map(item => item.id));
  const roots = new Set(state.roots.map(item => item.id));
  op.tasks.forEach(([branchId, title, completed, milestone], index) => {
    if (!branches.has(branchId)) return;
    state.tasks.push({
      id: `${SAMPLE_PREFIX}task-${String(index).padStart(4, "0")}`, branch_id: branchId, title,
      done: completed !== null, completed_date: completed, due_date: null, is_milestone: milestone,
      order: nextOrder(state, branchId), created_at: op.created_at
    });
    if (completed) touch(state, branchId, completed);
  });
  const logged = new Set(state.root_logs.map(log => `${log.root_id}|${log.date}`));
  Object.entries(op.root_days).forEach(([rootId, bitmap], number) => {
    if (!roots.has(rootId)) return;
    for (let offset = 0; offset < bitmap.length; offset++) {
      const day = new Date(Date.UTC(op.year, 0, 1 + offset)).toISOString().slice(0, 10);
      if (bitmap[offset] === "1" && !logged.has(`${rootId}|${day}`)) {
        state.root_logs.push({ id: `${SAMPLE_PREFIX}log-${number}-${String(offset).padStart(3, "0")}`,
          root_id: rootId, date: day, note: "", created_at: op.created_at });
      }
    }
  });
  if (state.tasks.length > MAX_TASKS || state.root_logs.length > MAX_ROOT_LOGS) fail("Not enough room for sample data");
  state.people.push(...op.people.map(person => ({
    ...person, branch_id: person.branch_id && branches.has(person.branch_id) ? person.branch_id : null
  })));
  state.reviews.push(...op.reviews);
  if (state.people.length > MAX_PEOPLE || state.reviews.length > MAX_REVIEWS) fail("Not enough room for sample data");
  if (state.top3.length === 0) state.top3 = linkedTop3(state, op.top3);
  state.settings.active_year = op.year;
}

function upsertTask(state: LifeData, task: LifeTask): void {
  if (!state.branches.some(branch => branch.id === task.branch_id)) fail("That branch no longer exists");
  const existing = state.tasks.find(item => item.id === task.id);
  const sameBranch = existing?.branch_id === task.branch_id;
  const { done, completed_date } = task;
  task.order = existing && sameBranch ? existing.order : nextOrder(state, task.branch_id);
  task.done = existing?.done ?? false;
  task.completed_date = existing?.completed_date ?? null;
  put(state.tasks, task, MAX_TASKS, "Task");
  if (existing && !sameBranch) untouch(state, existing.branch_id, existing.completed_date);
  if (done || task.done) setTaskDone(state, task, done, completed_date);
}

function applyOne(state: LifeData, op: LifeOp): void {
  switch (op.action) {
    case "update_settings":
      state.settings = op.settings;
      break;
    case "upsert_root": {
      const known = new Set(state.branches.map(branch => branch.id));
      const feeds = op.root.feeds_branch_ids;
      put(state.roots, { ...op.root, feeds_branch_ids: feeds === "all" ? "all" : feeds.filter(key => known.has(key)) },
        MAX_ROOTS, "Root");
      break;
    }
    case "delete_root":
      state.roots = state.roots.filter(root => root.id !== op.id);
      state.root_logs = state.root_logs.filter(log => log.root_id !== op.id);
      break;
    case "reorder_roots":
      state.roots = reordered(state.roots, op.ids);
      break;
    case "log_root": {
      const { log } = op;
      if (!state.roots.some(root => root.id === log.root_id)) fail("That root no longer exists");
      const kept = state.root_logs.filter(item =>
        item.id !== log.id && !(item.root_id === log.root_id && item.date === log.date));
      if (kept.length >= MAX_ROOT_LOGS) fail(`Watering limit (${MAX_ROOT_LOGS}) reached`);
      state.root_logs = [...kept, log];
      break;
    }
    case "unlog_root":
      state.root_logs = state.root_logs.filter(log => !(log.root_id === op.root_id && log.date === op.date));
      break;
    case "upsert_branch": {
      const active = state.branches.filter(branch => !branch.archived && branch.id !== op.branch.id);
      if (!op.branch.archived && active.length >= MAX_ACTIVE_BRANCHES) {
        fail(`Active branch limit (${MAX_ACTIVE_BRANCHES}) reached`);
      }
      put(state.branches, op.branch, MAX_BRANCHES, "Branch");
      break;
    }
    case "delete_branch":
      state.branches = state.branches.filter(branch => branch.id !== op.id);
      dropTasks(state, new Set(state.tasks.filter(task => task.branch_id === op.id).map(task => task.id)));
      for (const item of state.people) if (item.branch_id === op.id) item.branch_id = null;
      for (const root of state.roots) {
        if (root.feeds_branch_ids !== "all") root.feeds_branch_ids = root.feeds_branch_ids.filter(key => key !== op.id);
      }
      break;
    case "reorder_branches":
      state.branches = reordered(state.branches, op.ids);
      break;
    case "upsert_task":
      upsertTask(state, op.task);
      break;
    case "complete_task": {
      const task = state.tasks.find(item => item.id === op.id);
      if (!task) fail("That task no longer exists");
      setTaskDone(state, task, op.done, op.date);
      break;
    }
    case "delete_task": {
      const task = state.tasks.find(item => item.id === op.id);
      if (task) {
        dropTasks(state, new Set([task.id]));
        untouch(state, task.branch_id, task.completed_date);
      }
      break;
    }
    case "reorder_tasks":
      reordered(state.tasks.filter(task => task.branch_id === op.branch_id).sort((a, b) => a.order - b.order), op.ids)
        .forEach((task, index) => { task.order = index; });
      break;
    case "set_top3":
      state.top3 = linkedTop3(state, op.top3);
      break;
    case "set_daily_top3":
      state.daily_top3 = linkedTop3(state, op.top3);
      break;
    case "toggle_top3": {
      const item = state.top3.find(entry => entry.task_id === op.id)
        ?? state.daily_top3.find(entry => entry.task_id === op.id);
      if (!item) fail("That priority is no longer in the Top 3");
      const task = state.tasks.find(entry => entry.id === item.task_id);
      if (!task) fail("That task no longer exists");
      if (task.done !== op.done) setTaskDone(state, task, op.done, op.date);
      break;
    }
    case "upsert_person": {
      const branchId = op.person.branch_id;
      const known = branchId !== null && state.branches.some(branch => branch.id === branchId);
      put(state.people, { ...op.person, branch_id: known ? branchId : null }, MAX_PEOPLE, "People");
      break;
    }
    case "complete_person": {
      const person = state.people.find(item => item.id === op.id);
      if (!person) fail("That person no longer exists");
      if (!person.done) Object.assign(person, { done: true, completed_date: op.date });
      break;
    }
    case "delete_person":
      state.people = state.people.filter(person => person.id !== op.id);
      break;
    case "complete_review":
      put(state.reviews, op.review, MAX_REVIEWS, "Review");
      state.top3 = linkedTop3(state, op.top3);
      break;
    case "delete_review":
      state.reviews = state.reviews.filter(review => review.id !== op.id);
      break;
    case "load_sample":
      loadSample(state, op);
      break;
    case "clear_slate":
      if (op.scope === "all") {
        Object.assign(state, { root_logs: [], tasks: [], top3: [], daily_top3: [], people: [], reviews: [] });
        for (const branch of state.branches) branch.last_touched = null;
      } else clearSample(state);
      state.settings.active_year = op.active_year;
      break;
  }
  sortState(state);
}

export function applyLifeOps(state: LifeData | null, rawOps: readonly unknown[], now = new Date().toISOString()): LifeData {
  let current = state ? structuredClone(state) : emptyLifeData(now);
  let failures = current.failures;
  const receipts = current.receipts;
  const seen = new Set(receipts);
  for (const rawOp of rawOps) {
    const op = structuredClone(validateLifeOp(rawOp));
    if (seen.has(op.request_id)) continue;
    failures = failures.filter(item => item.request_id !== op.request_id);
    // Apply to a copy so a rejected operation can never leave a partial mutation behind.
    const candidate = structuredClone(current);
    try {
      applyOne(candidate, op);
      current = candidate;
      receipts.push(op.request_id);
      seen.add(op.request_id);
    } catch (error) {
      failures.push({ request_id: op.request_id, error: (error instanceof Error ? error.message : "Rejected").slice(0, 200) });
    }
  }
  return { ...current, updated_at: now, receipts: receipts.slice(-MAX_RECEIPTS), failures: failures.slice(-MAX_FAILURES) };
}
