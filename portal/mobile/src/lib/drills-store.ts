import AsyncStorage from "@react-native-async-storage/async-storage";
import { parseDrillsStoreValue, type DrillOp } from "atlas-drills/sync";
import type { DrillStatsStore } from "atlas-drills/stats";
import { parseQueue } from "./pending";
import { KEYS } from "./storage-keys";

const PENDING = KEYS.drills.pending;
const CACHE = KEYS.drills.cache;

export const drillsStore = {
  async pending(): Promise<DrillOp[]> { return parseQueue<DrillOp>(await AsyncStorage.getItem(PENDING)); },
  savePending: (ops: DrillOp[]) => (ops.length ? AsyncStorage.setItem(PENDING, JSON.stringify(ops)) : AsyncStorage.removeItem(PENDING)),
  async cached(): Promise<DrillStatsStore | null> {
    try {
      const raw = await AsyncStorage.getItem(CACHE);
      return raw ? parseDrillsStoreValue(JSON.parse(raw)) : null;
    } catch {
      return null;
    }
  },
  saveCache: (stats: DrillStatsStore) => AsyncStorage.setItem(CACHE, JSON.stringify(stats))
};
