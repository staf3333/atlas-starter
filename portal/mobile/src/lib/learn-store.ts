import AsyncStorage from "@react-native-async-storage/async-storage";
import { sanitizeLearningItemRow } from "atlas-learn/validation";
import type { LearningItem, LearningOp } from "atlas-learn/types";
import { parseQueue } from "./pending";
import { KEYS } from "./storage-keys";

const PENDING = KEYS.learn.pending;
const CACHE = KEYS.learn.cache;

/** Keeps only rows the web app would also accept, so a bad row from either side can't break the list. */
export const parseItems = (value: unknown): LearningItem[] =>
  Array.isArray(value) ? value.flatMap(row => sanitizeLearningItemRow(row) ?? []) : [];

export const learnStore = {
  async pending(): Promise<LearningOp[]> { return parseQueue<LearningOp>(await AsyncStorage.getItem(PENDING)); },
  savePending: (ops: LearningOp[]) => (ops.length ? AsyncStorage.setItem(PENDING, JSON.stringify(ops)) : AsyncStorage.removeItem(PENDING)),
  async cached(): Promise<LearningItem[] | null> {
    try {
      const raw = await AsyncStorage.getItem(CACHE);
      return raw ? parseItems(JSON.parse(raw)) : null;
    } catch {
      return null;
    }
  },
  saveCache: (items: LearningItem[]) => AsyncStorage.setItem(CACHE, JSON.stringify(items))
};
