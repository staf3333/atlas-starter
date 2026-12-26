"use client";

import React, { useEffect, useRef, useState } from "react";
import { moved, movedTo, type RootStatus } from "../../lib/life/analytics";
import {
  LIFE_COLORS, LIFE_COLOR_KEYS, cssColor, type LifeAction, type LifeColor, type LifeData, type LifeFocusSummary
} from "../../lib/life/types";

/** What every Life tab receives. `act` reports its own errors and returns whether the change was accepted. */
export type LifeViewProps = {
  data: LifeData;
  focus?: LifeFocusSummary | null;
  today: string;
  act: (action: LifeAction) => boolean;
  actBatch?: (actions: readonly LifeAction[]) => boolean;
  notify: (text: string, undo?: () => void) => void;
};

const ICONS = {
  up: "M12 19V5 M6 11l6-6 6 6",
  down: "M12 5v14 M6 13l6 6 6-6",
  chevron: "M9 6l6 6-6 6",
  edit: "M4 20h4L19 9l-4-4L4 16z M13 7l4 4",
  close: "M6 6l12 12 M18 6L6 18",
  check: "M5 12.5l4.5 4.5L19 7.5",
  plus: "M12 5v14 M5 12h14",
  drop: "M12 3.5c3.6 4.3 5.8 7.2 5.8 10.2a5.8 5.8 0 0 1-11.6 0c0-3 2.2-5.9 5.8-10.2z",
  pin: "M12 17v5 M9 4h6l1 6 2 2v2H6v-2l2-2z",
  link: "M8 16L17 7 M10 7h7v7",
  flip: "M4 9h14l-4-4 M20 15H6l4 4",
  play: "M8 5.5v13l10-6.5z",
  pause: "M8 5v14 M16 5v14",
  tree: "M12 21v-8 M12 15c-4 0-6-2-7-6 M12 13c0-4 0-6 1-9 M12 16c4 0 6-3 7-7",
  branches: "M5 6h14 M5 12h9 M5 18h12",
  people: "M9 11a3.2 3.2 0 1 0 0-6.4A3.2 3.2 0 0 0 9 11z M3 19c.6-3.4 2.8-5 6-5s5.400 1.600 6 5 M16 5.200a3 3 0 0 1 0 5.600 M17.500 14.300c2 .700 3.200 2.200 3.500 4.700",
  review: "M5 5h14v15H5z M8.500 3v4 M15.500 3v4 M8.500 13.500l2.500 2.500 4.500-5",
  gear: "M10 3h4l1 3 3 1 3 4v2l-3 4-3 1-1 3h-4l-1-3-3-1-3-4v-2l3-4 3-1z M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z"
} as const;

export type IconName = keyof typeof ICONS;

export function Icon({ name }: { name: IconName }) {
  return <svg viewBox="0 0 24 24" className="lf-icon" aria-hidden="true"><path d={ICONS[name]} /></svg>;
}

export function Star({ filled = true }: { filled?: boolean }) {
  return <svg viewBox="0 0 24 24" className={`lf-star${filled ? " filled" : ""}`} aria-hidden="true">
    <path d="M12 2.500c.9 5.700 3.800 8.600 9.500 9.500-5.700.900-8.600 3.800-9.500 9.500-.900-5.700-3.800-8.600-9.500-9.500 5.700-.900 8.600-3.800 9.500-9.500z" />
  </svg>;
}

export function Dot({ color }: { color: LifeColor | null | undefined }) {
  return <span className="lf-dot" style={{ background: color ? cssColor(color) : "var(--border-strong)" }} aria-hidden="true" />;
}

export function IconButton({ icon, label, onClick, off = false, className = "", pressed }: {
  icon: IconName; label: string; onClick: () => void; off?: boolean; className?: string; pressed?: boolean;
}) {
  // aria-disabled keeps keyboard focus in place when an item reaches the end of its list.
  return <button type="button" className={`lf-icon-btn ${className}`} aria-label={label} title={label}
    aria-disabled={off || undefined} aria-pressed={pressed} onClick={() => { if (!off) onClick(); }}>
    <Icon name={icon} />
  </button>;
}

export function Pills<T extends string>({ label, value, options, onChange }: {
  label: string; value: T; options: readonly (readonly [T, string])[]; onChange: (value: T) => void;
}) {
  return <div className="lf-pill-group" role="group" aria-label={label}>
    {options.map(([key, text]) => <button key={key} type="button" aria-pressed={value === key}
      className={value === key ? "active" : undefined} onClick={() => onChange(key)}>{text}</button>)}
  </div>;
}

/** Destructive actions take a second, explicit click. */
export function ConfirmButton({ label, confirm, onConfirm, className = "lf-btn" }: {
  label: string; confirm: string; onConfirm: () => void; className?: string;
}) {
  const [armed, setArmed] = useState(false);
  useEffect(() => {
    if (!armed) return;
    const timer = window.setTimeout(() => setArmed(false), 6000);
    return () => window.clearTimeout(timer);
  }, [armed]);
  return <button type="button" className={`${className}${armed ? " danger" : ""}`} aria-live="polite"
    onBlur={() => setArmed(false)}
    onClick={() => { if (armed) { setArmed(false); onConfirm(); } else setArmed(true); }}>
    {armed ? confirm : label}
  </button>;
}

