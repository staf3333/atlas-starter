import Slider from "@react-native-community/slider";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useIsFocused } from "expo-router";
import { Pressable, ScrollView, StyleSheet, View } from "react-native";
import { buildRootToggleAction, dateAtProgress, feedsBranch, lastTouchedLabel, nextAction, rootStatuses, shortDate } from "atlas-life/analytics";
import { branchFocusStats, effectiveBranchLastTouched, formatBranchFocusLabel } from "atlas-life/focus-link";
import { rootRule, type LifeAction, type LifeData, type LifeFocusSummary, type TreeViewKind } from "atlas-life/types";
import { ElevationTree, YearRings } from "@/components/life/tree-scene";
import { Text } from "@/components/text";
import { Button, Card, Chip, Eyebrow, Notice } from "@/components/ui";
import { newId } from "@/lib/ids";
import { growthOf, growthSince, hasGrowth, PULSE_MS, shouldAnimate, type Growth, type TreePulse } from "@/lib/tree-motion";
import { useReduceMotion } from "@/lib/use-reduce-motion";
import { rootLevels, sameNode, TREE_PALETTE, treeSetup, treeYears, type TreeNode } from "@/lib/life-tree";
import { radius, space, useLifeColor, useTheme } from "@/theme";

const PLAY_MS = 9000;
const VIEWS: [TreeViewKind, string][] = [["elevation", "Elevation"], ["year_rings", "Year Rings"]];

type Props = { data: LifeData; focus: LifeFocusSummary | null; today: string; act: (action: LifeAction) => Promise<string | null>; /** False while another Life tab is showing; growth that happens meanwhile plays when the tree returns. */ active?: boolean };

