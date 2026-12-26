import type { DrillOp } from "atlas-drills/sync";
import { native } from "./api";

export const loadDrills = () => native<{ data: unknown }>("drills/data");

export const saveDrillOps = (ops: DrillOp[]) => native<{ data?: unknown }>("drills/save", { method: "POST", body: { ops } });
