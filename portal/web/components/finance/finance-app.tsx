"use client";

import { useCallback, useEffect, useState } from "react";
import { financeHref, financeLocation, type FinanceLocation, type FinanceView } from "../../lib/finance/navigation";
import type { FinanceState } from "../../lib/finance/state";
import { HideValuesToggle } from "../hide-values-toggle";
import { SyncButton } from "../sync-button";
import { ThemeToggle } from "../theme-provider";
import { PrivacyProvider } from "./shared/privacy";
import { FinanceErrorBoundary } from "./shared/error-boundary";
import { SpendingView } from "./spending/spending-view";
import { AccountsView } from "./accounts/accounts-view";
import { PlanView } from "./plan/plan-view";
import { FlowsView } from "./flows/flows-view";
import { ReviewView } from "./review/review-view";
import { SettingsView } from "./settings/settings-view";
import type { SettingsParams } from "./settings/link-status";
import { ConnectionsView } from "./settings/connections-view";
import { TransactionWorkspace } from "./transactions/workspace";
import type { MutationStatus } from "./transactions/transaction-activity";
import { useFinanceState } from "./use-finance-state";
import { FinanceNavigation } from "./shared/navigation";
import { DataStatus } from "./shared/data-status";
import "./finance.css";

export function FinanceApp({ initial, initialLocation, hidden, local, settings, syncNotice }: {
  initial: FinanceState; initialLocation: FinanceLocation; hidden: boolean; local: boolean;
  settings: SettingsParams; syncNotice?: string;
}) {
  return <PrivacyProvider initial={hidden}><FinanceShell initial={initial} initialLocation={initialLocation}
    local={local} settings={settings} syncNotice={syncNotice} /></PrivacyProvider>;
}

function LazySectionPlaceholder({ title, error, onRetry }: { title: string; error: string; onRetry: () => void }) {
  return <section className="nf-card" aria-busy={!error}>
    <h1>{title}</h1>
    {error ? (
      <p className="warning" role="alert">
        {error} <button type="button" onClick={onRetry}>Retry</button>
      </p>
    ) : (
      <p className="meta" role="status">Loading {title.toLowerCase()}…</p>
    )}
  </section>;
}

