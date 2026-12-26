/**
 * The Life tree as SVG, ported from the web app's `tree-canvas.tsx` onto react-native-svg. The geometry, palette and layout
 * numbers come from the same shared modules, and phones use the web's own `compact` variants (numbered labels, a taller
 * canvas). Differences from the web: tapping replaces hovering, and there are no animations (flow and pulse effects).
 */
import { memo, useId, useMemo } from "react";
import Svg, { ClipPath, Circle, Defs, G, Line, LinearGradient, Path, RadialGradient, Rect, Stop, Text as SvgText } from "react-native-svg";
import { feedsBranch, type TreeModel } from "atlas-life/analytics";
import {
  ELEVATION_COMPACT, RINGS, arcPath, canopyArc, elevationBranches, elevationRoots, leafPath, pointAt, polar, ribbon, ringRadius,
  ringSpines, rootlets, sectorAngle, slice, smoothPath, starPath, twigs, type Twig
} from "atlas-life/tree-geometry";
import { LIFE_COLORS, type LifeColor } from "atlas-life/types";
import { PulsePath, Sprout } from "@/components/life/tree-effects";
import { related, TREE_PALETTE, type RootLevel, type TreeNode } from "@/lib/life-tree";
import { flowPoints, pathLength, type TreePulse } from "@/lib/tree-motion";
import { numFamily } from "@/theme/fonts";

type Mode = "dark" | "light";
type Props = {
  model: TreeModel; levels: Record<string, RootLevel>; progress: number; mode: Mode; active?: TreeNode | null; selectedId?: string | null; onSelect: (node: TreeNode) => void;
  /** The growth to celebrate: a pulse up the tree and a sprout for each new leaf. Only passed while effects should play. */
  pulse?: TreePulse | null; sprouting?: ReadonlySet<string>;
};

const DRY: RootLevel = { level: 0, dry: true, flowing: false };
const SAPLING = 0.1;
const treeColor = (color: LifeColor, mode: Mode) => LIFE_COLORS[color][mode];
const shorten = (name: string, max: number) => (name.length > max ? `${name.slice(0, max - 1).trimEnd()}…` : name);
const grown = (items: Twig[], progress: number) => items.filter(twig => twig.at <= progress + 1e-6);
const countLeaves = (items: Twig[]) => items.reduce((sum, twig) => sum + twig.leaves.length + twig.hidden, 0);
const degrees = (radians: number) => (radians * 180) / Math.PI;
const HIT = "transparent";

function Foliage({ items, color, mode, branchId, scale, selectedId, onSelect, sprouting }: { items: Twig[]; color: string; mode: Mode; branchId: string; scale: number; selectedId?: string | null; onSelect: (node: TreeNode) => void; sprouting?: ReadonlySet<string> }) {
  const palette = TREE_PALETTE[mode];
  return <>
    {items.map(twig => <Path key={twig.id} d={twig.path} fill="none" stroke={color} strokeOpacity={0.75} strokeWidth={1.25 * scale} strokeLinecap="round" />)}
    {items.map(twig => twig.leaves.map(({ event, point, angle, scale: size }) => {
      const star = event.milestone;
      return (
        <G key={event.id} transform={`translate(${point.x.toFixed(1)} ${point.y.toFixed(1)})`} onPress={() => onSelect({ kind: "leaf", id: event.id, branchId })}>
          <Circle r={14 * scale} fill={HIT} />
          {selectedId === event.id && <Circle r={(star ? 17 : 13) * scale} fill="none" stroke={palette.ink} strokeWidth={1} strokeDasharray="2 3" />}
          <Sprout animate={sprouting?.has(event.id) ?? false}>
            {star ? <>
              <Circle r={13 * scale} fill={color} opacity={mode === "dark" ? 0.2 : 0.14} />
              <Path d={starPath(11 * scale)} fill={color} />
              <Circle r={2.6 * scale} fill={palette.core} />
            </> : <G transform={`rotate(${degrees(angle).toFixed(1)}) scale(${(size * scale).toFixed(3)})`}>
              <Path d={leafPath(13)} fill={color} fillOpacity={0.86} />
              <Path d="M2 0H10" stroke={palette.bg} strokeWidth={0.7} strokeOpacity={0.6} />
            </G>}
          </Sprout>
        </G>
      );
    }))}
  </>;
}

