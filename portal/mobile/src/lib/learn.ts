import type { LearningOp } from "atlas-learn/types";
import { native } from "./api";

export type LearnResponse = { items?: unknown };

export const loadLearn = () => native<LearnResponse>("learn/data");

export const saveLearnOps = (ops: LearningOp[]) => native<LearnResponse>("learn/save", { method: "POST", body: { ops } });
