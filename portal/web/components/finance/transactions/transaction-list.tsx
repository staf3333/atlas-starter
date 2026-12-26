"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { merchantLabel, needsReview, TYPES, typeOf, type EditType, type ReviewRow } from "../../../lib/review";
import { CategoryPicker } from "./category-picker";
import { categoryLabel } from "../../../lib/categories";
import { BulkCategoryDialog } from "./bulk-category-dialog";
import { usePrivacy } from "../shared/privacy";
import { MASKED_AMOUNT } from "../../../lib/hide-values";
import { dateLabel } from "../../../lib/finance/format";
import { categorySavePending } from "../../../lib/finance/category-saves";
import { ActivityButtons, useActivityRow, useActivityRows, useCategorySave } from "./transaction-activity";

const money = (cents: number) => (cents < 0 ? "−" : "+") +
  (Math.abs(cents) / 100).toLocaleString("en-US", { style: "currency", currency: "USD" });

const KIND: Record<Exclude<EditType, "auto">, string> = { spending: "expense", income: "income", transfer: "internal_transfer" };

function dayLabel(iso: string, today?: Date) {
  if (!today) return dateLabel(iso);
  const day = new Date(`${iso}T12:00:00`);
  const diff = Math.round((new Date(today.toDateString()).getTime() - new Date(day.toDateString()).getTime()) / 864e5);
  if (diff === 0) return "Today";
  if (diff === 1) return "Yesterday";
  return day.toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric",
    ...(day.getFullYear() === today.getFullYear() ? {} : { year: "numeric" }) });
}

type Props = { rows: ReviewRow[]; local: boolean; openId?: string; active?: boolean; batchSelectable?: boolean };
type Draft = { type: EditType; category: string; scope: "one" | "merchant" };