export const ElevationTree = memo(function ElevationTree({ model, levels, progress, mode, active, selectedId, onSelect, pulse, sprouting }: Props) {
  const layout = ELEVATION_COMPACT;
  const palette = TREE_PALETTE[mode];
  const count = model.branches.length;
  const scale = 1.12, small = 14;
  const strands = useMemo(() => elevationBranches(count, layout), [count, layout]);
  const roots = useMemo(() => elevationRoots(model.roots.length, layout), [model.roots.length, layout]);
  const foliage = useMemo(() => model.branches.map((item, index) => twigs(item.events, strands[index], { min: 17, max: 48 })), [model.branches, strands]);
  const capillaries = useMemo(() => model.roots.map((item, index) => rootlets(item.monthly, roots[index], 24)), [model.roots, roots]);
  const trunk = Math.max(9, 74 / Math.max(3, count));
  // Each pulse runs from a watered root's tip, up the trunk, to every branch it feeds; a finished task pulses its own bough.
  const pulses = useMemo(() => {
    if (!pulse) return [];
    const make = (root: number | null, above: number, tint: LifeColor) => {
      const points = flowPoints(root === null ? null : roots[root], strands[above], progress);
      return { d: smoothPath(points), length: pathLength(points), color: tint };
    };
    return [
      ...model.roots.flatMap(({ root }, below) => pulse.rootIds.includes(root.id)
        ? model.branches.flatMap(({ branch }, above) => (feedsBranch(root, branch.id) ? [make(below, above, root.color)] : [])) : []),
      ...model.branches.flatMap(({ branch }, above) => (pulse.branchIds.includes(branch.id) ? [make(null, above, branch.color)] : []))
    ];
  }, [pulse, model, roots, strands, progress]);
  const uid = useId().replace(/[^a-zA-Z0-9]/g, "");
  const num = numFamily(400), numBold = numFamily(700);

  return (
    <Svg width="100%" viewBox={`0 0 ${layout.width} ${layout.height}`} style={{ aspectRatio: layout.width / layout.height }} accessibilityLabel={`${model.year} tree, elevation view`}>
      <Defs>
        {model.branches.map(({ branch }, index) => (
          <LinearGradient key={branch.id} id={`${uid}b${index}`} gradientUnits="userSpaceOnUse" x1={layout.cx} y1={layout.ground} x2={layout.cx} y2={layout.crown - layout.inner * 1.25}>
            <Stop offset="0" stopColor={palette.wood} /><Stop offset="0.12" stopColor={palette.wood} /><Stop offset="0.85" stopColor={treeColor(branch.color, mode)} />
          </LinearGradient>
        ))}
        {model.roots.map(({ root }, index) => (
          <LinearGradient key={root.id} id={`${uid}r${index}`} gradientUnits="userSpaceOnUse" x1={layout.cx} y1={layout.ground - 10} x2={layout.cx} y2={layout.ground + 62}>
            <Stop offset="0" stopColor={palette.wood} /><Stop offset="1" stopColor={treeColor(root.color, mode)} />
          </LinearGradient>
        ))}
        <ClipPath id={`${uid}soil`}><Rect x={0} y={layout.ground} width={layout.width} height={layout.height - layout.ground} /></ClipPath>
      </Defs>

      <G fill="none">
        {Array.from({ length: 12 }, (_, month) => month + 1).map(month => (
          <Path key={month} d={smoothPath(canopyArc(layout, month / 12))} stroke={month % 3 === 0 ? palette.line : palette.faint} strokeWidth={1} strokeDasharray={month % 3 === 0 ? undefined : "1 5"} />
        ))}
        {[1, 2, 3, 4].map(quarter => {
          const end = canopyArc(layout, quarter / 4)[48];
          return <SvgText key={quarter} x={end.x} y={end.y + small + 5} textAnchor="middle" fill={palette.muted} fontFamily={num} fontSize={small}>{`Q${quarter}`}</SvgText>;
        })}
      </G>

      <G>
        <Line x1={0} x2={layout.width} y1={layout.ground} y2={layout.ground} stroke={palette.soft} strokeWidth={1} />
        <SvgText x={6} y={layout.ground - 8} fill={palette.soft} fontFamily={num} fontSize={small}>0.0</SvgText>
        {[1, 2, 3].map(step => {
          const y = layout.ground + (step * layout.depth) / 3;
          return <G key={step}>
            <Line x1={0} x2={10} y1={y} y2={y} stroke={palette.line} />
            <Line x1={layout.width - 10} x2={layout.width} y1={y} y2={y} stroke={palette.line} />
            <SvgText x={14} y={y + 4} fill={palette.muted} fontFamily={num} fontSize={small}>{`−${step}.0`}</SvgText>
          </G>;
        })}
      </G>

      <G clipPath={`url(#${uid}soil)`}>
        {model.roots.map(({ root }, index) => {
          const state = levels[root.id] ?? DRY;
          const color = treeColor(root.color, mode);
          const line = [...roots[index].base, ...roots[index].year.slice(1)];
          const tip = roots[index].year[roots[index].year.length - 1];
          const width = 5 + 7 * state.level;
          return (
            <G key={root.id} opacity={related(model, active, "root", root.id) ? 1 : 0.16} onPress={() => onSelect({ kind: "root", id: root.id })}>
              <Path d={smoothPath(line)} fill="none" stroke={HIT} strokeWidth={30} />
              <G opacity={state.dry ? 0.42 : 1}>
                {capillaries[index].map((item, at) => <Path key={at} d={item.path} fill="none" stroke={color} strokeWidth={1.1} strokeLinecap="round" strokeOpacity={0.28 + item.level * 0.5} />)}
                <Path d={ribbon(line, t => Math.max(1.3, 15 * (1 - t) ** 2.4 + width * (1 - t) ** 0.8))} fill={`url(#${uid}r${index})`} />
              </G>
              <Circle cx={tip.x} cy={tip.y} r={12} fill={state.dry ? palette.bg : color} stroke={color} strokeWidth={1.4} />
              <SvgText x={tip.x} y={tip.y + 5} textAnchor="middle" fill={state.dry ? palette.soft : palette.bg} fontFamily={numBold} fontSize={13}>{`R${index + 1}`}</SvgText>
            </G>
          );
        })}
      </G>

      {model.branches.map(({ branch }, index) => {
        const color = treeColor(branch.color, mode);
        const { base, year } = strands[index];
        const limb = [...base, ...slice(year, 0, Math.max(SAPLING, progress)).slice(1)];
        const share = base.length / limb.length;
        const visible = grown(foliage[index], progress);
        const tip = pointAt(year, 1);
        return (
          <G key={branch.id} opacity={related(model, active, "branch", branch.id) ? 1 : 0.13}>
            <G onPress={() => onSelect({ kind: "branch", id: branch.id })}>
              <Path d={smoothPath(year)} fill="none" stroke={color} strokeOpacity={0.42} strokeWidth={1} strokeDasharray="2 6" />
              <Path d={smoothPath([...base, ...year.slice(1)])} fill="none" stroke={HIT} strokeWidth={28} />
              <Path fill={`url(#${uid}b${index})`} stroke={palette.bg} strokeWidth={1.1} d={ribbon(limb, t => {
                const bough = 12 * scale;
                if (t < share) return 1.1 + bough + (trunk - bough) * (1 - t / share) ** 1.5;
                const out = (t - share) / (1 - share);
                return 1.1 + Math.max(1.6, bough * (1 - out) ** 1.05 * (1 - 0.3 * out));
              })} />
            </G>
            <Foliage items={visible} color={color} mode={mode} branchId={branch.id} scale={scale} selectedId={selectedId} onSelect={onSelect} sprouting={sprouting} />
            <G pointerEvents="none">
              <Circle cx={tip.x} cy={tip.y - 15} r={13} fill={palette.bg} stroke={color} strokeWidth={1.4} />
              <SvgText x={tip.x} y={tip.y - 10} textAnchor="middle" fill={palette.ink} fontFamily={numBold} fontSize={14}>{index + 1}</SvgText>
            </G>
          </G>
        );
      })}
      {pulse && pulses.map((item, index) => <PulsePath key={`${pulse.key}-${index}`} d={item.d} length={item.length} color={mode === "dark" ? palette.core : treeColor(item.color, mode)} />)}
    </Svg>
  );
});

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

