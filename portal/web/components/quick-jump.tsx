"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { cssColor, type LifeBranch } from "../lib/life/types";
import {
  allQuickJumpItems,
  filterQuickJumpItems,
  isQuickJumpDisabledPath,
  nextQuickJumpIndex,
  resolveQuickJumpNavigation,
  shouldOpenQuickJumpKey,
  type QuickJumpGroup,
  type QuickJumpItem
} from "../lib/quick-jump";
import { usePrivacy } from "./finance/shared/privacy";
import { useTheme } from "./theme-provider";

const OPEN_EVENT = "atlas:open-quick-jump";
const BRANCH_CACHE_TTL_MS = 60_000;

let cachedBranches: { items: LifeBranch[]; fetchedAt: number } | null = null;

/** Programmatically open the global Quick Jump palette from any topbar button. */
export function openQuickJump() {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent(OPEN_EVENT));
}

function parseBranchesPayload(payload: unknown): LifeBranch[] | null {
  if (!payload || typeof payload !== "object") return null;
  const data = (payload as { data?: unknown }).data;
  if (!data || typeof data !== "object") return null;
  const branches = (data as { branches?: unknown }).branches;
  if (!Array.isArray(branches)) return null;
  return branches.filter((entry): entry is LifeBranch =>
    Boolean(entry)
    && typeof entry === "object"
    && typeof (entry as LifeBranch).id === "string"
    && typeof (entry as LifeBranch).name === "string"
    && typeof (entry as LifeBranch).color === "string"
  );
}

/** Quiet desktop topbar trigger hint for Cmd+K Quick Jump (hidden on narrow mobile screens). */
export function QuickJumpTrigger({ className = "" }: { className?: string }) {
  return <button
    type="button"
    className={`atlas-util-btn atlas-qj-trigger${className ? ` ${className}` : ""}`}
    aria-label="Open Quick Jump (Command+K)"
    title="Quick Jump (⌘K / Ctrl+K)"
    onClick={openQuickJump}
  >
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <circle cx="11" cy="11" r="6.5" />
      <path d="M16 16l4.5 4.5" />
    </svg>
    <span className="atlas-qj-trigger-label">Jump</span>
    <kbd className="atlas-qj-kbd">⌘K</kbd>
  </button>;
}

