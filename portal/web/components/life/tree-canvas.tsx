import React from "react";
import type { TreeEvent, TreeModel } from "../../lib/life/analytics";
import { feedsBranch } from "../../lib/life/analytics";
import {
  ELEVATION_COMPACT, ELEVATION_WIDE, RINGS, arcPath, canopyArc, clamp, elevationBranches, elevationRoots, leafPath,
  pointAt, polar, ribbon, ringRadius, ringSpines, rootlets, sectorAngle, slice, smoothPath, starPath, twigs,
  type Strand, type Twig
} from "../../lib/life/tree-geometry";
import { LIFE_COLORS, type LifeColor } from "../../lib/life/types";

export type TreeMode = "dark" | "light";
export type TreeNode =
  | { kind: "branch"; id: string }
  | { kind: "root"; id: string }
  | { kind: "leaf"; id: string; branchId: string };
export type RootLevel = { level: number; dry: boolean; flowing: boolean };
export type TreePulse = { key: number; branchIds: string[]; rootIds: string[] };

/** Hex values rather than CSS variables, so an exported SVG or PNG stands on its own. */
export const TREE_PALETTE = {
  dark: { bg: "#131517", ink: "#f2f1ed", soft: "#b3b8b6", muted: "#8b908f", line: "#383e46", faint: "#262a2f", wood: "#8a8d85", core: "#fff7e6" },
  light: { bg: "#faf9f5", ink: "#141514", soft: "#55584f", muted: "#6c6f66", line: "#cbc8bd", faint: "#e6e3d9", wood: "#6f7067", core: "#fffdf5" }
} as const;

export const treeColor = (color: LifeColor, mode: TreeMode) => LIFE_COLORS[color][mode];

export type TreeFonts = { ui: string; num: string };
const CSS_FONTS: TreeFonts = { ui: "var(--font-ui)", num: "var(--font-num)" };

type SceneProps = {
  model: TreeModel;
  levels: Record<string, RootLevel>;
  progress: number;
  mode: TreeMode;
  active?: TreeNode | null;
  selectedId?: string | null;
  pulse?: TreePulse | null;
  onHover?: (node: TreeNode | null) => void;
  onSelect?: (node: TreeNode) => void;
  fonts?: TreeFonts;
  still?: boolean;
};

const DRY: RootLevel = { level: 0, dry: true, flowing: false };