export const YearRings = memo(function YearRings({ model, levels, progress, mode, active, selectedId, onSelect, pulse, sprouting }: Props) {
  const layout = RINGS;
  const palette = TREE_PALETTE[mode];
  const c = layout.center;
  const count = model.branches.length;
  const scale = 1.3, small = 19;
  const spines = useMemo(() => ringSpines(count, layout), [count, layout]);
  const foliage = useMemo(() => model.branches.map((item, index) => twigs(item.events, spines[index], { min: 15, max: 74 })), [model.branches, spines]);
  const activity = useMemo(() => {
    const months = Array<number>(12).fill(0);
    for (const item of model.branches) for (const event of item.events) months[Math.min(11, Math.floor(event.at * 12))] += event.milestone ? 2 : 1;
    const peak = Math.max(1, ...months);
    return months.map(value => value / peak);
  }, [model.branches]);
  const pulses = useMemo(() => {
    if (!pulse) return [];
    return model.branches.flatMap(({ branch }, index) => {
      const hit = pulse.branchIds.includes(branch.id) || model.roots.some(({ root }) => pulse.rootIds.includes(root.id) && feedsBranch(root, branch.id));
      if (!hit) return [];
      const points = flowPoints(null, spines[index], progress);
      return [{ d: smoothPath(points), length: pathLength(points), color: branch.color }];
    });
  }, [pulse, model, spines, progress]);
  const uid = useId().replace(/[^a-zA-Z0-9]/g, "");
  const step = (layout.reach - layout.inner) / 12;
  const average = model.roots.length ? model.roots.reduce((sum, item) => sum + (levels[item.root.id]?.level ?? 0), 0) / model.roots.length : 0;
  const slot = 360 / Math.max(1, model.roots.length);
  const seam = -90 - 180 / Math.max(1, count);
  const num = numFamily(400), numBold = numFamily(700), numSemi = numFamily(600);

  return (
    <Svg width="100%" viewBox="20 20 960 960" style={{ aspectRatio: 1 }} accessibilityLabel={`${model.year} tree, year rings view`}>
      <Defs>
        <RadialGradient id={`${uid}core`}>
          <Stop offset="0" stopColor={palette.core} stopOpacity={mode === "dark" ? 0.16 : 0.9} />
          <Stop offset="1" stopColor={palette.core} stopOpacity={0} />
        </RadialGradient>
      </Defs>

      <G fill="none">
        {activity.map((level, month) => <Circle key={`fill${month}`} cx={c} cy={c} r={ringRadius(layout, (month + 0.5) / 12)} strokeWidth={step - 1.5} stroke={palette.wood} strokeOpacity={month / 12 < progress ? 0.025 + 0.13 * level : 0} />)}
        {Array.from({ length: 13 }, (_, month) => <Circle key={month} cx={c} cy={c} r={ringRadius(layout, month / 12)} stroke={month % 3 === 0 ? palette.line : palette.faint} strokeWidth={1} strokeDasharray={month / 12 > progress + 1 / 12 ? "2 6" : undefined} />)}
        {Array.from({ length: 72 }, (_, tick) => {
          const from = polar(c, layout.reach + 2, tick * 5);
          const to = polar(c, layout.reach + (tick % 6 === 0 ? 9 : 5), tick * 5);
          return <Line key={tick} x1={from.x.toFixed(1)} y1={from.y.toFixed(1)} x2={to.x.toFixed(1)} y2={to.y.toFixed(1)} stroke={palette.line} />;
        })}
      </G>
      {MONTHS.map((month, index) => {
        if (index % 3 !== 0) return null;
        const point = polar(c, ringRadius(layout, (index + 0.5) / 12), seam);
        const fill = index / 12 < progress ? palette.soft : palette.muted;
        return <G key={month}>
          <SvgText x={point.x} y={point.y + small * 0.35} textAnchor="middle" fill="none" stroke={palette.bg} strokeWidth={4} fontFamily={num} fontSize={small * 0.92}>{month}</SvgText>
          <SvgText x={point.x} y={point.y + small * 0.35} textAnchor="middle" fill={fill} fontFamily={num} fontSize={small * 0.92}>{month}</SvgText>
        </G>;
      })}

      {model.branches.map(({ branch }, index) => {
        const color = treeColor(branch.color, mode);
        const { base, year } = spines[index];
        const visible = grown(foliage[index], progress);
        const angle = sectorAngle(index, count);
        const tip = polar(c, layout.reach + 48, angle);
        return (
          <G key={branch.id} opacity={related(model, active, "branch", branch.id) ? 1 : 0.13}>
            <G onPress={() => onSelect({ kind: "branch", id: branch.id })}>
              <Path d={smoothPath(year)} fill="none" stroke={color} strokeOpacity={0.4} strokeWidth={1} strokeDasharray="2 6" />
              <Path d={smoothPath(year)} fill="none" stroke={HIT} strokeWidth={30} />
              <Path fill={color} d={ribbon([...base, ...slice(year, 0, Math.max(SAPLING, progress)).slice(1)], t => Math.max(1.4, 8.5 * scale * (1 - t) ** 0.8))} />
              <Circle cx={tip.x} cy={tip.y} r={18} fill={palette.bg} stroke={color} strokeWidth={1.8} />
              <SvgText x={tip.x} y={tip.y + 7} textAnchor="middle" fill={palette.ink} fontFamily={numBold} fontSize={20}>{index + 1}</SvgText>
            </G>
            <Foliage items={visible} color={color} mode={mode} branchId={branch.id} scale={scale} selectedId={selectedId} onSelect={onSelect} sprouting={sprouting} />
          </G>
        );
      })}

      <Circle cx={c} cy={c} r={layout.inner - 14} fill={palette.bg} />
      <Circle cx={c} cy={c} r={layout.inner - 14} fill={`url(#${uid}core)`} />
      {model.roots.map(({ root }, index) => {
        const state = levels[root.id] ?? DRY;
        const color = treeColor(root.color, mode);
        const from = -90 + index * slot + 5;
        const span = slot - 10;
        return (
          <G key={root.id} fill="none" strokeLinecap="round" opacity={related(model, active, "root", root.id) ? (state.dry ? 0.55 : 1) : 0.16} onPress={() => onSelect({ kind: "root", id: root.id })}>
            <Path d={arcPath(c, 66, from, from + span)} stroke={color} strokeOpacity={0.22} strokeWidth={14} />
            {state.level > 0.02 && <Path d={arcPath(c, 66, from, from + span * Math.min(1, state.level))} stroke={color} strokeWidth={14} />}
          </G>
        );
      })}
      <SvgText x={c} y={c + 11} textAnchor="middle" fill={palette.ink} fontFamily={numSemi} fontSize={34}>{`${Math.round(average * 100)}%`}</SvgText>
      {pulse && pulses.map((item, index) => <PulsePath key={`${pulse.key}-${index}`} d={item.d} length={item.length} color={mode === "dark" ? palette.core : treeColor(item.color, mode)} />)}
    </Svg>
  );
});


