"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  ALL_SECTIONS_LOADED,
  financeStateVersion,
  mergeFinanceStateRefresh,
  parseFinanceSection,
  parseFinanceState,
  publicationIncludesReceipts,
  type FinanceSection,
  type FinanceState,
  type LoadedSections
} from "../../lib/finance/state";
import { needsReview, type Review } from "../../lib/review";

const EMPTY_LOADING: Record<FinanceSection, boolean> = { flows: false, transactions: false, review: false, plaid: false };
const EMPTY_ERRORS: Record<FinanceSection, string> = { flows: "", transactions: "", review: "", plaid: "" };

export function useFinanceState(initial: FinanceState) {
  const [state, setState] = useState(initial), [error, setError] = useState("");
  const [loadedSections, setLoadedSections] = useState<LoadedSections>(() => ({
    ...(initial.sections ?? ALL_SECTIONS_LOADED)
  }));
  const [loadingSections, setLoadingSections] = useState<Record<FinanceSection, boolean>>(EMPTY_LOADING);
  const [sectionErrors, setSectionErrors] = useState<Record<FinanceSection, string>>(EMPTY_ERRORS);
  const [pendingSync, setPendingSync] = useState(false), [pendingPublication, setPendingPublication] = useState(false);

  const stateRef = useRef(state);
  stateRef.current = state;
  const loadedRef = useRef(loadedSections);
  loadedRef.current = loadedSections;

  const expected = useRef<string[]>([]), syncingSince = useRef(0);
  const publicationSince = useRef(0);
  const baseline = useRef(initial.metadata?.generated_at);
  const request = useRef<AbortController | null>(null);
  const sectionRequests = useRef<Partial<Record<FinanceSection, AbortController>>>({});

  const abortSections = useCallback(() => {
    for (const key of ["flows", "transactions", "review", "plaid"] as const) {
      sectionRequests.current[key]?.abort();
      delete sectionRequests.current[key];
    }
    setLoadingSections(EMPTY_LOADING);
    setSectionErrors(EMPTY_ERRORS);
  }, []);

  const runRefresh = useCallback(async (force: boolean) => {
    if (request.current) {
      if (!force) return;
      request.current.abort();
      request.current = null;
    }
    const controller = new AbortController();
    request.current = controller;
    try {
      const response = await fetch("/finance/data", { cache: "no-store", signal: controller.signal });
      if (!response.ok) throw new Error(response.status === 401 ? "Unlock Atlas to refresh financial data." : "Could not refresh financial data.");
      if (!response.headers.get("content-type")?.includes("application/json")) throw new Error("Sign in to Atlas to refresh financial data.");
      const next = parseFinanceState(await response.json());
      const caughtUp = publicationIncludesReceipts(next, expected.current);
      if (caughtUp) {
        expected.current = []; publicationSince.current = 0; setPendingPublication(false);
        const merged = mergeFinanceStateRefresh(stateRef.current, next, loadedRef.current);
        if (merged.versionChanged) abortSections();
        loadedRef.current = merged.loaded;
        setLoadedSections(merged.loaded);
        stateRef.current = merged.state;
        setState(merged.state);
      } else if (next.metadata?.job_error) {
        setState(current => ({ ...current, metadata: next.metadata, syncing: next.syncing }));
        throw new Error("Your change was recorded, but refreshed totals could not be published. Check sync status before retrying.");
      } else if (publicationSince.current && Date.now() - publicationSince.current > 720000) {
        expected.current = []; publicationSince.current = 0; setPendingPublication(false);
        throw new Error("The saved change is still missing from the dashboard publication. Refresh before retrying.");
      }
      if (syncingSince.current && !next.syncing && next.metadata?.generated_at !== baseline.current) {
        syncingSince.current = 0; setPendingSync(false);
      } else if (syncingSince.current && Date.now() - syncingSince.current > 720000) {
        syncingSince.current = 0; setPendingSync(false);
        throw new Error("Sync is still unconfirmed. Check connection status before retrying.");
      }
      setError("");
    } catch (caught) {
      if (!controller.signal.aborted) setError(caught instanceof Error ? caught.message : "Financial refresh failed.");
    } finally {
      if (request.current === controller) request.current = null;
    }
  }, [abortSections]);

  const refresh = useCallback(() => runRefresh(false), [runRefresh]);

  const ensureSection = useCallback(async (section: FinanceSection) => {
    if (!stateRef.current.data || loadedRef.current[section] || sectionRequests.current[section]) return;
    const expectedVersion = financeStateVersion(stateRef.current);
    const controller = new AbortController();
    sectionRequests.current[section] = controller;
    setLoadingSections(current => ({ ...current, [section]: true }));
    setSectionErrors(current => current[section] ? { ...current, [section]: "" } : current);
    try {
      const response = await fetch(`/finance/data?section=${section}`, { cache: "no-store", signal: controller.signal });
      if (!response.ok) {
        throw new Error(response.status === 401 ? "Unlock Atlas to load this section." : `Could not load ${section}.`);
      }
      if (!response.headers.get("content-type")?.includes("application/json")) {
        throw new Error("Sign in to Atlas to load this section.");
      }
      const parsed = parseFinanceSection(section, await response.json());
      if (controller.signal.aborted) return;

      const currentVersion = financeStateVersion(stateRef.current);
      if (expectedVersion && currentVersion !== expectedVersion) return;
      if (currentVersion && parsed.version !== currentVersion) {
        // Publication advanced while loading a lazy section; refresh core so all sections share one version.
        void refresh();
        return;
      }

      setState(current => {
        if (!current.data) return current;
        if (section === "flows" && "history_flows" in parsed) {
          return { ...current, data: { ...current.data, history_flows: parsed.history_flows } };
        }
        if (section === "transactions" && "transactions" in parsed) {
          return {
            ...current,
            data: { ...current.data, transactions: parsed.transactions, core_window: undefined, cash_runway_summary: undefined }
          };
        }
        if (section === "plaid" && "plaid" in parsed) {
          return { ...current, data: { ...current.data, plaid: parsed.plaid } };
        }
        if (section === "review" && "review" in parsed) {
          return { ...current, data: { ...current.data, review: parsed.review } };
        }
        return current;
      });
      setLoadedSections(current => {
        const next = { ...current, [section]: true };
        loadedRef.current = next;
        return next;
      });
    } catch (caught) {
      if (!controller.signal.aborted) {
        setSectionErrors(current => ({
          ...current,
          [section]: caught instanceof Error ? caught.message : `Could not load ${section}.`
        }));
      }
    } finally {
      if (sectionRequests.current[section] === controller) {
        delete sectionRequests.current[section];
        setLoadingSections(current => ({ ...current, [section]: false }));
      }
    }
  }, [refresh]);

  const needsInitialStatus = useRef(initial.syncing === null);
  useEffect(() => {
    if (needsInitialStatus.current) {
      needsInitialStatus.current = false;
      void refresh();
    }
  }, [refresh]);
  useEffect(() => {
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") void refresh();
    }, state.syncing || state.linking || pendingSync || pendingPublication ? 8000 : 60000);
    return () => clearInterval(timer);
  }, [refresh, state.syncing, state.linking, pendingSync, pendingPublication]);
  useEffect(() => () => {
    request.current?.abort();
    abortSections();
  }, [abortSections]);

  const published = useCallback((review: Review) => {
    expected.current = [...review.activity.receipts];
    publicationSince.current = Date.now();
    setPendingPublication(true);
    setState(current => {
      if (!current.data) return current;
      const categories = review.transactions.filter(needsReview).length;
      const review_inbox = {
        ...current.data.review_inbox,
        categories,
        total: categories + current.data.review_inbox.matches + current.data.review_inbox.claims + current.data.review_inbox.connections
      };
      return { ...current, data: { ...current.data, review, review_inbox } };
    });
    setLoadedSections(current => {
      const next = { ...current, review: true };
      loadedRef.current = next;
      return next;
    });
    void runRefresh(true);
  }, [runRefresh]);
  function startedSync() {
    baseline.current = state.metadata?.generated_at;
    syncingSince.current = Date.now(); setPendingSync(true);
    void runRefresh(true);
  }
  return {
    state, error, refresh, published, startedSync, pendingSync, pendingPublication,
    loadedSections, loadingSections, sectionErrors, ensureSection
  };
}
