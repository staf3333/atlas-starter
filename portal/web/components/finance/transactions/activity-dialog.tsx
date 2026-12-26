"use client";
import React, { useEffect, useRef, useState } from "react";
import type { Review } from "../../../lib/review";
import { amountCents, type ActivityAction } from "../../../lib/activity";
import { dateLabel, money } from "../../../lib/finance/format";
import type { View } from "./transaction-activity";
import { CategoryPicker } from "./category-picker";
import { Dropdown } from "../shared/dropdown";

export function ActivityDialog({ view, review, local, busy, error, save, close }: {
  view: View; review: Review; local: boolean; busy: boolean; error: string;
  save: (a: ActivityAction) => Promise<void>; close: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const manual = view.kind === "manual" ? view.manual : undefined;
  const row = view.kind === "manual" || view.kind === "claim" ? view.row : undefined;
  const [description, setDescription] = useState(manual?.description || row?.description || "");
  const [account, setAccount] = useState(manual?.account || (row ? review.accounts.find(a =>
    a.replace(" / ", " ") === row.account) : undefined) || review.accounts[0] || "");
  const [day, setDay] = useState(manual?.date || row?.date || new Date().toLocaleDateString("en-CA"));
  const existingClaim = view.kind === "claim" ? review.activity.claims.find(c => c.transaction === view.row.id) : undefined;
  const existingRule = view.kind === "claim" ? review.activity.rules.find(r => r.id === "rule-" + view.row.id) : undefined;
  const [amount, setAmount] = useState(existingClaim ? String(existingClaim.amount_cents / 100) :
    manual ? String(manual.amount_cents / 100) : row ? String(-row.amount_cents / 100) : "");
  const [category, setCategory] = useState(manual?.category || row?.category || "Unclassified purchases");
  const [person, setPerson] = useState(existingClaim?.person || "");
  const [recurring, setRecurring] = useState(false);
  const [query, setQuery] = useState("");
  const [target, setTarget] = useState("");
  const [formError, setFormError] = useState("");
  const trigger = useRef<Element | null>(null);
  useEffect(() => {
    trigger.current = document.activeElement;
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    dialog.current?.showModal();
    if (window.matchMedia("(min-width:651px)").matches) {
      dialog.current?.querySelector<HTMLInputElement>("input:not([type=checkbox])")?.focus();
    }
    return () => { document.body.style.overflow = previous; if (trigger.current instanceof HTMLElement) trigger.current.focus(); };
  }, []);
  const title = view.kind === "manual" ? manual ? "Edit entered purchase" : row ? "Enter pending purchase" : "Add purchase" :
    view.kind === "claim" ? "Track money owed to you" : view.kind === "repay" ? "Link incoming payment" :
      view.kind === "receipt" ? "Which purchase is this repaying?" :
      view.kind === "match" ? "Link bank import" : view.title;
  const choices = review.transactions.filter(r => {
    if (view.kind === "repay") return r.editable && !r.pending && r.amount_cents > 0 &&
      !["asset_funding","card_payment","debt_service","event"].includes(r.kind) && r.category !== "Payroll take-home";
    if (view.kind === "match") return (r.editable || r.pending || r.linked) && r.amount_cents < 0 && r.account === view.manual.account.replace(" / ", " ") &&
      !["card_payment","debt_service","event"].includes(r.kind) &&
      !review.activity.manuals.some(m => m.id !== view.manual.id && m.matched === r.id);
    return false;
  }).filter(r => `${r.description} ${r.account} ${r.date} ${dateLabel(r.date)}`.toLowerCase().includes(query.toLowerCase()));

  async function submit() {
    setFormError("");
    try {
      if (view.kind === "confirm") return await save(view.action);
      if (view.kind === "manual") return await save({
        op: manual ? "edit" : row ? "enter" : "add", id: manual?.id || row?.id || "manual-" + crypto.randomUUID(),
        description, account, category, date: day, amount_cents: amountCents(amount)
      });
      if (view.kind === "claim") return await save({ op: "claim", id: view.row.id, person, recurring,
        amount_cents: amountCents(amount) });
      if (view.kind === "receipt") {
        if (!target) throw new Error("Choose the purchase this payment repays.");
        const previous = review.activity.claims.find(c => c.id === target)?.payments
          .filter(p => p.id === view.row.id).reduce((n, p) => n + p.amount_cents, 0) ?? 0;
        return await save({ op: "repay", id: target, target: view.row.id, amount_cents: previous + amountCents(amount) });
      }
      if (!target) throw new Error("Choose a bank transaction.");
      if (view.kind === "match") return await save({ op: "match", id: view.manual.id, target });
      return await save({ op: "repay", id: view.claim.id, target, amount_cents: amountCents(amount) });
    } catch (error) {
      setFormError(error instanceof Error ? error.message : "Invalid entry.");
    }
  }

  return <dialog ref={dialog} className="activity-dialog" aria-label={title}
    onCancel={e => { if (e.target !== e.currentTarget) return; if (busy) e.preventDefault(); else close(); }}>
    <form onSubmit={e => { e.preventDefault(); void submit(); }}>
      <header><h2>{title}</h2><button type="button" onClick={close} disabled={busy} aria-label="Close">×</button></header>
      <fieldset disabled={busy} className="activity-dialog-body">
        {view.kind === "manual" && <>
          <label>Merchant<input value={description} maxLength={120} onChange={e => setDescription(e.target.value)} required /></label>
          <label>Account<Dropdown label="Purchase account" value={account} disabled={busy || !!row || !!manual?.matched}
            onChange={setAccount} options={review.accounts.map(account => ({ value: account, label: account }))} /></label>
          <div className="activity-two"><label>Amount<input value={amount} inputMode="decimal" onChange={e => setAmount(e.target.value)} required /></label>
            <label>Date<input type="date" value={day} onChange={e => setDay(e.target.value)} required /></label></div>
          <label>Category<CategoryPicker value={category} onChange={setCategory} /></label>
          <p className="meta">Counts in planned spending now. Bank balance stays unchanged. We’ll link the import when it arrives.</p>
          {manual?.matched && <p className="meta">The settled bank amount wins; your entered amount is retained for comparison.</p>}
        </>}
        {view.kind === "claim" && <>
          <p>{view.row.description} · {money(-view.row.amount_cents)}</p>
          <label>Who owes you?<input value={person} maxLength={60} placeholder="Name or label" required onChange={e => setPerson(e.target.value)} /></label>
          <label>Amount they owe you ($)<input value={amount} inputMode="decimal" required onChange={e => setAmount(e.target.value)} /></label>
          <p className="meta">Their share is excluded from your spending now. Next, link their incoming payment to mark it repaid—not income.</p>
          {!existingRule && !view.row.pending && (view.row.editable || view.row.linked) && <label className="activity-check"><input type="checkbox" checked={recurring}
            onChange={e => setRecurring(e.target.checked)} />Also track this amount owed on future {money(-view.row.amount_cents)} charges from this merchant in this account.</label>}
          {existingRule && <p className="meta">The existing recurring rule stays unchanged. Manage it under Reimbursements.</p>}
          {recurring && <p className="meta">Only future charges with this exact full charge amount match. Past charges and different amounts need to be tracked separately.</p>}
        </>}
        {view.kind === "receipt" && <>
          <p>{view.row.description} · {money(view.row.amount_cents)}</p>
          <p className="meta">Link this payment to money owed to you. The linked portion won’t count as income.</p>
          <div className="activity-choices">{review.activity.claims.filter(c => c.owed_cents > 0).map(c =>
            <button type="button" key={c.id} aria-pressed={target === c.id} className={target === c.id ? "selected" : ""}
              onClick={() => {
                const used = review.activity.claims.reduce((n, claim) => n + claim.payments.filter(p => p.id === view.row.id).reduce((n, p) => n + p.amount_cents, 0), 0);
                setTarget(c.id); setAmount(String(Math.min(c.owed_cents, view.row.amount_cents - used) / 100));
              }}>
              <strong>{c.person} · {money(c.owed_cents)} owed</strong><span>{c.description} · {dateLabel(c.date)}</span>
            </button>)}</div>
          {!review.activity.claims.some(c => c.owed_cents > 0) ?
            <p className="meta">No purchases are awaiting repayment. Open the original purchase and choose “Someone owes part of this?” first.</p> :
            <label>Amount of this payment to link ($)<input value={amount} inputMode="decimal" required onChange={e => setAmount(e.target.value)} /></label>}
        </>}
        {(view.kind === "match" || view.kind === "repay") && <>
          <p className="meta">{view.kind === "match" ? `${view.manual.description} · entered ${money(view.manual.amount_cents)}. Choose one import; its settled amount wins.` :
            `${view.claim.person} owes ${money(view.claim.owed_cents)}. Choose the actual receipt, not a transfer of that receipt between your accounts.`}</p>
          <input type="search" value={query} onChange={e => setQuery(e.target.value)} placeholder="Search merchant, account or date" aria-label="Search bank transactions" />
          <div className="activity-choices">{choices.map(r => {
            const used = review.activity.claims.reduce((n, c) => n + c.payments.filter(p => p.id === r.id).reduce((n,p) => n+p.amount_cents,0),0);
            const available = r.amount_cents - used;
            if (view.kind === "repay" && available <= 0) return null;
            return <button type="button" key={r.id} aria-pressed={target === r.id} className={target === r.id ? "selected" : ""}
              onClick={() => { setTarget(r.id); if (view.kind === "repay") setAmount(String(Math.min(view.claim.owed_cents,available)/100)); }}>
              <strong>{r.description} · {money(Math.abs(r.amount_cents))}</strong><span>{dateLabel(r.date)} · {r.account}{r.pending ? " · pending" : ""}</span>
              {view.kind === "match" && view.manual.candidates?.includes(r.id) && <small>Possible match</small>}
            </button>;
          })}{!choices.length && <p className="meta">No matching bank transactions.</p>}</div>
          {view.kind === "repay" && <label>Amount to link<input value={amount} inputMode="decimal" required onChange={e => setAmount(e.target.value)} /></label>}
        </>}
        {view.kind === "confirm" && <p>{view.detail}</p>}
        {(formError || error) && <p className="warning" role="alert">{formError || error}</p>}
      </fieldset>
      <footer><button type="button" disabled={busy} onClick={close}>Cancel</button>
        <button type="submit" className="primary" disabled={busy || local || (view.kind === "receipt" && !target)}>
          {busy ? "Applying…" : view.kind === "confirm" ? "Confirm" : view.kind === "manual" ? row ? "Enter now" : "Save purchase" :
            view.kind === "claim" ? "Track amount owed" : view.kind === "repay" || view.kind === "receipt" ? "Mark payment as reimbursement" : "Link bank import"}</button></footer>
    </form>
  </dialog>;
}
