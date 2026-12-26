import type { TreeEvent } from "./analytics";

/**
 * Pure geometry for the Life tree. Both views share one idea: distance from the centre is time.
 * A completion on 1 April sits a quarter of the way out in Elevation and in Year Rings, so the
 * quarter arcs are true calibration marks rather than decoration.
 */

export type Point = { x: number; y: number };
export type Side = -1 | 1;
export type Strand = {
  /** From the shared trunk (or core) to 1 January. */
  base: Point[];
  /** From 1 January to 31 December, evenly spaced in time. */
  year: Point[];
  /** Room to either side at each end of the year, used to size twigs. */
  room: [number, number];
};

const RAD = Math.PI / 180;
const SAMPLES = 72;
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
export const clamp = (value: number, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, value));
const round = (value: number) => Math.round(value * 10) / 10;
const xy = (point: Point) => `${round(point.x)} ${round(point.y)}`;

export function cubicPoint(a: Point, b: Point, c: Point, d: Point, t: number): Point {
  const m = 1 - t;
  const w = [m * m * m, 3 * m * m * t, 3 * m * t * t, t * t * t];
  return { x: a.x * w[0] + b.x * w[1] + c.x * w[2] + d.x * w[3], y: a.y * w[0] + b.y * w[1] + c.y * w[2] + d.y * w[3] };
}

/** Smooth path through samples: quadratics between midpoints. */
export function smoothPath(points: readonly Point[]): string {
  if (points.length < 2) return "";
  let path = `M${xy(points[0])}`;
  for (let index = 1; index < points.length - 1; index++) {
    const next = points[index + 1];
    path += `Q${xy(points[index])} ${xy({ x: (points[index].x + next.x) / 2, y: (points[index].y + next.y) / 2 })}`;
  }
  return `${path}L${xy(points[points.length - 1])}`;
}

export function heading(points: readonly Point[], at: number): number {
  const scaled = clamp(at) * (points.length - 1);
  const low = Math.max(0, Math.min(points.length - 2, Math.floor(scaled - 0.5)));
  const high = Math.min(points.length - 1, low + 2);
  return Math.atan2(points[high].y - points[low].y, points[high].x - points[low].x);
}

export function pointAt(points: readonly Point[], at: number): Point {
  const scaled = clamp(at) * (points.length - 1);
  const index = Math.min(points.length - 2, Math.floor(scaled));
  const rest = scaled - index;
  return { x: lerp(points[index].x, points[index + 1].x, rest), y: lerp(points[index].y, points[index + 1].y, rest) };
}

export function slice(points: readonly Point[], from: number, to: number): Point[] {
  const last = points.length - 1;
  const inner = points.filter((_, index) => index / last > from && index / last < to);
  return [pointAt(points, from), ...inner, pointAt(points, to)];
}

/** Closed ribbon around a centreline whose half-width is given along its length. */
export function ribbon(points: readonly Point[], width: (t: number) => number): string {
  const left: Point[] = [];
  const right: Point[] = [];
  points.forEach((point, index) => {
    const t = index / (points.length - 1);
    const angle = heading(points, t) + Math.PI / 2;
    const half = width(t) / 2;
    left.push({ x: point.x + Math.cos(angle) * half, y: point.y + Math.sin(angle) * half });
    right.unshift({ x: point.x - Math.cos(angle) * half, y: point.y - Math.sin(angle) * half });
  });
  return `${smoothPath(left)}${smoothPath(right).replace("M", "L")}Z`;
}

export type ElevationLayout = {
  width: number; height: number; cx: number; ground: number;
  crown: number; reach: number; inner: number; stretch: number;
  depth: number; rootInner: number; rootStretch: number;
};

export const ELEVATION_WIDE: ElevationLayout = {
  width: 1200, height: 880, cx: 600, ground: 574, crown: 462, reach: 398, inner: 78, stretch: 1.2,
  depth: 232, rootInner: 44, rootStretch: 1.7
};
export const ELEVATION_COMPACT: ElevationLayout = {
  width: 640, height: 940, cx: 320, ground: 612, crown: 496, reach: 420, inner: 78, stretch: 0.6,
  depth: 250, rootInner: 44, rootStretch: 1.02
};

/** Even fan of `count` directions, in degrees from the axis; opens up as branches are added. */
export function fan(count: number, max: number, open: number, step: number): number[] {
  if (count <= 1) return count === 1 ? [0] : [];
  const half = Math.min(max, open + (count - 1) * step);
  return Array.from({ length: count }, (_, index) => -half + index * 2 * half / (count - 1));
}

const FAN = { max: 76, open: 20, step: 12 } as const;
const ROOT_FAN = { max: 68, open: 20, step: 16 } as const;

