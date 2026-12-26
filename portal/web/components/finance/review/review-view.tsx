"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { FinanceData } from "../../../lib/finance/data";
import type { FinanceLocation } from "../../../lib/finance/navigation";
import { dateLabel } from "../../../lib/finance/format";
import { categorySavePending } from "../../../lib/finance/category-saves";
import {
  buildQuickTriageFormData,
  nextTriageTargetId,
  resolveQuickPickOptions,
  type QuickPickOption
} from "../../../lib/finance/quick-triage";
import { needsReview, type EditType, type Review, type ReviewRow } from "../../../lib/review";
import { MASKED_AMOUNT } from "../../../lib/hide-values";
import { Card, DataTable, Disclosure } from "../shared/ui";
import { Money, PrivateText, usePrivacy } from "../shared/privacy";
import { CategoryCatalog } from "../transactions/category-picker";
import {
  TransactionActivity,
  useActivityRows,
  useCategorySave,
  type MutationStatus
} from "../transactions/transaction-activity";
import { TransactionSheet, type TransactionSheetDraft } from "../transactions/transaction-list";

const TRIAGE_LIMIT = 30;

const formatSignedMoney = (cents: number) =>
  (cents < 0 ? "−" : "+") +
  (Math.abs(cents) / 100).toLocaleString("en-US", { style: "currency", currency: "USD" });

export function ReviewView({
  data,
  navigate,
  local = false,
  active = true,
  onPublication,
  onStatus
}: {
  data: FinanceData;
  navigate: (location: FinanceLocation) => void;
  local?: boolean;
  active?: boolean;
  onPublication?: (review: Review) => void;
  onStatus?: (status: MutationStatus) => void;
}) {
  const uncategorized = useMemo(() => data.review.transactions.filter(needsReview), [data.review.transactions]);
  const categories = uncategorized.length;
  const matches = data.review.activity.manuals.filter(row => row.missing || (!row.matched && row.candidates?.length)).length;
  const claims = data.review.activity.claims.filter(row => row.needs_review).length;
  const connections = data.plaid.filter(row => row.error || !row.last_success ||
    Date.now() - Date.parse(row.last_success) > 86400000).length;
  const inbox: { label: string; count: number; destination: FinanceLocation }[] = [
    { label: "Needs a category", count: categories, destination: { view: "transactions", filter: "review" } },
    { label: "Check transaction matches", count: matches, destination: { view: "transactions", section: "matches" } },
    { label: "Check reimbursement links", count: claims, destination: { view: "transactions", section: "reimbursements" } },
    { label: "Check account sync", count: connections, destination: { view: "connections" } }
  ];
  return <>
    <div className="nf-view-heading"><h1>Review</h1></div>
    <div className="nf-grid">
      {categories > 0 && (
        <Card className="nf-full nf-triage-card">
          <CategoryCatalog groups={data.review.categoryGroups}>
            <TransactionActivity
              initial={data.review}
              local={local}
              toolbar={false}
              active={active}
              onPublication={onPublication}
              onStatus={onStatus}
            >
              <ReviewTriageQueue
                initialRows={uncategorized}
                local={local}
                active={active}
                onOpenAll={() => navigate({ view: "transactions", filter: "review" })}
              />
            </TransactionActivity>
          </CategoryCatalog>
        </Card>
      )}
      <Card className="nf-full"><div className="nf-list">{inbox.filter(row => row.count).map(row =>
        <button type="button" key={row.label} onClick={() => navigate(row.destination)}>
          <span>{row.label}</span><strong>{row.count} ›</strong></button>)}</div>
        {!inbox.some(row => row.count) && <p className="meta">You’re caught up.</p>}
      </Card>
      <Card className="nf-full"><Disclosure title="Classification evidence">
        <DataTable headers={["Movement", "Type", "Records", "Signed amount", "Reason", ""]} rows={data.spending.review_groups.map(row => {
          const id = row.records.find(id => data.review.transactions.some(transaction => transaction.id === id));
          return [row.merchant, row.kind.replaceAll("_", " "), row.count, <Money key="amount" value={row.signed_amount_cents} />,
            <PrivateText key="reason">{row.reason}</PrivateText>, id ? <button key="open" type="button" onClick={() => navigate({ view: "transactions", id })}>Open</button> : "Archived record"];
        })} />
      </Disclosure></Card>
      <Card className="nf-full"><Disclosure title="Coverage and calculation boundaries">
        <ul>{data.spending.limitations.map(note => <li key={note}><PrivateText>{note}</PrivateText></li>)}</ul>
        <p className="meta">{data.spending.source_row_count} source rows; {data.spending.mirrored_record_count} linked mirror records;
          {" "}{data.spending.excluded_activity_count} excluded activities. These are not unique-purchase counts.</p>
        <ul>{data.live.warnings.map(note => <li key={note}><PrivateText>{note}</PrivateText></li>)}</ul>
        <DataTable headers={["Date", "Boundary activity", "Reason"]} rows={data.live.boundary.map(row =>
          [dateLabel(row.date), row.description, row.reason])} />
      </Disclosure></Card>
    </div>
  </>;
}

