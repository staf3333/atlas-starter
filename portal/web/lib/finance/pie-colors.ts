/** Dedicated data colors, independent of navigation and spending-status colors. */
export const PIE_PALETTE = [
  { dark: "#72a7eb", light: "#3e72b6" },
  { dark: "#e3b35d", light: "#a06b13" },
  { dark: "#d98bca", light: "#a85194" },
  { dark: "#66c1b1", light: "#267e71" },
  { dark: "#ec8b79", light: "#b45342" },
  { dark: "#a9a0ed", light: "#7464b3" },
  { dark: "#a9c66b", light: "#627e24" },
  { dark: "#eaa065", light: "#aa662e" },
  { dark: "#69b9d1", light: "#327f98" },
  { dark: "#d9889d", light: "#aa4d69" },
  { dark: "#70b88b", light: "#37804f" },
  { dark: "#b0b8c4", light: "#657180" }
] as const;
export const PIE_COLORS = PIE_PALETTE.map((_, index) => `var(--pie-${index + 1})`);
export const PIE_SURFACES = { dark: "#131517", light: "#faf9f5" } as const;
export const PIE_DIMMED_OPACITY = .8;
export const MIN_PIE_NEIGHBOR_DISTANCE = 30;

export function coalescePieRows(rows: readonly { name: string; value_cents: number }[]) {
  const totals = new Map<string, number>();
  for (const row of rows) {
    const value = (totals.get(row.name) ?? 0) + row.value_cents;
    if (!Number.isSafeInteger(value)) throw new Error("Pie values exceed exact integer cents.");
    totals.set(row.name, value);
  }
  return [...totals].map(([name, value_cents]) => ({ name, value_cents }));
}

function rgb(hex: string): number[] {
  return [1, 3, 5].map(offset => parseInt(hex.slice(offset, offset + 2), 16) / 255);
}

function lab(hex: string, background: string, opacity: number): number[] {
  const base = rgb(background);
  const [r, g, b] = rgb(hex).map((channel, i) => {
    const value = channel * opacity + base[i] * (1 - opacity);
    return value <= .04045 ? value / 12.92 : ((value + .055) / 1.055) ** 2.4;
  });
  const transform = (value: number) => value > .008856 ? Math.cbrt(value) : 7.787 * value + 16 / 116;
  const x = transform((.4124564 * r + .3575761 * g + .1804375 * b) / .95047);
  const y = transform(.2126729 * r + .7151522 * g + .072175 * b);
  const z = transform((.0193339 * r + .119192 * g + .9503041 * b) / 1.08883);
  return [116 * y - 16, 500 * (x - y), 200 * (y - z)];
}

const distances = PIE_PALETTE.map(a => PIE_PALETTE.map(b => {
  const cases: number[] = [];
  for (const theme of ["dark", "light"] as const) {
    const background = PIE_SURFACES[theme];
    for (const alpha of [1, PIE_DIMMED_OPACITY]) for (const beta of [1, PIE_DIMMED_OPACITY]) {
      const first = lab(a[theme], background, alpha), second = lab(b[theme], background, beta);
      cases.push(Math.hypot(...first.map((channel, i) => channel - second[i])));
    }
  }
  return Math.min(...cases);
}));

export function pieColorDistance(first: number, second: number): number {
  return distances[first][second];
}

function hash(name: string) {
  let result = 2166136261;
  for (const char of name) { result ^= char.charCodeAt(0); result = Math.imul(result, 16777619); }
  return result >>> 0;
}

export function defaultPieColor(name: string): string {
  return PIE_COLORS[hash(name) % PIE_COLORS.length];
}

export function pieColors(names: readonly string[], preferred?: (name: string) => string | undefined): Map<string, string> {
  if (new Set(names).size !== names.length) throw new Error("Pie labels must be unique.");
  if (!names.length) return new Map();
  const preferredIndex = (index: number) => {
    const found = PIE_COLORS.indexOf(preferred?.(names[index]) ?? "");
    return found >= 0 ? found : hash(names[index]) % PIE_COLORS.length;
  };
  const size = Math.min(names.length, PIE_COLORS.length), used: number[] = [], failed = new Set<string>();
  function choose(index: number, mask: number): boolean {
    if (index === size) return true;
    const state = `${index}:${mask}:${used.at(-1)}:${used[0]}`;
    if (failed.has(state)) return false;
    const candidates = PIE_COLORS.map((_, color) => color).filter(color => !(mask & (1 << color)) &&
      (!used.length || distances[used.at(-1)!][color] >= MIN_PIE_NEIGHBOR_DISTANCE) &&
      (index !== size - 1 || size === 1 || distances[used[0]][color] >= MIN_PIE_NEIGHBOR_DISTANCE));
    const score = (color: number) => (color === preferredIndex(index) ? 1000 : 0) +
      (used.length ? Math.min(...used.map(prior => distances[prior][color])) : 0);
    candidates.sort((a, b) => score(b) - score(a) || a - b);
    for (const color of candidates) {
      used.push(color);
      if (choose(index + 1, mask | (1 << color))) return true;
      used.pop();
    }
    failed.add(state); return false;
  }
  if (!choose(0, 0)) throw new Error("Pie palette cannot separate neighboring slices.");
  const counts = PIE_COLORS.map((_, color) => used.filter(value => value === color).length);
  for (let index = used.length; index < names.length; index++) {
    const previous = used.at(-1)!;
    const candidates = PIE_COLORS.map((_, color) => color).filter(color =>
      distances[previous][color] >= MIN_PIE_NEIGHBOR_DISTANCE &&
      (index !== names.length - 1 || distances[used[0]][color] >= MIN_PIE_NEIGHBOR_DISTANCE));
    candidates.sort((a, b) => counts[a] - counts[b] ||
      Number(b === preferredIndex(index)) - Number(a === preferredIndex(index)) ||
      distances[previous][b] - distances[previous][a] || a - b);
    const color = candidates[0];
    if (color === undefined) throw new Error("Pie palette cannot separate neighboring slices.");
    used.push(color); counts[color]++;
  }
  return new Map(names.map((name, index) => [name, PIE_COLORS[used[index]]]));
}
