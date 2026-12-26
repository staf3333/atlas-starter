import {
  DEFAULT_FOCUS_SETTINGS,
  DEFAULT_WORK_CATEGORIES,
  FOCUS_CHIME_SOUNDS,
  MAX_FAILURES,
  MAX_OPS,
  MAX_RECEIPTS,
  MAX_SESSIONS,
  emptyFocusData,
  type FocusChimeSound,
  type FocusData,
  type FocusFailure,
  type FocusOp,
  type FocusPreset,
  type FocusSession,
  type FocusSettings,
  type FocusSource
} from "./types";

const ID_RE = /^[A-Za-z0-9._-]{4,80}$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const ISO_TZ_RE = /(Z|[+-]\d{2}:\d{2})$/;
const CONTROL_RE = /[\x00-\x1f\x7f]/;

function fail(message: string): never {
  throw new Error(message);
}

function asRecord(value: unknown, label: string): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) fail(`Invalid ${label}`);
  return value as Record<string, unknown>;
}

function validateId(value: unknown, field: string): string {
  if (typeof value !== "string" || !ID_RE.test(value)) fail(`Invalid ${field}`);
  return value;
}

function sanitizeFocusText(value: unknown, maxLen: number, allowEmpty: boolean, fallback = "Untitled"): string {
  const raw = typeof value === "string" ? value : value === null || value === undefined ? "" : String(value);
  const singleLine = raw
    .replace(/[\r\n\t]+/g, " ")
    .replace(/[\x00-\x1f\x7f]/g, "")
    .trim();
  let clamped = singleLine;
  if (singleLine.length > maxLen) {
    clamped = "";
    for (const ch of singleLine) {
      if (clamped.length + ch.length > maxLen) break;
      clamped += ch;
    }
    clamped = clamped.trimEnd();
  }
  if (!clamped && !allowEmpty) return fallback;
  return clamped;
}

function validateText(value: unknown, field: string, maxLen: number, allowEmpty = false, lenient = false): string {
  if (lenient) return sanitizeFocusText(value, maxLen, allowEmpty);
  if (typeof value !== "string") fail(`Invalid ${field}`);
  const cleaned = value.trim();
  if (CONTROL_RE.test(cleaned)) fail(`Invalid characters in ${field}`);
  if (cleaned.length > maxLen || (!allowEmpty && cleaned.length === 0)) fail(`Invalid ${field} length`);
  return cleaned;
}

export function validateDateKey(value: unknown, field: string): string {
  if (typeof value !== "string" || !DATE_RE.test(value)) fail(`Invalid ${field}`);
  const parsed = new Date(`${value}T12:00:00Z`);
  if (!Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== value) {
    fail(`Invalid ${field}`);
  }
  return value;
}

function validateTimestamp(value: unknown, field: string): { raw: string; ms: number } {
  if (typeof value !== "string" || value.length > 40 || CONTROL_RE.test(value) || !ISO_TZ_RE.test(value)) {
    fail(`Invalid ${field}`);
  }
  const ms = Date.parse(value);
  if (!Number.isFinite(ms)) fail(`Invalid ${field}`);
  return { raw: value, ms };
}

function validateInt(value: unknown, field: string, lo: number, hi: number): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < lo || value > hi) {
    fail(`Invalid ${field}`);
  }
  return value;
}

function validateNumber(value: unknown, field: string, lo: number, hi: number): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value < lo || value > hi) {
    fail(`Invalid ${field}`);
  }
  return Math.round(value * 100) / 100;
}

function validateBool(value: unknown, field: string): boolean {
  if (typeof value !== "boolean") fail(`Invalid ${field}`);
  return value;
}

