"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  categoryColor,
  dailyGoalForTrack,
  filterSessionsByRange,
  filterSessionsByTrack,
  formatDuration,
  isWorkCategory,
  localDateKey,
  sessionTrack,
  sessionsToCsv,
  shortDateLabel
} from "../../lib/focus/analytics";
import type { FocusRange, FocusSession, FocusStateResponse, FocusTrackFilter } from "../../lib/focus/types";
import type { FocusLinkedTask } from "../../lib/focus/linked-tasks";
import { useFocusState } from "./use-focus-state";
import { TimerCard } from "./timer-card";
import {
  CategoryDonutChart,
  ConsistencyHeatmap,
  DailyGoalCard,
  HoursBarChart,
  SprintCard,
  StudyEvCard,
  TimeOfDayChart
} from "./visuals";
import { SessionDialog } from "./session-dialog";
import { SettingsView } from "./settings-view";
import { ThemeToggle } from "../theme-provider";
import { HideValuesToggle } from "../hide-values-toggle";

type FocusTab = "overview" | "history" | "settings";
const EMPTY_TASKS: FocusLinkedTask[] = [];

function formatLocalStartTime(iso: string): string {
  const dt = new Date(iso);
  if (!Number.isFinite(dt.getTime())) return "";
  return dt.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
}

