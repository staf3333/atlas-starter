import {
  LEARNING_KINDS,
  LEARNING_PRIORITIES,
  LEARNING_STATUSES,
  MAX_OPS,
  MAX_REASON_LENGTH,
  MAX_TITLE_LENGTH,
  MAX_TOPIC_LENGTH,
  MAX_URL_LENGTH,
  type LearningItem,
  type LearningKind,
  type LearningOp,
  type LearningPriority,
  type LearningStatus
} from "./types";

const CONTROL_CHARS_RE = /[\u0000-\u001f\u007f]/;
const CONTROL_CHARS_GLOBAL_RE = /[\u0000-\u001f\u007f]+/g;
const ID_RE = /^[A-Za-z0-9._:-]{4,80}$/;
const HOST_LABEL_RE = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i;

const PRIORITY_ORDER: Record<LearningPriority, number> = {
  now: 0,
  next: 1,
  variation: 2
};

function isObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

export function isLearningKind(value: unknown): value is LearningKind {
  return typeof value === "string" && (LEARNING_KINDS as readonly string[]).includes(value);
}

export function isLearningPriority(value: unknown): value is LearningPriority {
  return typeof value === "string" && (LEARNING_PRIORITIES as readonly string[]).includes(value);
}

export function isLearningStatus(value: unknown): value is LearningStatus {
  return typeof value === "string" && (LEARNING_STATUSES as readonly string[]).includes(value);
}

export function isValidHostname(hostname: string): boolean {
  if (!hostname || hostname.length > 253) return false;
  if (!hostname.includes(".")) return false;
  if (hostname.startsWith(".") || hostname.endsWith(".") || hostname.includes("..")) return false;
  const labels = hostname.split(".");
  if (labels.length < 2) return false;
  for (const label of labels) {
    if (!HOST_LABEL_RE.test(label)) return false;
  }
  const tld = labels[labels.length - 1] ?? "";
  return tld.length >= 2 && /[a-z]/i.test(tld);
}

/**
 * Strictly validates an external learning URL:
 * - Must be `https://` only (rejects `http:`, `javascript:`, `data:`, etc.)
 * - Must not contain control characters or embedded credentials
 * - Must have a valid dotted hostname and length <= MAX_URL_LENGTH
 */
export function validateLearningUrl(raw: unknown): string {
  if (typeof raw !== "string") {
    throw new Error("URL must be a string.");
  }
  if (CONTROL_CHARS_RE.test(raw)) {
    throw new Error("URL must not contain control characters.");
  }
  const trimmed = raw.trim();
  if (!trimmed) {
    throw new Error("URL is required.");
  }
  if (trimmed.length > MAX_URL_LENGTH) {
    throw new Error(`URL must be ${MAX_URL_LENGTH} characters or fewer.`);
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error("URL must be a valid https:// link.");
  }
  if (parsed.protocol !== "https:") {
    throw new Error("Only https:// URLs are allowed.");
  }
  if (parsed.username || parsed.password) {
    throw new Error("URL must not contain credentials.");
  }
  if (!isValidHostname(parsed.hostname)) {
    throw new Error("URL must have a valid hostname.");
  }
  const normalized = parsed.toString();
  if (normalized.length > MAX_URL_LENGTH) {
    throw new Error(`URL must be ${MAX_URL_LENGTH} characters or fewer.`);
  }
  return normalized;
}

/** Safe URL validator returning null instead of throwing (used for read-time sanitization). */
export function sanitizeLearningUrl(raw: unknown): string | null {
  try {
    return validateLearningUrl(raw);
  } catch {
    return null;
  }
}

/** Detects whether an https:// URL points to YouTube vs a general web article. */
export function detectLearningKind(rawUrl: string): LearningKind {
  try {
    const host = new URL(rawUrl.trim()).hostname.toLowerCase();
    if (
      host === "youtu.be" ||
      host === "youtube.com" ||
      host.endsWith(".youtube.com") ||
      host === "youtube-nocookie.com" ||
      host.endsWith(".youtube-nocookie.com")
    ) {
      return "youtube";
    }
  } catch {
    // Ignore parse errors while the user is typing.
  }
  return "article";
}

function validateId(raw: unknown, field: string): string {
  if (typeof raw !== "string") {
    throw new Error(`${field} must be a string.`);
  }
  const trimmed = raw.trim();
  if (!ID_RE.test(trimmed)) {
    throw new Error(`${field} must be 4-80 safe characters.`);
  }
  return trimmed;
}

function validateBoundedText(raw: unknown, field: string, maxLength: number, required: boolean): string {
  if (raw === undefined || raw === null) {
    if (required) throw new Error(`${field} is required.`);
    return "";
  }
  if (typeof raw !== "string") {
    throw new Error(`${field} must be a string.`);
  }
  if (CONTROL_CHARS_RE.test(raw)) {
    throw new Error(`${field} contains invalid control characters.`);
  }
  const trimmed = raw.trim();
  if (required && !trimmed) {
    throw new Error(`${field} is required.`);
  }
  if (trimmed.length > maxLength) {
    throw new Error(`${field} must be ${maxLength} characters or fewer.`);
  }
  return trimmed;
}