export function TreeView({ data, focus, today, act, active: shown = true }: Props) {
  const t = useTheme();
  const tint = useLifeColor();
  const [view, setView] = useState<TreeViewKind>(data.settings.default_tree_view);
  const [year, setYear] = useState(data.settings.active_year);
  const [preview, setPreview] = useState(false);
  const [scrub, setScrub] = useState<number | null>(null);
  const [playing, setPlaying] = useState(false);
  const [selected, setSelected] = useState<TreeNode | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [pulse, setPulse] = useState<TreePulse | null>(null);
  const [sprouting, setSprouting] = useState<ReadonlySet<string>>(new Set());
  const seen = useRef<Growth | null>(null);
  const expiry = useRef<ReturnType<typeof setTimeout> | null>(null);
  const focused = useIsFocused();
  const reduceMotion = useReduceMotion();
  const visible = shown && focused;

  // A default changed in Settings or on another device moves the open tree with it.
  useEffect(() => setView(data.settings.default_tree_view), [data.settings.default_tree_view]);

  const setup = useMemo(() => treeSetup(data, year, today, focus, preview), [data, year, today, focus, preview]);
  const { model, demo, empty, end } = setup;
  const progress = Math.min(end, scrub ?? end);
  const live = progress >= end;
  const date = progress > 0 ? dateAtProgress(year, progress) : `${year}-01-01`;
  const levels = useMemo(() => rootLevels(setup, year, progress, demo ? null : focus, playing), [setup, year, progress, demo, focus, playing]);
  const years = useMemo(() => treeYears(data, focus, today, year), [data, focus, today, year]);
  const days = Math.round(365 + (year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0) ? 1 : 0));

  // Play Year: sweep from January to now. Updates are throttled so the SVG isn't rebuilt on every display frame.
  const frame = useRef<number | null>(null);
  useEffect(() => {
    if (!playing) return;
    const started = Date.now();
    let last = 0;
    const tick = () => {
      const now = Date.now();
      const next = (now - started) / PLAY_MS;
      if (next >= end) { setScrub(null); setPlaying(false); return; }
      if (now - last > 70) { last = now; setScrub(next); }
      frame.current = requestAnimationFrame(tick);
    };
    frame.current = requestAnimationFrame(tick);
    return () => { if (frame.current !== null) cancelAnimationFrame(frame.current); };
  }, [playing, end]);

  // New completions and waterings send a pulse up the tree and sprout their leaves. The comparison only advances while the
  // tree is on screen, so growth made on another tab (or another device, after a refresh) plays when you come back to it.
  useEffect(() => {
    if (!visible) return;
    const before = seen.current;
    seen.current = growthOf(data);
    if (!before) return;
    const grown = growthSince(before, data);
    if (!hasGrowth(grown)) return;
    setPulse(current => ({ key: (current?.key ?? 0) + 1, branchIds: grown.branchIds, rootIds: grown.rootIds }));
    setSprouting(new Set(grown.taskIds));
    // Once played, forget it, so scrubbing or switching tabs never replays a stale pulse.
    if (expiry.current) clearTimeout(expiry.current);
    expiry.current = setTimeout(() => { setPulse(null); setSprouting(new Set()); expiry.current = null; }, PULSE_MS + 200);
  }, [visible, data]);
  useEffect(() => () => { if (expiry.current) clearTimeout(expiry.current); }, []);

  const animate = shouldAnimate({ visible, live, scrubbing: playing, reduceMotion });

  const choose = (next: TreeViewKind) => {
    setView(next);
    if (next !== data.settings.default_tree_view) void act({ action: "update_settings", settings: { ...data.settings, default_tree_view: next } });
  };
  const pickYear = (next: number) => { setYear(next); setScrub(null); setPlaying(false); setSelected(null); };
  const select = useCallback((node: TreeNode) => setSelected(current => (sameNode(current, node) ? null : node)), []);
  const run = async (action: LifeAction) => setMessage(await act(action));

  const mode = t.scheme;
  const palette = TREE_PALETTE[mode];
  const scene = { model, levels, progress, mode, active: selected, selectedId: selected?.id ?? null, onSelect: select, pulse: animate ? pulse : null, sprouting: animate ? sprouting : undefined };
  const grownEvents = model.branches.flatMap(item => item.events).filter(event => event.at <= progress);
  const blossoms = grownEvents.filter(event => event.milestone).length;

  const branch = selected && selected.kind !== "root" ? model.branches.find(item => item.branch.id === (selected.kind === "leaf" ? selected.branchId : selected.id)) : undefined;
  const root = selected?.kind === "root" ? model.roots.find(item => item.root.id === selected.id) : undefined;
  const leaf = selected?.kind === "leaf" ? branch?.events.find(event => event.id === selected.id) : undefined;
  const task = branch && !demo ? nextAction(data, branch.branch.id) : null;
  const status = root && !demo ? rootStatuses(data, today, focus).find(item => item.root.id === root.root.id) : undefined;
  const plan = status ? buildRootToggleAction(status, today, newId("rootlog"), new Date().toISOString()) : null;

  const meta = { color: t.inkMuted, fontSize: 13 };
  let detail: React.ReactNode;
  if (leaf && branch) {
    detail = <>
      <Text style={{ color: t.ink, fontSize: 17, fontWeight: "600" }}>{leaf.milestone ? "★ " : ""}{leaf.title}</Text>
      <Text style={{ color: tint(branch.branch.color), fontSize: 14 }}>{branch.branch.name}</Text>
      <Text mono style={meta}>{leaf.milestone ? "Milestone · " : ""}{shortDate(leaf.date)}</Text>
    </>;
  } else if (branch) {
    const nourishing = model.roots.filter(item => feedsBranch(item.root, branch.branch.id));
    const touched = effectiveBranchLastTouched(branch.branch, demo ? null : focus);
    const focusLabel = demo ? null : formatBranchFocusLabel(branchFocusStats(branch.branch.id, focus, today));
    detail = <>
      <Text style={{ color: tint(branch.branch.color), fontSize: 17, fontWeight: "600" }}>{branch.branch.name}</Text>
      <Text style={meta}>Fed by {nourishing.map(item => item.root.name).join(", ") || "no roots yet"}</Text>
      {!demo && <Text style={meta}>Last touched {lastTouchedLabel(touched, today)}</Text>}
      {focusLabel && <Text style={meta}>Focus {focusLabel}</Text>}
      {task && <View style={{ marginTop: space.sm }}><Button variant="secondary" label={`Complete: ${task.title}`} onPress={() => run({ action: "complete_task", id: task.id, done: true, date: today })} /></View>}
    </>;
  } else if (root) {
    const rule = rootRule(root.root);
    detail = <>
      <Text style={{ color: tint(root.root.color), fontSize: 17, fontWeight: "600" }}>{root.root.name}</Text>
      {status?.autoSource && <Text mono style={meta}>Auto · {status.autoSource === "focus" ? "Focus" : "Weekly review"}</Text>}
      {rule ? <Text style={{ color: t.inkSecondary, fontSize: 14 }}>{rule}</Text> : null}
      <Text style={meta}>Feeds {root.root.feeds_branch_ids === "all" ? "every branch" : model.branches.filter(item => feedsBranch(root.root, item.branch.id)).map(item => item.branch.name).join(", ") || "no branches"}</Text>
      <Text mono style={meta}>{root.total} waterings in {year}</Text>
      {plan && <View style={{ marginTop: space.sm }}><Button variant="secondary" label={status?.wateredToday ? "Unwater today" : "Water today"} onPress={() => run(plan.action)} /></View>}
    </>;
  } else {
    detail = <>
      <Text style={{ color: t.ink, fontSize: 17, fontWeight: "600" }}>{shortDate(date)} <Text style={{ color: t.inkMuted, fontSize: 13 }}>{year}</Text></Text>
      <Text style={{ color: t.inkSecondary, fontSize: 14 }}>
        <Text mono>{grownEvents.length}</Text> {grownEvents.length === 1 ? "leaf" : "leaves"}, <Text mono>{blossoms}</Text> {blossoms === 1 ? "blossom" : "blossoms"}
      </Text>
      <Text style={meta}>{empty && !demo ? "Water a root or finish a task and it grows here." : "Tap a branch, root or leaf."}</Text>
    </>;
  }

  return (
    <View style={{ gap: space.md }}>
      <View style={s.row}>{VIEWS.map(([key, label]) => <Chip key={key} label={label} selected={view === key} onPress={() => choose(key)} />)}</View>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: space.sm }}>
        {years.map(option => <Chip key={option} label={String(option)} selected={option === year} onPress={() => pickYear(option)} />)}
        {empty && <Chip label={demo ? "Exit demo" : "Preview demo year"} selected={demo} onPress={() => { setPreview(!demo); setScrub(null); setSelected(null); }} />}
      </ScrollView>
      {message && <Notice tone="bad">{message}</Notice>}
      {demo && <Text mono style={{ color: t.warning, fontSize: 12 }}>Demo year, nothing is saved</Text>}

      <View style={[s.stage, { backgroundColor: palette.bg, borderColor: t.border }]}>
        {view === "elevation" ? <ElevationTree {...scene} /> : <YearRings {...scene} />}
      </View>

      <View style={s.scrub}>
        <View style={{ flex: 1 }}><Button variant="secondary" label={playing ? "Pause" : "Play Year"} disabled={end === 0} onPress={() => { if (playing) setPlaying(false); else { setScrub(0); setPlaying(true); } }} /></View>
        <Text mono style={{ color: t.inkSecondary, fontSize: 12, minWidth: 74, textAlign: "right" }}>{end === 0 ? "Not started" : shortDate(date)}</Text>
      </View>
      <Slider minimumValue={0} maximumValue={days} step={1} value={Math.round(progress * days)} disabled={end === 0}
        minimumTrackTintColor={t.signal} maximumTrackTintColor={t.borderStrong} thumbTintColor={t.signal}
        accessibilityLabel="Day of the year" accessibilityValue={{ text: shortDate(date) }}
        onValueChange={value => { setPlaying(false); const next = value / days; setScrub(next >= end ? null : next); }} />
      <View style={s.months}>{["Jan", "Apr", "Jul", "Oct", "Dec"].map(name => <Text key={name} mono style={{ color: t.inkMuted, fontSize: 10 }}>{name}</Text>)}</View>

      <Card style={{ gap: 4 }}>{detail}</Card>

      <View style={{ gap: 2 }}>
        <Eyebrow>Branches</Eyebrow>
        {model.branches.map(({ branch: item, events }, index) => {
          const node: TreeNode = { kind: "branch", id: item.id };
          const shown = events.filter(event => event.at <= progress);
          return (
            <Pressable key={item.id} accessibilityRole="button" accessibilityState={{ selected: sameNode(selected, node) }} onPress={() => select(node)}
              style={[s.legend, { borderBottomColor: t.border, backgroundColor: sameNode(selected, node) ? t.signalSoft : "transparent" }]}>
              <View style={[s.num, { borderColor: tint(item.color) }]}><Text mono style={{ color: t.ink, fontSize: 12, fontWeight: "700" }}>{index + 1}</Text></View>
              <Text style={{ color: t.ink, fontSize: 15, flex: 1 }} numberOfLines={1}>{item.name}</Text>
              <Text mono style={{ color: t.inkSecondary, fontSize: 13 }}>{shown.length}</Text>
            </Pressable>
          );
        })}
        <View style={{ height: space.sm }} />
        <Eyebrow>Roots</Eyebrow>
        {model.roots.map(({ root: item }, index) => {
          const node: TreeNode = { kind: "root", id: item.id };
          const level = levels[item.id];
          return (
            <Pressable key={item.id} accessibilityRole="button" accessibilityState={{ selected: sameNode(selected, node) }} onPress={() => select(node)}
              style={[s.legend, { borderBottomColor: t.border, backgroundColor: sameNode(selected, node) ? t.signalSoft : "transparent", opacity: level?.dry ? 0.6 : 1 }]}>
              <View style={[s.num, { borderColor: tint(item.color) }]}><Text mono style={{ color: t.ink, fontSize: 11, fontWeight: "700" }}>R{index + 1}</Text></View>
              <Text style={{ color: t.ink, fontSize: 15, flex: 1 }} numberOfLines={1}>{item.name}</Text>
              <Text mono style={{ color: t.inkSecondary, fontSize: 13 }}>{Math.round((level?.level ?? 0) * 100)}%</Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

const s = StyleSheet.create({
  row: { flexDirection: "row", gap: 8, flexWrap: "wrap" },
  stage: { borderWidth: 1, borderRadius: radius.md, overflow: "hidden", paddingVertical: space.sm },
  scrub: { flexDirection: "row", alignItems: "center", gap: space.md },
  months: { flexDirection: "row", justifyContent: "space-between", paddingHorizontal: 4, marginTop: -6 },
  legend: { flexDirection: "row", alignItems: "center", gap: space.md, minHeight: 44, paddingHorizontal: 4, borderBottomWidth: StyleSheet.hairlineWidth },
  num: { minWidth: 28, height: 24, paddingHorizontal: 4, borderWidth: 1.5, borderRadius: radius.sm, alignItems: "center", justifyContent: "center" }
});
