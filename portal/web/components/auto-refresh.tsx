"use client";
import { useEffect } from "react";

/**
 * Reloads this page every `seconds` while mounted. A <meta http-equiv="refresh"> would be hoisted into
 * <head>, outlive client-side navigation, and pull the user back to this page from elsewhere.
 */
export function AutoRefresh({ seconds, path, to, pauseWhileEditing = false }: {
  seconds: number; path: string; to?: string; pauseWhileEditing?: boolean;
}) {
  useEffect(() => {
    let edited = false;
    const editing = () => { edited = true; };
    if (pauseWhileEditing) {
      document.addEventListener("input", editing);
      document.addEventListener("click", editing);
    }
    const id = window.setInterval(() => {
      if (window.location.pathname !== path) return;
      if (pauseWhileEditing && (edited || document.querySelector(".txm-sheet,dialog[open]"))) return;
      if (to) window.location.replace(to); else window.location.reload();
    }, seconds * 1000);
    return () => {
      window.clearInterval(id);
      document.removeEventListener("input", editing);
      document.removeEventListener("click", editing);
    };
  }, [seconds, path, to, pauseWhileEditing]);
  return null;
}
