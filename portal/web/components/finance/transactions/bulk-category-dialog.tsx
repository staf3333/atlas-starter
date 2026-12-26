"use client";

import React, { useEffect, useRef, useState } from "react";
import { TYPES, typeOf, type EditType, type ReviewRow } from "../../../lib/review";
import { CategoryPicker } from "./category-picker";
import { useCategorySave } from "./transaction-activity";
import { Dropdown } from "../shared/dropdown";

export function BulkCategoryDialog({ rows, local, close, saved }: {
  rows: ReviewRow[]; local: boolean; close: () => void; saved: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null), { saveCategory, busy, message, error } = useCategorySave();
  const [category, setCategory] = useState(""), [type, setType] = useState<Exclude<EditType, "auto">>("spending");
  const incoming = rows.some(row => row.amount_cents > 0), outgoing = rows.some(row => row.amount_cents < 0);
  const [explicit, setExplicit] = useState(false);
  useEffect(() => {
    const trigger = document.activeElement, previous = document.body.style.overflow;
    document.body.style.overflow = "hidden"; dialog.current?.showModal();
    return () => { document.body.style.overflow = previous; if (trigger instanceof HTMLElement) trigger.focus(); };
  }, []);
  async function save() {
    const form = new FormData();
    for (const row of rows) {
      form.set(`t.${row.id}`, type); form.set(`c.${row.id}`, category); form.set(`s.${row.id}`, "one");
      form.set(`ot.${row.id}`, typeOf(row)); form.set(`oc.${row.id}`, row.category);
    }
    if (await saveCategory(form)) { saved(); close(); }
  }
  return <dialog ref={dialog} className="activity-dialog" aria-label="Categorize selected transactions"
    onCancel={event => { event.preventDefault(); if (!busy) close(); }}>
    <form onSubmit={event => { event.preventDefault(); void save(); }}>
      <header><h2>Categorize {rows.length} transactions</h2><button type="button" aria-label="Close bulk categorization" disabled={busy} onClick={close}>×</button></header>
      <fieldset className="activity-dialog-body" disabled={busy}>
        <label>Category<CategoryPicker value={category} onChange={setCategory} /></label>
        <label>Counts as<Dropdown label="Counts as" value={type} onChange={next => {
          if (next === "spending" || next === "income" || next === "transfer") { setType(next); setExplicit(true); }
        }} disabled={busy} options={Object.entries(TYPES).filter(([value]) => !(value === "income" && outgoing))
          .map(([value, label]) => ({ value, label }))} /></label>
        {incoming && !explicit && <label className="activity-check"><input type="checkbox" checked={explicit} onChange={event => setExplicit(event.target.checked)} />
          Confirm what these incoming amounts count as. Reimbursements should be linked to purchases instead.</label>}
        <p className="meta">Only these records change—not every transaction from each merchant. Maximum 50 per batch.</p>
        {message && <p role="status">{message}</p>}{error && <p className="warning" role="alert">{error}</p>}
      </fieldset>
      <footer><button type="button" disabled={busy} onClick={close}>Cancel</button>
        <button type="submit" className="primary" disabled={busy || local || !category || incoming && !explicit}>
          {busy ? "Applying…" : `Apply to ${rows.length}`}</button></footer>
    </form>
  </dialog>;
}
