"use client";

import React, { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import { HIDE_COOKIE, HIDE_STORAGE_KEY, MASKED_AMOUNT, parsePrivacyFlag, shouldTogglePrivacyKey } from "../../../lib/hide-values";
import { money, maskFinancialText } from "../../../lib/finance/format";

type PrivacyContextValue = {
  hidden: boolean;
  setHidden: (value: boolean) => void;
  toggleHidden: () => void;
};

const Privacy = createContext<PrivacyContextValue | null>(null);

function writePrivacyCookie(value: boolean) {
  const secure = typeof location !== "undefined" && location.protocol === "https:" ? "; Secure" : "";
  document.cookie = `${HIDE_COOKIE}=${value ? 1 : 0}; Path=/; Max-Age=31536000; SameSite=Lax${secure}`;
}

function applyPrivacyDocumentState(value: boolean) {
  document.documentElement.classList.toggle("hide-values", value);
  document.documentElement.dataset.privacy = value ? "on" : "off";
}

function PrivacyProviderRoot({ initial, children }: { initial: boolean; children: ReactNode }) {
  const [hidden, update] = useState(initial);

  const setHidden = useCallback((value: boolean) => {
    applyPrivacyDocumentState(value);
    writePrivacyCookie(value);
    try {
      window.localStorage.setItem(HIDE_STORAGE_KEY, value ? "1" : "0");
    } catch {
      // Ignore private-mode storage errors.
    }
    update(value);
  }, []);

  const toggleHidden = useCallback(() => {
    update(current => {
      const next = !current;
      applyPrivacyDocumentState(next);
      writePrivacyCookie(next);
      try {
        window.localStorage.setItem(HIDE_STORAGE_KEY, next ? "1" : "0");
      } catch {
        // Ignore private-mode storage errors.
      }
      return next;
    });
  }, []);

  // Reconcile persisted localStorage value on mount & stay synced across tabs.
  useEffect(() => {
    try {
      const stored = parsePrivacyFlag(window.localStorage.getItem(HIDE_STORAGE_KEY));
      if (stored !== null && stored !== initial) {
        applyPrivacyDocumentState(stored);
        writePrivacyCookie(stored);
        update(stored);
      } else {
        applyPrivacyDocumentState(initial);
        window.localStorage.setItem(HIDE_STORAGE_KEY, initial ? "1" : "0");
      }
    } catch {
      applyPrivacyDocumentState(initial);
    }

    const onStorage = (event: StorageEvent) => {
      if (event.key !== HIDE_STORAGE_KEY) return;
      const parsed = parsePrivacyFlag(event.newValue);
      if (parsed === null) return;
      applyPrivacyDocumentState(parsed);
      writePrivacyCookie(parsed);
      update(parsed);
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, [initial]);

  // Global keyboard shortcut: press P outside text inputs/selects to toggle Privacy Lock.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (!shouldTogglePrivacyKey(event)) return;
      event.preventDefault();
      toggleHidden();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [toggleHidden]);

  return <Privacy.Provider value={{ hidden, setHidden, toggleHidden }}>{children}</Privacy.Provider>;
}

export function PrivacyProvider({ initial, children }: { initial: boolean; children: ReactNode }) {
  const existing = useContext(Privacy);
  if (existing) return <>{children}</>;
  return <PrivacyProviderRoot initial={initial}>{children}</PrivacyProviderRoot>;
}

export function usePrivacy() {
  return useContext(Privacy);
}

/** Formats currency and masks all dollar values when Global Privacy Lock is active. */
export function Money({ value, sensitive = true, compact = false }: {
  value: number | null; sensitive?: boolean; compact?: boolean;
}) {
  const privacy = usePrivacy();
  void sensitive;
  return <span>{privacy?.hidden && value !== null ? MASKED_AMOUNT : money(value, compact)}</span>;
}

export function PrivateText({ children }: { children: string }) {
  const privacy = usePrivacy();
  return <span>{privacy?.hidden ? maskFinancialText(children) : children}</span>;
}
