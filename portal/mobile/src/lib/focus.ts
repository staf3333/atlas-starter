import { randomUUID } from "expo-crypto";
import type { FocusOp, FocusSession, FocusSettings } from "atlas-focus/types";
import { native } from "./api";
import { manualSessionBatch } from "./focus-core";

export { todayMinutes, type FocusSession } from "./focus-core";

export type FocusState = { data: { settings: FocusSettings; sessions: FocusSession[] } };

export const loadFocus = () => native<FocusState>("focus/data");

export const saveOps = (ops: FocusOp[]) => native<FocusState>("focus/save", { method: "POST", body: { ops } });

export const logSession = (minutes: number, category: string) =>
  native<FocusState>("focus/save", { method: "POST", body: manualSessionBatch(minutes, category, randomUUID) });