function strand(
  angles: readonly number[], index: number, center: Point, start: Point, direction: -1 | 1,
  shape: { inner: number; reach: number; stretch: number; sway: number; spread: (u: number) => number }
): Strand {
  const count = angles.length;
  const target = angles[index];
  const gap = count > 1 ? angles[1] - angles[0] : 60;
  const sign = index % 2 === 0 ? 1 : -1;
  const sway = Math.min(shape.sway, gap * 0.3) * sign;
  const year = Array.from({ length: SAMPLES + 1 }, (_, step) => {
    const u = step / SAMPLES;
    const radius = lerp(shape.inner, shape.reach, u);
    const angle = (target * shape.spread(u) + sway * Math.sin(u * Math.PI * 2) * (0.45 + 0.55 * u)) * RAD;
    return { x: center.x + Math.sin(angle) * radius * shape.stretch, y: center.y + direction * Math.cos(angle) * radius };
  });
  const out = heading(year, 0);
  const pull = Math.hypot(year[0].x - start.x, year[0].y - start.y) * (direction === -1 ? 0.34 : 0.42);
  const base = Array.from({ length: 25 }, (_, step) => cubicPoint(start,
    { x: start.x + (center.x - start.x) * 0.3, y: start.y + direction * pull },
    { x: year[0].x - Math.cos(out) * pull, y: year[0].y - Math.sin(out) * pull }, year[0], step / 24));
  const room = (radius: number, spread: number) => radius * gap * RAD * spread * Math.min(1, shape.stretch) / 2;
  return { base, year, room: [room(shape.inner, 0.5), room(shape.reach, 1)] };
}

/** Leaves the trunk steeply, leans out under its own weight, then lifts at the tip. */
const boughSpread = (u: number) => 0.44 + 0.6 * Math.sin(Math.min(1, u * 1.3) * Math.PI / 2) - 0.12 * u * u;
/** Runs outward just under the surface, then turns down to look for water. */
const rootSpread = (u: number) => 0.8 + 0.34 * Math.sin(u * Math.PI * 0.72) - 0.12 * u * u;

export function elevationBranches(count: number, layout: ElevationLayout): Strand[] {
  const angles = fan(count, FAN.max, FAN.open, FAN.step);
  const spacing = 62 / Math.max(1, count);
  return angles.map((_, index) => strand(angles, index, { x: layout.cx, y: layout.crown },
    { x: layout.cx + (index - (count - 1) / 2) * spacing * 1.25, y: layout.ground }, -1,
    { inner: layout.inner, reach: layout.reach, stretch: layout.stretch, sway: 6, spread: boughSpread }));
}

export function elevationRoots(count: number, layout: ElevationLayout): Strand[] {
  const angles = fan(count, ROOT_FAN.max, ROOT_FAN.open, ROOT_FAN.step);
  const spacing = 66 / Math.max(1, count);
  return angles.map((_, index) => strand(angles, index, { x: layout.cx, y: layout.ground },
    { x: layout.cx + (index - (count - 1) / 2) * spacing, y: layout.ground - 4 }, 1,
    { inner: layout.rootInner, reach: layout.depth, stretch: layout.rootStretch, sway: 5.5, spread: rootSpread }));
}

/** Quarter arc through the canopy at a given share of the year. */
export function canopyArc(layout: ElevationLayout, at: number, half = 86): Point[] {
  const radius = lerp(layout.inner, layout.reach, at);
  return Array.from({ length: 49 }, (_, step) => {
    const angle = lerp(-half, half, step / 48) * RAD;
    return { x: layout.cx + Math.sin(angle) * radius * layout.stretch, y: layout.crown - Math.cos(angle) * radius };
  });
}

export type RingsLayout = { size: number; center: number; inner: number; reach: number };
export const RINGS: RingsLayout = { size: 1000, center: 500, inner: 94, reach: 384 };

export const ringRadius = (layout: RingsLayout, at: number) => lerp(layout.inner, layout.reach, at);
export const polar = (center: number, radius: number, degrees: number): Point =>
  ({ x: center + Math.cos(degrees * RAD) * radius, y: center + Math.sin(degrees * RAD) * radius });

export const sectorAngle = (index: number, count: number) => -90 + index * 360 / Math.max(1, count);

export function ringSpines(count: number, layout: RingsLayout): Strand[] {
  return Array.from({ length: count }, (_, index) => {
    const gap = 360 / count;
    // Mirrored across the vertical axis, so the spines never read as a one-way swirl.
    const lateral = Math.cos(sectorAngle(index, count) * RAD);
    const mirror = Math.abs(lateral) < 1e-6 ? (index === 0 ? 1 : -1) : Math.sign(lateral);
    const sway = Math.min(5, gap * 0.1) * mirror;
    const year = Array.from({ length: SAMPLES + 1 }, (_, step) => {
      const u = step / SAMPLES;
      return polar(layout.center, ringRadius(layout, u), sectorAngle(index, count) + sway * Math.sin(u * Math.PI * 2));
    });
    const room = (radius: number) => Math.min(120, radius * gap * RAD / 2);
    return { base: [polar(layout.center, layout.inner - 12, sectorAngle(index, count)), year[0]], year,
      room: [room(layout.inner), room(layout.reach)] };
  });
}

export type Twig = {
  id: string;
  at: number;
  side: Side;
  path: string;
  tip: Point;
  /** Direction of travel at the tip, radians. */
  angle: number;
  milestone: boolean;
  leaves: { event: TreeEvent; point: Point; angle: number; scale: number }[];
  /** Completions that share this week but are not drawn individually. */
  hidden: number;
};

