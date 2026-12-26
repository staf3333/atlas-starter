"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  buildTreeModel, dateAtProgress, daysInYear, feedsBranch, lastTouchedLabel, nextAction, rootStatuses, shortDate, yearProgress
} from "../../lib/life/analytics";
import { branchFocusStats, effectiveBranchLastTouched, formatBranchFocusLabel } from "../../lib/life/focus-link";
import { previewYear } from "../../lib/life/demo";
import { cssColor, rootRule, type LifeData, type TreeViewKind } from "../../lib/life/types";
import { useTheme } from "../theme-provider";
import { AutoBadge, WaterButton, toggleTask } from "./branches-view";
import { svgToPng } from "./export-png";
import { downloadBlob } from "./settings-view";
import {
  ElevationTree, POSTER, YearPoster, YearRings, type RootLevel, type TreeFonts, type TreeMode, type TreeNode, type TreePulse
} from "./tree-canvas";
import { Dot, Icon, IconButton, Pills, Star, type LifeViewProps } from "./ui";

const PLAY_MS = 9000;
const VIEWS = [["elevation", "Elevation"], ["year_rings", "Year Rings"]] as const;

type Growth = { tasks: Set<string>; logs: Set<string> };
const growthOf = (data: LifeData): Growth => ({
  tasks: new Set(data.tasks.filter(task => task.done).map(task => task.id)),
  logs: new Set(data.root_logs.map(log => log.id))
});

function usePageFonts(): TreeFonts {
  const [fonts, setFonts] = useState<TreeFonts>({ ui: "system-ui, sans-serif", num: "ui-monospace, monospace" });
  useEffect(() => {
    const style = window.getComputedStyle(document.body);
    const read = (name: string, fallback: string) => style.getPropertyValue(name).trim() || fallback;
    setFonts({ ui: read("--font-ui", "sans-serif"), num: read("--font-num", "monospace") });
  }, []);
  return fonts;
}

