"use client";

import React, { useMemo, useState } from "react";
import { layoutFlow, type FlowModel } from "../../../lib/finance/flows";
import { chartColor, money } from "../../../lib/finance/format";
import { Money, usePrivacy } from "../shared/privacy";
import { MobileFlow } from "./mobile-flow";

export function ResponsiveFlow({ model, divisor = 1, categories = false, onCategory }: {
  model: FlowModel; divisor?: number; categories?: boolean; onCategory?: (names: string[]) => void;
}) {
  const [view, setView] = useState<"auto" | "stages" | "sankey">("auto");
  const basis = model.basis ?? (model.nodes.some(node => node.id === "gross") ? "gross pay" : "routed bank cash");
  return <div className="nf-flow-responsive" data-flow-view={view}>
    <div className="nf-flow-viewbar">
      <p className="nf-mflow-basis">Shares as % of {basis}</p>
      <div className="nf-flow-mode-toggle" role="group" aria-label="Flow chart layout">
        <button type="button" aria-pressed={view !== "sankey"} onClick={() => setView("stages")}>Stages</button>
        <button type="button" aria-pressed={view === "sankey"} onClick={() => setView("sankey")}>Full Sankey</button>
      </div>
    </div>
    <div className="nf-flow-stages-panel">
      <MobileFlow model={model} divisor={divisor} categories={categories} onCategory={onCategory} showBasis={false} />
    </div>
    <div className="nf-flow-sankey-panel">
      <Sankey model={model} divisor={divisor} categories={categories} onCategory={onCategory} />
    </div>
  </div>;
}

export function Sankey({ model, divisor = 1, categories = false, onCategory }: {
  model: FlowModel; divisor?: number; categories?: boolean; onCategory?: (names: string[]) => void;
}) {
  const layout = useMemo(() => layoutFlow(model, categories, divisor), [model, categories, divisor]);
  const [hover, setHover] = useState<string | null>(null), privacy = usePrivacy();
  const percent = (value: number) => model.gross > 0 ? `${(value * divisor / model.gross * 100).toFixed(1)}%` : "Not established";
  const basis = model.basis ?? (model.nodes.some(node => node.id === "gross") ? "gross pay" : "routed bank cash");
  const label = (name: string, value: number) => `${name}: ${privacy?.hidden ? "Hidden" : money(value)} · ${percent(value)} of ${basis}`;
  return <>
    <p className="meta nf-sankey-hint">Swipe sideways to explore the chart.</p>
    <div className="nf-sankey-wrap" role="region" aria-label="Cash-flow diagram; scroll sideways for more" tabIndex={0}>
    <svg className="nf-sankey" width={layout.width} height={layout.height} viewBox={`0 0 ${layout.width} ${layout.height}`}
    role="img" aria-label={basis === "captured pay" ? "Year-to-date cash-flow allocation" : "Verified cash-flow allocation"}>
    {layout.links.map((link, i) => {
      const source = layout.byId.get(link.source)!, target = layout.byId.get(link.target)!;
      const x0 = source.x + 14, x1 = target.x, middle = (x0 + x1) / 2, { y0, y1, height } = link;
      const active = hover === null || hover === source.id || hover === target.id;
      return <path key={i} d={`M${x0} ${y0}C${middle} ${y0},${middle} ${y1},${x1} ${y1}L${x1} ${y1 + height}C${middle} ${y1 + height},${middle} ${y0 + height},${x0} ${y0 + height}Z`}
        fill={chartColor(source.column === 0 || source.external ? source.color : target.color)} opacity={active ? .4 : .08}
        onPointerEnter={event => { if (event.pointerType !== "touch") setHover(target.id); }} onPointerLeave={() => setHover(null)}>
        <title>{label(`${source.label} → ${target.label}`, link.value)}</title></path>;
    })}
    {layout.nodes.map(node => {
      const left = node.column === 0 || node.external, x = left ? node.x - 8 : node.x + 22;
      return <g key={node.id} tabIndex={node.categories && onCategory ? 0 : undefined}
        role={node.categories && onCategory ? "button" : undefined} aria-label={label(node.label, node.value)}
        onClick={() => node.categories && onCategory?.(node.categories)}
        onKeyDown={event => { if (node.categories && onCategory && ["Enter", " "].includes(event.key)) { event.preventDefault(); onCategory(node.categories); } }}
        onPointerEnter={event => { if (event.pointerType !== "touch") setHover(node.id); }} onPointerLeave={() => setHover(null)}>
        <rect x={node.x} y={node.y} width="14" height={node.height} rx="2" fill={chartColor(node.color)} />
        <text x={x} y={node.y + node.height / 2 - 2} textAnchor={left ? "end" : "start"}>{node.label}</text>
        <text className="nf-sankey-amount" x={x} y={node.y + node.height / 2 + 14} textAnchor={left ? "end" : "start"}>
          {privacy?.hidden ? "$•••" : money(node.value, true)} · {percent(node.value)}</text>
      </g>;
    })}
    </svg></div>
  </>;
}

export function FlowList({ model, divisor = 1, onCategory }: {
  model: FlowModel; divisor?: number; onCategory?: (names: string[]) => void;
}) {
  const nodes = new Map(model.nodes.map(node => [node.id, node]));
  function item(id: string, amount: number, trail: string[]) {
    if (trail.includes(id)) throw new Error("Cash-flow diagram contains a cycle.");
    const node = nodes.get(id);
    if (!node) throw new Error("Cash-flow diagram contains a missing node.");
    const children = model.links.filter(link => link.source === id && link.target !== "retire");
    const additions = model.links.filter(link => link.target === id && nodes.get(link.source)?.external);
    const row = <span className="nf-flow-row"><span>{node.label}</span><strong><Money value={amount / divisor} compact /></strong></span>;
    return <li key={id}>{children.length || additions.length ? <details open={["netinc", "living"].includes(id)}>
      <summary>{row}</summary><ul>{additions.map(link => <li className="meta" key={link.source}>
        + {nodes.get(link.source)?.label}: <Money value={link.value / divisor} /></li>)}
        {children.map(link => item(link.target, link.value, [...trail, id]))}</ul>
    </details> : node.categories && onCategory ? <button type="button" onClick={() => onCategory(node.categories!)}>{row}</button> : row}</li>;
  }
  const root = nodes.has("gross") ? "gross" : "bank";
  return <div className="nf-flow-list"><strong><Money value={model.gross / divisor} compact /></strong>
    <ul>{model.links.filter(link => link.source === root).map(link => item(link.target, link.value, [root]))}</ul></div>;
}
