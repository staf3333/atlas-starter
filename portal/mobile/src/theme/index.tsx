import AsyncStorage from "@react-native-async-storage/async-storage";
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { Appearance, useColorScheme } from "react-native";
import { LIFE_COLORS, type LifeColor } from "atlas-life/types";
import { KEYS } from "@/lib/storage-keys";
import { DEFAULT_PREFERENCE, parsePreference, type ThemePreference } from "./preference";
import { dark, light, radius, space, text, TOUCH, type Palette } from "./tokens";

export { radius, space, text, TOUCH, type Palette };
export type Theme = Palette & { scheme: "dark" | "light"; radius: typeof radius; space: typeof space; text: typeof text };

const KEY = KEYS.theme;
type Preference = { preference: ThemePreference; setPreference: (value: ThemePreference) => void };
const Context = createContext<Preference | null>(null);

/**
 * Holds the Dark / Light / System choice. Picking one sets the native appearance, so everything that asks for the color
 * scheme (this theme, system alerts, the keyboard) follows it, and "System" hands control back to iOS.
 */
export function ThemeProvider({ children }: { children: ReactNode }) {
  const [preference, setPref] = useState<ThemePreference>(DEFAULT_PREFERENCE);
  useEffect(() => {
    void AsyncStorage.getItem(KEY).then(value => setPref(parsePreference(value))).catch(() => undefined);
  }, []);
  useEffect(() => { Appearance.setColorScheme(preference === "system" ? "unspecified" : preference); }, [preference]);
  const setPreference = useCallback((value: ThemePreference) => { setPref(value); void AsyncStorage.setItem(KEY, value).catch(() => undefined); }, []);
  const value = useMemo(() => ({ preference, setPreference }), [preference, setPreference]);
  return <Context.Provider value={value}>{children}</Context.Provider>;
}

export function usePreference(): Preference {
  const value = useContext(Context);
  if (!value) throw new Error("usePreference needs a ThemeProvider");
  return value;
}

const THEMES: Record<"dark" | "light", Theme> = {
  dark: { ...dark, scheme: "dark", radius, space, text },
  light: { ...light, scheme: "light", radius, space, text }
};

export const useTheme = (): Theme => THEMES[useColorScheme() === "light" ? "light" : "dark"];

/** A color that has a dark and a light value (Life branch colors, the shared pie palette), resolved for the current scheme. */
export function useSchemeColor() {
  const scheme = useTheme().scheme;
  return (pair: { dark: string; light: string }) => pair[scheme];
}

export function useLifeColor() {
  const scheme = useTheme().scheme;
  return (color: LifeColor) => LIFE_COLORS[color]?.[scheme] ?? "#888888";
}