export function sanitizeIsoTimestamp(raw: unknown): string | null {
  if (raw === null || raw === undefined) return null;
  if (raw instanceof Date) {
    return Number.isFinite(raw.getTime()) ? raw.toISOString() : null;
  }
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const ms = Date.parse(trimmed);
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
}

function validateOptionalTimestamp(raw: unknown, fallback: string): string {
  if (raw === undefined || raw === null || raw === "") return fallback;
  const iso = sanitizeIsoTimestamp(raw);
  if (!iso) {
    throw new Error("Timestamp must be a valid ISO-8601 date.");
  }
  return iso;
}

function cleanTextForRead(raw: unknown, maxLength: number): string {
  if (typeof raw !== "string") return "";
  return raw.replace(CONTROL_CHARS_GLOBAL_RE, " ").trim().slice(0, maxLength);
}

/**
 * Resiliently sanitizes a Postgres or local JSON row into a `LearningItem`.
 * Unexpected or unsafe rows (missing/invalid URL or title) are skipped instead of 500-ing `/learn` or Home.
 */
export function sanitizeLearningItemRow(row: unknown): LearningItem | null {
  if (!isObject(row)) return null;
  const rawId = typeof row.id === "string" ? row.id.trim() : "";
  if (!rawId || rawId.length > 80 || CONTROL_CHARS_RE.test(rawId)) return null;
  const title = cleanTextForRead(row.title, MAX_TITLE_LENGTH);
  if (!title) return null;
  const url = sanitizeLearningUrl(row.url);
  if (!url) return null;
  const kind: LearningKind = isLearningKind(row.kind) ? row.kind : detectLearningKind(url);
  const priority: LearningPriority = isLearningPriority(row.priority) ? row.priority : "next";
  const topic = cleanTextForRead(row.topic, MAX_TOPIC_LENGTH) || "General";
  const reason = cleanTextForRead(row.reason, MAX_REASON_LENGTH);
  const status: LearningStatus = isLearningStatus(row.status) ? row.status : "queued";
  const createdAt = sanitizeIsoTimestamp(row.created_at) ?? new Date(0).toISOString();
  const completedAt = status === "done" ? (sanitizeIsoTimestamp(row.completed_at) ?? createdAt) : null;
  return {
    id: rawId,
    title,
    url,
    kind,
    priority,
    topic,
    reason,
    status,
    created_at: createdAt,
    completed_at: completedAt
  };
}

export function validateLearningOp(raw: unknown, fallbackNowIso: string = new Date().toISOString()): LearningOp {
  if (!isObject(raw)) {
    throw new Error("Learning operation must be an object.");
  }
  const action = raw.action;
  const requestId = validateId(raw.request_id, "request_id");

  if (action === "add_item") {
    const id = raw.id !== undefined ? validateId(raw.id, "id") : `learn-${requestId}`;
    const title = validateBoundedText(raw.title, "Title", MAX_TITLE_LENGTH, true);
    const url = validateLearningUrl(raw.url);
    const kind = raw.kind === undefined ? detectLearningKind(url) : raw.kind;
    if (!isLearningKind(kind)) {
      throw new Error("kind must be 'youtube' or 'article'.");
    }
    if (!isLearningPriority(raw.priority)) {
      throw new Error("priority must be 'now', 'next', or 'variation'.");
    }
    const topic = validateBoundedText(raw.topic, "Topic", MAX_TOPIC_LENGTH, true);
    const reason = validateBoundedText(raw.reason, "Reason", MAX_REASON_LENGTH, false);
    const at = validateOptionalTimestamp(raw.at, fallbackNowIso);
    return {
      action: "add_item",
      request_id: requestId,
      id,
      title,
      url,
      kind,
      priority: raw.priority,
      topic,
      reason,
      at
    };
  }

  if (action === "update_item") {
    const id = validateId(raw.id, "id");
    const op: LearningOp = { action: "update_item", request_id: requestId, id };
    let changed = false;
    if (raw.title !== undefined) {
      op.title = validateBoundedText(raw.title, "Title", MAX_TITLE_LENGTH, true);
      changed = true;
    }
    if (raw.url !== undefined) {
      op.url = validateLearningUrl(raw.url);
      changed = true;
    }
    if (raw.kind !== undefined) {
      if (!isLearningKind(raw.kind)) {
        throw new Error("kind must be 'youtube' or 'article'.");
      }
      op.kind = raw.kind;
      changed = true;
    }
    if (raw.priority !== undefined) {
      if (!isLearningPriority(raw.priority)) {
        throw new Error("priority must be 'now', 'next', or 'variation'.");
      }
      op.priority = raw.priority;
      changed = true;
    }
    if (raw.topic !== undefined) {
      op.topic = validateBoundedText(raw.topic, "Topic", MAX_TOPIC_LENGTH, true);
      changed = true;
    }
    if (raw.reason !== undefined) {
      op.reason = validateBoundedText(raw.reason, "Reason", MAX_REASON_LENGTH, false);
      changed = true;
    }
    if (!changed) {
      throw new Error("update_item requires at least one field to change.");
    }
    return op;
  }

  if (action === "set_status") {
    const id = validateId(raw.id, "id");
    if (!isLearningStatus(raw.status)) {
      throw new Error("status must be 'queued' or 'done'.");
    }
    const at = validateOptionalTimestamp(raw.at, fallbackNowIso);
    return { action: "set_status", request_id: requestId, id, status: raw.status, at };
  }

  if (action === "set_priority") {
    const id = validateId(raw.id, "id");
    if (!isLearningPriority(raw.priority)) {
      throw new Error("priority must be 'now', 'next', or 'variation'.");
    }
    return { action: "set_priority", request_id: requestId, id, priority: raw.priority };
  }

  if (action === "delete_item") {
    const id = validateId(raw.id, "id");
    return { action: "delete_item", request_id: requestId, id };
  }

  throw new Error("Unsupported learning action.");
}

