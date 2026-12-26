"use client";

import React, { useEffect, useRef, useState } from "react";
import { categoryColor, formatDuration, isWorkCategory } from "../../lib/focus/analytics";
import { EvRateCalculator } from "./ev-rate-calculator";
import { usePrivacy } from "../finance/shared/privacy";
import { MASKED_AMOUNT } from "../../lib/hide-values";
import { CHIME_OPTIONS, playCompletionChime, notificationsSupported, requestNotificationPermission } from "../../lib/focus/sound";
import { DEFAULT_CATEGORIES, DEFAULT_WORK_CATEGORIES, type FocusChimeSound, type FocusSettings } from "../../lib/focus/types";

export function SettingsView({
  settings,
  onSave
}: {
  settings: FocusSettings;
  onSave: (next: FocusSettings) => void;
}) {
  const [draft, setDraft] = useState<FocusSettings>(settings);
  const [prepGoalInput, setPrepGoalInput] = useState(String(settings.daily_goal_minutes));
  const [workGoalInput, setWorkGoalInput] = useState(String(settings.work_daily_goal_minutes));
  const [mounted, setMounted] = useState(false);
  const [newCategory, setNewCategory] = useState("");
  const [savedNotice, setSavedNotice] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const hidden = Boolean(usePrivacy()?.hidden);
  const prevSettingsRef = useRef<FocusSettings>(settings);
  const noticeTimerRef = useRef<number | null>(null);

  useEffect(() => {
    setMounted(true);
    return () => {
      if (noticeTimerRef.current !== null) window.clearTimeout(noticeTimerRef.current);
    };
  }, []);

  // Only sync individual fields whose committed value actually changed so background
  // refreshes never wipe out in-progress edits or newly toggled switches.
  useEffect(() => {
    const prev = prevSettingsRef.current;
    prevSettingsRef.current = settings;
    if (prev.daily_goal_minutes !== settings.daily_goal_minutes) {
      setPrepGoalInput(String(settings.daily_goal_minutes));
    }
    if (prev.work_daily_goal_minutes !== settings.work_daily_goal_minutes) {
      setWorkGoalInput(String(settings.work_daily_goal_minutes));
    }
    setDraft(current => {
      const next = { ...current };
      let changed = false;
      for (const key of Object.keys(settings) as (keyof FocusSettings)[]) {
        if (JSON.stringify(prev[key]) !== JSON.stringify(settings[key])) {
          (next as Record<string, unknown>)[key] = settings[key];
          changed = true;
        }
      }
      return changed ? next : current;
    });
  }, [settings]);

  const flashSaved = () => {
    setSavedNotice(true);
    if (noticeTimerRef.current !== null) window.clearTimeout(noticeTimerRef.current);
    noticeTimerRef.current = window.setTimeout(() => setSavedNotice(false), 2200);
  };

  /** Boolean toggles & category track assignments take effect and persist immediately on flip. */
  function saveToggle(patch: Partial<FocusSettings>) {
    setError(null);
    setDraft(prev => ({ ...prev, ...patch }));
    onSave({ ...settings, ...patch });
    flashSaved();
  }

  const sanitize = (value: string, maxLen: number) => value.replace(/[\x00-\x1f\x7f]+/g, " ").trim().slice(0, maxLen);

  function dedupeCategories(list: readonly string[]): string[] {
    const seen = new Set<string>();
    const out: string[] = [];
    for (const item of list) {
      const cleaned = sanitize(item, 40);
      if (!cleaned) continue;
      const key = cleaned.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(cleaned);
    }
    return out;
  }

  function handleSave(event: React.FormEvent) {
    event.preventDefault();
    const prepGoalMins = Number(prepGoalInput);
    const workGoalMins = Number(workGoalInput);
    if (!Number.isInteger(prepGoalMins) || prepGoalMins < 15 || prepGoalMins > 960) {
      setError("Prep daily goal must be a whole number between 15 and 960 minutes.");
      return;
    }
    if (!Number.isInteger(workGoalMins) || workGoalMins < 15 || workGoalMins > 960) {
      setError("Work daily goal must be a whole number between 15 and 960 minutes.");
      return;
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(draft.sprint_start_date) || !/^\d{4}-\d{2}-\d{2}$/.test(draft.sprint_end_date)) {
      setError("Enter valid sprint start and deadline dates.");
      return;
    }
    if (draft.sprint_start_date > draft.sprint_end_date) {
      setError("Sprint start date must be on or before the end date.");
      return;
    }
    const cleanCategories = dedupeCategories(draft.categories);
    if (cleanCategories.length < 1) {
      setError("Keep at least one category.");
      return;
    }
    const sanitized: FocusSettings = {
      ...draft,
      daily_goal_minutes: prepGoalMins,
      work_daily_goal_minutes: workGoalMins,
      sprint_label: sanitize(draft.sprint_label, 60),
      categories: cleanCategories,
      work_categories: dedupeCategories(draft.work_categories)
    };
    setError(null);
    onSave(sanitized);
    flashSaved();
  }

  function addCategory() {
    const cleaned = sanitize(newCategory, 40);
    if (!cleaned) return;
    if (draft.categories.length >= 20) {
      setError("Maximum of 20 categories reached.");
      return;
    }
    if (draft.categories.some(c => c.toLowerCase() === cleaned.toLowerCase())) {
      setError("That category already exists.");
      return;
    }
    setError(null);
    setDraft(prev => ({ ...prev, categories: [...prev.categories, cleaned] }));
    setNewCategory("");
  }

  function removeCategory(cat: string) {
    if (draft.categories.length <= 1) return;
    const key = cat.toLowerCase();
    setDraft(prev => ({
      ...prev,
      categories: prev.categories.filter(c => c !== cat),
      work_categories: prev.work_categories.filter(c => c.toLowerCase() !== key)
    }));
  }

  function setCategoryTrack(cat: string, track: "prep" | "work") {
    const key = cat.toLowerCase();
    const without = draft.work_categories.filter(c => c.toLowerCase() !== key);
    const nextWork = track === "work" ? [...without, cat] : without;
    saveToggle({ work_categories: nextWork });
  }

  function selectChime(chime: FocusChimeSound) {
    saveToggle({ chime_sound: chime });
    if (draft.sound_enabled) {
      playCompletionChime("focus", chime);
    }
  }

  async function toggleNotifications(checked: boolean) {
    if (!checked) {
      saveToggle({ notifications_enabled: false });
      return;
    }
    const perm = await requestNotificationPermission();
    if (perm === "granted") {
      saveToggle({ notifications_enabled: true });
    } else {
      setError("Browser notification permission was denied.");
    }
  }

  const parsedPrepGoal = Number(prepGoalInput);
  const parsedWorkGoal = Number(workGoalInput);
  const prepGoalHint = Number.isInteger(parsedPrepGoal) && parsedPrepGoal >= 15 && parsedPrepGoal <= 960
    ? formatDuration(parsedPrepGoal)
    : null;
  const workGoalHint = Number.isInteger(parsedWorkGoal) && parsedWorkGoal >= 15 && parsedWorkGoal <= 960
    ? formatDuration(parsedWorkGoal)
    : null;

  return <form onSubmit={handleSave} className="fc-section-block" style={{ gap: 18 }}>
    {error && <p className="notice warning" role="alert">{error}</p>}
    {savedNotice && <p className="notice" role="status">Focus settings saved.</p>}

    <div className="fc-settings-grid">
      <section className="fc-card">
        <div className="fc-card-head"><h2>Timer &amp; Cycle</h2></div>
        <div className="fc-form-grid">
          <label className="fc-field">
            Focus minutes
            <input type="number" min={1} max={180} value={draft.focus_minutes}
              onChange={e => setDraft(p => ({ ...p, focus_minutes: Math.max(1, Math.min(180, Number(e.target.value) || 25)) }))} />
          </label>
          <label className="fc-field">
            Short break (min)
            <input type="number" min={1} max={60} value={draft.short_break_minutes}
              onChange={e => setDraft(p => ({ ...p, short_break_minutes: Math.max(1, Math.min(60, Number(e.target.value) || 5)) }))} />
          </label>
          <label className="fc-field">
            Long break (min)
            <input type="number" min={1} max={90} value={draft.long_break_minutes}
              onChange={e => setDraft(p => ({ ...p, long_break_minutes: Math.max(1, Math.min(90, Number(e.target.value) || 15)) }))} />
          </label>
          <label className="fc-field">
            Rounds before long break
            <input type="number" min={1} max={12} value={draft.rounds_per_cycle}
              onChange={e => setDraft(p => ({ ...p, rounds_per_cycle: Math.max(1, Math.min(12, Number(e.target.value) || 4)) }))} />
          </label>
        </div>
        <label className="fc-switch-row" style={{ marginTop: 12 }}>
          <div>
            <strong>Auto-start breaks &amp; next focus</strong>
            <div className="fc-muted">Automatically start the next phase countdown when a timer finishes (off by default).</div>
          </div>
          <input type="checkbox" checked={draft.auto_start_next}
            onChange={e => saveToggle({ auto_start_next: e.target.checked })} />
        </label>
      </section>

      <section className="fc-card">
        <div className="fc-card-head"><h2>Daily Goals &amp; Sprint</h2></div>
        <div className="fc-form-grid">
          <label className="fc-field">
            <span>Prep daily goal (minutes){prepGoalHint ? ` · ${prepGoalHint}` : ""}</span>
            <input type="number" min={15} max={960} step={15} value={prepGoalInput}
              onChange={e => {
                setPrepGoalInput(e.target.value);
                const mins = Number(e.target.value);
                if (Number.isInteger(mins) && mins >= 15 && mins <= 960) {
                  setDraft(p => ({ ...p, daily_goal_minutes: mins }));
                }
              }} />
          </label>
          <label className="fc-field">
            <span>Work daily goal (minutes){workGoalHint ? ` · ${workGoalHint}` : ""}</span>
            <input type="number" min={15} max={960} step={15} value={workGoalInput}
              onChange={e => {
                setWorkGoalInput(e.target.value);
                const mins = Number(e.target.value);
                if (Number.isInteger(mins) && mins >= 15 && mins <= 960) {
                  setDraft(p => ({ ...p, work_daily_goal_minutes: mins }));
                }
              }} />
          </label>
          <label className="fc-field">
            Sprint target (hours)
            <input type="number" min={1} max={2000} step={1} value={draft.sprint_target_hours}
              onChange={e => setDraft(p => ({ ...p, sprint_target_hours: Math.max(1, Math.min(2000, Number(e.target.value) || 80)) }))} />
          </label>
          <label className="fc-field">
            Sprint label
            <input type="text" maxLength={60} value={draft.sprint_label} placeholder="Deep Work Sprint"
              onChange={e => setDraft(p => ({ ...p, sprint_label: e.target.value }))} />
          </label>
          <label className="fc-field">
            Sprint start date
            <input type="date" required value={draft.sprint_start_date}
              onChange={e => setDraft(p => ({ ...p, sprint_start_date: e.target.value }))} />
          </label>
          <label className="fc-field">
            Sprint deadline
            <input type="date" required value={draft.sprint_end_date}
              onChange={e => setDraft(p => ({ ...p, sprint_end_date: e.target.value }))} />
          </label>
        </div>
      </section>

      <section className="fc-card">
        <div className="fc-card-head">
          <h2>Categories</h2>
          <button type="button" className="fc-header-btn"
            onClick={() => setDraft(p => ({
              ...p,
              categories: [...DEFAULT_CATEGORIES],
              work_categories: [...DEFAULT_WORK_CATEGORIES]
            }))}>
            Reset defaults
          </button>
        </div>
        <p className="fc-muted" style={{ marginTop: 0, marginBottom: 12 }}>
          Assign each category to Prep (counts toward Sprint &amp; EV) or Work (logs to Work target only). Track flips save immediately.
        </p>
        <div className="fc-cat-list">
          {draft.categories.map(cat => {
            const isWork = isWorkCategory(cat, draft);
            return (
              <div key={cat} className="fc-cat-row">
                <span className="fc-cat-name">
                  <span className="fc-cat-dot" style={{ background: categoryColor(cat, draft.categories) }} />
                  <span>{cat}</span>
                </span>
                <div className="fc-cat-row-controls">
                  <div className="fc-pill-group fc-track-toggle" role="group" aria-label={`Track for ${cat}`}>
                    <button type="button" aria-pressed={!isWork}
                      className={!isWork ? "active" : undefined}
                      onClick={() => setCategoryTrack(cat, "prep")}>
                      Prep (Sprint + EV)
                    </button>
                    <button type="button" aria-pressed={isWork}
                      className={isWork ? "active" : undefined}
                      onClick={() => setCategoryTrack(cat, "work")}>
                      Work
                    </button>
                  </div>
                  {draft.categories.length > 1 && (
                    <button type="button" className="fc-cat-remove" aria-label={`Remove ${cat}`}
                      onClick={() => removeCategory(cat)}>×</button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
        <div className="fc-add-cat-row">
          <input type="text" maxLength={40} placeholder="Add category (e.g., Behavioral, Mock Interviews)"
            value={newCategory}
            onChange={e => setNewCategory(e.target.value)}
            onKeyDown={e => { if (e.key === "Enter") { e.preventDefault(); addCategory(); } }} />
          <button type="button" className="fc-header-btn" onClick={addCategory}>Add</button>
        </div>
      </section>

      <section className="fc-card">
        <div className="fc-card-head"><h2>Study EV &amp; Alerts</h2></div>
        <label className="fc-switch-row">
          <div>
            <strong>Show Live Study EV Card</strong>
            <div className="fc-muted">Estimated career expected value for Prep sessions — completely separate from Finance net worth.</div>
          </div>
          <input type="checkbox" checked={draft.ev_enabled}
            onChange={e => saveToggle({ ev_enabled: e.target.checked })} />
        </label>
        {draft.ev_enabled && <>
          <label className="fc-field" style={{ marginBottom: 12 }}>
            Estimated EV rate ($/hour)
            {hidden ? <input type="text" readOnly value={MASKED_AMOUNT} /> :
              <input type="number" min={0} max={100000} step="any" value={draft.ev_rate_per_hour}
                onChange={e => setDraft(p => ({ ...p, ev_rate_per_hour: Math.max(0, Math.min(100000, Number(e.target.value) || 0)) }))} />}
          </label>
          <EvRateCalculator currentRate={settings.ev_rate_per_hour} defaultPrepHours={settings.sprint_target_hours}
            onApply={rate => saveToggle({ ev_rate_per_hour: rate })} />
        </>}
        <label className="fc-switch-row">
          <div>
            <strong>Completion Chime</strong>
            <div className="fc-muted">Synthesized Web Audio chime when Focus or Break finishes.</div>
          </div>
          <div style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
            <button type="button" className="fc-header-btn" onClick={() => playCompletionChime("focus", draft.chime_sound)}>Test</button>
            <input type="checkbox" checked={draft.sound_enabled}
              onChange={e => saveToggle({ sound_enabled: e.target.checked })} />
          </div>
        </label>
        <div className={`fc-chime-section${draft.sound_enabled ? "" : " is-muted"}`}>
          <div className="fc-chime-section-head">
            <span className="fc-eyebrow">Chime Sound</span>
            <span className="fc-muted">Distinct from OS &amp; Copilot pings · saves immediately</span>
          </div>
          <div className="fc-chime-grid" role="radiogroup" aria-label="Completion chime sound">
            {CHIME_OPTIONS.map(option => {
              const active = draft.chime_sound === option.id;
              return (
                <div key={option.id} className={`fc-chime-option${active ? " active" : ""}`}>
                  <button
                    type="button"
                    role="radio"
                    aria-checked={active}
                    className="fc-chime-select"
                    onClick={() => selectChime(option.id)}
                  >
                    <span className="fc-chime-indicator" aria-hidden="true" />
                    <span className="fc-chime-copy">
                      <strong>{option.label}</strong>
                      <small>{option.description}</small>
                    </span>
                  </button>
                  <button
                    type="button"
                    className="fc-chime-preview"
                    aria-label={`Preview ${option.label}`}
                    title={`Preview ${option.label}`}
                    onClick={() => playCompletionChime("focus", option.id)}
                  >
                    <svg viewBox="0 0 16 16" aria-hidden="true">
                      <path d="M5 3.2 12.5 8 5 12.8V3.2Z" />
                    </svg>
                    <span>Preview</span>
                  </button>
                </div>
              );
            })}
          </div>
        </div>
        <label className="fc-switch-row">
          <div>
            <strong>Subtle Tick Sound</strong>
            <div className="fc-muted">Optional soft tick during active focus sessions.</div>
          </div>
          <input type="checkbox" checked={draft.tick_enabled}
            onChange={e => saveToggle({ tick_enabled: e.target.checked })} />
        </label>
        {mounted && notificationsSupported() && (
          <label className="fc-switch-row">
            <div>
              <strong>Browser Notifications</strong>
              <div className="fc-muted">Desktop/mobile alert when a timer completes in a background tab.</div>
            </div>
            <input type="checkbox" checked={draft.notifications_enabled}
              onChange={e => void toggleNotifications(e.target.checked)} />
          </label>
        )}
      </section>
    </div>

    <div style={{ display: "flex", justifyContent: "flex-end", gap: 10 }}>
      <button type="button" className="fc-header-btn" onClick={() => {
        setDraft(settings);
        setPrepGoalInput(String(settings.daily_goal_minutes));
        setWorkGoalInput(String(settings.work_daily_goal_minutes));
        setError(null);
      }}>Discard</button>
      <button type="submit" className="fc-header-btn primary">Save Settings</button>
    </div>
  </form>;
}
