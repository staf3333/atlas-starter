import { randomUUID } from "expo-crypto";
import { native } from "./api";
import { manualSessionBatch, type FocusSession } from "./focus-core";

export { todayMinutes, type FocusSession } from "./focus-core";

export type FocusState = { data: { settings: { daily_goal_minutes: number; categories: string[] }; sessions: FocusSession[] } };

export const loadFocus = () => native<FocusState>("focus/data");

export const logSession = (minutes: number, category: string) =>
  native<FocusState>("focus/save", { method: "POST", body: manualSessionBatch(minutes, category, randomUUID) });
