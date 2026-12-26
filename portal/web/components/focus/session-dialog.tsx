"use client";

import React, { useEffect, useRef, useState } from "react";
import { isWorkCategory, localDateKey } from "../../lib/focus/analytics";
import type { FocusSession } from "../../lib/focus/types";

function formatLocalTimeInput(iso: string): string {
  const date = new Date(iso);
  if (!Number.isFinite(date.getTime())) return "09:00";
  return `${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`;
}

function buildLocalIsoRange(dateKey: string, startHHMM: string, durationMinutes: number): { started_at: string; ended_at: string } {
  const [y, m, d] = dateKey.split("-").map(Number);
  const [hh, mm] = startHHMM.split(":").map(Number);
  const start = new Date(y ?? 2026, (m ?? 1) - 1, d ?? 1, hh ?? 9, mm ?? 0, 0, 0);
  const end = new Date(start.getTime() + durationMinutes * 60_000);
  return { started_at: start.toISOString(), ended_at: end.toISOString() };
}

function newSessionId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return `sess-${crypto.randomUUID().slice(0, 12)}`;
  }
  return `sess-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

export function SessionDialog({
  open,
  editing,
  categories,
  workCategories = [],
  defaultCategory,
  initialToday,
  onClose,
  onSave
}: {
  open: boolean;
  editing: FocusSession | null;
  categories: readonly string[];
  workCategories?: readonly string[];
  defaultCategory: string;
  initialToday: string;
  onClose: () => void;
  onSave: (session: FocusSession) => void;
}) {
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const [date, setDate] = useState(initialToday);
  const [startTime, setStartTime] = useState("09:00");
  const [duration, setDuration] = useState("25");
  const [category, setCategory] = useState(defaultCategory);
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);

  const editingId = editing?.id ?? null;
  const latestPropsRef = useRef({ editing, categories, defaultCategory });
  latestPropsRef.current = { editing, categories, defaultCategory };
  const wasOpenRef = useRef(false);
  const loadedEditingIdRef = useRef<string | null>(null);

  useEffect(() => {
    const el = dialogRef.current;
    if (!el) return;
    if (open) {
      if (!el.open) el.showModal();
    } else if (el.open) {
      el.close();
    }
  }, [open]);

  // Only initialize/reset form state when the dialog opens (false -> true) or
  // switches to a different session identity while open, so background polls
  // replacing `categories` or object references never clobber user input.
  useEffect(() => {
    if (!open) {
      wasOpenRef.current = false;
      loadedEditingIdRef.current = null;
      return;
    }
    const justOpened = !wasOpenRef.current;
    const targetChanged = loadedEditingIdRef.current !== editingId;
    if (!justOpened && !targetChanged) return;

    wasOpenRef.current = true;
    loadedEditingIdRef.current = editingId;

    const { editing: currentEditing, categories: currentCategories, defaultCategory: currentDefault } = latestPropsRef.current;
    if (currentEditing) {
      setDate(currentEditing.date);
      setStartTime(formatLocalTimeInput(currentEditing.started_at));
      setDuration(String(currentEditing.duration_minutes));
      setCategory(currentEditing.category);
      setNote(currentEditing.note);
    } else {
      const now = new Date();
      const start = new Date(now.getTime() - 25 * 60_000);
      setDate(localDateKey(start));
      setStartTime(`${String(start.getHours()).padStart(2, "0")}:${String(start.getMinutes()).padStart(2, "0")}`);
      setDuration("25");
      setCategory(currentCategories.includes(currentDefault) ? currentDefault : (currentCategories[0] ?? "Coding"));
      setNote("");
    }
    setError(null);
  }, [open, editingId]);

  const categoryOptions = editing && !categories.includes(editing.category)
    ? [editing.category, ...categories]
    : [...categories];

  function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    const mins = Number(duration);
    if (!Number.isInteger(mins) || mins < 1 || mins > 480) {
      setError("Duration must be a whole number between 1 and 480 minutes.");
      return;
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      setError("Enter a valid date.");
      return;
    }
    if (!/^\d{2}:\d{2}$/.test(startTime)) {
      setError("Enter a valid start time.");
      return;
    }
    const { started_at, ended_at } = buildLocalIsoRange(date, startTime, mins);
    onSave({
      id: editing?.id ?? newSessionId(),
      date,
      started_at,
      ended_at,
      duration_minutes: mins,
      category: category.replace(/[\x00-\x1f\x7f]+/g, " ").trim() || categoryOptions[0] || "Coding",
      preset: editing?.preset ?? "manual",
      note: note.replace(/[\x00-\x1f\x7f]+/g, " ").trim().slice(0, 200),
      source: editing?.source ?? "manual"
    });
    onClose();
  }

  return <dialog ref={dialogRef} className="activity-dialog" onCancel={event => { event.preventDefault(); onClose(); }}>
    <form onSubmit={handleSubmit}>
      <header>
        <h2>{editing ? "Edit Focus Session" : "Log Focus Session"}</h2>
        <button type="button" aria-label="Close" onClick={onClose}>×</button>
      </header>
      <div className="activity-dialog-body">
        {error && <p className="notice warning" role="alert">{error}</p>}
        <div className="activity-two">
          <label>
            Date
            <input type="date" value={date} onChange={e => setDate(e.target.value)} required />
          </label>
          <label>
            Start time
            <input type="time" value={startTime} onChange={e => setStartTime(e.target.value)} required />
          </label>
        </div>
        <label>
          Duration (minutes)
          <input type="number" min={1} max={480} step={1} value={duration} onChange={e => setDuration(e.target.value)} required />
          <div className="fc-quick-dur">
            {[15, 25, 45, 50, 60, 90].map(presetMin => (
              <button key={presetMin} type="button" onClick={() => setDuration(String(presetMin))}>
                {presetMin}m
              </button>
            ))}
          </div>
        </label>
        <label>
          Category
          <select value={category} onChange={e => setCategory(e.target.value)}>
            {categoryOptions.map(cat => <option key={cat} value={cat}>{cat}</option>)}
          </select>
          <span className="fc-muted" style={{ fontSize: 12 }}>
            {isWorkCategory(category, { work_categories: [...workCategories] })
              ? "Logs to Work target · excludes Career EV & Sprint"
              : "Logs to Prep · counts toward Sprint & Career EV"}
          </span>
        </label>
        <label>
          Note (optional)
          <input type="text" maxLength={200} placeholder="e.g., LC 1143 + graph BFS drills"
            value={note} onChange={e => setNote(e.target.value)} />
        </label>
      </div>
      <footer>
        <button type="button" onClick={onClose}>Cancel</button>
        <button type="submit" className="primary">{editing ? "Save Changes" : "Log Session"}</button>
      </footer>
    </form>
  </dialog>;
}
