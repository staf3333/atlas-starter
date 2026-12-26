"use client";

import React, { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { changesFromForm, type Review, type ReviewRow } from "../../../lib/review";
import { groupClaims, type ActivityAction, type Claim, type ManualEntry } from "../../../lib/activity";
import { ActivityDialog } from "./activity-dialog";
import { resolveMutationResponse, waitForReceipt } from "../../../lib/finance/receipts";
import { dateLabel } from "../../../lib/finance/format";
import { categorySavePending, mergeCategoryConfirmation, type CategorySaveState } from "../../../lib/finance/category-saves";
import { usePrivacy } from "../shared/privacy";
import { MASKED_AMOUNT } from "../../../lib/hide-values";

const money = (cents: number) => (cents / 100).toLocaleString("en-US", { style: "currency", currency: "USD" });
export type View = { kind: "manual"; row?: ReviewRow; manual?: ManualEntry } |
  { kind: "claim"; row: ReviewRow } | { kind: "repay"; claim: Claim } |
  { kind: "receipt"; row: ReviewRow } | { kind: "match"; manual: ManualEntry } |
  { kind: "confirm"; action: ActivityAction; title: string; detail: string };
type Manager = { kind: "matches" | "reimbursements"; claim?: string };
const ActivityContext = createContext<{
  review: Review; show: (v: View) => void; busy: boolean;
  saveCategory: (form: FormData, onQueued?: () => void) => Promise<Review | null>;
  categorySaves: Record<string, CategorySaveState>;
  exclusiveBusy: boolean;
  categorySaving: (id: string) => boolean;
  message: string; error: string;
  manageClaim: (id: string) => void;
} | null>(null);

export type MutationStatus = { busy: boolean; message: string; error: string };

export function TransactionActivity({ initial, local, children, section, active = true, onPublication, onStatus, toolbar = true }: {
  initial: Review; local: boolean; children: ReactNode; section?: string; active?: boolean; toolbar?: boolean;
  onPublication?: (review: Review) => void; onStatus?: (status: MutationStatus) => void;
}) {
  const privacy = usePrivacy();
  const displayMoney = (cents: number) => privacy?.hidden ? MASKED_AMOUNT : money(cents);
  const [review, setReview] = useState(initial);
  const currentReview = useRef(initial);
  const [categorySaves, setCategorySaves] = useState<Record<string, CategorySaveState>>({});
  const categoryRequests = useRef(new Map<string, AbortController>());
  const exclusive = useRef(false);
  const [view, setView] = useState<View | null>(null);
  const [manager, setManager] = useState<Manager | null>(() =>
    active && (section === "matches" || section === "reimbursements") ? { kind: section } : null);
  const [exclusiveBusy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const abort = useRef<AbortController | null>(null);
  useEffect(() => () => {
    abort.current?.abort(); categoryRequests.current.forEach(controller => controller.abort());
  }, []);
  useEffect(() => { currentReview.current = initial; setReview(initial); }, [initial]);
  useEffect(() => {
    if (!active) { setManager(null); setView(null); }
    else if (section === "matches" || section === "reimbursements") setManager({ kind: section });
  }, [section, active]);
  const categoryCount = Object.values(categorySaves).filter(categorySavePending).length;
  const busy = exclusiveBusy || categoryCount > 0;
  const failedCategories = Object.values(categorySaves).filter(state => state.status === "failed").length;
  const categoryMessage = categoryCount ? `${categoryCount} category change${categoryCount === 1 ? "" : "s"} saving in background.` : "";
  const categoryError = failedCategories ? `${failedCategories} category change${failedCategories === 1 ? "" : "s"} could not be saved. Reopen the marked transaction to retry; drafts are kept.` : "";
  useEffect(() => { onStatus?.({ busy,
    message: message || categoryMessage, error: error || categoryError }); },
  [busy, categoryCount, message, categoryMessage, error, categoryError, onStatus]);

  function applyReview(next: Review) {
    currentReview.current = next; setReview(next); onPublication?.(next);
  }

  async function saveCategory(form: FormData, onQueued?: () => void): Promise<Review | null> {
    const changes = changesFromForm(form, new Map(currentReview.current.transactions.map(row => [row.id, row])));
    if (!changes.length) return currentReview.current;
    if (changes.length !== 1 || changes[0].scope !== "one") return save(null, form);
    const id = changes[0].id;
    if (exclusive.current) throw new Error("Another account action is saving. Try again when it finishes.");
    if (categoryRequests.current.has(id)) throw new Error("This transaction is already saving.");
    const controller = new AbortController(), requestId = crypto.randomUUID();
    categoryRequests.current.set(id, controller);
    setMessage(""); setError("");
    setCategorySaves(current => ({ ...current, [id]: { status: "submitting" } }));
    form.set("request_id", requestId);
    try {
      const response = await fetch("/finance/transactions/save", {
        method: "POST", headers: { Accept: "application/json" }, body: form, signal: controller.signal
      });
      const outcome = await resolveMutationResponse(response, requestId, "Could not queue this category change.");
      let confirmed: Review;
      if (outcome.status === "saved") {
        confirmed = outcome.review;
      } else {
        setCategorySaves(current => ({ ...current, [id]: { status: "applying" } }));
        onQueued?.();
        confirmed = await waitForReceipt(requestId, controller.signal);
      }
      const next = mergeCategoryConfirmation(currentReview.current, confirmed, [id], requestId);
      applyReview(next);
      setCategorySaves(current => { const next = { ...current }; delete next[id]; return next; });
      if (outcome.status === "saved") onQueued?.();
      return next;
    } catch (caught) {
      if (!controller.signal.aborted) setCategorySaves(current => ({ ...current, [id]: {
        status: "failed", error: caught instanceof Error ? caught.message : "Could not save this category." } }));
      return null;
    } finally {
      categoryRequests.current.delete(id);
    }
  }

  async function save(action: ActivityAction | null, form?: FormData): Promise<Review | null> {
    if (exclusive.current || categoryRequests.current.size) {
      setError("Wait for pending category changes before applying a bulk, merchant or account action.");
      return null;
    }
    exclusive.current = true;
    setBusy(true); setError(""); setMessage("");
    const controller = new AbortController();
    abort.current = controller;
    const request_id = crypto.randomUUID();
    try {
      form?.set("request_id", request_id);
      const response = await fetch(form ? "/finance/transactions/save" : "/finance/transactions/activity", {
        method: "POST", headers: form ? { Accept: "application/json" } : { "Content-Type": "application/json" },
        body: form ?? JSON.stringify({ ...action, request_id }), signal: controller.signal
      });
      const outcome = await resolveMutationResponse(response, request_id, "Could not queue this change.");
      setView(null);
      let next: Review;
      if (outcome.status === "saved") {
        next = outcome.review;
      } else {
        setMessage("Applying… You can stay on this page.");
        next = await waitForReceipt(request_id, controller.signal);
      }
      applyReview(next); setMessage("Saved."); return next;
    } catch (error) {
      if (!controller.signal.aborted) {
        setMessage("");
        setError(error instanceof Error ? error.message : "Could not save.");
      }
    } finally {
      exclusive.current = false;
      if (!controller.signal.aborted) setBusy(false);
    }
    return null;
  }

  const { activity } = review;
  const { outstanding, history } = groupClaims(activity.claims);
  const unallocated = review.transactions.filter(row => row.amount_cents > 0 && row.reimbursement_cents && row.unallocated_cents);
  const feedback = <>
    {message && <p className="notice" role="status">{message}</p>}
    {error && <p className="warning" role="alert">{error}</p>}
    {categoryMessage && <p className="notice" role="status">{categoryMessage}</p>}
    {categoryError && <p className="warning" role="alert">{categoryError}</p>}
    {activity.warnings.map(w => <p className="warning" key={w}>{w}</p>)}
  </>;

  function claimItem(c: Claim) {
    return <details className="activity-claim" key={c.id} open={manager?.claim === c.id}>
      <summary><span className="activity-claim-title"><strong>{c.person}</strong>
        <span>{c.description} · {dateLabel(c.date)}</span></span>
        <span className={c.needs_review ? "warning" : "activity-claim-status"}>
          {c.needs_review ? "Needs review" : c.owed_cents > 0 ?
            <><span data-private>{displayMoney(c.owed_cents)}</span> owed</> : "Fully repaid"}</span>
      </summary>
      <div className="activity-item">
        <div><small><span data-private>{displayMoney(c.paid_cents)}</span> of <span data-private>{displayMoney(c.amount_cents)}</span> repaid</small>
          {c.needs_review && <span className="warning">Bank record changed or disappeared — review links.</span>}
          {c.payments.map(p => <span key={p.id}>
            <span data-private>{displayMoney(p.amount_cents)}</span> · {review.transactions.find(r => r.id === p.id)?.description || "Missing repayment"}
            <button type="button" disabled={busy} onClick={() => setView({ kind: "confirm",
              action: { op: "unrepay", id: c.id, target: p.id }, title: "Unlink repayment?",
              detail: "This amount will be owed again; the incoming bank transaction stays." })}>Unlink</button>
          </span>)}</div>
        <div className="activity-buttons">
          {review.transactions.find(r => r.id === c.transaction) && <button type="button" disabled={busy}
            onClick={() => {
              const row = review.transactions.find(r => r.id === c.transaction);
              if (row) setView({ kind: "claim", row });
            }}>Edit tracking</button>}
          {c.owed_cents > 0 && <button type="button" disabled={busy} onClick={() => setView({ kind: "repay", claim: c })}>Link incoming payment</button>}
          <button type="button" disabled={busy} onClick={() => setView({ kind: "confirm",
            action: { op: "unclaim", id: c.id }, title: "Stop tracking this reimbursement?",
            detail: "Restore the purchase and linked receipts to their original classifications. Future rules stay until removed separately." })}>Remove tracking</button>
        </div>
      </div>
    </details>;
  }

  return <ActivityContext.Provider value={{ review, show: setView, busy, message, error,
    saveCategory, categorySaves, exclusiveBusy, categorySaving: id => categoryRequests.current.has(id),
    manageClaim: id => setManager({ kind: "reimbursements", claim: id }) }}>
    <section className="activity-home">
      {toolbar && <div className="activity-toolbar"><button type="button" className="primary" disabled={busy || !review.accounts.length}
        onClick={() => setView({ kind: "manual" })}>+ Add transaction</button>
        <button type="button" aria-haspopup="dialog" aria-expanded={manager?.kind === "reimbursements"}
          onClick={() => setManager({ kind: "reimbursements" })}>
          Reimbursements{!!activity.owed_cents && <> · <span data-private>{displayMoney(activity.owed_cents)}</span> owed</>}
          {outstanding.some(c => c.needs_review) && <span className="warning"> · Needs review</span>}
        </button>
        {!!activity.manuals.length && <button type="button" aria-haspopup="dialog" aria-expanded={manager?.kind === "matches"}
          onClick={() => setManager({ kind: "matches" })}>
          Entered transactions · {activity.manuals.length}</button>}
      </div>}
      {!manager && feedback}
    </section>
    {children}
    {active && manager && <ActivityManager title={manager.kind === "matches" ? "Entered transactions" : "Reimbursements"}
      close={() => setManager(null)}>
      {feedback}
      {manager.kind === "matches" && <>
      {!!activity.uncleared_cents && <p className="meta"><span data-private>{displayMoney(activity.uncleared_cents)}</span> uncleared</p>}
      {!activity.manuals.length && <p className="meta">No entered purchases.</p>}
      {activity.manuals.map(m => {
          const linked = review.transactions.find(r => r.id === m.matched);
          return <div className="activity-item" key={m.id}>
            <div><strong>{m.description}</strong><span>{dateLabel(m.date)} · {m.account}</span>
              <span><span data-private>{displayMoney(linked && !linked.pending ? -linked.amount_cents : m.amount_cents)}</span> · {m.missing ? "Missing bank record — review" :
                m.matched ? linked?.pending ? "Linked · pending" : "Linked · settled" : "Uncleared"}</span>
              {linked && !linked.pending && -linked.amount_cents !== m.amount_cents && <span className="warning">
                Settled amount changed from <span data-private>{displayMoney(m.amount_cents)}</span>.</span>}
              <small>{m.category}</small></div>
            <div className="activity-buttons">
              <button type="button" disabled={busy} onClick={() => setView({ kind: "manual", manual: m })}>Edit</button>
              {(!m.matched || m.missing) && <button type="button" disabled={busy} onClick={() => setView({ kind: "match", manual: m })}>
                {m.candidates?.length ? `Possible match (${m.candidates.length})` : "Link import"}</button>}
              {m.matched && <button type="button" disabled={busy} onClick={() => setView({ kind: "confirm",
                action: { op: "unmatch", id: m.id }, title: "Unlink this import?",
                detail: "Remove reimbursement tracking first. The manual entry and bank import will count separately until linked again or the manual entry is deleted." })}>Unlink</button>}
              <button type="button" disabled={busy} onClick={() => setView({ kind: "confirm",
                action: { op: "delete", id: m.id }, title: "Delete manual entry?",
                detail: "The bank transaction stays. Remove reimbursement tracking first if this entry has a claim." })}>Delete</button>
              {!activity.claims.some(c => c.id === m.id) && <button type="button" disabled={busy}
                onClick={() => setView({ kind: "claim", row: {
                  id: m.id, date: m.date, description: m.description, account: m.account,
                  amount_cents: -m.amount_cents, category: m.category, kind: "expense", merchant: "", editable: false, edited: null, pending: true
                } })}>Someone owes part of this?</button>}
            </div>
          </div>;
        })}
      </>}
      {manager.kind === "reimbursements" && <>
      {outstanding.length ? outstanding.map(claimItem) : <p className="meta">Nothing outstanding.</p>}
      {!!unallocated.length && <section className="activity-section"><h3>Unallocated reimbursement credit</h3>
        <p className="meta">Leftover incoming amounts—not income. Link the same receipt when a new tracked purchase is owed.</p>
        {unallocated.map(row => <div className="activity-item" key={row.id}>
          <div><strong>{row.description}</strong><span>{dateLabel(row.date)}</span>
            <span data-private>{displayMoney(row.unallocated_cents ?? 0)} available</span>
            <small>Linked to {activity.claims.filter(c => c.payments.some(p => p.id === row.id)).map(c => c.person).join(", ")}</small></div>
          <button type="button" disabled={busy} onClick={() => setView({ kind: "receipt", row })}>Apply credit</button>
        </div>)}
      </section>}
      {!!history.length && <details className="activity-section activity-history" open={history.some(c => c.id === manager.claim)}>
        <summary>History · {history.length}</summary>{history.map(claimItem)}
      </details>}
      {!!activity.rules.length && <details className="activity-section"><summary>Recurring reimbursement rules · {activity.rules.length}</summary>
        {activity.rules.map(r => <div className="activity-item" key={r.id}><span>{r.merchant} · <span data-private>{displayMoney(r.charge_cents)}</span> · {r.person}</span>
          <button type="button" disabled={busy} onClick={() => setView({ kind: "confirm", action: { op: "remove_rule", id: r.id },
            title: "Remove recurring rule?", detail: "Earlier tracked purchases stay. Future charges won’t be marked automatically." })}>Remove rule</button></div>)}
      </details>}
      </>}
    </ActivityManager>}
    {active && view && <ActivityDialog key={JSON.stringify(view)} view={view} review={review} local={local}
      busy={busy} error={error} save={async action => { await save(action); }} close={() => setView(null)} />}
  </ActivityContext.Provider>;
}

function ActivityManager({ title, close, children }: { title: string; close: () => void; children: ReactNode }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const trigger = document.activeElement;
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    dialog.current?.showModal();
    return () => {
      document.body.style.overflow = previous;
      if (trigger instanceof HTMLElement) trigger.focus();
    };
  }, []);
  return <dialog ref={dialog} className="activity-dialog activity-management" aria-label={title}
    onCancel={e => { if (e.target === e.currentTarget) { e.preventDefault(); close(); } }}>
    <header><h2>{title}</h2><button type="button" onClick={close} aria-label={`Close ${title.toLowerCase()}`}>×</button></header>
    <div className="activity-management-body">{children}</div>
    <footer><button type="button" onClick={close}>Done</button></footer>
  </dialog>;
}

