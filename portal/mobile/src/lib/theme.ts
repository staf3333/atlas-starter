import { useColorScheme } from "react-native";
import { LIFE_COLORS, type LifeColor } from "atlas-life/types";

const dark = { bg: "#0b0c0e", fg: "#f2f3f5", muted: "#9aa0a8", accent: "#4f8cff", error: "#ff6b6b", line: "#23262b", card: "#14161a", positive: "#4fbf8f", warning: "#e4b04a" };
const light = { bg: "#fafaf8", fg: "#121316", muted: "#5c626b", accent: "#1f5fe0", error: "#c62828", line: "#e3e3df", card: "#ffffff", positive: "#1f6f50", warning: "#99650a" };

export const useTheme = () => (useColorScheme() === "light" ? light : dark);

/** A data color that has both a dark- and a light-scheme value, resolved for the current scheme. */
export const useSchemeColor = () => { const scheme = useColorScheme() === "light" ? "light" : "dark"; return (pair: { dark: string; light: string }) => pair[scheme]; };
export type Theme = ReturnType<typeof useTheme>;

/** A Life colour for the current scheme (the web uses CSS `light-dark()`). */
export function useLifeColor() {
  const scheme = useColorScheme() === "light" ? "light" : "dark";
  return (color: LifeColor) => LIFE_COLORS[color]?.[scheme] ?? "#888888";
}
