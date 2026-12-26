"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { peopleGroups } from "../../lib/life/analytics";
import { readBranchParam, resolveDeepLinkedBranch, stripBranchParamFromUrl } from "../../lib/life/deep-link";
import type { LifeAction, LifeStateResponse } from "../../lib/life/types";
import { QuickJumpTrigger } from "../quick-jump";
import { ThemeToggle } from "../theme-provider";
import { BranchesView } from "./branches-view";
import { PeopleView } from "./people-view";
import { ReviewView } from "./review-view";
import { SettingsView } from "./settings-view";
import { TreeView } from "./tree-view";
import { Icon } from "./ui";
import { useLifeState } from "./use-life-state";
import { useToday } from "./use-today";

const TABS = [["tree", "Tree"], ["branches", "Branches"], ["people", "People"], ["review", "Weekly Review"]] as const;
type LifeTab = (typeof TABS)[number][0] | "settings";
const isTab = (value: string): value is LifeTab => value === "settings" || TABS.some(([key]) => key === value);

type Toast = { id: number; text: string; undo?: () => void; error?: boolean };

export function LifeApp({
  initial,
  local,
  initialToday,
  initialBranch = null
}: {
  initial: LifeStateResponse;
  local: boolean;
  initialToday: string;
  initialBranch?: string | null;
}) {
  const { data, focus, pendingCount, syncStatus, syncError, act: send, actBatch: sendBatch, retrySync } = useLifeState(initial, local);
  const initialTarget = resolveDeepLinkedBranch(initial.data, initialBranch)?.id ?? null;
  const [tab, setTab] = useState<LifeTab>(initialTarget ? "branches" : "tree");
  const [targetBranchId, setTargetBranchId] = useState<string | null>(initialTarget);
  const [toast, setToast] = useState<Toast | null>(null);
  const toastId = useRef(0);
  const back = useRef<LifeTab>(initialTarget ? "branches" : "tree");
  const dataRef = useRef(data);
  dataRef.current = data;
  const lastInitialBranch = useRef<string | null>(initialBranch);
  const today = useToday(initialToday);

  useEffect(() => {
    if (initialBranch === lastInitialBranch.current) return;
    lastInitialBranch.current = initialBranch;
    const resolved = resolveDeepLinkedBranch(dataRef.current, initialBranch);
    if (resolved) {
      setTab("branches");
      setTargetBranchId(resolved.id);
    }
  }, [initialBranch]);

  useEffect(() => {
    const sync = () => {
      const fromQuery = resolveDeepLinkedBranch(dataRef.current, readBranchParam(window.location.search));
      if (fromQuery) {
        setTab("branches");
        setTargetBranchId(fromQuery.id);
        return;
      }
      const hash = window.location.hash.slice(1);
      if (isTab(hash)) setTab(hash);
      else if (!hash) setTab("tree");
    };
    sync();
    window.addEventListener("hashchange", sync);
    window.addEventListener("popstate", sync);
    return () => {
      window.removeEventListener("hashchange", sync);
      window.removeEventListener("popstate", sync);
    };
  }, []);
  useEffect(() => { if (tab !== "settings") back.current = tab; }, [tab]);

  const handleTargetBranchHandled = useCallback(() => {
    setTargetBranchId(null);
    const cleaned = stripBranchParamFromUrl(window.location, "#branches");
    const current = `${window.location.pathname}${window.location.search}${window.location.hash}`;
    if (cleaned !== current) {
      window.history.replaceState(null, "", cleaned);
    }
  }, []);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), toast.error ? 9000 : 6000);
    return () => window.clearTimeout(timer);
  }, [toast]);

  const notify = useCallback((text: string, undo?: () => void) => setToast({ id: ++toastId.current, text, undo }), []);
  const act = useCallback((action: LifeAction) => {
    const error = send(action);
    if (error) setToast({ id: ++toastId.current, text: error, error: true });
    return error === null;
  }, [send]);
  const actBatch = useCallback((actions: readonly LifeAction[]) => {
    const error = sendBatch(actions);
    if (error) setToast({ id: ++toastId.current, text: error, error: true });
    return error === null;
  }, [sendBatch]);

  function open(next: LifeTab) {
    if (next === tab) return;
    setTargetBranchId(null);
    setTab(next);
    window.history.pushState(null, "", stripBranchParamFromUrl(window.location, `#${next}`));
    window.scrollTo(0, 0);
  }

  const groups = peopleGroups(data.people, "all", today);
  const due = groups.filter(group => group.key === "overdue" || group.key === "today").reduce((sum, group) => sum + group.people.length, 0);
  const tone = syncStatus === "error" ? "error" : syncStatus === "synced" && pendingCount === 0 ? "good" : "pending";
  const label = syncStatus === "syncing" ? "Syncing…"
    : syncStatus === "queued" ? `Saving (${pendingCount})…`
      : syncStatus === "offline" ? `Offline (${pendingCount} queued)`
        : syncStatus === "error" ? "Sync error" : local ? "Saved locally" : "Synced";
  const view = { data, focus, today, act, actBatch, notify };

  return <div className="lf-root">
    <header className="lf-header">
      <div className="lf-topbar">
        <div className="lf-brand">
          <Link href="/" prefetch={false} className="lf-home-link" aria-label="Back to Atlas home" title="Atlas home">
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M14 6l-6 6 6 6" /></svg><span>Atlas</span>
          </Link>
          <h1 className="lf-workspace">Life</h1>
          <span className={`lf-sync-pill ${tone}`} title={syncError ?? label}>
            <span className="lf-sync-dot" aria-hidden="true" /><span className="lf-sync-label">{label}</span>
            {(syncStatus === "error" || syncStatus === "offline") && pendingCount > 0 && <button type="button" onClick={retrySync}>Retry</button>}
          </span>
        </div>
        <div className="lf-header-actions">
          <QuickJumpTrigger className="qj-compact" />
          <ThemeToggle iconOnly className="lf-icon-action" />
          <button type="button" className={`lf-icon-action${tab === "settings" ? " active" : ""}`} aria-label="Settings" title="Settings"
            aria-current={tab === "settings" ? "page" : undefined} onClick={() => open(tab === "settings" ? back.current : "settings")}>
            <Icon name="gear" />
          </button>
        </div>
      </div>
      <nav className="lf-navigation" aria-label="Life sections">
        {TABS.map(([key, text]) => <button key={key} type="button" className={tab === key ? "active" : undefined}
          aria-current={tab === key ? "page" : undefined} onClick={() => open(key)}>
          <Icon name={key} /><span>{key === "review" ? <><span className="lf-wide-only">Weekly </span>Review</> : text}</span>
          {key === "people" && due > 0 && <span className="lf-nav-count" title="Due or overdue">{due}</span>}
        </button>)}
      </nav>
    </header>

    <main className="lf-main">
      {syncStatus === "error" && syncError && <p className="notice warning" role="alert">{syncError}</p>}
      <div hidden={tab !== "tree"}><TreeView {...view} visible={tab === "tree"} onOpenBranches={() => open("branches")} /></div>
      <div hidden={tab !== "branches"}>
        <BranchesView
          {...view}
          visible={tab === "branches"}
          targetBranchId={targetBranchId}
          onTargetBranchHandled={handleTargetBranchHandled}
        />
      </div>
      <div hidden={tab !== "people"}><PeopleView {...view} /></div>
      <div hidden={tab !== "review"}><ReviewView {...view} /></div>
      <div hidden={tab !== "settings"}><SettingsView {...view} /></div>
    </main>

    <div className="lf-toast-region" role={toast?.error ? "alert" : "status"}>
      {toast && <div key={toast.id} className={`lf-toast${toast.error ? " error" : ""}`}>
        <span>{toast.text}</span>
        {toast.undo && <button type="button" onClick={() => { const { undo } = toast; setToast(null); undo?.(); }}>Undo</button>}
        <button type="button" className="lf-toast-close" aria-label="Dismiss" onClick={() => setToast(null)}><Icon name="close" /></button>
      </div>}
    </div>
  </div>;
}
