"use client";

import React, { useEffect, useId, useMemo, useRef, useState } from "react";
import type { ValueRow } from "../../../lib/finance/data";
import { chartColor, compactMoney, dateLabel, money } from "../../../lib/finance/format";
import { MASKED_AMOUNT } from "../../../lib/hide-values";
import { usePrivacy, Money } from "./privacy";
import { coalescePieRows, defaultPieColor, pieColors, PIE_DIMMED_OPACITY } from "../../../lib/finance/pie-colors";

function useChartWidth() {
  const [element, ref] = useState<SVGSVGElement | null>(null), [width, setWidth] = useState(800);
  useEffect(() => {
    if (!element) return;
    const observer = new ResizeObserver(([entry]) => {
      if (entry.contentRect.width > 0) setWidth(Math.max(240, Math.round(entry.contentRect.width)));
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [element]);
  return { ref, width };
}

export function Donut({ rows: initial, label, sensitive = true, onSelect, summary, displayName = name => name, colorFor, selected, labelLimit = 24 }: {
  rows: ValueRow[]; label: string; sensitive?: boolean; onSelect?: (name: string) => void;
  summary?: number; displayName?: (name: string) => string;
  colorFor?: (name: string) => string;
  selected?: string | null;
  labelLimit?: number;
}) {
  const [hover, setHover] = useState<string | null>(null), privacy = usePrivacy();
  const hidden = Boolean(privacy?.hidden);
  void sensitive;
  const rows = useMemo(() => coalescePieRows(initial), [initial]);
  const positive = rows.filter(row => row.value_cents > 0), total = positive.reduce((n, row) => n + row.value_cents, 0);
  const colors = useMemo(() => pieColors(rows.filter(row => row.value_cents > 0).map(row => row.name), colorFor), [rows, colorFor]);
  const color = (name: string) => colors.get(name) ?? colorFor?.(name) ?? defaultPieColor(name);
  const chosen = positive.find(row => row.name === (hover ?? selected));
  let offset = 0;
  return <div className="nf-donut-layout">
    <svg className="nf-donut" viewBox="0 0 240 240" role="img" aria-label={label}>
      <circle cx="120" cy="120" r="86" fill="none" stroke="var(--dial-track, var(--border))" strokeWidth="28" />
      {positive.map(row => {
        const length = row.value_cents / total * Math.PI * 172, start = offset;
        offset += length;
        const text = `${displayName(row.name)}: ${hidden ? "Hidden" : money(row.value_cents)}`;
        return <circle key={row.name} cx="120" cy="120" r="86" fill="none"
          stroke={color(row.name)} strokeWidth={hover === row.name || selected === row.name ? 34 : 28}
          opacity={!selected || selected === row.name || hover === row.name ? 1 : PIE_DIMMED_OPACITY}
          strokeDasharray={`${Math.max(0, length - 1.5)} ${Math.PI * 172 - Math.max(0, length - 1.5)}`}
          strokeDashoffset={-start} transform="rotate(-90 120 120)" tabIndex={onSelect ? 0 : undefined}
          role={onSelect ? "button" : undefined} aria-label={text}
          aria-pressed={onSelect ? selected === row.name : undefined}
          onPointerEnter={() => setHover(row.name)} onPointerLeave={() => setHover(null)}
          onFocus={() => setHover(row.name)} onBlur={() => setHover(null)}
          onClick={() => onSelect?.(row.name)} onKeyDown={event => {
            if (onSelect && ["Enter", " "].includes(event.key)) { event.preventDefault(); onSelect(row.name); }
          }}><title>{text}</title></circle>;
      })}
      <text x="120" y="112" textAnchor="middle" className="nf-chart-label">
        {(chosen ? displayName(chosen.name) : label).length > labelLimit ?
          `${(chosen ? displayName(chosen.name) : label).slice(0, labelLimit - 1)}…` : chosen ? displayName(chosen.name) : label}</text>
      <text x="120" y="142" textAnchor="middle" className="nf-chart-value">
        {hidden ? MASKED_AMOUNT : money(chosen?.value_cents ?? summary ?? total, true)}</text>
    </svg>
    <div className="nf-chart-key">{rows.map(row =>
      onSelect ? <button type="button" key={row.name} aria-pressed={selected === row.name} onClick={() => onSelect(row.name)}>
        <i style={{ background: color(row.name) }} /><span>{displayName(row.name)}</span>
        <strong><Money value={row.value_cents} compact /></strong></button> :
        <div key={row.name}><i style={{ background: color(row.name) }} /><span>{displayName(row.name)}</span>
          <strong><Money value={row.value_cents} compact /></strong></div>)}</div>
  </div>;
}

export type BarSeries = { label: string; color: string; values: (number | null)[]; sensitive?: boolean; pointColors?: readonly string[] };

export function BarChart({ labels, series, label, average, onSelect, selected, shares = false, notes, height = 250 }: {
  labels: string[]; series: BarSeries[]; label: string; average?: number | null;
  onSelect?: (index: number) => void; selected?: number; shares?: boolean; notes?: readonly string[]; height?: number;
}) {
  const { ref, width } = useChartWidth();
  const [hover, setHover] = useState<number | null>(null), [keyboardFocus, setKeyboardFocus] = useState<number | null>(null);
  const pointerFocus = useRef(false);
  const privacy = usePrivacy(), hidden = Boolean(privacy?.hidden);
  const shown = series.filter(row => !(row.sensitive && hidden));
  const max = Math.max(1, average ?? 0, ...shown.flatMap(row => row.values.filter((v): v is number => v !== null)));
  const left = 12, right = 60, bottom = 36, top = 16;
  const y = (value: number) => top + (max - value) / max * (height - bottom - top);
  const slot = (width - left - right) / Math.max(1, labels.length);
  const maskAxis = hidden && (!shares || (series.length > 0 && series.every(row => row.sensitive)));
  const display = (value: number) => {
    if (shares) return hidden ? "••• shares" : `${(value / 100).toLocaleString("en-US", { maximumFractionDigits: 8 })} shares`;
    return hidden ? MASKED_AMOUNT : money(value);
  };
  return <svg ref={ref} className="nf-chart" viewBox={`0 0 ${width} ${height}`} role="img" aria-label={label}>
    {[0, 1, 2, 3, 4].map(i => <g key={i}>
      <line x1={left} x2={width - right} y1={y(max * i / 4)} y2={y(max * i / 4)}
        stroke={i === 0 ? "var(--border-strong)" : "var(--chart-grid)"}
        strokeDasharray={i === 0 ? undefined : "3 4"} />
      <text x={width - right + 6} y={y(max * i / 4) + 4}>
        {maskAxis ? "•••" : shares ? (max * i / 400).toFixed(0) : compactMoney(max * i / 4)}</text></g>)}
    {average !== undefined && average !== null && <line x1={left} x2={width - right}
      y1={y(average)} y2={y(average)} stroke="var(--chart-4)" strokeDasharray="5 4" strokeWidth="1.25" />}
    {labels.map((name, i) => {
      const description = `${name}: ${shown.map(row => `${row.label} ${row.values[i] == null ? "Not identified" : display(row.values[i]!)}`).join("; ") || "Values hidden"}${notes?.[i] ? `; ${notes[i]}` : ""}`;
      const dimmed = hover !== null && hover !== i;
      return <g key={`${name}-${i}`} className="nf-month-group" data-month={i}
        data-keyboard-focus={keyboardFocus === i} data-highlighted={hover === i}
        tabIndex={onSelect ? 0 : undefined} role={onSelect ? "button" : undefined} aria-label={description}
        aria-pressed={onSelect ? selected === i : undefined}
        onPointerEnter={() => setHover(i)} onPointerLeave={() => setHover(null)}
        onPointerDown={() => { pointerFocus.current = true; setKeyboardFocus(null); }}
        onPointerUp={() => { pointerFocus.current = false; }}
        onFocus={() => { setHover(i); if (!pointerFocus.current) setKeyboardFocus(i); }}
        onBlur={() => { setHover(null); setKeyboardFocus(null); pointerFocus.current = false; }}
        onClick={() => onSelect?.(i)}
        onKeyDown={event => {
          if (onSelect && ["Enter", " "].includes(event.key)) {
            event.preventDefault(); setKeyboardFocus(i); onSelect(i);
          }
        }}>
      <title>{description}</title>
      <rect className="nf-month-hit" x={left + slot * i + 1} y={top} width={Math.max(0, slot - 2)}
        height={height - top - bottom} rx="2" />
      {shown.map((row, s) => {
        const value = row.values[i];
        if (value === null || value === undefined) return null;
        const barWidth = slot * .6 / Math.max(1, shown.length), x = left + slot * (i + .2) + s * barWidth;
        return <rect key={row.label} className="nf-month-bar" data-dimmed={dimmed} x={x} y={y(Math.max(0, value))}
          width={Math.max(2, barWidth - 2)} height={Math.max(0, height - bottom - y(Math.max(0, value)))}
          rx="1.5" fill={chartColor(row.pointColors?.[i] ?? row.color)} />;
      })}
      {(width > 500 || labels.length <= 6 || i % 2 === 0) &&
        <text className="nf-month-label" data-selected={selected === i}
          x={left + slot * (i + .5)} y={height - 12} textAnchor="middle">{name}</text>}
    </g>;
    })}
  </svg>;
}

export function LineChart({ points, label, sensitive = true, goal, onHover, lines, markers = [], color = "var(--positive)", height = 260 }: {
  points: { date: string; value: number; estimated?: boolean }[];
  label: string; sensitive?: boolean; goal?: number | null; onHover?: (index: number | null) => void;
  lines?: { name: string; color: string; points: { date: string; value: number }[] }[];
  markers?: { date: string; value: number }[]; color?: string; height?: number;
}) {
  const id = useId().replaceAll(":", ""), privacy = usePrivacy(), hidden = Boolean(privacy?.hidden);
  void sensitive;
  const { ref, width: w } = useChartWidth();
  const [hover, setHover] = useState<number | null>(null);
  if (!points.length) return <p className="meta">No recorded history for this range.</p>;
  const h = height, left = 10, right = 68, top = 22, bottom = 34;
  const shownMarkers = markers.filter(marker => marker.date >= points[0].date && marker.date <= points.at(-1)!.date);
  const values = [...(lines?.flatMap(line => line.points) ?? points), ...shownMarkers].map(point => point.value);
  const min = Math.min(...values, goal ?? Infinity), max = Math.max(...values, goal ?? -Infinity);
  const padding = (max - min) * .12 || Math.max(100, Math.abs(max) * .02), lo = min - padding, hi = max + padding;
  const first = Date.parse(points[0].date), last = Math.max(first + 1, Date.parse(points.at(-1)!.date));
  const x = (point: { date: string }) => left + (Date.parse(point.date) - first) / (last - first) * (w - left - right);
  const y = (value: number) => top + (hi - value) / (hi - lo) * (h - top - bottom);
  const paths: { estimated: boolean; points: typeof points }[] = [];
  for (const point of points) {
    const previous = paths.at(-1);
    if (previous && previous.estimated === !!point.estimated) previous.points.push(point);
    else {
      if (previous) previous.points.push(point);
      paths.push({ estimated: !!point.estimated, points: [point] });
    }
  }
  const path = (rows: { date: string; value: number }[]) => rows.map((point, i) => `${i ? "L" : "M"}${x(point).toFixed(1)},${y(point.value).toFixed(1)}`).join(" ");
  const active = hover === null ? null : points[hover];
  const latest = points.at(-1)!;
  const showSparseDots = points.length <= 24;
  return <svg ref={ref} className="nf-chart nf-line-chart" viewBox={`0 0 ${w} ${h}`} role="img" aria-label={label}
    onPointerMove={event => {
      const bounds = event.currentTarget.getBoundingClientRect(), position = (event.clientX - bounds.left) * w / bounds.width;
      let nearest = 0;
      for (let i = 1; i < points.length; i++) if (Math.abs(x(points[i]) - position) < Math.abs(x(points[nearest]) - position)) nearest = i;
      setHover(nearest); onHover?.(nearest);
    }} onPointerLeave={() => { setHover(null); onHover?.(null); }}>
    <defs><linearGradient id={id} x1="0" x2="0" y1="0" y2="1">
      <stop stopColor={chartColor(color)} stopOpacity=".16" /><stop offset="1" stopColor={chartColor(color)} stopOpacity="0" /></linearGradient></defs>
    {[0, 1, 2, 3, 4].map(i => {
      const val = lo + (hi - lo) * i / 4;
      const yPos = y(val);
      return <g key={i}>
        <line x1={left} x2={w - right} y1={yPos} y2={yPos}
          stroke={i === 0 ? "var(--border-strong)" : "var(--chart-grid)"}
          strokeWidth="1"
          strokeDasharray={i === 0 ? undefined : "3 4"} />
        <text x={w - right + 8} y={yPos + 3.5}>
          {hidden ? "•••" : compactMoney(val)}</text>
      </g>;
    })}
    {!lines && <path d={`${path(points)}L${x(latest).toFixed(1)},${h - bottom}L${left},${h - bottom}Z`} fill={`url(#${id})`} />}
    {goal !== undefined && goal !== null && <g>
      <line x1={left} x2={w - right} y1={y(goal)} y2={y(goal)}
        stroke="var(--chart-4)" strokeWidth="1.25" strokeDasharray="5 4" />
      <text x={left + 4} y={Math.max(top + 10, y(goal) - 6)} className="nf-chart-milestone">
        {hidden ? "MILESTONE" : `${compactMoney(goal)} MILESTONE`}
      </text>
    </g>}
    {lines ? lines.map(line => <g key={line.name}>
      <path d={path(line.points)} stroke={chartColor(line.color)} fill="none" strokeWidth="2.25" strokeLinejoin="miter" />
      {showSparseDots && line.points.map((pt, idx) => (
        <circle key={idx} cx={x(pt)} cy={y(pt.value)} r={hover === idx ? 4.5 : 2.75}
          fill={hover === idx ? chartColor(line.color) : "var(--surface)"}
          stroke={chartColor(line.color)} strokeWidth="1.75" />
      ))}
    </g>) : <>
      {paths.map((segment, i) => <path key={i} d={path(segment.points)} stroke={chartColor(color)} fill="none"
        strokeWidth="2.25" strokeLinejoin="miter" strokeDasharray={segment.estimated ? "5 4" : undefined} />)}
      {!active && <circle cx={x(latest)} cy={y(latest.value)} r="3.5" fill="var(--surface)" stroke={chartColor(color)} strokeWidth="2" />}
    </>}
    {shownMarkers.map(marker => <circle key={marker.date} cx={x(marker)} cy={y(marker.value)} r="3.75" fill="var(--chart-4)" stroke="var(--surface)" strokeWidth="1.25">
      <title>{`Manual observation ${dateLabel(marker.date)}: ${hidden ? "Hidden" : money(marker.value)}`}</title></circle>)}
    {active && <g>
      <line x1={x(active)} x2={x(active)} y1={top} y2={h - bottom} stroke="var(--border-strong)" strokeDasharray="3 3" strokeWidth="1" />
      {!lines && <circle cx={x(active)} cy={y(active.value)} r="4.5" fill="var(--signal)" stroke="var(--surface)" strokeWidth="1.75" />}
    </g>}
    {(w < 400 ? [0, points.length - 1] : [0, Math.floor((points.length - 1) / 2), points.length - 1]).filter((v, i, a) => a.indexOf(v) === i)
      .map(i => <text key={i} x={x(points[i])} y={h - 9}
        textAnchor={i === 0 ? "start" : i === points.length - 1 ? "end" : "middle"}>{dateLabel(points[i].date)}</text>)}
  </svg>;
}
