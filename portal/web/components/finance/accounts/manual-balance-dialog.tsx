"use client";

import React, { useEffect, useRef, useState } from "react";
import { parseBalanceDollars, validateManualBalance, type AccountSide } from "../../../lib/finance/accounts";
import { observationLabel } from "../../../lib/finance/format";
import { resolveMutationResponse, waitForReceipt } from "../../../lib/finance/receipts";
import type { Review } from "../../../lib/review";
import { Money, PrivateText, usePrivacy } from "../shared/privacy";

export type ManualAccountTarget = {
  side: AccountSide;
  provider: string;
  account: string;
  value_cents: number | null;
  fetched: string;
  savedNote: string;
};

export function ManualBalanceDialog({ target, local, close, saved }: {
  target: ManualAccountTarget;
  local: boolean;
  close: () => void;
  saved: (review: Review) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null), abort = useRef<AbortController | null>(null);
  const privacy = usePrivacy();
  const hidden = privacy?.hidden === true;
  const today = new Date().toLocaleDateString("en-CA");
  const [balance, setBalance] = useState(() =>
    hidden || target.value_cents === null ? "" : (target.value_cents / 100).toFixed(2));
  const [observed, setObserved] = useState(today);
  const [note, setNote] = useState(() => hidden ? "" : target.savedNote);
  const [busy, setBusy] = useState(false), [error, setError] = useState("");

  useEffect(() => {
    const trigger = document.activeElement, previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    dialog.current?.showModal();
    return () => {
      abort.current?.abort();
      document.body.style.overflow = previous;
      if (trigger instanceof HTMLElement) trigger.focus();
    };
  }, []);

  async function submit() {
    setError("");
    setBusy(true);
    const controller = new AbortController();
    abort.current = controller;
    try {
      const request_id = crypto.randomUUID();
      const value_cents = parseBalanceDollars(balance);
      const payload = validateManualBalance({
        side: target.side,
        provider: target.provider,
        account: target.account,
        value_cents,
        observed,
        note,
        request_id
      }, today);
      const response = await fetch("/finance/accounts/manual", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
        signal: controller.signal
      });
      const outcome = await resolveMutationResponse(response, request_id, "Could not save your balance update.");
      const review = outcome.status === "saved" ? outcome.review : await waitForReceipt(request_id, controller.signal);
      saved(review);
      close();
    } catch (caught) {
      if (!controller.signal.aborted) {
        setError(caught instanceof Error ? caught.message : "Could not confirm the balance update.");
      }
    } finally {
      if (!controller.signal.aborted) setBusy(false);
    }
  }

  const sideLabel = target.side === "liabilities" ? "Liability" : "Asset";

  return <dialog ref={dialog} className="activity-dialog nf-manual-balance-dialog" aria-label="Update manual balance"
    onCancel={event => { event.preventDefault(); if (!busy) close(); }}>
    <form onSubmit={event => { event.preventDefault(); void submit(); }}>
      <header>
        <h2>Update manual balance</h2>
        <button type="button" disabled={busy} aria-label="Close manual balance editor" onClick={close}>×</button>
      </header>
      <fieldset className="activity-dialog-body" disabled={busy}>
        <div className="nf-manual-summary">
          <div className="nf-manual-summary-head">
            <strong>{target.provider} · {target.account}</strong>
            <span className="nf-manual-pill">{sideLabel} · Manual</span>
          </div>
          <div className="nf-manual-summary-meta">
            <span>Recorded balance: <strong><Money value={target.value_cents} /></strong></span>
            <span>As of {observationLabel(target.fetched)}</span>
          </div>
          {target.savedNote && (
            <p className="meta nf-manual-saved-note">Last note: <PrivateText>{target.savedNote}</PrivateText></p>
          )}
        </div>
        {hidden && (
          <p className="meta">Privacy Lock is on — current balance and note are masked. Enter the updated balance below or press P to reveal values.</p>
        )}
        <label>
          Balance (USD)
          <input
            name="balance"
            inputMode="decimal"
            required
            placeholder={hidden ? "Enter updated balance" : "e.g. 1250.00"}
            value={balance}
            onChange={event => setBalance(event.target.value)}
          />
          <small>{target.side === "liabilities"
            ? "Enter the current positive balance owed in USD (e.g. 1250.00)."
            : "Enter the current nonnegative balance in USD (e.g. 1250.00)."}</small>
        </label>
        <label>
          As-of date
          <input
            name="observed"
            type="date"
            required
            max={today}
            value={observed}
            onChange={event => setObserved(event.target.value)}
          />
        </label>
        <label>
          Note (optional)
          <input
            name="note"
            type="text"
            maxLength={240}
            placeholder="e.g. Statement principal + accrued interest"
            value={note}
            onChange={event => setNote(event.target.value)}
          />
          <small>Single-line note shown in Balance coverage (max 240 characters).</small>
        </label>
        {local && <p className="meta">Manual balances save only in hosted Atlas.</p>}
        {error && <p className="warning" role="alert">{error}</p>}
        {busy && <p role="status">Saving and recalculating balances…</p>}
      </fieldset>
      <footer>
        <button type="button" disabled={busy} onClick={close}>Cancel</button>
        <button type="submit" className="primary" disabled={busy || local}>
          {busy ? "Saving…" : "Save balance"}
        </button>
      </footer>
    </form>
  </dialog>;
}