export function TransactionList({ rows: initial, local, openId, active = true, batchSelectable = true }: Props) {
  const privacy = usePrivacy();
  const [rows, setRows] = useState(initial);
  const [open, setOpen] = useState<ReviewRow | null>(() => initial.find(r => r.id === openId) ?? null);
  const opened = useRef(open);
  opened.current = open;
  const [toast, setToast] = useState<string | null>(null);
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const [closing, setClosing] = useState(false);
  const [mounted, setMounted] = useState(false);
  const [selecting, setSelecting] = useState(false), [selection, setSelection] = useState<Set<string>>(new Set());
  const [batch, setBatch] = useState(false);
  const { busy: saving, categorySaves, categorySaving } = useCategorySave();
  const dialog = useRef<HTMLDialogElement>(null);
  const trigger = useRef<HTMLElement | null>(null);
  const closeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const visibleRows = useActivityRows(rows);
  const sourceIndex = rows.findIndex(r => r.id === open?.id);
  const index = sourceIndex >= 0 ? sourceIndex : visibleRows.findIndex(r => r.id === open?.id);
  const selected = visibleRows[index] ?? open;
  const isOpen = !!open;
  const hasDrafts = Object.keys(drafts).length > 0;
  const eligible = visibleRows.filter(row => row.editable && !row.reimbursement_cents && !drafts[row.id]);
  const selectedRows = eligible.filter(row => selection.has(row.id)).slice(0, 50);

  useEffect(() => { setMounted(true); }, []);
  useEffect(() => { if (!active) setOpen(null); }, [active]);
  useEffect(() => {
    setRows(initial);
    setOpen(current => initial.find(row => row.id === (openId ?? current?.id)) ?? null);
  }, [initial, openId]);
  useEffect(() => {
    if (!hasDrafts) return;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ""; };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [hasDrafts]);
  useEffect(() => {
    if (!isOpen || !mounted || !active) return;
    trigger.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const media = matchMedia("(max-width:650px)");
    const previous = document.body.style.overflow;
    const show = () => {
      dialog.current?.close();
      if (media.matches) {
        document.body.style.overflow = "hidden";
        dialog.current?.showModal();
      } else {
        document.body.style.overflow = previous;
        dialog.current?.show();
      }
    };
    show();
    media.addEventListener("change", show);
    return () => {
      media.removeEventListener("change", show);
      document.body.style.overflow = previous;
      trigger.current?.focus();
    };
  }, [isOpen, mounted, active]);
  useEffect(() => () => { if (closeTimer.current) clearTimeout(closeTimer.current); }, []);
  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(null), 4000);
    return () => clearTimeout(timer);
  }, [toast]);

  const groups: [string, ReviewRow[]][] = [];
  for (const row of visibleRows) {
    const last = groups[groups.length - 1];
    if (last && last[0] === row.date) last[1].push(row); else groups.push([row.date, [row]]);
  }

  function saved(row: ReviewRow, type: EditType, category: string, scope: "one" | "merchant") {
    setRows(current => current.map(r => {
      if (r.id !== row.id && !(scope === "merchant" && r.editable && r.merchant === row.merchant)) return r;
      if (type === "auto") return { ...r, edited: null };
      return { ...r, category, kind: KIND[type], edited: scope === "merchant" ? "merchant" : "record" };
    }));
    setDrafts(current => { const next = { ...current }; delete next[row.id]; return next; });
    setToast(scope === "merchant" ? "Merchant rule saved." : `${row.description.slice(0, 60)} saved.`);
  }

  const draftChanged = useCallback((row: ReviewRow, draft: Draft) => {
    const changed = draft.type !== typeOf(row) || draft.category.trim() !== row.category || draft.scope !== "one";
    setDrafts(current => {
      const previous = current[row.id];
      if (!changed && !previous) return current;
      if (changed && previous?.type === draft.type && previous.category === draft.category && previous.scope === draft.scope) return current;
      const next = { ...current };
      if (changed) next[row.id] = draft; else delete next[row.id];
      return next;
    });
  }, []);

  function close() {
    if (closing) return;
    opened.current = null;
    setClosing(true);
    closeTimer.current = setTimeout(() => { setOpen(null); setClosing(false); }, 160);
  }

  function continueReview(id: string) {
    if (opened.current?.id !== id) return;
    const currentIndex = visibleRows.findIndex(row => row.id === id);
    const remaining = [...visibleRows.slice(currentIndex + 1), ...visibleRows.slice(0, Math.max(0, currentIndex))];
    const next = remaining.find(row => row.editable && needsReview(row) && !categorySaving(row.id));
    if (next) setOpen(next); else close();
  }

  return <div className={`txm transaction-ledger${isOpen ? " editor-open" : ""}`}
    role={batchSelectable ? undefined : "region"} aria-label={batchSelectable ? undefined : "Category purchases"}
    tabIndex={batchSelectable ? undefined : 0}>
    {batchSelectable && <div className="nf-bulk-controls">
      <button type="button" disabled={saving} aria-pressed={selecting} onClick={() => {
        setSelecting(value => !value); setSelection(new Set()); setOpen(null);
      }}>{selecting ? "Done selecting" : "Select"}</button>
      {selecting && <>
        <button type="button" disabled={saving} onClick={() => setSelection(new Set(eligible.slice(0, 50).map(row => row.id)))}>Select up to 50</button>
        <button type="button" disabled={saving || !selectedRows.length} onClick={() => setBatch(true)}>Categorize {selectedRows.length || ""}</button>
      </>}
    </div>}
    {groups.map(([date, list]) => <section key={date} className="txm-day">
      <h2>{dayLabel(date, mounted ? new Date() : undefined)}</h2>
      <ul>{list.map(row => <li key={row.id} className={selecting ? "txm-selectable" : undefined}>
        {selecting && <input type="checkbox" aria-label={`Select ${row.description} on ${dateLabel(row.date)}`}
          checked={selection.has(row.id)} disabled={saving || !eligible.some(eligible => eligible.id === row.id) || selection.size >= 50 && !selection.has(row.id)}
          onChange={event => setSelection(previous => {
            const next = new Set(previous); if (event.target.checked) next.add(row.id); else next.delete(row.id); return next;
          })} />}
        <button type="button" className={`txm-row${selected?.id === row.id ? " selected" : ""}`}
          aria-label={`${row.description}, ${privacy?.hidden ? "Hidden amount" : money(row.amount_cents)}${categorySavePending(categorySaves[row.id]) ? ", saving in background" : categorySaves[row.id]?.status === "failed" ? ", category save failed" : drafts[row.id] ? ", unsaved draft" : ""}`}
          aria-haspopup="dialog" aria-expanded={selected?.id === row.id}
          disabled={closing} onClick={() => setOpen(row)}>
          <span className="txm-main">
            <span className="txm-desc">{row.description}</span>
            <span className="txm-sub">
              {row.pending ? <span className="txm-pending">Pending</span> :
                <span className={`txm-cat${/unclassified/i.test(row.category) && !row.reimbursement_cents ? " todo" : ""}`}>
                  {row.reimbursement_cents && row.amount_cents > 0 ? row.unallocated_cents ?
                    <>Reimbursement · <span data-private>{privacy?.hidden ? MASKED_AMOUNT : money(row.unallocated_cents)}</span> unallocated</> : "Reimbursed" : categoryLabel(row.category)}</span>}
              <span className="txm-acct">{row.account}</span>
              {categorySavePending(categorySaves[row.id]) ? <span className="txm-save-state" role="status">Saving…</span> :
                categorySaves[row.id]?.status === "failed" ? <span className="txm-save-state failed" role="alert" title={categorySaves[row.id].error}>Save failed</span> :
                  drafts[row.id] && <span className="txm-draft">Draft</span>}
            </span>
            {row.personal_cents !== undefined && <span className="txm-sub">Your cost <span data-private>{privacy?.hidden ? MASKED_AMOUNT : money(row.personal_cents)}</span> · bank charge <span data-private>{privacy?.hidden ? MASKED_AMOUNT : money(-row.amount_cents)}</span></span>}
          </span>
          <span className={`txm-amt${row.amount_cents > 0 ? " in" : ""}`} data-private>
            {privacy?.hidden ? MASKED_AMOUNT : money(row.amount_cents)}</span>
        </button>
      </li>)}</ul>
    </section>)}
    {mounted && selected && active && createPortal(<dialog ref={dialog} className={`txm-sheet${closing ? " closing" : ""}`}
      aria-label="Edit transaction" onCancel={e => {
        if (e.target !== e.currentTarget) return;
        e.preventDefault(); close();
      }} onKeyDown={e => {
        if (e.key === "Escape" && !matchMedia("(max-width:650px)").matches &&
            !document.querySelector(".category-dialog[open],.activity-dialog[open]")) {
          e.preventDefault(); close();
        }
      }} onClick={e => { if (e.target === e.currentTarget) close(); }}>
      <header className="txm-editor-header">
        <div className="txm-navigation">
          <button type="button" aria-label="Previous transaction" disabled={index <= 0 || closing}
            onClick={() => setOpen(visibleRows[index - 1])}>‹</button>
          <span>{index >= 0 ? `${index + 1} / ${visibleRows.length}` : "Transaction"}</span>
          <button type="button" aria-label="Next transaction" disabled={index < 0 || index >= visibleRows.length - 1 || closing}
            onClick={() => setOpen(visibleRows[index + 1])}>›</button>
        </div>
        <button type="button" aria-label="Close transaction" disabled={closing} onClick={close}>×</button>
      </header>
      <Sheet key={selected.id} row={selected} local={local} draft={drafts[selected.id]}
        onDraft={draftChanged} onClose={close} onSaved={saved} onQueued={continueReview} />
    </dialog>, document.body)}
    {toast && <p className="txm-toast" role="status">{toast}</p>}
    {batch && active && <BulkCategoryDialog rows={selectedRows} local={local} close={() => setBatch(false)}
      saved={() => { setSelection(new Set()); setSelecting(false); setToast("Batch saved."); }} />}
  </div>;
}

