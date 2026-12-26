export const THEME_COOKIE = "atlas_theme";
export const THEME_STORAGE_KEY = "atlas_theme";
export const THEMES = ["dark", "light", "system"] as const;
export type Theme = typeof THEMES[number];
export const THEME_CANVAS = { dark: "#0b0c0d", light: "#f3f1eb" } as const;

export function parseTheme(value: unknown): Theme {
  return THEMES.find(theme => theme === value) ?? "dark";
}

export function resolvedTheme(theme: Theme, prefersDark: boolean): "dark" | "light" {
  return theme === "system" ? prefersDark ? "dark" : "light" : theme;
}

export function nextToggleTheme(theme: Theme, prefersDark: boolean): "dark" | "light" {
  return resolvedTheme(theme, prefersDark) === "dark" ? "light" : "dark";
}
