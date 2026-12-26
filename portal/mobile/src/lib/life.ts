import type { LifeData, LifeFocusSummary, LifeOp } from "atlas-life/types";
import { native } from "./api";

/** `focus` is the summary Life uses to water the Focus-fed roots automatically. */
export type LifeResponse = { data: LifeData; focus?: LifeFocusSummary | null };

export const loadLife = () => native<LifeResponse>("life/data");

export const saveLifeOps = (ops: LifeOp[]) => native<{ data: LifeData }>("life/save", { method: "POST", body: { ops } });
