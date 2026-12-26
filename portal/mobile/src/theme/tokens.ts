/**
 * Design tokens, copied from the web app's `portal/web/app/themes.css` ("Dark Swiss Instrument" and "Swiss Daylight").
 * `tests/theme.test.ts` parses that file and fails if either palette here drifts from it.
 */
export type Palette = {
  canvas: string;
  surface: string;
  surfaceRaised: string;
  surfaceInput: string;
  surfaceHover: string;
  chrome: string;
  ink: string;
  inkSecondary: string;
  inkMuted: string;
  border: string;
  borderStrong: string;
  ruleHeavy: string;
  signal: string;
  signalHover: string;
  signalSoft: string;
  signalBorder: string;
  accent: string;
  accentSolid: string;
  accentSoft: string;
  accentInk: string;
  positive: string;
  positiveSoft: string;
  positiveBorder: string;
  warning: string;
  warningSurface: string;
  warningBorder: string;
  negative: string;
  negativeSoft: string;
  negativeBorder: string;
  dialTrack: string;
  tickMajor: string;
  tickMinor: string;
  barSecondary: string;
  barLabelInk: string;
  btnInkBg: string;
  btnInkFg: string;
  btnInkHover: string;
  chartGrid: string;
  backdrop: string;
  chart: string[];
  pie: string[];
};

export const dark: Palette = {
  canvas: "#0b0c0d",
  surface: "#131517",
  surfaceRaised: "#171a1d",
  surfaceInput: "#1a1d20",
  surfaceHover: "#212529",
  chrome: "#131517f5",
  ink: "#f2f1ed",
  inkSecondary: "#d3d6d4",
  inkMuted: "#b0b5b3",
  border: "#262a2f",
  borderStrong: "#383e46",
  ruleHeavy: "#3a4048",
  signal: "#e86335",
  signalHover: "#f27246",
  signalSoft: "#2c1b15",
  signalBorder: "#6c3623",
  accent: "#e86335",
  accentSolid: "#c9471b",
  accentSoft: "#2a1a14",
  accentInk: "#f39a79",
  positive: "#45b686",
  positiveSoft: "#142820",
  positiveBorder: "#275b45",
  warning: "#e2a93b",
  warningSurface: "#2d2312",
  warningBorder: "#674e1e",
  negative: "#ef6450",
  negativeSoft: "#2e1917",
  negativeBorder: "#6e332b",
  dialTrack: "#262a2f",
  tickMajor: "#8a919a",
  tickMinor: "#383e46",
  barSecondary: "#343a42",
  barLabelInk: "#0b0c0d",
  btnInkBg: "#f2f1ed",
  btnInkFg: "#0b0c0d",
  btnInkHover: "#dad9d4",
  chartGrid: "#22262b",
  backdrop: "#00000099",
  chart: ["#5c9ce6", "#a0a7b2", "#45b686", "#e2a93b", "#56b6c2", "#c788a8", "#e86335", "#7da0c4", "#8c959c"],
  pie: ["#72a7eb", "#e3b35d", "#d98bca", "#66c1b1", "#ec8b79", "#a9a0ed", "#a9c66b", "#eaa065", "#69b9d1", "#d9889d", "#70b88b", "#b0b8c4"],
};

export const light: Palette = {
  canvas: "#f3f1eb",
  surface: "#faf9f5",
  surfaceRaised: "#fdfcf9",
  surfaceInput: "#eae6dc",
  surfaceHover: "#e3dfd3",
  chrome: "#faf9f5f5",
  ink: "#141514",
  inkSecondary: "#3a3935",
  inkMuted: "#504e47",
  border: "#d6d1c4",
  borderStrong: "#b4ae9e",
  ruleHeavy: "#141514",
  signal: "#e25525",
  signalHover: "#ca481c",
  signalSoft: "#f8e5dd",
  signalBorder: "#e5a790",
  accent: "#c64417",
  accentSolid: "#c64417",
  accentSoft: "#f8e5dd",
  accentInk: "#a23510",
  positive: "#1f6f50",
  positiveSoft: "#dcece4",
  positiveBorder: "#a4ccba",
  warning: "#8f5e08",
  warningSurface: "#f6ecd6",
  warningBorder: "#dfc388",
  negative: "#b93818",
  negativeSoft: "#f9e3dc",
  negativeBorder: "#e3a795",
  dialTrack: "#e1ddd1",
  tickMajor: "#141514",
  tickMinor: "#aba595",
  barSecondary: "#cfc9ba",
  barLabelInk: "#ffffff",
  btnInkBg: "#141514",
  btnInkFg: "#faf9f5",
  btnInkHover: "#2c2e2c",
  chartGrid: "#e0dbd0",
  backdrop: "#14151455",
  chart: ["#366fb3", "#666c74", "#1f6f50", "#9e6a0a", "#2c7a84", "#9a5578", "#d14b1d", "#4f7296", "#78756c"],
  pie: ["#3e72b6", "#a06b13", "#a85194", "#267e71", "#b45342", "#7464b3", "#627e24", "#aa662e", "#327f98", "#aa4d69", "#37804f", "#657180"],
};

/** Corner radii: the web's tight 4/6/8px scale (`--r-sm`, `--r-md`, `--r-lg`). */
export const radius = { sm: 4, md: 6, lg: 8 } as const;

/** The 4/8/12/16 spacing scale from the portal's mobile UX rules, plus the two larger steps. */
export const space = { xs: 4, sm: 8, md: 12, lg: 16, xl: 20, xxl: 24 } as const;

/** Type scale from themes.css (`--text-*`), in points. */
export const text = { caption: 12, small: 13, body: 14, row: 15, input: 16, title: 17 } as const;

/** Minimum touch target (Apple HIG and the web app's own 44px rule). */
export const TOUCH = 44;