export function FocusApp({
  initial,
  local,
  initialToday,
  initialTasks = EMPTY_TASKS
}: {
  initial: FocusStateResponse;
  local: boolean;
  initialToday: string;
  initialTasks?: FocusLinkedTask[];
}) {
  const {
    data,
    pendingCount,
    syncStatus,
    syncError,
    upsertSession,
    deleteSession,
    updateSettings,
    retrySync
  } = useFocusState(initial, local);

  const [tab, setTab] = useState<FocusTab>("overview");
  const [range, setRange] = useState<FocusRange>("7d");
  const [analyticsTrack, setAnalyticsTrack] = useState<FocusTrackFilter>("all");
  const [todayKey, setTodayKey] = useState<string>(initialToday);
  const [liveElapsedSeconds, setLiveElapsedSeconds] = useState(0);
  const [isFocusRunning, setIsFocusRunning] = useState(false);
  const [liveCategory, setLiveCategory] = useState<string>(initial.data.settings.categories[0] ?? "Coding");
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editingSession, setEditingSession] = useState<FocusSession | null>(null);
  const [search, setSearch] = useState("");
  const [categoryFilter, setCategoryFilter] = useState("all");
  const [historyTrack, setHistoryTrack] = useState<FocusTrackFilter>("all");

  // Keep todayKey aligned to the user's exact browser local calendar day.
  useEffect(() => {
    const syncToday = () => setTodayKey(localDateKey());
    syncToday();
    const id = window.setInterval(syncToday, 60_000);
    const onVisible = () => {
      if (document.visibilityState === "visible") syncToday();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.clearInterval(id);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, []);

  // Support optional #history or #settings deep links on mount and hashchange.
  useEffect(() => {
    const syncHash = () => {
      const hash = window.location.hash.replace(/^#/, "");
      if (hash === "history" || hash === "settings" || hash === "overview") {
        setTab(hash);
      }
    };
    syncHash();
    window.addEventListener("hashchange", syncHash);
    return () => window.removeEventListener("hashchange", syncHash);
  }, []);

  const handleLiveFocus = useCallback((seconds: number, running: boolean, category: string) => {
    setLiveElapsedSeconds(seconds);
    setIsFocusRunning(running);
    setLiveCategory(category);
  }, []);

  const liveTrack = sessionTrack(liveCategory, data.settings);
  const livePrepSeconds = liveTrack === "prep" ? liveElapsedSeconds : 0;
  const liveWorkSeconds = liveTrack === "work" ? liveElapsedSeconds : 0;
  const isPrepFocusRunning = isFocusRunning && liveTrack === "prep";

  const analyticsSessions = useMemo(
    () => filterSessionsByTrack(data.sessions, analyticsTrack, data.settings),
    [data.sessions, analyticsTrack, data.settings]
  );

  const analyticsDailyGoalMinutes = dailyGoalForTrack(analyticsTrack, data.settings);

  const rangedSessions = useMemo(
    () => filterSessionsByRange(analyticsSessions, range, todayKey, data.settings),
    [analyticsSessions, range, todayKey, data.settings]
  );

  const historySessions = useMemo(() => {
    const q = search.trim().toLowerCase();
    return data.sessions.filter(s => {
      if (historyTrack !== "all" && sessionTrack(s.category, data.settings) !== historyTrack) return false;
      if (categoryFilter !== "all" && s.category !== categoryFilter) return false;
      if (!q) return true;
      return (
        s.category.toLowerCase().includes(q) ||
        s.note.toLowerCase().includes(q) ||
        s.date.includes(q) ||
        s.preset.toLowerCase().includes(q)
      );
    });
  }, [data.sessions, data.settings, historyTrack, search, categoryFilter]);

  const allCategories = useMemo(() => {
    const set = new Set<string>(data.settings.categories);
    for (const s of data.sessions) set.add(s.category);
    return [...set];
  }, [data.settings.categories, data.sessions]);

  function openNewSession() {
    setEditingSession(null);
    setDialogOpen(true);
  }

  function openEditSession(session: FocusSession) {
    setEditingSession(session);
    setDialogOpen(true);
  }

  function handleExportCsv() {
    const csv = sessionsToCsv(data.sessions);
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `atlas-focus-${todayKey}.csv`;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  const syncTone = syncStatus === "error"
    ? "error"
    : syncStatus === "synced" && pendingCount === 0 ? "good" : "pending";

  const syncLabel = syncStatus === "syncing"
    ? "Syncing…"
    : syncStatus === "queued"
      ? `Saving (${pendingCount})…`
      : syncStatus === "offline"
        ? `Offline (${pendingCount} queued)`
        : syncStatus === "error"
          ? "Sync error"
          : local ? "Saved locally" : "Synced";

  return <div className="fc-root">
    <header className="fc-header">
      <div className="fc-topbar">
        <div className="fc-brand">
          <Link href="/" prefetch={false} className="fc-home-link" aria-label="Back to Atlas home" title="Atlas home">
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M14 6l-6 6 6 6" /></svg>
            <span>Atlas</span>
          </Link>
          <span className="fc-workspace">Focus</span>
          <span className={`fc-sync-pill ${syncTone}`} title={syncError ?? syncLabel} aria-label={syncLabel}>
            <span className="fc-sync-dot" aria-hidden="true" />
            <span className="fc-sync-label">{syncLabel}</span>
            {(syncStatus === "error" || syncStatus === "offline") && pendingCount > 0 && (
              <button type="button" onClick={retrySync}>Retry</button>
            )}
          </span>
        </div>
        <div className="fc-header-actions">
          <HideValuesToggle initial={false} iconOnly />
          <ThemeToggle iconOnly className="fc-icon-action" />
          <button type="button" className="fc-header-btn" onClick={handleExportCsv}
            disabled={data.sessions.length === 0} title="Download full focus history as CSV">
            <span className="fc-hide-mobile">Export </span>
            <span>CSV</span>
          </button>
          <button
            type="button"
            className="fc-header-btn fc-header-btn-quiet"
            aria-label="Log manual session"
            title="Add an offline session manually — timed sessions log automatically"
            onClick={openNewSession}>
            + Manual
          </button>
          <button type="button"
            className={`fc-icon-action${tab === "settings" ? " active" : ""}`}
            aria-label="Settings" title="Settings"
            aria-current={tab === "settings" ? "page" : undefined}
            onClick={() => setTab(current => current === "settings" ? "overview" : "settings")}>
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <path d="M10 3h4l1 3 3 1 3 4v2l-3 4-3 1-1 3h-4l-1-3-3-1-3-4v-2l3-4 3-1z" />
              <circle cx="12" cy="12" r="3" />
            </svg>
          </button>
        </div>
      </div>

      <nav className="fc-navigation" aria-label="Focus sections">
        <button type="button" className={tab === "overview" ? "active" : undefined}
          aria-current={tab === "overview" ? "page" : undefined}
          onClick={() => setTab("overview")}>
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <circle cx="12" cy="13" r="8" />
            <path d="M12 9v4l2.5 2.5 M9 2h6" />
          </svg>
          <span>Timer &amp; Progress</span>
        </button>
        <button type="button" className={tab === "history" ? "active" : undefined}
          aria-current={tab === "history" ? "page" : undefined}
          onClick={() => setTab("history")}>
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d="M5 6h14 M5 12h14 M5 18h14" />
          </svg>
          <span>History</span>
          {data.sessions.length > 0 && <span className="fc-nav-count">{data.sessions.length}</span>}
        </button>
      </nav>
    </header>

    <main className="fc-main">
      {syncError && (
        <div className="notice warning" role="alert">
          {syncError}
        </div>
      )}

      <div hidden={tab !== "overview"} style={{ display: tab === "overview" ? "flex" : undefined, flexDirection: "column", gap: 18 }}>
        <div className="fc-hero-grid">
          <TimerCard
            settings={data.settings}
            todayKey={todayKey}
            active={tab === "overview" && !dialogOpen}
            lifeTasks={initialTasks}
            onCompleteSession={upsertSession}
            onUpdateSettings={updateSettings}
            onLiveFocusChange={handleLiveFocus}
          />
          <div className="fc-side-stack">
            <DailyGoalCard
              sessions={data.sessions}
              todayKey={todayKey}
              settings={data.settings}
              livePrepSeconds={livePrepSeconds}
              liveWorkSeconds={liveWorkSeconds}
            />
            <SprintCard
              sessions={data.sessions}
              todayKey={todayKey}
              settings={data.settings}
              liveElapsedSeconds={livePrepSeconds}
            />
            <StudyEvCard
              sessions={data.sessions}
              todayKey={todayKey}
              settings={data.settings}
              liveElapsedSeconds={livePrepSeconds}
              isFocusRunning={isPrepFocusRunning}
              onOpenSettings={() => setTab("settings")}
            />
          </div>
        </div>

        <ConsistencyHeatmap
          sessions={analyticsSessions}
          todayKey={todayKey}
          goalMinutes={analyticsDailyGoalMinutes}
          trackFilter={analyticsTrack}
          onTrackChange={setAnalyticsTrack}
        />

        <div className="fc-analytics-head">
          <h2>Focus Analytics</h2>
          <div className="fc-analytics-controls">
            <div className="fc-pill-group" role="group" aria-label="Analytics track">
              {([
                ["all", "All"],
                ["prep", "Prep"],
                ["work", "Work"]
              ] as const).map(([key, label]) => (
                <button key={key} type="button" aria-pressed={analyticsTrack === key}
                  className={analyticsTrack === key ? "active" : undefined}
                  onClick={() => setAnalyticsTrack(key)}>
                  {label}
                </button>
              ))}
            </div>
            <div className="fc-pill-group" role="group" aria-label="Analytics range">
              {([
                ["7d", "7D"],
                ["30d", "30D"],
                ["sprint", "Sprint"],
                ["all", "All"]
              ] as const).map(([key, label]) => (
                <button key={key} type="button" aria-pressed={range === key}
                  className={range === key ? "active" : undefined}
                  onClick={() => setRange(key)}>
                  {label}
                </button>
              ))}
            </div>
          </div>
        </div>

        <div className="fc-charts-grid">
          <HoursBarChart
            sessions={analyticsSessions}
            range={range}
            todayKey={todayKey}
            settings={data.settings}
            goalMinutes={analyticsDailyGoalMinutes}
          />
          <CategoryDonutChart
            sessions={rangedSessions}
            categories={data.settings.categories}
          />
        </div>

        <TimeOfDayChart sessions={rangedSessions} />
      </div>

      {tab === "history" && (
        <section className="fc-card" aria-label="Focus session history">
          <div className="fc-card-head">
            <div>
              <div className="fc-eyebrow">Session Log</div>
              <h2>{historySessions.length} {historySessions.length === 1 ? "session" : "sessions"}</h2>
            </div>
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
              <button type="button" className="fc-header-btn" onClick={handleExportCsv}
                disabled={data.sessions.length === 0}>
                Export CSV
              </button>
              <button type="button" className="fc-header-btn primary" onClick={openNewSession}>
                + Log Session
              </button>
            </div>
          </div>

          <div className="fc-filter-row">
            <div className="fc-pill-group" role="group" aria-label="Filter history by track">
              {([
                ["all", "All"],
                ["prep", "Prep"],
                ["work", "Work"]
              ] as const).map(([key, label]) => (
                <button key={key} type="button" aria-pressed={historyTrack === key}
                  className={historyTrack === key ? "active" : undefined}
                  onClick={() => { setHistoryTrack(key); setCategoryFilter("all"); }}>
                  {label}
                </button>
              ))}
            </div>
            <input type="search" placeholder="Search notes, categories, or dates (YYYY-MM-DD)…"
              value={search} onChange={e => setSearch(e.target.value)} />
            <select aria-label="Filter by category" value={categoryFilter}
              onChange={e => setCategoryFilter(e.target.value)}>
              <option value="all">All categories</option>
              {allCategories.map(cat => <option key={cat} value={cat}>{cat}</option>)}
            </select>
          </div>

          {historySessions.length === 0 ? (
            <p className="fc-muted">
              {data.sessions.length === 0
                ? "No focus sessions logged yet. Start the Pomodoro timer or log an offline session."
                : "No sessions match your current filter."}
            </p>
          ) : (
            <div className="fc-session-list">
              {historySessions.map(session => {
                const isWork = isWorkCategory(session.category, data.settings);
                return (
                  <article key={session.id} className="fc-session-row">
                    <div className="fc-session-main">
                      <div className="fc-session-title">
                        <span className="fc-session-badge">
                          <span className="fc-cat-dot"
                            style={{ background: categoryColor(session.category, data.settings.categories) }} />
                          {session.category}
                        </span>
                        {isWork && <span className="fc-track-pill work">Work</span>}
                        <strong>{formatDuration(session.duration_minutes)}</strong>
                        <span className="fc-session-meta">
                          {shortDateLabel(session.date)}
                          {formatLocalStartTime(session.started_at) ? ` · ${formatLocalStartTime(session.started_at)}` : ""}
                          {` · ${session.preset}`}
                          {session.source === "manual" ? " · manual" : ""}
                        </span>
                      </div>
                      {session.note && <div className="fc-session-note">{session.note}</div>}
                    </div>
                    <div className="fc-session-actions">
                      <button type="button" onClick={() => openEditSession(session)}>Edit</button>
                      <button type="button" onClick={() => deleteSession(session.id)}>Delete</button>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </section>
      )}

      {tab === "settings" && (
        <SettingsView settings={data.settings} onSave={updateSettings} />
      )}
    </main>

    <SessionDialog
      open={dialogOpen}
      editing={editingSession}
      categories={data.settings.categories}
      workCategories={data.settings.work_categories}
      defaultCategory={data.settings.categories[0] ?? "Coding"}
      initialToday={initialToday}
      onClose={() => setDialogOpen(false)}
      onSave={upsertSession}
    />
  </div>;
}
