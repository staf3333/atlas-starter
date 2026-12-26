/** Pure helpers for the Life tree screen, ported from the web app's `tree-view.tsx` onto its own tree model and geometry. */
import { buildTreeModel, dateAtProgress, daysInYear, feedsBranch, rootStatuses, yearProgress, type TreeModel } from "atlas-life/analytics";
import { previewYear } from "atlas-life/demo";
import type { LifeData, LifeFocusSummary } from "atlas-life/types";

export type RootLevel = { level: number; dry: boolean; flowing: boolean };
export type TreeNode = { kind: "branch"; id: string } | { kind: "root"; id: string } | { kind: "leaf"; id: string; branchId: string };

/** Hex values (not theme tokens) so the tree reads the same everywhere; identical to `TREE_PALETTE` in the web's tree-canvas.tsx. */
export const TREE_PALETTE = {
  dark: { bg: "#131517", ink: "#f2f1ed", soft: "#b3b8b6", muted: "#8b908f", line: "#383e46", faint: "#262a2f", wood: "#8a8d85", core: "#fff7e6" },
  light: { bg: "#faf9f5", ink: "#141514", soft: "#55584f", muted: "#6c6f66", line: "#cbc8bd", faint: "#e6e3d9", wood: "#6f7067", core: "#fffdf5" }
} as const;

export type TreeSetup = {
  model: TreeModel; shown: LifeData; asOf: string; empty: boolean; demo: boolean;
  /** Where the year ends for the scrubber: 0 before it starts, 1 once it is over. */
  end: number;
};

/** The tree for `year`, or the web's local-only "demo year" when the year is empty and the owner asked to preview it. */
export function treeSetup(data: LifeData, year: number, today: string, focus: LifeFocusSummary | null, preview: boolean): TreeSetup {
  const real = buildTreeModel(data, year, today, focus);
  const empty = real.branches.every(item => item.events.length === 0) && real.roots.every(item => item.total === 0);
  const demo = preview && empty;
  const asOf = demo ? `${year}-12-31` : today;
  const shown = demo ? previewYear(data, year) : data;
  return { model: demo ? buildTreeModel(shown, year, asOf, null) : real, shown, asOf, empty, demo, end: yearProgress(year, asOf) };
}

/** How hydrated each root looks at `progress` through the year. Today it is the live status; earlier it is that month's watering. */
export function rootLevels(setup: TreeSetup, year: number, progress: number, focus: LifeFocusSummary | null, playing = false): Record<string, RootLevel> {
  const { model, shown, asOf, demo, end } = setup;
  const date = progress > 0 ? dateAtProgress(year, progress) : `${year}-01-01`;
  const month = Number(date.slice(5, 7)) - 1;
  const current = progress >= end && asOf.startsWith(String(year));
  const statuses = rootStatuses(shown, asOf, demo ? null : focus);
  return Object.fromEntries(model.roots.map(({ root, monthly }, index): [string, RootLevel] => {
    const status = statuses[index];
    const level = progress > 0 ? monthly[month] : 0;
    return [root.id, current
      ? { level: status.hydration, dry: status.dry, flowing: status.covered }
      : { level, dry: level < 0.25, flowing: playing && level >= 0.6 }];
  }));
}

/** Years worth offering: this year, next, the owner's active year, and any year with activity. */
export function treeYears(data: LifeData, focus: LifeFocusSummary | null, today: string, selected: number): number[] {
  const thisYear = Number(today.slice(0, 4));
  return [...new Set([thisYear, thisYear + 1, data.settings.active_year, selected,
    ...data.tasks.flatMap(task => (task.completed_date ? [Number(task.completed_date.slice(0, 4))] : [])),
    ...data.root_logs.map(log => Number(log.date.slice(0, 4))),
    ...data.reviews.map(review => Number(review.date.slice(0, 4))),
    ...(focus?.days.map(day => Number(day.date.slice(0, 4))) ?? [])])].filter(Number.isFinite).sort();
}

/** True when `kind`/`id` is part of what the active selection touches, so everything else can dim (the web's `related`). */
export function related(model: TreeModel, active: TreeNode | null | undefined, kind: "branch" | "root", id: string): boolean {
  if (!active) return true;
  if (active.kind === "root") {
    if (kind === "root") return active.id === id;
    const root = model.roots.find(item => item.root.id === active.id)?.root;
    return Boolean(root && feedsBranch(root, id));
  }
  const branchId = active.kind === "leaf" ? active.branchId : active.id;
  if (kind === "branch") return branchId === id;
  const root = model.roots.find(item => item.root.id === id)?.root;
  return Boolean(root && feedsBranch(root, branchId));
}

export const sameNode = (a: TreeNode | null, b: TreeNode) => a?.kind === b.kind && a.id === b.id;

export { daysInYear };
