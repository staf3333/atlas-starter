export const LEARNING_KINDS = ["youtube", "article"] as const;
export type LearningKind = (typeof LEARNING_KINDS)[number];

export const LEARNING_PRIORITIES = ["now", "next", "variation"] as const;
export type LearningPriority = (typeof LEARNING_PRIORITIES)[number];

export const LEARNING_STATUSES = ["queued", "done"] as const;
export type LearningStatus = (typeof LEARNING_STATUSES)[number];

export type LearningItem = {
  id: string;
  title: string;
  url: string;
  kind: LearningKind;
  priority: LearningPriority;
  topic: string;
  reason: string;
  status: LearningStatus;
  created_at: string;
  completed_at: string | null;
};

export type AddLearningItemOp = {
  action: "add_item";
  request_id: string;
  id: string;
  title: string;
  url: string;
  kind: LearningKind;
  priority: LearningPriority;
  topic: string;
  reason: string;
  at: string;
};

export type UpdateLearningItemOp = {
  action: "update_item";
  request_id: string;
  id: string;
  title?: string;
  url?: string;
  kind?: LearningKind;
  priority?: LearningPriority;
  topic?: string;
  reason?: string;
};

export type SetLearningStatusOp = {
  action: "set_status";
  request_id: string;
  id: string;
  status: LearningStatus;
  at: string;
};

export type SetLearningPriorityOp = {
  action: "set_priority";
  request_id: string;
  id: string;
  priority: LearningPriority;
};

export type DeleteLearningItemOp = {
  action: "delete_item";
  request_id: string;
  id: string;
};

export type LearningOp =
  | AddLearningItemOp
  | UpdateLearningItemOp
  | SetLearningStatusOp
  | SetLearningPriorityOp
  | DeleteLearningItemOp;

export type LearningStateResponse = {
  items: LearningItem[];
  version: string | null;
  persisted: boolean;
};

export const MAX_TITLE_LENGTH = 200;
export const MAX_URL_LENGTH = 1000;
export const MAX_TOPIC_LENGTH = 40;
export const MAX_REASON_LENGTH = 400;
export const MAX_PAYLOAD_BYTES = 64 * 1024;
export const MAX_OPS = 50;
export const MAX_LOCAL_RECEIPTS = 500;
export const MAX_ITEMS = 500;

export const TOPIC_PRESETS = ["SD", "AI", "Backend", "Frontend", "Coding", "Infra"] as const;