function PosterDialog({ scene, view, year, onClose }: {
  scene: Pick<React.ComponentProps<typeof YearPoster>, "model" | "levels" | "progress"> & { fonts: TreeFonts };
  view: TreeViewKind; year: number; onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const sheet = useRef<HTMLDivElement>(null);
  const theme = useTheme();
  const [kind, setKind] = useState<TreeViewKind>(view);
  const [mode, setMode] = useState<TreeMode>(theme?.resolved ?? "dark");
  const [state, setState] = useState<"idle" | "working" | "failed">("idle");
  useEffect(() => { dialog.current?.showModal(); }, []);

  async function download() {
    const svg = sheet.current?.querySelector("svg");
    if (!svg) return;
    setState("working");
    try {
      const png = await svgToPng(svg, POSTER.width, POSTER.height, [scene.fonts.ui, scene.fonts.num]);
      downloadBlob(png, `atlas-life-${year}-${kind === "elevation" ? "elevation" : "year-rings"}.png`);
      setState("idle");
    } catch {
      setState("failed");
    }
  }

  return <dialog ref={dialog} className="lf-poster" aria-label={`${year} poster`} onClose={onClose}
    onClick={event => { if (event.target === event.currentTarget) dialog.current?.close(); }}>
    <div className="lf-poster-bar">
      <Pills<TreeViewKind> label="Poster view" value={kind} options={VIEWS} onChange={setKind} />
      <Pills<TreeMode> label="Poster background" value={mode} options={[["dark", "Dark"], ["light", "Light"]]} onChange={setMode} />
      <span className="lf-poster-end">
        <button type="button" className="lf-btn primary" disabled={state === "working"} onClick={download}>
          {state === "working" ? "Rendering…" : "Download PNG"}</button>
        <IconButton icon="close" label="Close poster" onClick={() => dialog.current?.close()} />
      </span>
      {state === "failed" && <p className="notice warning" role="alert">The PNG could not be rendered. Try again.</p>}
    </div>
    <div className="lf-poster-sheet" ref={sheet}><YearPoster {...scene} view={kind} mode={mode} /></div>
  </dialog>;
}

export function TreeView({ visible, onOpenBranches, ...props }: LifeViewProps & { visible: boolean; onOpenBranches: () => void }) {
  const { data, focus, today, act, notify } = props;
  const theme = useTheme();
  const mode: TreeMode = theme?.resolved ?? "dark";
  const fonts = usePageFonts();
  const [view, setView] = useState<TreeViewKind>(data.settings.default_tree_view);
  const [year, setYear] = useState(data.settings.active_year);
  const [preview, setPreview] = useState(false);
  const [scrub, setScrub] = useState<number | null>(null);
  const [playing, setPlaying] = useState(false);
  const [hover, setHover] = useState<TreeNode | null>(null);
  const [selected, setSelected] = useState<TreeNode | null>(null);
  const [pulse, setPulse] = useState<TreePulse | null>(null);
  const [poster, setPoster] = useState(false);
  const [width, setWidth] = useState(0);
  const stage = useRef<HTMLDivElement>(null);
  const seen = useRef<Growth | null>(null);

  // A changed default (here, in Settings, or on another device) moves the open tree with it.
  useEffect(() => setView(data.settings.default_tree_view), [data.settings.default_tree_view]);
  useEffect(() => { setYear(data.settings.active_year); setScrub(null); }, [data.settings.active_year]);

  useEffect(() => {
    const element = stage.current;
    if (!element) return;
    const observer = new ResizeObserver(entries => {
      const next = Math.round(entries[0].contentRect.width);
      if (next > 0) setWidth(next);
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const real = useMemo(() => buildTreeModel(data, year, today, focus), [data, year, today, focus]);
  const empty = real.branches.every(item => item.events.length === 0) && real.roots.every(item => item.total === 0);
  const demo = preview && empty;
  const asOf = demo ? `${year}-12-31` : today;
  const shown = useMemo(() => demo ? previewYear(data, year) : data, [demo, data, year]);
  const model = useMemo(() => demo ? buildTreeModel(shown, year, asOf, null) : real, [demo, shown, year, asOf, real]);
  const end = yearProgress(year, asOf);
  const progress = Math.min(end, scrub ?? end);
  const days = daysInYear(year);
  const live = progress >= end;
  const date = progress > 0 ? dateAtProgress(year, progress) : `${year}-01-01`;

  const levels = useMemo(() => {
    const month = Number(date.slice(5, 7)) - 1;
    const current = live && asOf.startsWith(String(year));
    const statuses = rootStatuses(shown, asOf, demo ? null : focus);
    return Object.fromEntries(model.roots.map(({ root, monthly }, index): [string, RootLevel] => {
      const status = statuses[index];
      const level = progress > 0 ? monthly[month] : 0;
      return [root.id, current
        ? { level: status.hydration, dry: status.dry, flowing: status.covered }
        : { level, dry: level < 0.25, flowing: playing && level >= 0.6 }];
    }));
  }, [asOf, date, demo, focus, live, model.roots, playing, progress, shown, year]);

  useEffect(() => {
    if (!playing) return;
    let frame = 0;
    const started = performance.now();
    const tick = (now: number) => {
      const next = Math.max(0, now - started) / PLAY_MS;
      if (next >= end) { setScrub(null); setPlaying(false); return; }
      setScrub(next);
      frame = window.requestAnimationFrame(tick);
    };
    frame = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(frame);
  }, [playing, end]);
  useEffect(() => { if (!visible) setPlaying(false); }, [visible]);

  // New completions and waterings send a pulse up the tree, including ones made on another tab.
  useEffect(() => {
    if (!visible) return;
    const next = growthOf(data);
    const before = seen.current;
    seen.current = next;
    if (!before) return;
    const branchIds = data.tasks.filter(task => next.tasks.has(task.id) && !before.tasks.has(task.id)).map(task => task.branch_id);
    const rootIds = data.root_logs.filter(log => !before.logs.has(log.id)).map(log => log.root_id);
    if (branchIds.length || rootIds.length) {
      setPulse(current => ({ key: (current?.key ?? 0) + 1, branchIds: [...new Set(branchIds)], rootIds: [...new Set(rootIds)] }));
    }
  }, [visible, data]);

  function choose(next: TreeViewKind) {
    setView(next);
    if (next !== data.settings.default_tree_view) act({ action: "update_settings", settings: { ...data.settings, default_tree_view: next } });
  }
  function pick(next: number) { setYear(next); setScrub(null); setPlaying(false); setSelected(null); }
  const same = (a: TreeNode | null, b: TreeNode) => a?.kind === b.kind && a.id === b.id;
  const select = (node: TreeNode) => setSelected(current => same(current, node) ? null : node);

  const thisYear = Number(today.slice(0, 4));
  const years = [...new Set([thisYear, thisYear + 1, data.settings.active_year, year,
    ...data.tasks.flatMap(task => task.completed_date ? [Number(task.completed_date.slice(0, 4))] : []),
    ...data.root_logs.map(log => Number(log.date.slice(0, 4))),
    ...data.reviews.map(review => Number(review.date.slice(0, 4))),
    ...(focus?.days.map(day => Number(day.date.slice(0, 4))) ?? [])])].sort();
  const active = hover ?? selected;
  const compact = width < 640;
  const scene = { model, levels, progress, mode, active, selectedId: selected?.id ?? null, pulse, onHover: setHover, onSelect: select, fonts };
  const grownEvents = model.branches.flatMap(item => item.events).filter(event => event.at <= progress);
  const blossoms = grownEvents.filter(event => event.milestone).length;

  const branch = active && active.kind !== "root"
    ? model.branches.find(item => item.branch.id === (active.kind === "leaf" ? active.branchId : active.id)) : undefined;
  const root = active?.kind === "root" ? model.roots.find(item => item.root.id === active.id) : undefined;
  const leaf = active?.kind === "leaf" ? branch?.events.find(event => event.id === active.id) : undefined;
  const task = branch && !demo ? nextAction(data, branch.branch.id) : null;
  const status = root && !demo ? rootStatuses(data, today, focus).find(item => item.root.id === root.root.id) : undefined;

  let detail: React.ReactNode;
  if (leaf && branch) {
    detail = <>
      <h2>{leaf.milestone && <Star />}{leaf.title}</h2>
      <p><Dot color={branch.branch.color} />{branch.branch.name}</p>
      <p className="lf-num">{leaf.milestone ? "Milestone, " : ""}{shortDate(leaf.date)}</p>
    </>;
  } else if (branch) {
    const nourishing = model.roots.filter(item => feedsBranch(item.root, branch.branch.id));
    const touched = effectiveBranchLastTouched(branch.branch, demo ? null : focus);
    const focusLabel = demo ? null : formatBranchFocusLabel(branchFocusStats(branch.branch.id, focus, today));
    detail = <>
      <h2><Dot color={branch.branch.color} />{branch.branch.name}</h2>
      <p>Fed by {nourishing.map(item => item.root.name).join(", ") || "no roots yet"}</p>
      {!demo && <p>Last touched <span className="lf-num">{lastTouchedLabel(touched, today)}</span></p>}
      {focusLabel && <p>Focus <span className="lf-num">{focusLabel}</span></p>}
      {task && <label className="lf-check lf-inspect-next">
        <input type="checkbox" checked={false} onChange={() => toggleTask({ act, notify }, task, today)} aria-label={`Complete: ${task.title}`} />
        <span aria-hidden="true"><Icon name="check" /></span><em>{task.title}</em></label>}
    </>;
  } else if (root) {
    const rule = rootRule(root.root);
    detail = <>
      <h2><Dot color={root.root.color} />{root.root.name}</h2>
      {status?.autoSource && <p><AutoBadge source={status.autoSource} /></p>}
      {rule && <p className="lf-detail-rule">{rule}</p>}
      <p>Feeds {root.root.feeds_branch_ids === "all" ? "every branch"
        : model.branches.filter(item => feedsBranch(root.root, item.branch.id)).map(item => item.branch.name).join(", ") || "no branches"}</p>
      <p><span className="lf-num">{root.total}</span> waterings in {year}</p>
      {status && <WaterButton status={status} today={today} act={act} notify={notify} />}
    </>;
  } else {
    detail = <>
      <h2 className="lf-date">{shortDate(date)}<small>{year}</small></h2>
      <p><span className="lf-num">{grownEvents.length}</span> {grownEvents.length === 1 ? "leaf" : "leaves"}, <span className="lf-num">{blossoms}</span> {blossoms === 1 ? "blossom" : "blossoms"}</p>
      <p className="lf-hint">{empty && !demo ? "Water a root or finish a task and it grows here." : "Select a branch, root, or leaf."}</p>
    </>;
  }

  return <div className="lf-tree">
    <div className="lf-tree-bar">
      <Pills<TreeViewKind> label="Tree view" value={view} options={VIEWS} onChange={choose} />
      <span className="lf-tree-bar-end">
        {empty && <button type="button" className="lf-btn" aria-pressed={demo} onClick={() => { setPreview(!demo); setScrub(null); setSelected(null); }}>
          {demo ? "Exit demo" : "Preview demo year"}</button>}
        <select aria-label="Year" value={year} onChange={event => pick(Number(event.target.value))}>
          {years.map(option => <option key={option} value={option}>{option}</option>)}
        </select>
        <button type="button" className="lf-btn" onClick={() => setPoster(true)}>Poster</button>
      </span>
    </div>

    <div className="lf-tree-body">
      <div className={`lf-stage ${view}`} ref={stage}>
        {demo && <span className="lf-demo-flag">Demo year, nothing is saved</span>}
        {visible && width > 0 && (view === "elevation" ? <ElevationTree {...scene} compact={compact} /> : <YearRings {...scene} compact={compact} />)}
      </div>
      <aside className="lf-inspector" aria-label="Tree details">
        <div className="lf-detail">{detail}</div>
        <ul className="lf-legend" onPointerLeave={() => setHover(null)}>
          {model.branches.map(({ branch: item, events }, index) => {
            const node: TreeNode = { kind: "branch", id: item.id };
            const visibleEvents = events.filter(event => event.at <= progress);
            const stars = visibleEvents.filter(event => event.milestone).length;
            return <li key={item.id}><button type="button" aria-pressed={same(selected, node)}
              onClick={() => select(node)} onPointerEnter={() => setHover(node)}>
              {compact ? <b style={{ borderColor: cssColor(item.color) }}>{index + 1}</b> : <Dot color={item.color} />}
              <span>{item.name}</span>
              {stars > 0 && <i style={{ color: cssColor(item.color) }}><Star />{stars}</i>}
              <span className="lf-num">{visibleEvents.length}</span>
            </button></li>;
          })}
        </ul>
        <ul className="lf-legend roots" onPointerLeave={() => setHover(null)}>
          {model.roots.map(({ root: item }, index) => {
            const node: TreeNode = { kind: "root", id: item.id };
            const level = levels[item.id];
            return <li key={item.id}><button type="button" aria-pressed={same(selected, node)} className={level.dry ? "dry" : undefined}
              onClick={() => select(node)} onPointerEnter={() => setHover(node)}>
              {compact ? <b style={{ borderColor: cssColor(item.color) }}>R{index + 1}</b> : <Dot color={item.color} />}
              <span>{item.name}</span>
              <span className="lf-num">{Math.round(level.level * 100)}%</span>
            </button></li>;
          })}
        </ul>
        <button type="button" className="lf-btn quiet lf-open-branches" onClick={onOpenBranches}>Open Branches</button>
      </aside>
    </div>

    <div className="lf-scrub">
      <button type="button" className="lf-btn lf-play" disabled={end === 0} onClick={() => {
        if (playing) setPlaying(false); else { setScrub(0); setPlaying(true); }
      }}><Icon name={playing ? "pause" : "play"} />{playing ? "Pause" : "Play Year"}</button>
      <div className="lf-track">
        <input type="range" min={0} max={days} step={1} value={Math.round(progress * days)} disabled={end === 0}
          aria-label="Day of the year" aria-valuetext={shortDate(date)} style={{ "--at": `${progress * 100}%` } as React.CSSProperties}
          onChange={event => {
            const next = Number(event.target.value) / days;
            setPlaying(false);
            setScrub(next >= end ? null : next);
          }} />
        <div className="lf-months" aria-hidden="true">
          {["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"].map(name => <span key={name}>{name}</span>)}
        </div>
      </div>
      <output className="lf-num">{end === 0 ? "Not started" : shortDate(date)}</output>
    </div>
    {poster && <PosterDialog view={view} year={year} onClose={() => setPoster(false)} scene={{ model, levels, progress: end, fonts }} />}
  </div>;
}
