/** Same three choices as the web app's `lib/theme.ts` (dark, light, system). */
export const THEMES = ["dark", "light", "system"] as const;
export type ThemePreference = (typeof THEMES)[number];

/** Unlike the web (which defaults to dark when nothing is stored), the phone follows iOS until the owner picks. */
export const DEFAULT_PREFERENCE: ThemePreference = "system";

export function parsePreference(value: unknown): ThemePreference {
  return THEMES.find(theme => theme === value) ?? DEFAULT_PREFERENCE;
}

export function resolved(preference: ThemePreference, systemIsDark: boolean): "dark" | "light" {
  return preference === "system" ? (systemIsDark ? "dark" : "light") : preference;
}
