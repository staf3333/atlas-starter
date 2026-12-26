/** Pure logic for the tree's growth effects: what is new, the path a pulse travels, and the timing of both effects. */
import type { LifeData } from "atlas-life/types";
import { pointAt, slice, type Point, type Strand } from "atlas-life/tree-geometry";

export type Growth = { tasks: Set<string>; logs: Set<string> };
export type TreePulse = { key: number; branchIds: string[]; rootIds: string[] };

export const growthOf = (data: LifeData): Growth => ({
  tasks: new Set(data.tasks.filter(task => task.done).map(task => task.id)),
  logs: new Set(data.root_logs.map(log => log.id))
});

/** What grew between two snapshots: the branches that finished a task, the roots that were watered, and the new leaves. */
export function growthSince(before: Growth, data: LifeData): { branchIds: string[]; rootIds: string[]; taskIds: string[] } {
  const done = data.tasks.filter(task => task.done && !before.tasks.has(task.id));
  const rootIds = data.root_logs.filter(log => !before.logs.has(log.id)).map(log => log.root_id);
  return { branchIds: [...new Set(done.map(task => task.branch_id))], rootIds: [...new Set(rootIds)], taskIds: done.map(task => task.id) };
}

export const hasGrowth = (g: { branchIds: string[]; rootIds: string[] }) => g.branchIds.length > 0 || g.rootIds.length > 0;

/** The centerline a pulse follows: from a root tip, up through the trunk, out along the bough as far as it has grown. */
export function flowPoints(root: Strand | null, branch: Strand, progress: number): Point[] {
  const below = root ? [...root.base, ...root.year].reverse() : [];
  return [...below, ...branch.base, ...slice(branch.year, 0, Math.max(0.02, progress))];
}

export function pathLength(points: readonly Point[]): number {
  let total = 0;
  for (let i = 1; i < points.length; i++) total += Math.hypot(points[i].x - points[i - 1].x, points[i].y - points[i - 1].y);
  return total;
}

export const PULSE_MS = 1250;
export const SPROUT_MS = 320;

/** The web's `lf-pulse` keyframes: fade in by 12%, hold, fade out from 85%. The animation and `pulseOpacity` both read these. */
export const PULSE_KEYFRAMES = { input: [0, 0.12, 0.85, 1], output: [0, 1, 1, 0] } as const;

/** Opacity `t` (0 to 1) of the way through the pulse. */
export function pulseOpacity(t: number): number {
  if (t <= 0 || t >= 1) return 0;
  const { input, output } = PULSE_KEYFRAMES;
  for (let i = 1; i < input.length; i++) {
    if (t <= input[i]) return output[i - 1] + ((output[i] - output[i - 1]) * (t - input[i - 1])) / (input[i] - input[i - 1]);
  }
  return 0;
}

/** The web's easing curves, as cubic-bezier control points. */
export const PULSE_EASING = [0.45, 0.05, 0.4, 1] as const;
export const SPROUT_EASING = [0.2, 0.9, 0.3, 1] as const;

/** Dash pattern and starting offset for a path of `length`: one short bright dash (12% of the path) with a gap longer than the path. */
export function pulseDash(length: number) {
  return { dash: 0.12 * length, gap: 1.2 * length, from: 0.13 * length, to: -length };
}

/** Whether effects should play right now: only on a visible, live tree, and never under Reduce Motion or while scrubbing. */
export function shouldAnimate(state: { visible: boolean; live: boolean; scrubbing: boolean; reduceMotion: boolean }): boolean {
  return state.visible && state.live && !state.scrubbing && !state.reduceMotion;
}

export { pointAt };