export function ActivityButtons({ row: initial }: { row: ReviewRow }) {
  const context = useContext(ActivityContext);
  const privacy = usePrivacy();
  if (!context) return null;
  const displayMoney = (cents: number) => privacy?.hidden ? MASKED_AMOUNT : money(cents);
  const row = currentRow(initial, context.review);
  const manual = context.review.activity.manuals.find(m => m.id === row.id || m.matched === row.id || m.pending_id === row.id);
  const claim = context.review.activity.claims.find(c => c.transaction === row.id);
  const repaid = context.review.activity.claims.filter(c => c.payments.some(p => p.id === row.id));
  const allocated = repaid.reduce((n, c) => n + c.payments.filter(p => p.id === row.id).reduce((n, p) => n + p.amount_cents, 0), 0);
  const canRepay = row.editable && !row.pending && row.amount_cents > allocated &&
    !["asset_funding", "card_payment", "debt_service", "event"].includes(row.kind) && row.category !== "Payroll take-home";
  const purchase = !["card_payment", "debt_service", "event"].includes(row.kind);
  return <div className="activity-row-actions">
    {manual && <span className="badge activity-linked">{manual.matched ? "Linked" : "Entered"} · {manual.missing ? "review" : !manual.matched ? "uncleared" : row.pending ? "pending" : "settled"}</span>}
    {manual && <button type="button" disabled={context.busy}
      onClick={() => context.show({ kind: "manual", manual })}>Edit entered purchase</button>}
    {claim && <span className="badge">{claim.person} · {claim.needs_review ? "Needs review" :
      claim.owed_cents > 0 ? <><span data-private>{displayMoney(claim.owed_cents)}</span> owed</> : "Fully repaid"}</span>}
    {claim && <span className="meta">Your share: <span data-private>{displayMoney(Math.max(0, -row.amount_cents - claim.amount_cents))}</span></span>}
    {repaid.map(c => <span className="meta" key={c.id}>Reimbursement from {c.person} · <span data-private>{displayMoney(c.payments.filter(p => p.id === row.id).reduce((n, p) => n + p.amount_cents, 0))}</span> linked</span>)}
    {repaid.map(c => <button type="button" key={`manage-${c.id}`} onClick={() => context.manageClaim(c.id)}>Manage linked reimbursement</button>)}
    {canRepay && <button type="button" disabled={context.busy}
      onClick={() => context.show({ kind: "receipt", row })}>Received a reimbursement?</button>}
    {claim && claim.owed_cents > 0 && <button type="button" disabled={context.busy} onClick={() => context.show({ kind: "repay", claim })}>Link incoming payment</button>}
    {claim && <button type="button" aria-haspopup="dialog" onClick={() => context.manageClaim(claim.id)}>Manage reimbursement</button>}
    {purchase && row.pending && row.amount_cents < 0 && !manual && <button type="button" disabled={context.busy}
      onClick={() => context.show({ kind: "manual", row })}>Enter now</button>}
    {purchase && row.amount_cents < 0 && !claim && !manual && (row.editable || row.pending) &&
      <button type="button" disabled={context.busy} onClick={() => context.show({ kind: "claim", row })}>Someone owes part of this?</button>}
  </div>;
}

function currentRow(row: ReviewRow, review?: Review) {
  const finalId = review?.activity.manuals.find(m => m.pending_id === row.id)?.matched;
  const next = review?.transactions.find(r => r.id === row.id) || review?.transactions.find(r => r.id === finalId);
  return next ?? row;
}

export function useActivityRows(rows: ReviewRow[]) {
  const context = useContext(ActivityContext);
  return rows.map(row => currentRow(row, context?.review));
}

export function useActivityRow(row: ReviewRow) {
  return currentRow(row, useContext(ActivityContext)?.review);
}

export function useCategorySave() {
  const context = useContext(ActivityContext);
  if (!context) throw new Error("Transaction editor requires activity context");
  return context;
}