function decodeFocusSettings(value: unknown, lenient: boolean): FocusSettings {
  const raw = asRecord(value, "settings");
  const activePreset = raw.active_preset;
  if (activePreset !== "25/5" && activePreset !== "50/10" && activePreset !== "custom") {
    fail("Invalid active_preset");
  }
  const startDate = validateDateKey(raw.sprint_start_date, "sprint_start_date");
  const endDate = validateDateKey(raw.sprint_end_date, "sprint_end_date");
  if (startDate > endDate) fail("Sprint start date cannot be after end date");

  if (!Array.isArray(raw.categories) || raw.categories.length < 1 || raw.categories.length > 20) {
    fail("Categories must have between 1 and 20 items");
  }
  const seen = new Set<string>();
  let categories: string[];
  if (lenient) {
    categories = [];
    for (const item of raw.categories) {
      const cat = sanitizeFocusText(item, 40, true);
      const key = cat.toLowerCase();
      if (cat && !seen.has(key)) {
        seen.add(key);
        categories.push(cat);
      }
    }
    if (categories.length === 0) categories = [...DEFAULT_FOCUS_SETTINGS.categories];
  } else {
    categories = raw.categories.map(item => {
      const cat = validateText(item, "category", 40);
      const key = cat.toLowerCase();
      if (seen.has(key)) fail("Duplicate category");
      seen.add(key);
      return cat;
    });
  }

  let workCategories: string[];
  if ("work_categories" in raw && raw.work_categories !== undefined) {
    if (!Array.isArray(raw.work_categories) || raw.work_categories.length > 20) {
      fail("Work categories must have between 0 and 20 items");
    }
    const seenWork = new Set<string>();
    if (lenient) {
      workCategories = [];
      for (const item of raw.work_categories) {
        const cat = sanitizeFocusText(item, 40, true);
        const key = cat.toLowerCase();
        if (cat && !seenWork.has(key)) {
          seenWork.add(key);
          workCategories.push(cat);
        }
      }
    } else {
      workCategories = raw.work_categories.map(item => {
        const cat = validateText(item, "work_category", 40);
        const key = cat.toLowerCase();
        if (seenWork.has(key)) fail("Duplicate work category");
        seenWork.add(key);
        return cat;
      });
    }
  } else {
    workCategories = [...DEFAULT_WORK_CATEGORIES];
  }

  const workDailyGoalMinutes =
    "work_daily_goal_minutes" in raw && raw.work_daily_goal_minutes !== undefined
      ? validateInt(raw.work_daily_goal_minutes, "work_daily_goal_minutes", 15, 960)
      : DEFAULT_FOCUS_SETTINGS.work_daily_goal_minutes;

  let chimeSound: FocusChimeSound;
  if ("chime_sound" in raw && raw.chime_sound !== undefined) {
    if (typeof raw.chime_sound !== "string" || !(FOCUS_CHIME_SOUNDS as readonly string[]).includes(raw.chime_sound)) {
      fail("Invalid chime_sound");
    }
    chimeSound = raw.chime_sound as FocusChimeSound;
  } else {
    chimeSound = DEFAULT_FOCUS_SETTINGS.chime_sound;
  }

  return {
    focus_minutes: validateInt(raw.focus_minutes, "focus_minutes", 1, 180),
    short_break_minutes: validateInt(raw.short_break_minutes, "short_break_minutes", 1, 60),
    long_break_minutes: validateInt(raw.long_break_minutes, "long_break_minutes", 1, 90),
    rounds_per_cycle: validateInt(raw.rounds_per_cycle, "rounds_per_cycle", 1, 12),
    active_preset: activePreset as FocusPreset,
    daily_goal_minutes: validateInt(raw.daily_goal_minutes, "daily_goal_minutes", 15, 960),
    work_daily_goal_minutes: workDailyGoalMinutes,
    sprint_target_hours: validateNumber(raw.sprint_target_hours, "sprint_target_hours", 1, 2000),
    sprint_start_date: startDate,
    sprint_end_date: endDate,
    sprint_label: validateText(raw.sprint_label ?? "", "sprint_label", 60, true, lenient),
    categories,
    work_categories: workCategories,
    ev_enabled: validateBool(raw.ev_enabled, "ev_enabled"),
    ev_rate_per_hour: validateNumber(raw.ev_rate_per_hour, "ev_rate_per_hour", 0, 100000),
    sound_enabled: validateBool(raw.sound_enabled, "sound_enabled"),
    chime_sound: chimeSound,
    tick_enabled: validateBool(raw.tick_enabled, "tick_enabled"),
    notifications_enabled: validateBool(raw.notifications_enabled, "notifications_enabled"),
    auto_start_next: validateBool(raw.auto_start_next ?? false, "auto_start_next")
  };
}

export function validateFocusSettings(value: unknown): FocusSettings {
  return decodeFocusSettings(value, false);
}

function decodeFocusSession(value: unknown, lenient: boolean): FocusSession {
  const raw = asRecord(value, "session");
  const started = validateTimestamp(raw.started_at, "started_at");
  const ended = validateTimestamp(raw.ended_at, "ended_at");
  if (ended.ms < started.ms) fail("Session ended_at cannot precede started_at");
  const source = raw.source;
  if (source !== "timer" && source !== "manual") fail("Invalid session source");
  return {
    id: validateId(raw.id, "session id"),
    date: validateDateKey(raw.date, "session date"),
    started_at: started.raw,
    ended_at: ended.raw,
    duration_minutes: validateInt(raw.duration_minutes, "duration_minutes", 1, 480),
    category: validateText(raw.category, "category", 40, false, lenient),
    preset: validateText(raw.preset, "preset", 20, false, lenient),
    note: validateText(raw.note ?? "", "note", 200, true, lenient),
    source: source as FocusSource
  };
}

