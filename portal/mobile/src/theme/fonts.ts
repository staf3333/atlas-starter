/** The web app's two typefaces: Plus Jakarta Sans for UI, JetBrains Mono for numerals and labels (`--font-ui`, `--font-num`). */
export type Weight = 400 | 500 | 600 | 700;

/** React Native needs one font family per weight, so a CSS-style numeric/keyword weight is mapped to the nearest face. */
export function normalizeWeight(value: unknown): Weight {
  if (value === "bold") return 700;
  if (value === undefined || value === "normal") return 400;
  const n = Number(value);
  if (!Number.isFinite(n)) return 400;
  return n >= 650 ? 700 : n >= 550 ? 600 : n >= 450 ? 500 : 400;
}

const UI: Record<Weight, string> = {
  400: "PlusJakartaSans_400Regular", 500: "PlusJakartaSans_500Medium", 600: "PlusJakartaSans_600SemiBold", 700: "PlusJakartaSans_700Bold"
};
const NUM: Record<Weight, string> = {
  400: "JetBrainsMono_400Regular", 500: "JetBrainsMono_500Medium", 600: "JetBrainsMono_600SemiBold", 700: "JetBrainsMono_700Bold"
};

export const uiFamily = (weight: unknown) => UI[normalizeWeight(weight)];
export const numFamily = (weight: unknown) => NUM[normalizeWeight(weight)];
