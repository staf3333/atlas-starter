"use client";

import React, { useMemo } from "react";
import { buildMobileFlowStages, type FlowModel, type MobileFlowItem, type MobileFlowStage } from "../../../lib/finance/flows";
import { chartColor, money } from "../../../lib/finance/format";
import { Money, usePrivacy } from "../shared/privacy";

function pctLabel(item: { percentOfBasis: number }, hasBasis: boolean) {
  return hasBasis ? `${item.percentOfBasis.toFixed(1)}%` : "—";
}

function StageBar({ items, basis, hidden, hasBasis }: {
  items: MobileFlowItem[]; basis: string; hidden: boolean; hasBasis: boolean;
}) {
  return <div className="nf-mflow-bar" role="presentation">{items.map(item =>
    <span key={item.id} className="nf-mflow-segment"
      style={{ flexGrow: Math.max(item.value, 0), background: chartColor(item.color) }}
      title={`${item.label}: ${hidden ? "Hidden" : money(item.value, true)} · ${pctLabel(item, hasBasis)} of ${basis}`} />)}</div>;
}

function StageRowContent({ item, hasBasis, expandable = false }: {
  item: MobileFlowItem; hasBasis: boolean; expandable?: boolean;
}) {
  return <>
    <span className="nf-mflow-label">
      <i className="nf-mflow-dot" style={{ background: chartColor(item.color) }} aria-hidden="true" />
      <span>{item.label}</span>
      {expandable && <svg className="nf-mflow-chevron nf-mflow-expand-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 9l6 6 6-6" /></svg>}
    </span>
    <span className="nf-mflow-values">
      <strong><Money value={item.value} compact /></strong>
      <span className="nf-mflow-pct">{pctLabel(item, hasBasis)}</span>
    </span>
  </>;
}

function LivingCategoryItem({ item, hasBasis, basis, hidden, onCategory }: {
  item: MobileFlowItem; hasBasis: boolean; basis: string; hidden: boolean; onCategory?: (names: string[]) => void;
}) {
  const interactive = Boolean(item.categories && onCategory);
  const aria = `${item.label}: ${hidden ? "Hidden" : money(item.value, true)} · ${pctLabel(item, hasBasis)} of ${basis}`;
  const inner = <>
    <span className="nf-mflow-cat-top">
      <StageRowContent item={item} hasBasis={hasBasis} />
      {interactive && <svg className="nf-mflow-chevron" viewBox="0 0 24 24" aria-hidden="true"><path d="M9 6l6 6-6 6" /></svg>}
    </span>
    <span className="nf-mflow-track" aria-hidden="true">
      <span className="nf-mflow-fill" style={{ width: `${Math.max(2, Math.min(100, item.share))}%`, background: chartColor(item.color) }} />
    </span>
  </>;
  return <li className="nf-mflow-cat-item">
    {interactive ?
      <button type="button" className="nf-mflow-cat-btn" aria-label={aria}
        onClick={() => onCategory?.(item.categories!)}>{inner}</button> :
      <div className="nf-mflow-cat-static">{inner}</div>}
    {item.children && item.children.length > 0 && <ul className="nf-mflow-subcats">{item.children.map(child => {
      const subInteractive = Boolean(child.categories && onCategory);
      const subAria = `${child.label}: ${hidden ? "Hidden" : money(child.value, true)} · ${pctLabel(child, hasBasis)} of ${basis}`;
      return <li key={child.id}>
        {subInteractive ?
          <button type="button" className="nf-mflow-subcat-btn" aria-label={subAria}
            onClick={() => onCategory?.(child.categories!)}>
            <StageRowContent item={child} hasBasis={hasBasis} />
            <svg className="nf-mflow-chevron" viewBox="0 0 24 24" aria-hidden="true"><path d="M9 6l6 6-6 6" /></svg>
          </button> :
          <div className="nf-mflow-subcat-static"><StageRowContent item={child} hasBasis={hasBasis} /></div>}
      </li>;
    })}</ul>}
  </li>;
}

function StageCard({ stage, basis, hasBasis, hidden, onCategory }: {
  stage: MobileFlowStage; basis: string; hasBasis: boolean; hidden: boolean; onCategory?: (names: string[]) => void;
}) {
  const isLiving = stage.id === "living";
  return <section className="nf-mflow-stage" aria-label={stage.title}>
    <div className="nf-mflow-stage-head">
      <div className="nf-mflow-stage-title">
        <span className="nf-mflow-step" aria-hidden="true">{stage.step}</span>
        <h3>{stage.title}</h3>
      </div>
      <div className="nf-mflow-stage-total">
        <strong><Money value={stage.total} compact /></strong>
        {stage.step > 1 && hasBasis && <span className="nf-mflow-pct">{pctLabel(stage, hasBasis)}</span>}
      </div>
    </div>
    <StageBar items={stage.items} basis={basis} hidden={hidden} hasBasis={hasBasis} />
    {stage.additions && stage.additions.length > 0 && <div className="nf-mflow-additions">
      {stage.additions.map(add => <span key={add.id} className="nf-mflow-addition">
        + {add.label}: <strong><Money value={add.value} compact /></strong>
      </span>)}
    </div>}
    {isLiving && onCategory && <p className="nf-mflow-hint">Tap a category to inspect purchases.</p>}
    <ul className={`nf-mflow-rows${isLiving ? " nf-mflow-cat-list" : ""}`}>
      {stage.items.map(item => {
        if (isLiving) {
          return <LivingCategoryItem key={item.id} item={item} hasBasis={hasBasis} basis={basis} hidden={hidden} onCategory={onCategory} />;
        }
        if (item.children && item.children.length > 0) {
          return <li key={item.id}>
            <details className="nf-mflow-details">
              <summary className="nf-mflow-row nf-mflow-summary">
                <StageRowContent item={item} hasBasis={hasBasis} expandable />
              </summary>
              <ul className="nf-mflow-children">{item.children.map(child =>
                <li key={child.id} className="nf-mflow-row nf-mflow-child-row">
                  <StageRowContent item={child} hasBasis={hasBasis} />
                </li>)}</ul>
            </details>
          </li>;
        }
        return <li key={item.id} className="nf-mflow-row"><StageRowContent item={item} hasBasis={hasBasis} /></li>;
      })}
    </ul>
  </section>;
}

export function MobileFlow({ model, divisor = 1, categories = false, onCategory, showBasis = true }: {
  model: FlowModel; divisor?: number; categories?: boolean; onCategory?: (names: string[]) => void; showBasis?: boolean;
}) {
  const flow = useMemo(() => buildMobileFlowStages(model, categories, divisor), [model, categories, divisor]);
  const privacy = usePrivacy(), hidden = Boolean(privacy?.hidden), hasBasis = model.gross > 0;
  return <div className="nf-mflow" role="region"
    aria-label={flow.basis === "captured pay" ? "Year-to-date cash-flow stages" : "Cash-flow stages"}>
    {showBasis && <p className="nf-mflow-basis">Shares shown as % of {flow.basis}</p>}
    {flow.stages.map((stage, index) => <React.Fragment key={stage.id}>
      {index > 0 && <div className="nf-mflow-connector" aria-hidden="true">
        <svg viewBox="0 0 20 20"><path d="M10 3v13 M5 12l5 5 5-5" /></svg>
      </div>}
      <StageCard stage={stage} basis={flow.basis} hasBasis={hasBasis} hidden={hidden} onCategory={onCategory} />
    </React.Fragment>)}
  </div>;
}
