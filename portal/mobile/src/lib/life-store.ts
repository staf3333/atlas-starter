import AsyncStorage from "@react-native-async-storage/async-storage";
import { parseLifeData } from "atlas-life/decoder";
import type { LifeData, LifeFocusSummary, LifeOp } from "atlas-life/types";
import { parseQueue } from "./pending";

const PENDING = "atlas.life.pendingOps.v1";
const CACHE = "atlas.life.cache.v1";

/** Same pending-ops key as the web app. The cache lets Life open instantly and read offline. */
export const lifeStore = {
  async pending(): Promise<LifeOp[]> { return parseQueue<LifeOp>(await AsyncStorage.getItem(PENDING)); },
  savePending: (ops: LifeOp[]) => (ops.length ? AsyncStorage.setItem(PENDING, JSON.stringify(ops)) : AsyncStorage.removeItem(PENDING)),
  async cached(): Promise<{ data: LifeData; focus: LifeFocusSummary | null } | null> {
    try {
      const raw = JSON.parse((await AsyncStorage.getItem(CACHE)) ?? "null");
      return raw ? { data: parseLifeData(raw.data), focus: raw.focus ?? null } : null;
    } catch {
      return null;
    }
  },
  saveCache: (data: LifeData, focus: LifeFocusSummary | null) => AsyncStorage.setItem(CACHE, JSON.stringify({ data, focus }))
};