/**
 * A line of text you edit in place. While it has focus the local draft wins, so a background
 * sync can never overwrite what is being typed.
 */
export function InlineText({ value, onCommit, label, placeholder, maxLength, className = "", clearOnCommit = false }: {
  value: string; onCommit: (next: string) => boolean; label: string; placeholder?: string; maxLength: number;
  className?: string; clearOnCommit?: boolean;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const cancelled = useRef(false);
  function commit() {
    if (cancelled.current) { cancelled.current = false; setDraft(null); return; }
    const next = (draft ?? "").trim();
    if (draft === null || !next || next === value) { setDraft(null); return; }
    if (onCommit(next)) setDraft(null);
  }
  return <input type="text" className={`lf-inline ${className}`} aria-label={label} placeholder={placeholder}
    maxLength={maxLength} value={draft ?? value}
    onChange={event => setDraft(event.target.value)}
    onBlur={commit}
    onKeyDown={event => {
      if (event.nativeEvent.isComposing) return;
      if (event.key === "Enter") {
        event.preventDefault();
        if (clearOnCommit) commit(); else event.currentTarget.blur();
      }
      if (event.key === "Escape") { cancelled.current = true; event.currentTarget.blur(); }
    }} />;
}

export function ColorPicker({ value, onChange, name }: { value: LifeColor; onChange: (color: LifeColor) => void; name: string }) {
  return <fieldset className="lf-swatches">
    <legend>Color</legend>
    {LIFE_COLOR_KEYS.map(key => <label key={key} title={LIFE_COLORS[key].label} style={{ "--swatch": cssColor(key) } as React.CSSProperties}>
      <input type="radio" name={name} checked={value === key} onChange={() => onChange(key)} aria-label={LIFE_COLORS[key].label} />
      <span aria-hidden="true" />
    </label>)}
  </fieldset>;
}

const WEEKDAY = new Intl.DateTimeFormat("en-US", { weekday: "narrow", timeZone: "UTC" });

export function HydrationDots({ status }: { status: RootStatus }) {
  const count = status.days.filter(day => day.watered).length;
  return <div className="lf-week" role="img" aria-label={`Watered ${count} of the last 7 days`}
    style={{ "--c": cssColor(status.root.color) } as React.CSSProperties}>
    {status.days.map((day, index) => <span key={day.date} className={`${day.watered ? "on" : ""}${index === 6 ? " today" : ""}`}>
      <i /><b>{WEEKDAY.format(Date.parse(`${day.date}T00:00:00Z`))}</b>
    </span>)}
  </div>;
}

/** Moving a row re-inserts its DOM node, which can drop focus; put it back for keyboard users. */
export function keepFocus() {
  const element = document.activeElement;
  window.requestAnimationFrame(() => {
    if (element instanceof HTMLElement && element.isConnected && document.activeElement !== element) {
      element.focus({ preventScroll: true });
    }
  });
}

let dragging: { scope: string; id: string } | null = null;

/** Arrow buttons and drag handles over one ordered list of ids. */
export function useReorder(scope: string, ids: readonly string[], onReorder: (ids: string[]) => void) {
  const [over, setOver] = useState<string | null>(null);
  return {
    first: (id: string) => ids[0] === id,
    last: (id: string) => ids[ids.length - 1] === id,
    step(id: string, by: -1 | 1) {
      keepFocus();
      onReorder(moved(ids, id, by));
    },
    handle: (id: string) => ({
      draggable: true,
      onDragStart(event: React.DragEvent<HTMLElement>) {
        dragging = { scope, id };
        event.dataTransfer.effectAllowed = "move";
        event.dataTransfer.setData("text/plain", id);
        const row = event.currentTarget.closest<HTMLElement>("[data-row]");
        if (row) event.dataTransfer.setDragImage(row, 16, 16);
      },
      onDragEnd() { dragging = null; setOver(null); }
    }),
    row: (id: string) => ({
      "data-row": id,
      "data-over": over === id || undefined,
      onDragOver(event: React.DragEvent<HTMLElement>) {
        if (dragging?.scope !== scope) return;
        event.preventDefault();
        event.stopPropagation();
        if (over !== id) setOver(id);
      },
      onDragLeave(event: React.DragEvent<HTMLElement>) {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setOver(null);
      },
      onDrop(event: React.DragEvent<HTMLElement>) {
        if (dragging?.scope !== scope) return;
        event.preventDefault();
        event.stopPropagation();
        const source = dragging.id;
        dragging = null;
        setOver(null);
        if (source !== id) onReorder(movedTo(ids, source, id));
      }
    })
  };
}

export function Grip(props: React.HTMLAttributes<HTMLSpanElement> & { draggable?: boolean }) {
  return <span className="lf-grip" title="Drag to reorder" aria-hidden="true" {...props}>
    <svg viewBox="0 0 10 16"><path d="M3 3h.01 M7 3h.01 M3 8h.01 M7 8h.01 M3 13h.01 M7 13h.01" /></svg>
  </span>;
}
