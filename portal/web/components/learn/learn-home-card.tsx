import React from "react";
import Link from "next/link";
import type { LearningItem } from "../../lib/learn/types";

const KIND_LABELS = {
  youtube: "YouTube",
  article: "Article"
} as const;

export function LearnHomeCard({ items }: { items: readonly LearningItem[] | null }) {
  const queued = items ? items.filter(item => item.status === "queued") : [];
  const nowItems = queued.filter(item => item.priority === "now");
  const upNext = nowItems[0] ?? queued[0] ?? null;

  const badgeText = !items
    ? "Unavailable"
    : queued.length === 0
      ? "Queue clear"
      : `${nowItems.length} Now · ${queued.length} queued`;

  return (
    <Link className="portal" href="/learn" prefetch={false}>
      <div className="portal-head">
        <div className="portal-title-wrap">
          <span className="portal-index" aria-hidden="true">05</span>
          <h2>Learn</h2>
        </div>
        <span className={`status ${!items ? "warning" : nowItems.length > 0 ? "good" : ""}`}>
          <span className="status-dot" aria-hidden="true" />{badgeText}
        </span>
      </div>
      <p className="portal-desc">
        Curated YouTube talks and engineering essays with a weighted Meal Pick for breaks and meals.
      </p>
      {items ? (
        upNext ? (
          <div className="portal-status-list" aria-label="Learning queue up next">
            <div className="portal-status-row">
              <span>Up Next</span>
              <strong>{KIND_LABELS[upNext.kind]} · {upNext.topic}</strong>
            </div>
            <div
              className="portal-status-row"
              style={{ flexDirection: "column", alignItems: "flex-start", gap: 4 }}
            >
              <strong
                style={{
                  fontFamily: "var(--font-ui)",
                  fontSize: 13.5,
                  lineHeight: 1.35,
                  textAlign: "left"
                }}
              >
                {upNext.title}
              </strong>
              {upNext.reason && (
                <span style={{ fontSize: 12.5, color: "var(--ink-muted)", fontWeight: 400 }}>
                  {upNext.reason}
                </span>
              )}
            </div>
          </div>
        ) : (
          <p className="meta portal-empty">
            All caught up — open Learn to add a new video or article or revisit completed items.
          </p>
        )
      ) : (
        <p className="meta portal-empty">Learning queue could not be read. Nothing was changed.</p>
      )}
      <div className="portal-foot">
        <span className="portal-foot-meta">Meal Pick · synced across devices</span>
        <span className="open">Open Learn →</span>
      </div>
    </Link>
  );
}