export function validateLearningBatch(raw: unknown): LearningOp[] {
  const nowIso = new Date().toISOString();
  if (isObject(raw) && Array.isArray(raw.ops)) {
    if (raw.ops.length === 0 || raw.ops.length > MAX_OPS) {
      throw new Error(`Learning save requires 1 to ${MAX_OPS} operations.`);
    }
    return raw.ops.map(op => validateLearningOp(op, nowIso));
  }
  if (isObject(raw) && typeof raw.action === "string") {
    return [validateLearningOp(raw, nowIso)];
  }
  throw new Error("Learning save payload must include an ops array or operation object.");
}

/** Sorts queued items by priority (now -> next -> variation) then newest first; done items by completed_at desc. */
export function sortLearningItems(items: readonly LearningItem[]): LearningItem[] {
  return [...items].sort((a, b) => {
    if (a.status !== b.status) return a.status === "queued" ? -1 : 1;
    if (a.status === "queued") {
      const pDiff = PRIORITY_ORDER[a.priority] - PRIORITY_ORDER[b.priority];
      if (pDiff !== 0) return pDiff;
      const cDiff = Date.parse(b.created_at) - Date.parse(a.created_at);
      if (cDiff !== 0) return cDiff;
      return a.id.localeCompare(b.id);
    }
    const doneA = Date.parse(a.completed_at ?? a.created_at);
    const doneB = Date.parse(b.completed_at ?? b.created_at);
    if (doneB !== doneA) return doneB - doneA;
    const cDiff = Date.parse(b.created_at) - Date.parse(a.created_at);
    if (cDiff !== 0) return cDiff;
    return a.id.localeCompare(b.id);
  });
}

/** Pure reducer applying validated learning ops to an in-memory item list. */
export function applyLearningOps(
  current: readonly LearningItem[],
  ops: readonly LearningOp[]
): LearningItem[] {
  const map = new Map<string, LearningItem>();
  for (const item of current) {
    map.set(item.id, { ...item });
  }

  for (const op of ops) {
    if (op.action === "add_item") {
      const existing = map.get(op.id);
      map.set(op.id, {
        id: op.id,
        title: op.title,
        url: op.url,
        kind: op.kind,
        priority: op.priority,
        topic: op.topic,
        reason: op.reason,
        status: existing?.status ?? "queued",
        created_at: existing?.created_at ?? op.at,
        completed_at: existing?.completed_at ?? null
      });
    } else if (op.action === "update_item") {
      const existing = map.get(op.id);
      if (!existing) continue;
      map.set(op.id, {
        ...existing,
        title: op.title ?? existing.title,
        url: op.url ?? existing.url,
        kind: op.kind ?? existing.kind,
        priority: op.priority ?? existing.priority,
        topic: op.topic ?? existing.topic,
        reason: op.reason ?? existing.reason
      });
    } else if (op.action === "set_status") {
      const existing = map.get(op.id);
      if (!existing) continue;
      map.set(op.id, {
        ...existing,
        status: op.status,
        completed_at: op.status === "done" ? op.at : null
      });
    } else if (op.action === "set_priority") {
      const existing = map.get(op.id);
      if (!existing) continue;
      map.set(op.id, {
        ...existing,
        priority: op.priority
      });
    } else if (op.action === "delete_item") {
      map.delete(op.id);
    }
  }

  return sortLearningItems([...map.values()]);
}
