export type FocusPreset = "25/5" | "50/10" | "custom";
export type FocusMode = "focus" | "short_break" | "long_break";
export type FocusSource = "timer" | "manual";
export type FocusRange = "7d" | "30d" | "sprint" | "all";
export type FocusTrack = "prep" | "work";
export type FocusTrackFilter = "all" | FocusTrack;

export const FOCUS_CHIME_SOUNDS = [
  "classic",
  "bell",
  "gong",
  "alarm",
  "marimba",
  "arcade"
] as const;

export type FocusChimeSound = (typeof FOCUS_CHIME_SOUNDS)[number];

export const DEFAULT_CATEGORIES = [
  "Study",
  "Building",
  "System Design",
  "Reading",
  "Work"
] as const;

export const DEFAULT_WORK_CATEGORIES = ["Work"] as const;

export const MAX_SESSIONS = 5000;
export const MAX_OPS = 25;
export const MAX_PAYLOAD_BYTES = 32000;
export const MAX_WORKER_ARG_CHARS = 45000;
export const MAX_RECEIPTS = 100;
export const MAX_FAILURES = 50;

export type FocusSettings = {
  focus_minutes: number;
  short_break_minutes: number;
  long_break_minutes: number;
  rounds_per_cycle: number;
  active_preset: FocusPreset;
  daily_goal_minutes: number;
  work_daily_goal_minutes: number;
  sprint_target_hours: number;
  sprint_start_date: string;
  sprint_end_date: string;
  sprint_label: string;
  categories: string[];
  work_categories: string[];
  ev_enabled: boolean;
  ev_rate_per_hour: number;
  sound_enabled: boolean;
  chime_sound: FocusChimeSound;
  tick_enabled: boolean;
  notifications_enabled: boolean;
  auto_start_next: boolean;
};

export type FocusSession = {
  id: string;
  date: string;
  started_at: string;
  ended_at: string;
  duration_minutes: number;
  category: string;
  preset: string;
  note: string;
  source: FocusSource;
};

export type FocusFailure = {
  request_id: string;
  error: string;
};

export type FocusData = {
  version: 1;
  updated_at: string;
  settings: FocusSettings;
  sessions: FocusSession[];
  receipts: string[];
  failures: FocusFailure[];
};

export type FocusOp =
  | { request_id: string; action: "upsert_session"; session: FocusSession }
  | { request_id: string; action: "delete_session"; id: string }
  | { request_id: string; action: "update_settings"; settings: FocusSettings };

export type FocusStateResponse = {
  data: FocusData;
  version: string | null;
  persisted: boolean;
};

export type TimerSnapshot = {
  mode: FocusMode;
  status: "idle" | "running" | "paused";
  startedAt: number | null;
  targetEndAt: number | null;
  remainingMs: number;
  totalDurationMs: number;
  round: number;
  category: string;
  preset: FocusPreset;
  note: string;
  savedDate?: string;
};

export const DEFAULT_FOCUS_SETTINGS: FocusSettings = {
  focus_minutes: 25,
  short_break_minutes: 5,
  long_break_minutes: 15,
  rounds_per_cycle: 4,
  active_preset: "25/5",
  daily_goal_minutes: 180,
  work_daily_goal_minutes: 240,
  sprint_target_hours: 60,
  sprint_start_date: "2026-12-01",
  sprint_end_date: "2027-01-31",
  sprint_label: "Deep Work Sprint",
  categories: [...DEFAULT_CATEGORIES],
  work_categories: [...DEFAULT_WORK_CATEGORIES],
  ev_enabled: true,
  ev_rate_per_hour: 150,
  sound_enabled: true,
  chime_sound: "classic",
  tick_enabled: false,
  notifications_enabled: false,
  auto_start_next: false
};

export function emptyFocusData(updatedAt = new Date().toISOString()): FocusData {
  return {
    version: 1,
    updated_at: updatedAt,
    settings: {
      ...DEFAULT_FOCUS_SETTINGS,
      categories: [...DEFAULT_FOCUS_SETTINGS.categories],
      work_categories: [...DEFAULT_FOCUS_SETTINGS.work_categories]
    },
    sessions: [],
    receipts: [],
    failures: []
  };
}