const MAX_LEAVES_PER_TWIG = 7;

/** One twig's curve. Swapping `side` mirrors it exactly across the direction of travel. */
export function twigCurve(origin: Point, direction: number, side: Side, length: number): [Point, Point, Point, Point] {
  const local = (along: number, across: number): Point => ({
    x: origin.x + Math.cos(direction) * along * length - Math.sin(direction) * across * side * length,
    y: origin.y + Math.sin(direction) * along * length + Math.cos(direction) * across * side * length
  });
  return [origin, local(0.3, 0.12), local(0.46, 0.62), local(0.84, 0.86)];
}

/** Twigs for a year of completions: one per active week, alternating left and right in time order. */
export function twigs(events: readonly TreeEvent[], spine: Strand, options: { max: number; min: number }): Twig[] {
  const weeks = new Map<number, TreeEvent[]>();
  for (const event of events) {
    const week = Math.floor(event.at * 52);
    weeks.set(week, [...(weeks.get(week) ?? []), event]);
  }
  return [...weeks.values()].map((group, index): Twig => {
    const side: Side = index % 2 === 0 ? -1 : 1;
    const milestone = group.find(event => event.milestone) ?? null;
    // The terminal event ends the twig; the rest pair up along it.
    const terminal = milestone ?? group[group.length - 1];
    const rest = group.filter(event => event !== terminal);
    const at = terminal.at;
    const room = lerp(spine.room[0], spine.room[1], at);
    // December twigs draw in so the crown keeps a clean edge and labels stay clear.
    const taper = 1 - 0.6 * clamp((at - 0.76) / 0.24);
    const length = taper * clamp(room * 0.72, options.min, options.max) * (0.86 + 0.14 * Math.cos(index * 2.4)) * (milestone ? 1.08 : 1);
    const curve = twigCurve(pointAt(spine.year, at), heading(spine.year, at), side, length);
    const along = (t: number) => cubicPoint(...curve, t);
    const angleAt = (t: number) => {
      const a = along(Math.max(0, t - 0.04));
      const b = along(Math.min(1, t + 0.04));
      return Math.atan2(b.y - a.y, b.x - a.x);
    };
    const shown = rest.slice(0, MAX_LEAVES_PER_TWIG - 1);
    const leaves = shown.map((event, position) => {
      const t = 0.42 + 0.5 * (position + 0.5) / shown.length;
      return { event, point: along(t), angle: angleAt(t) + (position % 2 === 0 ? 0.95 : -0.95), scale: 0.78 };
    });
    const tip = along(1);
    return { id: terminal.id, at, side, path: `M${xy(curve[0])}C${xy(curve[1])} ${xy(curve[2])} ${xy(curve[3])}`,
      tip, angle: angleAt(1), milestone: milestone !== null, hidden: rest.length - shown.length,
      leaves: [...leaves, { event: terminal, point: tip, angle: angleAt(1), scale: 1 }] };
  });
}

/** Paired monthly rootlets; reach follows how well that month was watered. */
export function rootlets(monthly: readonly number[], spine: Strand, max: number): { month: number; path: string; tip: Point; level: number }[] {
  return monthly.flatMap((level, month) => ([-1, 1] as const).map(side => {
    const at = (month + (side === 1 ? 0.7 : 0.3)) / 12;
    const length = (5 + level * max) * (0.8 + 0.2 * Math.cos(month * 1.9 + side)) * (1 - 0.35 * at);
    const curve = twigCurve(pointAt(spine.year, at), heading(spine.year, at), side, length);
    return { month, level, tip: curve[3], path: `M${xy(curve[0])}C${xy(curve[1])} ${xy(curve[2])} ${xy(curve[3])}` };
  }));
}

/** Teardrop leaf pointing along +x from its stem at the origin. */
export function leafPath(length: number): string {
  const w = length * 0.4;
  return `M0 0C${round(length * 0.1)} ${round(-w)} ${round(length * 0.58)} ${round(-w * 0.92)} ${round(length)} 0` +
    `C${round(length * 0.58)} ${round(w * 0.92)} ${round(length * 0.1)} ${round(w)} 0 0Z`;
}

/** Eight-point geometric star: four long points, four short. */
export function starPath(radius: number): string {
  return Array.from({ length: 16 }, (_, index) => {
    const r = index % 4 === 0 ? radius : index % 4 === 2 ? radius * 0.6 : radius * 0.3;
    const point = polar(0, r, index * 22.5 - 90);
    return `${index ? "L" : "M"}${xy(point)}`;
  }).join("") + "Z";
}

export function arcPath(center: number, radius: number, from: number, to: number): string {
  const a = polar(center, radius, from);
  const b = polar(center, radius, to);
  const large = Math.abs(to - from) > 180 ? 1 : 0;
  return `M${xy(a)}A${round(radius)} ${round(radius)} 0 ${large} ${to > from ? 1 : 0} ${xy(b)}`;
}