/** Global Cmd+K / Ctrl+K command palette mounted once in RootLayout. */
export function QuickJump() {
  const router = useRouter();
  const pathname = usePathname() ?? "/";
  const theme = useTheme();
  const privacy = usePrivacy();

  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const [branches, setBranches] = useState<LifeBranch[]>(() => cachedBranches?.items ?? []);

  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const returnFocusRef = useRef<HTMLElement | null>(null);
  const disabled = isQuickJumpDisabledPath(pathname);

  const close = useCallback((restoreFocus = true) => {
    setOpen(false);
    setQuery("");
    setActiveIndex(0);
    if (restoreFocus) {
      const target = returnFocusRef.current;
      returnFocusRef.current = null;
      window.requestAnimationFrame(() => {
        if (target && target.isConnected) target.focus({ preventScroll: true });
      });
    } else {
      returnFocusRef.current = null;
    }
  }, []);

  const openPalette = useCallback(() => {
    if (disabled) return;
    const current = document.activeElement;
    returnFocusRef.current = current instanceof HTMLElement ? current : null;
    setQuery("");
    setActiveIndex(0);
    setOpen(true);
  }, [disabled]);

  // Close automatically if route moves onto /unlock.
  useEffect(() => {
    if (disabled && open) setOpen(false);
  }, [disabled, open]);

  // Global Cmd+K / Ctrl+K shortcut and custom open trigger event.
  useEffect(() => {
    if (disabled) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (shouldOpenQuickJumpKey(event)) {
        event.preventDefault();
        if (open) close(true);
        else openPalette();
      } else if (open && event.key === "Escape") {
        event.preventDefault();
        close(true);
      }
    };
    const onCustomOpen = () => openPalette();
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener(OPEN_EVENT, onCustomOpen);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener(OPEN_EVENT, onCustomOpen);
    };
  }, [disabled, open, openPalette, close]);

  // Focus input on open and lazily refresh dynamic active Life branches with graceful fallback.
  useEffect(() => {
    if (!open) return;
    inputRef.current?.focus();

    const now = Date.now();
    if (cachedBranches && now - cachedBranches.fetchedAt < BRANCH_CACHE_TTL_MS) {
      setBranches(cachedBranches.items);
      return;
    }

    const controller = new AbortController();
    fetch("/life/data", { credentials: "same-origin", cache: "no-store", signal: controller.signal })
      .then(response => response.ok ? response.json() : null)
      .then(payload => {
        const parsed = parseBranchesPayload(payload);
        if (!parsed) return;
        cachedBranches = { items: parsed, fetchedAt: Date.now() };
        setBranches(parsed);
      })
      .catch(() => {
        // Graceful fallback: unauthenticated, offline, or aborted fetches leave static items usable.
      });
    return () => controller.abort();
  }, [open]);

  const items = useMemo(() => allQuickJumpItems(branches), [branches]);
  const filtered = useMemo(() => filterQuickJumpItems(items, query), [items, query]);

  useEffect(() => {
    setActiveIndex(filtered.length > 0 ? 0 : -1);
  }, [query, filtered.length]);

  useEffect(() => {
    if (!open || activeIndex < 0) return;
    const option = listRef.current?.querySelector<HTMLElement>(`[data-qj-index="${activeIndex}"]`);
    option?.scrollIntoView({ block: "nearest" });
  }, [open, activeIndex]);

  const execute = useCallback((item: QuickJumpItem) => {
    if (item.action === "toggle_privacy") {
      privacy?.toggleHidden();
      close(true);
      return;
    }
    if (item.action === "toggle_theme") {
      theme?.toggleTheme();
      close(true);
      return;
    }
    if (item.href) {
      close(false);
      const plan = resolveQuickJumpNavigation(window.location, item.href);
      if (plan.mode === "same-path-hash") {
        const current = `${window.location.pathname}${window.location.search}${window.location.hash}`;
        if (current !== plan.href) {
          window.history.pushState(null, "", plan.href);
        }
        window.dispatchEvent(new Event("hashchange"));
      } else {
        router.push(plan.href);
      }
    }
  }, [close, privacy, router, theme]);

  if (!open || disabled) return null;

  // Group filtered items while preserving ranked order within each group.
  const groups: Array<{ name: QuickJumpGroup; entries: Array<{ item: QuickJumpItem; flatIndex: number }> }> = [];
  const byGroup = new Map<QuickJumpGroup, Array<{ item: QuickJumpItem; flatIndex: number }>>();
  filtered.forEach((item, flatIndex) => {
    let bucket = byGroup.get(item.group);
    if (!bucket) {
      bucket = [];
      byGroup.set(item.group, bucket);
      groups.push({ name: item.group, entries: bucket });
    }
    bucket.push({ item, flatIndex });
  });

  const activeItem = activeIndex >= 0 ? filtered[activeIndex] : null;

  function itemMeta(item: QuickJumpItem): string | undefined {
    if (item.action === "toggle_privacy") {
      return privacy?.hidden ? "Currently locked" : "Currently visible";
    }
    if (item.action === "toggle_theme") {
      return theme?.resolved === "light" ? "Switch to Dark" : "Switch to Daylight";
    }
    return item.meta;
  }

  return <div
    className="qj-backdrop"
    role="presentation"
    onMouseDown={event => {
      if (event.target === event.currentTarget) close(true);
    }}
  >
    <div
      className="qj-dialog"
      role="dialog"
      aria-modal="true"
      aria-label="Quick Jump"
    >
      <div className="qj-search">
        <svg className="qj-search-icon" viewBox="0 0 24 24" aria-hidden="true">
          <circle cx="11" cy="11" r="6.5" />
          <path d="M16 16l4.5 4.5" />
        </svg>
        <input
          ref={inputRef}
          type="text"
          role="combobox"
          aria-expanded="true"
          aria-controls="qj-listbox"
          aria-activedescendant={activeItem ? `qj-opt-${activeItem.id}` : undefined}
          aria-label="Jump to portal, Life branch, or action"
          placeholder="Jump to portal, branch, or action…"
          value={query}
          onChange={event => setQuery(event.target.value)}
          onKeyDown={event => {
            if (event.key === "ArrowDown") {
              event.preventDefault();
              setActiveIndex(current => nextQuickJumpIndex(current, 1, filtered.length));
            } else if (event.key === "ArrowUp") {
              event.preventDefault();
              setActiveIndex(current => nextQuickJumpIndex(current, -1, filtered.length));
            } else if (event.key === "Enter" && activeItem) {
              event.preventDefault();
              execute(activeItem);
            } else if (event.key === "Escape") {
              event.preventDefault();
              close(true);
            }
          }}
        />
        <kbd className="qj-esc">ESC</kbd>
      </div>

      <div id="qj-listbox" ref={listRef} className="qj-list" role="listbox" aria-label="Quick Jump targets">
        {groups.length === 0 ? (
          <p className="qj-empty">No matching portals, branches, or actions.</p>
        ) : (
          groups.map(group => (
            <div key={group.name} className="qj-group">
              <div className="qj-group-label" aria-hidden="true">{group.name}</div>
              {group.entries.map(({ item, flatIndex }) => {
                const selected = flatIndex === activeIndex;
                const meta = itemMeta(item);
                return <button
                  key={item.id}
                  id={`qj-opt-${item.id}`}
                  type="button"
                  role="option"
                  aria-selected={selected}
                  data-qj-index={flatIndex}
                  className={`qj-item${selected ? " active" : ""}`}
                  onMouseEnter={() => setActiveIndex(flatIndex)}
                  onClick={() => execute(item)}
                >
                  {item.color ? (
                    <span className="qj-dot" style={{ background: cssColor(item.color) }} aria-hidden="true" />
                  ) : (
                    <span className="qj-glyph" aria-hidden="true">{item.action ? "⚡" : "→"}</span>
                  )}
                  <span className="qj-label">{item.label}</span>
                  {meta && <span className="qj-meta">{meta}</span>}
                  {item.shortcut && <kbd className="qj-key">{item.shortcut}</kbd>}
                </button>;
              })}
            </div>
          ))
        )}
      </div>

      <footer className="qj-foot" aria-hidden="true">
        <span><kbd>↑</kbd><kbd>↓</kbd> navigate</span>
        <span><kbd>↵</kbd> open</span>
        <span><kbd>⌘K</kbd> close</span>
      </footer>
    </div>
  </div>;
}
