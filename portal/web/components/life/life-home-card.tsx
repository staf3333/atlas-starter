"use client";

import React from "react";
import Link from "next/link";
import { activeBranches, buildTreeModel, lastTouchedLabel } from "../../lib/life/analytics";
import type { LifeData } from "../../lib/life/types";
import { useToday } from "./use-today";

export function LifeHomeCard({ life, initialToday }: { life: LifeData | null; initialToday: string }) {
  const today = useToday(initialToday);
  const year = Number(today.slice(0, 4));
  const events = life ? buildTreeModel(life, year, today).branches.flatMap(item => item.events) : [];
  const blossoms = events.filter(event => event.milestone).length;
  const reviewed = life?.reviews.map(review => review.date).sort().at(-1) ?? null;
  return <Link className="portal" href="/life" prefetch={false}>
    <div className="portal-head">
      <div className="portal-title-wrap">
        <span className="portal-index" aria-hidden="true">03</span>
        <h2>Life</h2>
      </div>
      {life
        ? <span className="status">{activeBranches(life).length} branches</span>
        : <span className="status warning"><span className="status-dot" aria-hidden="true" />Unavailable</span>}
    </div>
    <p className="portal-desc">Roots you water, branches that grow, and the people and priorities in between.</p>
    {life
      ? <div className="portal-status-list" aria-label="Life status">
        <div className="portal-status-row"><span>Grown in {year}</span>
          <strong>{events.length} {events.length === 1 ? "leaf" : "leaves"} · {blossoms} {blossoms === 1 ? "blossom" : "blossoms"}</strong></div>
        <div className="portal-status-row"><span>Last weekly review</span>
          <strong>{reviewed ? lastTouchedLabel(reviewed, today) : "Not yet"}</strong></div>
      </div>
      : <p className="meta portal-empty">Life data could not be read. Nothing was changed.</p>}
    <div className="portal-foot">
      <span className="portal-foot-meta">Tree, Branches, People, Weekly Review</span>
      <span className="open">Open Life →</span>
    </div>
  </Link>;
}
