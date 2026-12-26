import { useColorScheme } from "react-native";

const dark = { bg: "#0b0c0e", fg: "#f2f3f5", muted: "#9aa0a8", accent: "#4f8cff", error: "#ff6b6b", line: "#23262b" };
const light = { bg: "#fafaf8", fg: "#121316", muted: "#5c626b", accent: "#1f5fe0", error: "#c62828", line: "#e3e3df" };

export const useTheme = () => (useColorScheme() === "light" ? light : dark);
export type Theme = ReturnType<typeof useTheme>;