export function ReviewTriageQueue({
  initialRows,
  local,
  active,
  onOpenAll
}: {
  initialRows: ReviewRow[];
  local: boolean;
  active: boolean;
  onOpenAll: () => void;
}) {
  const privacy = usePrivacy();
  const { review, saveCategory, categorySaves, exclusiveBusy, categorySaving } = useCategorySave();
  const liveRows = useActivityRows(initialRows);
  const visibleRows = useMemo(
    () => liveRows.filter(needsReview).slice(0, TRIAGE_LIMIT),
    [liveRows]
  );
  const totalUncategorized = useMemo(() => liveRows.filter(needsReview).length, [liveRows]);

  const [activeId, setActiveId] = useState<string | null>(() => visibleRows[0]?.id ?? null);
  const [savingChoice, setSavingChoice] = useState<Record<string, string>>({});
  const [toast, setToast] = useState<string | null>(null);
  const [openRow, setOpenRow] = useState<ReviewRow | null>(null);
  const [closing, setClosing] = useState(false);
  const [mounted, setMounted] = useState(false);
  const [drafts, setDrafts] = useState<Record<string, TransactionSheetDraft>>({});

  const openedRef = useRef(openRow);
  openedRef.current = openRow;
  const dialogRef = useRef<HTMLDialogElement>(null);
  const triggerRef = useRef<HTMLElement | null>(null);
  const closeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const rowRefs = useRef<Map<string, HTMLElement>>(new Map());
  const pendingFocusIdRef = useRef<string | null>(null);

  useEffect(() => { setMounted(true); }, []);
  useEffect(() => { if (!active) setOpenRow(null); }, [active]);
  useEffect(() => () => { if (closeTimerRef.current) clearTimeout(closeTimerRef.current); }, []);

  // Keep activeId pointing to an existing uncategorized row and fulfill queued auto-focus.
  useEffect(() => {
    const focusId = pendingFocusIdRef.current;
    if (focusId && visibleRows.some(row => row.id === focusId)) {
      pendingFocusIdRef.current = null;
      setActiveId(focusId);
      const target = rowRefs.current.get(focusId);
      if (target) target.focus({ preventScroll: false });
      return;
    }
    if (!activeId || !visibleRows.some(row => row.id === activeId)) {
      setActiveId(visibleRows[0]?.id ?? null);
    }
  }, [activeId, visibleRows]);

  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(null), 4000);
    return () => clearTimeout(timer);
  }, [toast]);

  const openIndex = openRow ? visibleRows.findIndex(row => row.id === openRow.id) : -1;
  const selected = (openIndex >= 0 ? visibleRows[openIndex] : null) ?? openRow;
  const isDialogOpen = !!openRow;

  useEffect(() => {
    if (!isDialogOpen || !mounted || !active) return;
    triggerRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const media = matchMedia("(max-width:650px)");
    const previous = document.body.style.overflow;
    const show = () => {
      dialogRef.current?.close();
      if (media.matches) {
        document.body.style.overflow = "hidden";
        dialogRef.current?.showModal();
      } else {
        document.body.style.overflow = previous;
        dialogRef.current?.show();
      }
    };
    show();
    media.addEventListener("change", show);
    return () => {
      media.removeEventListener("change", show);
      document.body.style.overflow = previous;
      triggerRef.current?.focus();
    };
  }, [isDialogOpen, mounted, active]);

  const closeDialog = useCallback(() => {
    if (closing) return;
    openedRef.current = null;
    setClosing(true);
    closeTimerRef.current = setTimeout(() => {
      setOpenRow(null);
      setClosing(false);
    }, 160);
  }, [closing]);

  const advanceTo = useCallback((nextId: string | null) => {
    pendingFocusIdRef.current = nextId;
    setActiveId(nextId);
    if (nextId) {
      const target = rowRefs.current.get(nextId);
      if (target) {
        pendingFocusIdRef.current = null;
        target.focus({ preventScroll: false });
      }
    }
  }, []);

  const handleQuickPick = useCallback(async (row: ReviewRow, option: QuickPickOption) => {
    if (local || exclusiveBusy || categorySaving(row.id)) return;
    const nextId = nextTriageTargetId(visibleRows, row.id);
    setSavingChoice(current => ({ ...current, [row.id]: option.label }));
    const form = buildQuickTriageFormData(row, option);
    try {
      const confirmed = await saveCategory(form, () => advanceTo(nextId));
      if (confirmed) {
        setToast(`${row.description.slice(0, 48)} → ${option.label} saved.`);
        advanceTo(nextId);
      }
    } finally {
      setSavingChoice(current => {
        const next = { ...current };
        delete next[row.id];
        return next;
      });
    }
  }, [advanceTo, categorySaving, exclusiveBusy, local, saveCategory, visibleRows]);

  const handleDraft = useCallback((row: ReviewRow, draft: TransactionSheetDraft) => {
    setDrafts(current => {
      const previous = current[row.id];
      if (previous?.type === draft.type && previous.category === draft.category && previous.scope === draft.scope) {
        return current;
      }
      return { ...current, [row.id]: draft };
    });
  }, []);

  const handleSheetSaved = useCallback((row: ReviewRow, _type: EditType, category: string, scope: "one" | "merchant") => {
    setDrafts(current => {
      const next = { ...current };
      delete next[row.id];
      return next;
    });
    setToast(scope === "merchant" ? "Merchant rule saved." : `${row.description.slice(0, 48)} → ${category} saved.`);
  }, []);

  const handleSheetQueued = useCallback((id: string) => {
    if (openedRef.current?.id !== id) return;
    const nextId = nextTriageTargetId(visibleRows, id);
    const nextRow = nextId ? visibleRows.find(row => row.id === nextId && !categorySaving(row.id)) ?? null : null;
    if (nextRow) {
      setOpenRow(nextRow);
      setActiveId(nextRow.id);
    } else {
      closeDialog();
    }
  }, [categorySaving, closeDialog, visibleRows]);

  return (
    <div className="nf-triage-wrap">
      <div className="nf-triage-header">
        <div>
          <h2>Needs a category</h2>
          <p className="meta">
            {totalUncategorized === 0
              ? "All uncategorized transactions triaged."
              : `${totalUncategorized} ${totalUncategorized === 1 ? "transaction" : "transactions"} · 1 click to categorize, or More… for merchant rules`}
          </p>
        </div>
        <button type="button" className="nf-triage-all-btn" onClick={onOpenAll}>
          Bulk edit in Transactions
        </button>
      </div>

      {toast && <p className="nf-triage-toast" role="status">{toast}</p>}

      {visibleRows.length > 0 && (
        <div className="nf-triage-list" role="list" aria-label="Uncategorized transactions">
          {visibleRows.map(row => {
            const isActive = activeId === row.id;
            const saveState = categorySaves[row.id];
            const isPending = categorySavePending(saveState) || Boolean(savingChoice[row.id]);
            const quickPicks = resolveQuickPickOptions(row, review);
            return (
              <article
                key={row.id}
                role="listitem"
                tabIndex={-1}
                ref={node => {
                  if (node) rowRefs.current.set(row.id, node);
                  else rowRefs.current.delete(row.id);
                }}
                className={`nf-triage-item${isActive ? " active" : ""}${isPending ? " saving" : ""}`}
                onFocus={() => setActiveId(row.id)}
              >
                <button
                  type="button"
                  className="nf-triage-head"
                  aria-haspopup="dialog"
                  aria-label={`Edit ${row.description}, ${privacy?.hidden ? "Hidden amount" : formatSignedMoney(row.amount_cents)}`}
                  disabled={closing}
                  onClick={() => {
                    setActiveId(row.id);
                    setOpenRow(row);
                  }}
                >
                  <span className="nf-triage-meta">
                    <span className="nf-triage-desc">{row.description}</span>
                    <span className="nf-triage-sub">
                      <span>{dateLabel(row.date)}</span>
                      <span>·</span>
                      <span>{row.account}</span>
                      {isPending && (
                        <span className="txm-save-state" role="status">
                          Saving{savingChoice[row.id] ? ` ${savingChoice[row.id]}` : ""}…
                        </span>
                      )}
                      {saveState?.status === "failed" && (
                        <span className="txm-save-state failed" role="alert" title={saveState.error}>
                          Save failed
                        </span>
                      )}
                    </span>
                  </span>
                  <span className={`txm-amt${row.amount_cents > 0 ? " in" : ""}`} data-private>
                    {privacy?.hidden ? MASKED_AMOUNT : formatSignedMoney(row.amount_cents)}
                  </span>
                </button>

                <div className="nf-triage-chips" role="group" aria-label={`Quick categories for ${row.description}`}>
                  {quickPicks.map(option => {
                    const isThisSaving = savingChoice[row.id] === option.label;
                    return (
                      <button
                        key={`${option.type}:${option.category}`}
                        type="button"
                        className={`nf-triage-chip${isThisSaving ? " busy" : ""}`}
                        disabled={local || exclusiveBusy || isPending}
                        title={local ? "Category saves require the synced workspace" : `Categorize as ${option.label}`}
                        onClick={() => void handleQuickPick(row, option)}
                      >
                        {isThisSaving ? "Saving…" : option.label}
                      </button>
                    );
                  })}
                  <button
                    type="button"
                    className="nf-triage-chip nf-triage-chip-more"
                    aria-haspopup="dialog"
                    disabled={closing || isPending}
                    onClick={() => {
                      setActiveId(row.id);
                      setOpenRow(row);
                    }}
                  >
                    More…
                  </button>
                </div>
              </article>
            );
          })}
        </div>
      )}

      {totalUncategorized > TRIAGE_LIMIT && (
        <div className="nf-triage-footer">
          <span className="meta">Showing {TRIAGE_LIMIT} of {totalUncategorized} uncategorized transactions.</span>
          <button type="button" onClick={onOpenAll}>Open all in Transactions</button>
        </div>
      )}

      {mounted && selected && active && createPortal(
        <dialog
          ref={dialogRef}
          className={`txm-sheet${closing ? " closing" : ""}`}
          aria-label="Edit transaction"
          onCancel={e => {
            if (e.target !== e.currentTarget) return;
            e.preventDefault();
            closeDialog();
          }}
          onKeyDown={e => {
            if (
              e.key === "Escape" &&
              !matchMedia("(max-width:650px)").matches &&
              !document.querySelector(".category-dialog[open],.activity-dialog[open]")
            ) {
              e.preventDefault();
              closeDialog();
            }
          }}
          onClick={e => {
            if (e.target === e.currentTarget) closeDialog();
          }}
        >
          <header className="txm-editor-header">
            <div className="txm-navigation">
              <button
                type="button"
                aria-label="Previous transaction"
                disabled={openIndex <= 0 || closing}
                onClick={() => setOpenRow(visibleRows[openIndex - 1] ?? null)}
              >
                ‹
              </button>
              <span>{openIndex >= 0 ? `${openIndex + 1} / ${visibleRows.length}` : "Transaction"}</span>
              <button
                type="button"
                aria-label="Next transaction"
                disabled={openIndex < 0 || openIndex >= visibleRows.length - 1 || closing}
                onClick={() => setOpenRow(visibleRows[openIndex + 1] ?? null)}
              >
                ›
              </button>
            </div>
            <button type="button" aria-label="Close transaction" disabled={closing} onClick={closeDialog}>×</button>
          </header>
          <TransactionSheet
            key={selected.id}
            row={selected}
            local={local}
            draft={drafts[selected.id]}
            onDraft={handleDraft}
            onClose={closeDialog}
            onSaved={handleSheetSaved}
            onQueued={handleSheetQueued}
          />
        </dialog>,
        document.body
      )}
    </div>
  );
}

