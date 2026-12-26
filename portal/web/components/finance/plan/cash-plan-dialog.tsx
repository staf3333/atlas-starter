"use client";

import { useEffect, useRef, useState } from "react";
import type { FinanceData } from "../../../lib/finance/data";
import { CASH_FIELDS } from "../../../lib/finance/planning";
import { dollars } from "../../../lib/finance/format";
import { resolveMutationResponse, waitForReceipt } from "../../../lib/finance/receipts";
import type { Review } from "../../../lib/review";
import { Money } from "../shared/privacy";

const HELP: Record<string, string> = {
  "Cash held": "Confirm the cash total you can use; account coverage may be incomplete.",
  "Non-travel bills": "Upcoming committed bills. Do not count card balances and their statement bills twice.",
  "Additional tax holdback": "Cash reserved for taxes beyond payroll withholding.",
  "Emergency reserve target": "Cash you want to protect from spending.",
  "Earmarked travel cash": "Cash actually set aside—not the annual allowance.",
  "Unpaid travel bookings": "Travel already committed but not paid. We protect the larger of this and earmarked cash, not both."
};

export function CashPlanDialog({ data, local, close, saved }: {
  data: FinanceData; local: boolean; close: () => void; saved: (review: Review) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null), abort = useRef<AbortController | null>(null);
  const initial = data.control_center.cash_plan?.inputs ?? data.control_center.readiness.inputs;
  const [inputs, setInputs] = useState(() => Object.fromEntries(CASH_FIELDS.map(name =>
    [name, initial[name] == null ? "" : String(initial[name] / 100)])));
  const [observed, setObserved] = useState(data.control_center.cash_plan?.observed ?? new Date().toLocaleDateString("en-CA"));
  const [busy, setBusy] = useState(false), [error, setError] = useState(""), [reviewed, setReviewed] = useState(false);
  const accounts = data.snapshot.assets.filter(row => row.bucket === "Bank / payment-app cash");
  const known = accounts.filter(row => row.value_cents !== null).reduce((n, row) => n + (row.value_cents ?? 0), 0) + data.snapshot.taxable_cash_cents;
  useEffect(() => {
    const trigger = document.activeElement, previous = document.body.style.overflow;
    document.body.style.overflow = "hidden"; dialog.current?.showModal();
    return () => { abort.current?.abort(); document.body.style.overflow = previous; if (trigger instanceof HTMLElement) trigger.focus(); };
  }, []);
  async function submit() {
    setError(""); setBusy(true);
    const controller = new AbortController(); abort.current = controller;
    try {
      const request_id = crypto.randomUUID();
      const amounts = Object.fromEntries(CASH_FIELDS.map(name => [name, dollars(inputs[name])]));
      const response = await fetch("/finance/plan", { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ observed, inputs: amounts, request_id }), signal: controller.signal });
      const outcome = await resolveMutationResponse(response, request_id, "Could not save your cash plan.");
      const review = outcome.status === "saved" ? outcome.review : await waitForReceipt(request_id, controller.signal);
      saved(review); close();
    } catch (error) {
      if (!controller.signal.aborted) setError(error instanceof Error ? error.message : "Could not confirm the plan.");
    } finally { if (!controller.signal.aborted) setBusy(false); }
  }
  return <dialog ref={dialog} className="activity-dialog" aria-label="Set up cash plan"
    onCancel={event => { event.preventDefault(); if (!busy) close(); }}>
    <form onSubmit={event => { event.preventDefault(); void submit(); }}>
      <header><h2>Set up cash plan</h2><button type="button" disabled={busy} aria-label="Close cash plan" onClick={close}>×</button></header>
      <fieldset className="activity-dialog-body" disabled={busy}>
        <p className="meta">Save dated estimates for the current plan. Bank balances, the source Markdown and payroll stay unchanged. Blank remains unknown; enter 0 only when you’ve confirmed none.</p>
        <label>Observation date<input type="date" required value={observed} onChange={event => setObserved(event.target.value)} /></label>
        <p className="meta">Known observed cash: <Money value={known} />. {accounts.some(row => row.value_cents === null) ?
          "Some cash accounts are unknown—this is not the full total." : "Confirm freshness and commitments before using this total."}</p>
        <button type="button" onClick={() => setInputs(previous => ({ ...previous, "Cash held": String(known / 100) }))}>Use known cash as my estimate</button>
        {CASH_FIELDS.map(name => <label key={name}>{name} ($)<input inputMode="decimal" value={inputs[name]}
          onChange={event => setInputs(previous => ({ ...previous, [name]: event.target.value }))} />
          <small>{HELP[name]}</small></label>)}
        <label className="activity-check"><input type="checkbox" checked={reviewed} onChange={event => setReviewed(event.target.checked)} />
          I reviewed these estimates and the account coverage.</label>
        {error && <p className="warning" role="alert">{error}</p>}
        {busy && <p role="status">Applying your cash plan…</p>}
      </fieldset>
      <footer><button type="button" disabled={busy} onClick={close}>Cancel</button>
        <button type="submit" className="primary" disabled={busy || local || !reviewed}>{busy ? "Applying…" : "Save cash plan"}</button></footer>
    </form>
  </dialog>;
}