function FinanceShell({ initial, initialLocation, local, settings, syncNotice }: {
  initial: FinanceState; initialLocation: FinanceLocation; local: boolean; settings: SettingsParams; syncNotice?: string;
}) {
  const {
    state, error, published, startedSync, pendingSync, pendingPublication, refresh,
    loadedSections, sectionErrors, ensureSection
  } = useFinanceState(initial);
  const [location, setLocation] = useState(initialLocation);
  const [transactionLocation, setTransactionLocation] = useState<FinanceLocation>(
    initialLocation.view === "transactions" ? initialLocation : { view: "transactions" });
  const [mutation, setMutation] = useState<MutationStatus>({ busy: false, message: "", error: "" });
  const [spendingMutation, setSpendingMutation] = useState<MutationStatus>({ busy: false, message: "", error: "" });
  const [visited, setVisited] = useState<Set<FinanceView>>(() => new Set([initialLocation.view]));
  const data = state.data, active = location.view;

  const ensureForView = useCallback((view: FinanceView) => {
    if (view === "flows") {
      void ensureSection("flows");
      void ensureSection("transactions");
    } else if (view === "transactions" || view === "review") {
      void ensureSection("review");
    } else if (view === "connections") {
      void ensureSection("plaid");
    }
  }, [ensureSection]);

  const ensureSpendingFullData = useCallback(() => {
    void ensureSection("transactions");
    void ensureSection("review");
  }, [ensureSection]);

  useEffect(() => {
    if (data) ensureForView(active);
  }, [data, active, ensureForView, loadedSections]);

  const acceptLocation = useCallback((next: FinanceLocation) => {
    setLocation(next); setVisited(previous => new Set([...previous, next.view]));
    if (next.view === "transactions") setTransactionLocation(next);
  }, []);
  const navigate = useCallback((next: FinanceLocation) => {
    const destination = next.view === "transactions" && Object.keys(next).length === 1 ? transactionLocation : next;
    history.pushState(null, "", financeHref(destination));
    acceptLocation(destination); window.scrollTo({ top: 0 });
  }, [acceptLocation, transactionLocation]);
  useEffect(() => {
    const read = () => acceptLocation(financeLocation(window.location.hash, window.location.search));
    read(); window.addEventListener("popstate", read); window.addEventListener("hashchange", read);
    return () => { window.removeEventListener("popstate", read); window.removeEventListener("hashchange", read); };
  }, [acceptLocation]);
  const flowsReady = loadedSections.flows && loadedSections.transactions;
  const flowsError = sectionErrors.flows || sectionErrors.transactions;
  const spendingSectionError = sectionErrors.transactions || sectionErrors.review;
  return <main className="finance-page nf-root">
    <FinanceNavigation active={active} navigate={navigate} reviewCount={data?.review_inbox.total ?? 0} onPrefetch={ensureForView}>
      <DataStatus metadata={state.metadata} error={error} jobError={state.jobStatusError} local={local}
        connections={data?.plaid}
        retry={refresh} onSources={() => navigate({ view: data ? "connections" : "settings" })} />
      <HideValuesToggle initial={false} iconOnly />
      <ThemeToggle iconOnly className="nf-icon-action" />
      <SyncButton running={state.syncing === true || pendingSync} disabled={local} onStarted={startedSync} iconOnly />
    </FinanceNavigation>
    <div className="nf-main">
      {(mutation.busy || spendingMutation.busy || pendingPublication) && <p className="nf-global-status" role="status">Applying…</p>}
      {syncNotice && <p className="notice" role="status">{syncNotice}</p>}
      {mutation.error && active !== "transactions" && active !== "review" && <p className="warning" role="alert">{mutation.error}</p>}
      {spendingMutation.error && active !== "spending" && <p className="warning" role="alert">{spendingMutation.error}</p>}
      {!data && active !== "settings" && <section className="nf-card"><h1>Finance is not published yet</h1>
        <p className="warning">No missing balance or transaction history is treated as zero.</p></section>}
      {data && <>
        {visited.has("spending") && <section hidden={active !== "spending"} className="nf-view">
          <FinanceErrorBoundary title="Spending"><SpendingView data={data} navigate={navigate} active={active === "spending"}
            local={local} onPublication={published} onStatus={setSpendingMutation}
            transactionsLoaded={loadedSections.transactions} reviewLoaded={loadedSections.review}
            onNeedFullData={ensureSpendingFullData} sectionError={spendingSectionError} /></FinanceErrorBoundary></section>}
        {visited.has("accounts") && <section hidden={active !== "accounts"} className="nf-view">
          <FinanceErrorBoundary title="Accounts"><AccountsView data={data} navigate={navigate} local={local} onSaved={published} active={active === "accounts"} /></FinanceErrorBoundary></section>}
        {visited.has("plan") && <section hidden={active !== "plan"} className="nf-view">
          <FinanceErrorBoundary title="Plan"><PlanView data={data} local={local} onSaved={published} active={active === "plan"} /></FinanceErrorBoundary></section>}
        {visited.has("flows") && <section hidden={active !== "flows"} className="nf-view">
          <FinanceErrorBoundary title="Flows">
            {flowsReady ? <FlowsView data={data} /> :
              <LazySectionPlaceholder title="Flows" error={flowsError} onRetry={() => ensureForView("flows")} />}
          </FinanceErrorBoundary></section>}
        {visited.has("review") && <section hidden={active !== "review"} className="nf-view">
          <FinanceErrorBoundary title="Review">
            {loadedSections.review ? <ReviewView data={data} navigate={navigate} local={local}
              active={active === "review"} onPublication={published} onStatus={setMutation} /> :
              <LazySectionPlaceholder title="Review" error={sectionErrors.review} onRetry={() => ensureForView("review")} />}
          </FinanceErrorBoundary></section>}
        {visited.has("transactions") && <section hidden={active !== "transactions"} className="nf-view">
          {loadedSections.review ? (
            <TransactionWorkspace review={data.review} local={local} location={transactionLocation} active={active === "transactions"}
              navigate={navigate} onPublication={published} onStatus={setMutation} />
          ) : (
            <LazySectionPlaceholder title="Transactions" error={sectionErrors.review} onRetry={() => ensureForView("transactions")} />
          )}
        </section>}
        {visited.has("connections") && <section hidden={active !== "connections"} className="nf-view">
          <FinanceErrorBoundary title="Connections"><ConnectionsView data={data} state={state} local={local} params={settings}
            active={active === "connections"} navigate={navigate} onSync={startedSync} pendingSync={pendingSync}
            plaidLoaded={loadedSections.plaid} plaidError={sectionErrors.plaid}
            onRetryPlaid={() => void ensureSection("plaid")} /></FinanceErrorBoundary></section>}
      </>}
      {visited.has("settings") && <section hidden={active !== "settings"} className="nf-view">
        <SettingsView state={state} local={local} params={settings} navigate={navigate}
          onSync={startedSync} pendingSync={pendingSync} active={active === "settings"} />
      </section>}
    </div>
  </main>;
}
