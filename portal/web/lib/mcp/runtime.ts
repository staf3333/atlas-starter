import "server-only";
import { environmentConfig } from "../auth";
import { getDatabase, isPostgresEnabled } from "../db";
import { readDrillsState } from "../drills/read-state";
import { readFinanceState } from "../finance/read-state";
import { readFocusState } from "../focus/read-state";
import { readLifeState, writeLocalLifeOps, writePostgresLifeOps } from "../life/read-state";
import { recordMuseAudit } from "./audit";
import { applyMuseOps, type MuseDependencies } from "./tools";

/** Nothing here touches the database until a tool runs, so `ping` and `tools/list` never wake Neon. */
export const museDependencies: MuseDependencies = {
  now: () => new Date(),
  async readLife() {
    const { data, focus = null } = await readLifeState();
    return { data, focus };
  },
  async readPrep() {
    const [focus, drills] = await Promise.all([readFocusState(), readDrillsState()]);
    return { focus: focus.data, drills: drills.data };
  },
  async readFinance() {
    return (await readFinanceState("core", { includeJobStatus: false })).data;
  },
  async writeLife(ops) {
    if (isPostgresEnabled()) return writePostgresLifeOps(ops, applyMuseOps);
    if (environmentConfig().mode === "local") return writeLocalLifeOps(ops, applyMuseOps);
    throw new Error("Muse writes require DATABASE_URL in hosted mode");
  },
  async audit(entry) {
    if (isPostgresEnabled()) await recordMuseAudit(await getDatabase(), entry);
  }
};