export function validateFocusSession(value: unknown): FocusSession {
  return decodeFocusSession(value, false);
}

export function validateFocusOp(value: unknown): FocusOp {
  const raw = asRecord(value, "focus operation");
  const request_id = validateId(raw.request_id, "request_id");
  const action = raw.action;
  if (action === "upsert_session") {
    return { request_id, action, session: validateFocusSession(raw.session) };
  }
  if (action === "delete_session") {
    return { request_id, action, id: validateId(raw.id, "session id") };
  }
  if (action === "update_settings") {
    return { request_id, action, settings: validateFocusSettings(raw.settings) };
  }
  fail("Unknown focus action");
}

export function validateFocusBatch(value: unknown): FocusOp[] {
  const raw = asRecord(value, "focus payload");
  if (!Array.isArray(raw.ops) || raw.ops.length < 1 || raw.ops.length > MAX_OPS) {
    fail(`Focus payload must contain 1 to ${MAX_OPS} operations`);
  }
  return raw.ops.map(validateFocusOp);
}

function compareSessionsDesc(a: FocusSession, b: FocusSession): number {
  if (a.date !== b.date) return a.date < b.date ? 1 : -1;
  if (a.started_at !== b.started_at) return a.started_at < b.started_at ? 1 : -1;
  return a.id < b.id ? 1 : a.id > b.id ? -1 : 0;
}

export function parseFocusData(value: unknown, options?: { lenientText?: boolean }): FocusData {
  const raw = asRecord(value, "focus publication");
  if (raw.version !== 1) fail("Unsupported focus publication version");
  const lenient = options?.lenientText ?? false;
  const updatedAt = typeof raw.updated_at === "string" ? raw.updated_at : new Date().toISOString();
  const mergedSettings = {
    ...DEFAULT_FOCUS_SETTINGS,
    ...(raw.settings && typeof raw.settings === "object" && !Array.isArray(raw.settings)
      ? (raw.settings as Record<string, unknown>)
      : {})
  };
  const settings = decodeFocusSettings(mergedSettings, lenient);
  if (!Array.isArray(raw.sessions)) fail("Invalid sessions");
  const sessions = raw.sessions.map(item => decodeFocusSession(item, lenient)).sort(compareSessionsDesc).slice(0, MAX_SESSIONS);
  const receipts = Array.isArray(raw.receipts)
    ? raw.receipts.filter((r): r is string => typeof r === "string" && ID_RE.test(r)).slice(-MAX_RECEIPTS)
    : [];
  const failures: FocusFailure[] = Array.isArray(raw.failures)
    ? raw.failures
      .filter((f): f is Record<string, unknown> => Boolean(f) && typeof f === "object" && !Array.isArray(f))
      .filter(f => typeof f.request_id === "string" && ID_RE.test(f.request_id))
      .map(f => ({ request_id: f.request_id as string, error: String(f.error ?? "").slice(0, 200) }))
      .slice(-MAX_FAILURES)
    : [];
  return { version: 1, updated_at: updatedAt, settings, sessions, receipts, failures };
}

export function applyFocusOps(state: FocusData | null, ops: FocusOp[], timestamp = new Date().toISOString()): FocusData {
  const base = state ? parseFocusData(state) : emptyFocusData(timestamp);
  const byId = new Map<string, FocusSession>(base.sessions.map(s => [s.id, s]));
  let settings = base.settings;
  const receipts = [...base.receipts];
  const receiptSet = new Set(receipts);
  let failures = [...base.failures];

  for (const rawOp of ops) {
    const op = validateFocusOp(rawOp);
    if (receiptSet.has(op.request_id)) continue;
    if (op.action === "upsert_session") {
      if (!byId.has(op.session.id) && byId.size >= MAX_SESSIONS) {
        failures = [...failures.filter(f => f.request_id !== op.request_id), {
          request_id: op.request_id, error: `Session limit (${MAX_SESSIONS}) reached`
        }].slice(-MAX_FAILURES);
        continue;
      }
      byId.set(op.session.id, op.session);
    } else if (op.action === "delete_session") {
      byId.delete(op.id);
    } else if (op.action === "update_settings") {
      settings = op.settings;
    }
    receipts.push(op.request_id);
    receiptSet.add(op.request_id);
    failures = failures.filter(f => f.request_id !== op.request_id);
  }

  return {
    version: 1,
    updated_at: timestamp,
    settings,
    sessions: [...byId.values()].sort(compareSessionsDesc),
    receipts: receipts.slice(-MAX_RECEIPTS),
    failures: failures.slice(-MAX_FAILURES)
  };
}
