import AsyncStorage from "@react-native-async-storage/async-storage";
import { KEYS } from "./storage-keys";

const CACHE = KEYS.finance.core;
const HIDDEN = KEYS.finance.hidden;

/** The last payload, kept raw so it is re-parsed by the current decoder on every launch. */
export const financeStore = {
  async cached(): Promise<{ raw: unknown; savedAt: number } | null> {
    try {
      const value = JSON.parse((await AsyncStorage.getItem(CACHE)) ?? "null");
      return value && typeof value.savedAt === "number" ? value : null;
    } catch {
      return null;
    }
  },
  saveCache: (raw: unknown) => AsyncStorage.setItem(CACHE, JSON.stringify({ raw, savedAt: Date.now() })),
  clearCache: () => AsyncStorage.removeItem(CACHE),
  async cachedSection(name: string): Promise<{ raw: unknown; savedAt: number } | null> {
    try {
      const value = JSON.parse((await AsyncStorage.getItem(`atlas.finance.${name}.v1`)) ?? "null");
      return value && typeof value.savedAt === "number" ? value : null;
    } catch {
      return null;
    }
  },
  saveSection: (name: string, raw: unknown) => AsyncStorage.setItem(`atlas.finance.${name}.v1`, JSON.stringify({ raw, savedAt: Date.now() })),
  clearSection: (name: string) => AsyncStorage.removeItem(`atlas.finance.${name}.v1`),
  async hidden(): Promise<boolean> { return (await AsyncStorage.getItem(HIDDEN)) === "1"; },
  saveHidden: (hidden: boolean) => AsyncStorage.setItem(HIDDEN, hidden ? "1" : "0")
};
