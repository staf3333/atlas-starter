"use client";

import React, { useState } from "react";
import { HIDE_COOKIE, HIDE_STORAGE_KEY } from "../lib/hide-values";
import { usePrivacy } from "./finance/shared/privacy";

/** Global Public Privacy Lock (shortcut: P). Masks all dollar values across Finance and Focus Study EV. */
export function HideValuesToggle({ initial = false, iconOnly = false, compact = false }: {
  initial?: boolean; iconOnly?: boolean; compact?: boolean;
}) {
  const [localHidden, setLocalHidden] = useState(initial);
  const privacy = usePrivacy();
  const hidden = privacy?.hidden ?? localHidden;
  const toggle = () => {
    const next = !hidden;
    if (privacy) privacy.setHidden(next);
    else {
      const secure = location.protocol === "https:" ? "; Secure" : "";
      document.cookie = `${HIDE_COOKIE}=${next ? 1 : 0}; Path=/; Max-Age=31536000; SameSite=Lax${secure}`;
      document.documentElement.classList.toggle("hide-values", next);
      document.documentElement.dataset.privacy = next ? "on" : "off";
      try { window.localStorage.setItem(HIDE_STORAGE_KEY, next ? "1" : "0"); } catch { /* ignore */ }
      setLocalHidden(next);
    }
  };
  const title = hidden
    ? "Privacy Lock active — click or press P to show dollar values"
    : "Privacy Lock — hide all dollar values across Atlas (Shortcut: P)";

  return <button
    type="button"
    role="switch"
    aria-label="Hide values"
    className={`privacy${hidden ? " on" : ""}${iconOnly ? " nf-icon-action" : ""}${compact ? " privacy-compact" : ""}`}
    aria-checked={hidden}
    onClick={toggle}
    title={title}
  >
    {iconOnly ? <>
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path d="M12 3l8 4v5c0 5-3.5 8.5-8 9-4.5-.5-8-4-8-9V7l8-4z" />
        {hidden && <path d="M9 12l2 2 4-4" />}
      </svg>
      <kbd className="privacy-key" aria-hidden="true">P</kbd>
    </> : <>
      <svg className="privacy-shield" viewBox="0 0 24 24" aria-hidden="true">
        <path d="M12 3l8 4v5c0 5-3.5 8.5-8 9-4.5-.5-8-4-8-9V7l8-4z" />
        {hidden && <path d="M9 12l2 2 4-4" />}
      </svg>
      <span className="privacy-label">{hidden ? "Locked" : "Hide values"}</span>
      <kbd className="privacy-key" aria-hidden="true">P</kbd>
    </>}
  </button>;
}