function related(model: TreeModel, active: TreeNode | null | undefined, kind: "branch" | "root", id: string): boolean {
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

/** Pointer, focus, and keyboard wiring shared by every limb. */
function limbProps(node: TreeNode, label: string, onHover: SceneProps["onHover"], onSelect: SceneProps["onSelect"]) {
  if (!onHover || !onSelect) return {};
  return {
    tabIndex: 0,
    role: "button",
    "aria-label": label,
    onPointerEnter: () => onHover(node),
    onFocus: () => onHover(node),
    onBlur: () => onHover(null),
    onClick: () => onSelect(node),
    onKeyDown: (event: React.KeyboardEvent) => {
      if (event.key !== "Enter" && event.key !== " ") return;
      event.preventDefault();
      onSelect(node);
    }
  };
}

const degrees = (radians: number) => radians * 180 / Math.PI;

function Foliage({ items, color, mode, branchId, scale, selectedId, onHover, onSelect }: {
  items: Twig[]; color: string; mode: TreeMode; branchId: string; scale: number; selectedId?: string | null;
  onHover?: SceneProps["onHover"]; onSelect?: SceneProps["onSelect"];
}) {
  const palette = TREE_PALETTE[mode];
  const leafNode = (event: TreeEvent): TreeNode => ({ kind: "leaf", id: event.id, branchId });
  return <>
    {items.map(twig => <path key={twig.id} d={twig.path} fill="none" stroke={color} strokeOpacity={0.75}
      strokeWidth={1.25 * scale} strokeLinecap="round" className="lf-twig" />)}
    {items.map(twig => twig.leaves.map(({ event, point, angle, scale: size }) => {
      const star = event.milestone;
      return <g key={event.id} transform={`translate(${point.x.toFixed(1)} ${point.y.toFixed(1)})`} className="lf-node"
        onPointerEnter={onHover && (() => onHover(leafNode(event)))}
        onClick={onSelect && (click => { click.stopPropagation(); onSelect(leafNode(event)); })}>
        {onHover && <circle r={11 * scale} fill="transparent" />}
        {selectedId === event.id && <circle r={(star ? 17 : 13) * scale} fill="none" stroke={palette.ink} strokeWidth={1} strokeDasharray="2 3" />}
        <g className="lf-sprout">
          {star ? <>
            <circle r={13 * scale} fill={color} opacity={mode === "dark" ? 0.2 : 0.14} />
            <path d={starPath(11 * scale)} fill={color} />
            <circle r={2.6 * scale} fill={palette.core} />
          </> : <g transform={`rotate(${degrees(angle).toFixed(1)}) scale(${(size * scale).toFixed(3)})`}>
            <path d={leafPath(13)} fill={color} fillOpacity={0.86} />
            <path d="M2 0H10" stroke={palette.bg} strokeWidth={0.7} strokeOpacity={0.6} />
          </g>}
        </g>
      </g>;
    }))}
  </>;
}

const grown = (items: Twig[], progress: number) => items.filter(twig => twig.at <= progress + 1e-6);
const countLeaves = (items: Twig[]) => items.reduce((sum, twig) => sum + twig.leaves.length + twig.hidden, 0);
/** A new year still shows a small living tree, not a bare trunk. */
const SAPLING = 0.1;
const shorten = (name: string, max: number) => name.length > max ? `${name.slice(0, max - 1).trimEnd()}…` : name;

/** Continuous path from a root tip, up the trunk, to the end of the bough it feeds. */
function flowPath(root: Strand | null, branch: Strand, progress: number): string {
  const below = root ? [...root.base, ...root.year].reverse() : [];
  return smoothPath([...below, ...branch.base, ...slice(branch.year, 0, Math.max(0.02, progress))]);
}

export function ElevationTree({ compact = false, ...props }: SceneProps & { compact?: boolean }) {
  const { model, levels, progress, mode, active, selectedId, pulse, onHover, onSelect, fonts = CSS_FONTS } = props;
  const layout = compact ? ELEVATION_COMPACT : ELEVATION_WIDE;
  const palette = TREE_PALETTE[mode];
  const count = model.branches.length;
  const scale = compact ? 1.12 : count > 9 ? 0.86 : 1;
  const font = compact ? 17 : 13.5;
  const small = compact ? 14 : 11;
  const strands = React.useMemo(() => elevationBranches(count, layout), [count, layout]);
  const roots = React.useMemo(() => elevationRoots(model.roots.length, layout), [model.roots.length, layout]);
  const foliage = React.useMemo(() => model.branches.map((item, index) =>
    twigs(item.events, strands[index], { min: 17, max: compact ? 48 : 66 })), [model.branches, strands, compact]);
  const capillaries = React.useMemo(() => model.roots.map((item, index) =>
    rootlets(item.monthly, roots[index], compact ? 24 : 30)), [model.roots, roots, compact]);
  const head = !compact && count > 8 ? 34 : 0;
  const trunk = Math.max(9, 74 / Math.max(3, count));
  const uid = React.useId().replace(/[^a-zA-Z0-9]/g, "");
  const pulses = pulse ? [
    ...model.roots.flatMap(({ root }, below) => pulse.rootIds.includes(root.id)
      ? model.branches.flatMap(({ branch }, above) => feedsBranch(root, branch.id)
        ? [{ d: flowPath(roots[below], strands[above], progress), color: root.color }] : []) : []),
    ...model.branches.flatMap(({ branch }, above) => pulse.branchIds.includes(branch.id)
      ? [{ d: flowPath(null, strands[above], progress), color: branch.color }] : [])
  ] : [];

  return <svg viewBox={`0 ${-head} ${layout.width} ${layout.height + head}`} className="lf-tree-svg" role="group"
    aria-label={`${model.year} tree, elevation view`} onPointerLeave={onHover && (() => onHover(null))}>
    <defs>
      {model.branches.map(({ branch }, index) => <linearGradient key={branch.id} id={`${uid}b${index}`} gradientUnits="userSpaceOnUse"
        x1={layout.cx} y1={layout.ground} x2={layout.cx} y2={layout.crown - layout.inner * 1.25}>
        <stop offset="0" stopColor={palette.wood} /><stop offset="0.12" stopColor={palette.wood} />
        <stop offset="0.85" stopColor={treeColor(branch.color, mode)} />
      </linearGradient>)}
      {model.roots.map(({ root }, index) => <linearGradient key={root.id} id={`${uid}r${index}`} gradientUnits="userSpaceOnUse"
        x1={layout.cx} y1={layout.ground - 10} x2={layout.cx} y2={layout.ground + 62}>
        <stop offset="0" stopColor={palette.wood} /><stop offset="1" stopColor={treeColor(root.color, mode)} />
      </linearGradient>)}
    </defs>

    <g fill="none">
      {Array.from({ length: 12 }, (_, month) => month + 1).map(month => <path key={month}
        d={smoothPath(canopyArc(layout, month / 12))} stroke={month % 3 === 0 ? palette.line : palette.faint}
        strokeWidth={1} strokeDasharray={month % 3 === 0 ? undefined : "1 5"} />)}
      {[1, 2, 3, 4].map(quarter => {
        const end = canopyArc(layout, quarter / 4)[48];
        return <text key={quarter} x={end.x} y={end.y + small + 5} textAnchor="middle"
          fill={palette.muted} fontFamily={fonts.num} fontSize={small}>{`Q${quarter}`}</text>;
      })}
    </g>

    <g>
      <line x1={0} x2={layout.width} y1={layout.ground} y2={layout.ground} stroke={palette.soft} strokeWidth={1} />
      <text x={compact ? 6 : 14} y={layout.ground - 8} fill={palette.soft} fontFamily={fonts.num} fontSize={small}>0.0</text>
      {[1, 2, 3].map(step => {
        const y = layout.ground + step * layout.depth / 3;
        return <g key={step}>
          <line x1={0} x2={compact ? 10 : 18} y1={y} y2={y} stroke={palette.line} />
          <line x1={layout.width - (compact ? 10 : 18)} x2={layout.width} y1={y} y2={y} stroke={palette.line} />
          <text x={compact ? 14 : 24} y={y + 4} fill={palette.muted} fontFamily={fonts.num} fontSize={small}>{`−${step}.0`}</text>
        </g>;
      })}
      {!compact && Array.from({ length: 24 }, (_, step) => <line key={step} x1={step * 50 + 25} x2={step * 50 + 25}
        y1={layout.ground} y2={layout.ground + (step % 4 === 0 ? 7 : 4)} stroke={palette.line} />)}
    </g>

    <clipPath id={`${uid}soil`}><rect x={0} y={layout.ground} width={layout.width} height={layout.height - layout.ground} /></clipPath>
    <g clipPath={`url(#${uid}soil)`}>{model.roots.map(({ root }, index) => {
      const state = levels[root.id] ?? DRY;
      const color = treeColor(root.color, mode);
      const line = [...roots[index].base, ...roots[index].year.slice(1)];
      const tip = roots[index].year[roots[index].year.length - 1];
      const width = 5 + 7 * state.level;
      const percent = `${Math.round(state.level * 100)}%`;
      return <g key={root.id} className="lf-limb" opacity={related(model, active, "root", root.id) ? 1 : 0.16}
        {...limbProps({ kind: "root", id: root.id }, `${root.name}, ${percent} hydrated`, onHover, onSelect)}>
        {onHover && <path d={smoothPath(line)} fill="none" stroke="transparent" strokeWidth={26} />}
        <g opacity={state.dry ? 0.42 : 1}>
          {capillaries[index].map((item, at) => <path key={at} d={item.path} fill="none" stroke={color}
            strokeWidth={1.1} strokeLinecap="round" strokeOpacity={0.28 + item.level * 0.5} />)}
          <path d={ribbon(line, t => Math.max(1.3, 15 * (1 - t) ** 2.4 + width * (1 - t) ** 0.8))} fill={`url(#${uid}r${index})`} />
        </g>
        {state.flowing && !props.still && <path d={smoothPath([...line].reverse())} fill="none" stroke={palette.core} strokeWidth={1.6}
          strokeLinecap="round" strokeDasharray="3 17" strokeOpacity={0.88} className="lf-flow" />}
        <circle cx={tip.x} cy={tip.y} r={compact ? 12 : 4} fill={state.dry ? palette.bg : color} stroke={color} strokeWidth={1.4} />
        {compact ? <text x={tip.x} y={tip.y + 5} textAnchor="middle" fill={state.dry ? palette.soft : palette.bg}
          fontFamily={fonts.num} fontWeight={700} fontSize={13}>{`R${index + 1}`}</text> : <>
          <text x={tip.x} y={tip.y + 22} textAnchor="middle" fill={palette.ink} fontFamily={fonts.ui} fontWeight={600} fontSize={font}>{shorten(root.name, 26)}</text>
          <text x={tip.x} y={tip.y + 38} textAnchor="middle" fill={state.dry ? palette.muted : color} fontFamily={fonts.num} fontSize={small}>
            {state.dry ? `${percent} · dry` : percent}</text>
        </>}
      </g>;
    })}</g>

    {model.branches.map(({ branch }, index) => {
      const color = treeColor(branch.color, mode);
      const { base, year } = strands[index];
      const limb = [...base, ...slice(year, 0, Math.max(SAPLING, progress)).slice(1)];
      const share = base.length / limb.length;
      const visible = grown(foliage[index], progress);
      const total = countLeaves(visible);
      const tip = pointAt(year, 1);
      const stagger = !compact && count > 8 && index % 2 === 1 ? 30 : 0;
      return <g key={branch.id} className="lf-limb" opacity={related(model, active, "branch", branch.id) ? 1 : 0.13}>
        <g {...limbProps({ kind: "branch", id: branch.id }, `${branch.name}, ${total} completed in ${model.year}`, onHover, onSelect)}>
          <path d={smoothPath(year)} fill="none" stroke={color} strokeOpacity={0.42} strokeWidth={1} strokeDasharray="2 6" />
          {onHover && <path d={smoothPath([...base, ...year.slice(1)])} fill="none" stroke="transparent" strokeWidth={24} />}
          <path fill={`url(#${uid}b${index})`} stroke={palette.bg} strokeWidth={1.1} d={ribbon(limb, t => {
            const bough = 12 * scale;
            if (t < share) return 1.1 + bough + (trunk - bough) * (1 - t / share) ** 1.5;
            const out = (t - share) / (1 - share);
            return 1.1 + Math.max(1.6, bough * (1 - out) ** 1.05 * (1 - 0.3 * out));
          })} />
        </g>
        <Foliage items={visible} color={color} mode={mode} branchId={branch.id} scale={scale}
          selectedId={selectedId} onHover={onHover} onSelect={onSelect} />
        {compact ? <g pointerEvents="none">
          <circle cx={tip.x} cy={tip.y - 15} r={13} fill={palette.bg} stroke={color} strokeWidth={1.4} />
          <text x={tip.x} y={tip.y - 10} textAnchor="middle" fill={palette.ink} fontFamily={fonts.num} fontWeight={700} fontSize={14}>{index + 1}</text>
        </g> : <g pointerEvents="none" transform={`translate(${clamp(tip.x + (tip.x - layout.width / 2) * 0.07, 74, layout.width - 74).toFixed(1)} ${(tip.y - 42 - stagger).toFixed(1)})`} textAnchor="middle"
          stroke={palette.bg} strokeWidth={5} strokeLinejoin="round" paintOrder="stroke">
          <text fill={palette.ink} fontFamily={fonts.ui} fontWeight={600} fontSize={font}>{shorten(branch.name, count > 8 ? 15 : 24)}</text>
          <text y={16} fill={color} fontFamily={fonts.num} fontSize={small}>{total}</text>
        </g>}
      </g>;
    })}

    {pulses.map((item, index) => <path key={`${pulse!.key}-${index}`} d={item.d} pathLength={1} fill="none" className="lf-pulse"
      stroke={mode === "dark" ? palette.core : treeColor(item.color, mode)} strokeWidth={3.4} strokeLinecap="round" />)}
  </svg>;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

export function YearRings({ compact = false, ...props }: SceneProps & { compact?: boolean }) {
  const { model, levels, progress, mode, active, selectedId, pulse, onHover, onSelect, fonts = CSS_FONTS } = props;
  const layout = RINGS;
  const palette = TREE_PALETTE[mode];
  const c = layout.center;
  const count = model.branches.length;
  const scale = compact ? 1.3 : count > 9 ? 0.86 : 1.02;
  const small = compact ? 19 : 11.5;
  const spines = React.useMemo(() => ringSpines(count, layout), [count, layout]);
  const foliage = React.useMemo(() => model.branches.map((item, index) =>
    twigs(item.events, spines[index], { min: 15, max: 74 })), [model.branches, spines]);
  const activity = React.useMemo(() => {
    const months = Array<number>(12).fill(0);
    for (const item of model.branches) for (const event of item.events) months[Math.min(11, Math.floor(event.at * 12))] += event.milestone ? 2 : 1;
    const peak = Math.max(1, ...months);
    return months.map(value => value / peak);
  }, [model.branches]);
  const uid = React.useId().replace(/[^a-zA-Z0-9]/g, "");
  const step = (layout.reach - layout.inner) / 12;
  const average = model.roots.length
    ? model.roots.reduce((sum, item) => sum + (levels[item.root.id]?.level ?? 0), 0) / model.roots.length : 0;
  const slot = 360 / Math.max(1, model.roots.length);
  const seam = -90 - 180 / Math.max(1, count);

  return <svg viewBox={compact ? "20 20 960 960" : `0 0 ${layout.size} ${layout.size}`} className="lf-tree-svg" role="group"
    aria-label={`${model.year} tree, year rings view`} onPointerLeave={onHover && (() => onHover(null))}>
    <defs>
      <radialGradient id={`${uid}core`}>
        <stop offset="0" stopColor={palette.core} stopOpacity={mode === "dark" ? 0.16 : 0.9} />
        <stop offset="1" stopColor={palette.core} stopOpacity="0" />
      </radialGradient>
    </defs>

    <g fill="none">
      {activity.map((level, month) => <circle key={`fill${month}`} cx={c} cy={c} r={ringRadius(layout, (month + 0.5) / 12)}
        strokeWidth={step - 1.5} stroke={palette.wood} strokeOpacity={month / 12 < progress ? 0.025 + 0.13 * level : 0} />)}
      {Array.from({ length: 13 }, (_, month) => <circle key={month} cx={c} cy={c} r={ringRadius(layout, month / 12)}
        stroke={month % 3 === 0 ? palette.line : palette.faint} strokeWidth={1}
        strokeDasharray={month / 12 > progress + 1 / 12 ? "2 6" : undefined} />)}
      {Array.from({ length: 72 }, (_, tick) => {
        const from = polar(c, layout.reach + 2, tick * 5);
        const to = polar(c, layout.reach + (tick % 6 === 0 ? 9 : 5), tick * 5);
        return <line key={tick} x1={from.x.toFixed(1)} y1={from.y.toFixed(1)} x2={to.x.toFixed(1)} y2={to.y.toFixed(1)} stroke={palette.line} />;
      })}
    </g>
    {MONTHS.map((month, index) => {
      if (compact && index % 3 !== 0) return null;
      const point = polar(c, ringRadius(layout, (index + 0.5) / 12), seam);
      return <text key={month} x={point.x} y={point.y + small * 0.35} textAnchor="middle" fill={index / 12 < progress ? palette.soft : palette.muted}
        stroke={palette.bg} strokeWidth={4} paintOrder="stroke" fontFamily={fonts.num} fontSize={small * 0.92}>{month}</text>;
    })}

    {model.branches.map(({ branch }, index) => {
      const color = treeColor(branch.color, mode);
      const { base, year } = spines[index];
      const visible = grown(foliage[index], progress);
      const total = countLeaves(visible);
      const angle = sectorAngle(index, count);
      const flip = Math.sin(angle * Math.PI / 180) > 0.2;
      const half = Math.min(80, 180 / count - 1);
      const radius = layout.reach + (flip ? 75 : 64);
      const tip = polar(c, layout.reach + 48, angle);
      return <g key={branch.id} className="lf-limb" opacity={related(model, active, "branch", branch.id) ? 1 : 0.13}>
        <g {...limbProps({ kind: "branch", id: branch.id }, `${branch.name}, ${total} completed in ${model.year}`, onHover, onSelect)}>
          <path d={smoothPath(year)} fill="none" stroke={color} strokeOpacity={0.4} strokeWidth={1} strokeDasharray="2 6" />
          {onHover && <path d={smoothPath(year)} fill="none" stroke="transparent" strokeWidth={26} />}
          <path fill={color} d={ribbon([...base, ...slice(year, 0, Math.max(SAPLING, progress)).slice(1)],
            t => Math.max(1.4, 8.5 * scale * (1 - t) ** 0.8))} />
          {compact ? <g>
            <circle cx={tip.x} cy={tip.y} r={18} fill={palette.bg} stroke={color} strokeWidth={1.8} />
            <text x={tip.x} y={tip.y + 7} textAnchor="middle" fill={palette.ink} fontFamily={fonts.num} fontWeight={700} fontSize={20}>{index + 1}</text>
          </g> : <>
            <path id={`${uid}t${index}`} d={flip ? arcPath(c, radius, angle + half, angle - half) : arcPath(c, radius, angle - half, angle + half)} fill="none" />
            <text textAnchor="middle" fontFamily={fonts.ui} fontWeight={600} fontSize={14} fill={palette.ink}>
              <textPath href={`#${uid}t${index}`} startOffset="50%">
                {shorten(branch.name, count > 8 ? 16 : 28)}
                <tspan dx={8} fill={color} fontFamily={fonts.num} fontWeight={500} fontSize={12}>{total}</tspan>
              </textPath>
            </text>
          </>}
        </g>
        <Foliage items={visible} color={color} mode={mode} branchId={branch.id} scale={scale}
          selectedId={selectedId} onHover={onHover} onSelect={onSelect} />
      </g>;
    })}

    <circle cx={c} cy={c} r={layout.inner - 14} fill={palette.bg} />
    <circle cx={c} cy={c} r={layout.inner - 14} fill={`url(#${uid}core)`} />
    {model.roots.map(({ root }, index) => {
      const state = levels[root.id] ?? DRY;
      const color = treeColor(root.color, mode);
      const from = -90 + index * slot + 5;
      const span = slot - 10;
      return <g key={root.id} className="lf-limb" fill="none" strokeLinecap="round"
        opacity={related(model, active, "root", root.id) ? (state.dry ? 0.55 : 1) : 0.16}
        {...limbProps({ kind: "root", id: root.id }, `${root.name}, ${Math.round(state.level * 100)}% hydrated`, onHover, onSelect)}>
        <path d={arcPath(c, 66, from, from + span)} stroke={color} strokeOpacity={0.22} strokeWidth={10} />
        {state.level > 0.02 && <path d={arcPath(c, 66, from, from + span * Math.min(1, state.level))} stroke={color} strokeWidth={10} />}
      </g>;
    })}
    <text x={c} y={c + (compact ? 11 : 6)} textAnchor="middle" fill={palette.ink} fontFamily={fonts.num} fontWeight={600}
      fontSize={compact ? 34 : 25}>{Math.round(average * 100)}%</text>
    {!compact && <text x={c} y={c + 24} textAnchor="middle" fill={palette.muted} fontFamily={fonts.ui} fontSize={11.5}>Roots</text>}

    {pulse && model.branches.map(({ branch }, index) => {
      const hit = pulse.branchIds.includes(branch.id) || model.roots.some(({ root }) => pulse.rootIds.includes(root.id) && feedsBranch(root, branch.id));
      return hit && <path key={`${pulse.key}-${branch.id}`} d={flowPath(null, spines[index], progress)} pathLength={1} fill="none" className="lf-pulse"
        stroke={mode === "dark" ? palette.core : treeColor(branch.color, mode)} strokeWidth={3.4} strokeLinecap="round" />;
    })}
  </svg>;
}

export const POSTER = { width: 1600, height: 2000 };

export function YearPoster({ view, ...scene }: Omit<SceneProps, "onHover" | "onSelect" | "pulse" | "active"> & { view: "elevation" | "year_rings" }) {
  const { model, mode, fonts = CSS_FONTS } = scene;
  const palette = TREE_PALETTE[mode];
  const events = model.branches.flatMap(item => item.events).filter(event => event.at <= scene.progress + 1e-6);
  const stats = [
    [events.length, "Leaves"],
    [events.filter(event => event.milestone).length, "Blossoms"],
    [model.roots.reduce((sum, item) => sum + item.total, 0), "Waterings"],
    [model.branches.length, "Branches"]
  ] as const;
  const art = view === "elevation" ? { x: 40, y: 330, width: 1520, height: 1115 } : { x: 160, y: 250, width: 1280, height: 1280 };
  const columns = Math.max(3, Math.ceil(model.branches.length / 3));
  return <svg xmlns="http://www.w3.org/2000/svg" viewBox={`0 0 ${POSTER.width} ${POSTER.height}`} width={POSTER.width} height={POSTER.height}
    role="img" aria-label={`${model.year} year poster`}>
    <rect width={POSTER.width} height={POSTER.height} fill={palette.bg} />
    <text x={80} y={214} fill={palette.ink} fontFamily={fonts.ui} fontWeight={700} fontSize={148} letterSpacing={-5}>{model.year}</text>
    <svg {...art} viewBox={view === "elevation" ? "0 0 1200 880" : "0 0 1000 1000"}>
      {view === "elevation" ? <ElevationTree {...scene} fonts={fonts} still /> : <YearRings {...scene} fonts={fonts} still />}
    </svg>
    <line x1={88} x2={1512} y1={1580} y2={1580} stroke={palette.soft} />
    {stats.map(([value, label], index) => <g key={label} transform={`translate(${88 + index * 364} 1676)`}>
      <text fill={palette.ink} fontFamily={fonts.num} fontWeight={600} fontSize={68} letterSpacing={-2}>{value}</text>
      <text y={42} fill={palette.soft} fontFamily={fonts.ui} fontWeight={500} fontSize={26}>{label}</text>
    </g>)}
    <line x1={88} x2={1512} y1={1768} y2={1768} stroke={palette.line} />
    {model.branches.map(({ branch }, index) => <g key={branch.id}
      transform={`translate(${88 + (index % columns) * (1424 / columns)} ${1828 + Math.floor(index / columns) * 48})`}>
      <circle cx={8} cy={-8} r={8} fill={treeColor(branch.color, mode)} />
      <text x={30} fill={palette.ink} fontFamily={fonts.ui} fontWeight={500} fontSize={25}>{shorten(branch.name, columns > 3 ? 20 : 30)}</text>
    </g>)}
  </svg>;
}
