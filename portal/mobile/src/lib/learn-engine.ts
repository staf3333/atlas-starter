/** Pure Learn helpers: build validated ops and decide which links the app may open. */
import { detectLearningKind, sanitizeLearningUrl, validateLearningOp } from "atlas-learn/validation";
import type { LearningItem, LearningOp, LearningPriority } from "atlas-learn/types";

export type NewItem = { url: string; title: string; topic: string; reason: string; priority: LearningPriority };

/** A validated `add_item` op, or the message the user should see. Matches what the server will accept. */
export function buildAdd(input: NewItem, requestId: string, itemId: string, nowIso: string): { op: LearningOp } | { error: string } {
  try {
    const url = input.url.trim();
    return { op: validateLearningOp({ action: "add_item", request_id: requestId, id: itemId, title: input.title, url, kind: detectLearningKind(url),
      priority: input.priority, topic: input.topic, reason: input.reason, at: nowIso }, nowIso) };
  } catch (error) {
    return { error: error instanceof Error ? error.message : "Invalid item." };
  }
}

export const buildStatus = (item: LearningItem, status: "queued" | "done", requestId: string, nowIso: string): LearningOp =>
  validateLearningOp({ action: "set_status", request_id: requestId, id: item.id, status, at: nowIso }, nowIso);

export const buildPriority = (item: LearningItem, priority: LearningPriority, requestId: string): LearningOp =>
  validateLearningOp({ action: "set_priority", request_id: requestId, id: item.id, priority });

export const buildDelete = (item: LearningItem, requestId: string): LearningOp =>
  validateLearningOp({ action: "delete_item", request_id: requestId, id: item.id });

/** The next tier when cycling an item's priority (now, then next, then variation, then back to now). */
export const nextPriority = (priority: LearningPriority): LearningPriority =>
  priority === "now" ? "next" : priority === "next" ? "variation" : "now";

/** Only https links the server itself would accept are ever handed to the OS to open. */
export const openableUrl = (url: string): string | null => sanitizeLearningUrl(url);