type SheetProps = {
  row: ReviewRow; local: boolean; onClose: () => void;
  draft?: Draft; onDraft: (row: ReviewRow, draft: Draft) => void;
  onSaved: (row: ReviewRow, type: EditType, category: string, scope: "one" | "merchant") => void;
  onQueued: (id: string) => void;
};

export type TransactionSheetDraft = Draft;
export type TransactionSheetProps = SheetProps;
export { Sheet as TransactionSheet };

function Sheet({ row: initial, local, draft, onDraft, onClose, onSaved, onQueued }: SheetProps) {
  const privacy = usePrivacy();
  const row = useActivityRow(initial);
  const { saveCategory, categorySaves, exclusiveBusy, busy: anySaveBusy, message, error: saveError } = useCategorySave();
  const categoryState = categorySaves[row.id], pending = categorySavePending(categoryState);
  const busy = exclusiveBusy || pending;
  const original = typeOf(row);
  const [type, setType] = useState<EditType>(draft?.type ?? original);
  const [category, setCategory] = useState(draft?.category ?? row.category);
  const [scope, setScope] = useState<"one" | "merchant">(draft?.scope ?? "one");
  const [error, setError] = useState<string | null>(null);
  const clean = category.replace(/\s+/g, " ").trim();
  const changed = row.editable && (type !== original || clean !== row.category || scope !== "one");
  const merchant = merchantLabel(row.merchant).slice(0, 40);
  useEffect(() => {
    onDraft(row, row.editable ? { type, category, scope } : { type: original, category: row.category, scope: "one" });
  }, [row, original, type, category, scope, onDraft]);

  function discard() {
    setType(original); setCategory(row.category); setScope("one"); setError(null);
  }

  async function save(nextType = type) {
    setError(null);
    const form = new FormData();
    form.set(`t.${row.id}`, nextType);
    form.set(`c.${row.id}`, nextType === "auto" ? row.category : clean);
    form.set(`s.${row.id}`, scope);
    form.set(`ot.${row.id}`, original);
    form.set(`oc.${row.id}`, row.category);
    try {
      const confirmed = await saveCategory(form, needsReview(row) && scope === "one" && nextType !== "auto" ? () => onQueued(row.id) : undefined);
      const applied = confirmed?.transactions.find(r => r.id === row.id);
      if (applied) {
        onSaved(applied, nextType, applied.category, scope);
        setType(typeOf(applied)); setCategory(applied.category); setScope("one");
        return;
      }
      setError("Change not confirmed. Your draft is kept; check the status above before retrying.");
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Couldn’t save. Check your connection.");
    }
  }

  return <>
    <div className="txm-sheet-body" aria-busy={busy}>
      <div className="txm-hero">
        <div className={`txm-big${row.amount_cents > 0 ? " in" : ""}`} data-private>
          {privacy?.hidden ? MASKED_AMOUNT : money(row.amount_cents)}</div>
        <div className="txm-payee">{row.description}</div>
        {row.pending && <span className="txm-pending">Pending</span>}
      </div>
      {message && <p role="status" className="txm-note">{message}</p>}
      {saveError && <p role="alert" className="warning">{saveError}</p>}
      {pending && <p role="status" className="txm-note">Saving in background. You can move to another transaction.</p>}
      {categoryState?.status === "failed" && <p role="alert" className="warning">{categoryState.error}</p>}
      {!row.editable ? <p className="txm-note">{row.linked ? "Linked to an entered purchase. Change it in Entered transactions above." : row.pending ?
        "Pending at the bank. Enter now to categorize it and count it in planned spending." :
        row.category === "Reimbursements" ? "Linked reimbursement—not income. Manage or unlink it under Reimbursements." :
        `This can’t be changed (${row.kind.replace(/_/g, " ")}).`}</p> : <>
        <div className="txm-seg" role="radiogroup" aria-label="Counts as">
          {(Object.keys(TYPES) as Exclude<EditType, "auto">[]).map(value =>
            <button key={value} type="button" role="radio" aria-checked={type === value} disabled={busy || value === "income" && row.amount_cents < 0}
              className={type === value ? "on" : undefined} onClick={() => setType(value)}>
              {value === "transfer" ? "Transfer" : TYPES[value]}</button>)}
        </div>
        {type === "transfer" && <p className="txm-note">Transfers don’t count as spending or income.</p>}
      </>}
      <div className="txm-fields">
        {row.reimbursement_cents !== undefined && <div className="txm-field"><span className="k">Reimbursement</span>
          <span className="v"><span data-private>{privacy?.hidden ? MASKED_AMOUNT : money(row.reimbursement_cents)}</span> {row.amount_cents > 0 ? "linked—not income" : "paid for someone else"}</span></div>}
        {row.personal_cents !== undefined && <div className="txm-field"><span className="k">Your cost</span><span className="v" data-private>{privacy?.hidden ? MASKED_AMOUNT : money(row.personal_cents)}</span></div>}
        {!!row.unallocated_cents && <div className="txm-field"><span className="k">Unallocated</span>
          <span className="v"><span data-private>{privacy?.hidden ? MASKED_AMOUNT : money(row.unallocated_cents)}</span> · available to link to a future purchase; not classified as income</span></div>}
        {row.editable ? <div className="txm-field"><span className="k">Category</span>
          <CategoryPicker value={category} disabled={busy} onChange={next => {
            setCategory(next);
            if (type === "auto" && row.amount_cents < 0) setType("spending");
          }} /></div> :
          <div className="txm-field"><span className="k">Category</span><span className="v">{categoryLabel(row.category)}</span></div>}
        {row.editable && <details className="txm-more"><summary>More options</summary><div className="txm-field"><span className="k">Apply to</span><div className="v">
          <div className="txm-seg small" role="radiogroup" aria-label="Apply to">
            <button type="button" role="radio" aria-checked={scope === "one"} disabled={busy} className={scope === "one" ? "on" : undefined}
              onClick={() => setScope("one")}>Just this one</button>
            <button type="button" role="radio" aria-checked={scope === "merchant"} disabled={anySaveBusy}
              className={scope === "merchant" ? "on" : undefined} onClick={() => setScope("merchant")}>All from {merchant}</button>
          </div></div></div>
          {row.edited && <button type="button" className="txm-undo" disabled={busy || local || row.edited === "merchant" && anySaveBusy}
            onClick={() => save("auto")}>Undo my change{row.edited === "merchant" ? " (removes the merchant rule)" : ""}</button>}
        </details>}
        <div className="txm-field"><span className="k">Account</span><span className="v">{row.account}</span></div>
        <div className="txm-field"><span className="k">Date</span><span className="v">{dayLabel(row.date, new Date())}{row.pending ? " · pending" : ""}</span></div>
      </div>
      <ActivityButtons row={row} />
      {error && <p className="warning" role="alert">{error}</p>}
    </div>
    <div className="txm-actions">
      <button type="button" onClick={pending ? onClose : changed ? discard : onClose} disabled={exclusiveBusy}>
        {pending ? "Done" : changed ? "Discard draft" : "Done"}</button>
      {changed && <span className="sr-only" role="status">Unsaved draft kept while you switch transactions.</span>}
      {row.editable && <button type="button" className="primary" disabled={!changed || busy || local || scope === "merchant" && anySaveBusy}
        onClick={() => save()}>{busy ? "Applying…" : needsReview(row) && scope === "one" ? "Save & next" : "Save"}</button>}
    </div>
  </>;
}
