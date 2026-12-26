"use client";

import React, { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import { THEME_CANVAS, THEME_COOKIE, THEME_STORAGE_KEY, nextToggleTheme, parseTheme, resolvedTheme, type Theme } from "../lib/theme";
import { Dropdown } from "./finance/shared/dropdown";

type ThemeContextValue = {
  theme: Theme;
  resolved: "dark" | "light";
  setTheme: (theme: Theme) => void;
  toggleTheme: () => void;
};

const ThemeContext = createContext<ThemeContextValue | null>(null);

function writeThemeCookie(value: Theme) {
  const secure = typeof location !== "undefined" && location.protocol === "https:" ? "; Secure" : "";
  document.cookie = `${THEME_COOKIE}=${value}; Path=/; Max-Age=31536000; SameSite=Lax${secure}`;
}

export function ThemeProvider({ initial, children }: { initial: Theme; children: ReactNode }) {
  const [theme, update] = useState<Theme>(initial);
  // Keep SSR & first client render deterministic (dark default for "system") to avoid hydration mismatch.
  const [prefersDark, setPrefersDark] = useState(true);

  const applyTheme = useCallback((next: Theme, persistStorage = true) => {
    const value = parseTheme(next);
    document.documentElement.dataset.theme = value;
    writeThemeCookie(value);
    if (persistStorage) {
      try {
        window.localStorage.setItem(THEME_STORAGE_KEY, value);
      } catch {
        // Ignore storage errors in private browsing.
      }
    }
    update(value);
  }, []);

  useEffect(() => {
    const media = matchMedia("(prefers-color-scheme: dark)");
    const syncChrome = (activeTheme: Theme, darkMedia: boolean) => {
      const effective = resolvedTheme(activeTheme, darkMedia);
      document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]').forEach(meta => {
        meta.removeAttribute("media");
        meta.content = THEME_CANVAS[effective];
      });
    };
    setPrefersDark(media.matches);
    syncChrome(theme, media.matches);
    const onMediaChange = () => {
      setPrefersDark(media.matches);
      syncChrome(theme, media.matches);
    };
    media.addEventListener("change", onMediaChange);
    return () => media.removeEventListener("change", onMediaChange);
  }, [theme]);

  useEffect(() => {
    const onStorage = (event: StorageEvent) => {
      if (event.key !== THEME_STORAGE_KEY || event.newValue === null) return;
      const value = parseTheme(event.newValue);
      document.documentElement.dataset.theme = value;
      writeThemeCookie(value);
      update(value);
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);

  const resolved = resolvedTheme(theme, prefersDark);
  const toggleTheme = useCallback(() => {
    applyTheme(nextToggleTheme(theme, prefersDark));
  }, [applyTheme, theme, prefersDark]);

  return <ThemeContext.Provider value={{ theme, resolved, setTheme: applyTheme, toggleTheme }}>
    {children}
  </ThemeContext.Provider>;
}

export function useTheme() {
  return useContext(ThemeContext);
}

export function ThemeToggle({ iconOnly = false, className = "" }: { iconOnly?: boolean; className?: string }) {
  const context = useContext(ThemeContext);
  const resolved = context?.resolved ?? "dark";
  const isDark = resolved === "dark";
  const label = isDark ? "Daylight" : "Dark";
  const actionLabel = isDark ? "Switch to Swiss Daylight theme" : "Switch to Dark Swiss Instrument theme";

  return <button
    type="button"
    className={`atlas-util-btn atlas-theme-toggle${iconOnly ? " atlas-util-icon" : ""}${className ? ` ${className}` : ""}`}
    aria-label={actionLabel}
    title={actionLabel}
    onClick={() => context?.toggleTheme()}
  >
    {isDark ? (
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <circle cx="12" cy="12" r="4" />
        <path d="M12 2v3M12 19v3M4.93 4.93l2.12 2.12M16.95 16.95l2.12 2.12M2 12h3M19 12h3M4.93 19.07l2.12-2.12M16.95 7.05l2.12-2.12" />
      </svg>
    ) : (
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z" />
      </svg>
    )}
    {!iconOnly && <span className="atlas-util-label">{label}</span>}
  </button>;
}

export function ThemeSelector() {
  const context = useContext(ThemeContext);
  if (!context) throw new Error("Theme settings require the theme provider");
  return <Dropdown label="Theme" value={context.theme} onChange={value => context.setTheme(parseTheme(value))}
    className="finance-dropdown-compact"
    options={[{ value: "dark", label: "Dark Swiss" }, { value: "light", label: "Swiss Daylight" }, { value: "system", label: "System" }]} />;
}
