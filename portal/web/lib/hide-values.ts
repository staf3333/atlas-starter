export const HIDE_COOKIE = "atlas_hide_values";
export const HIDE_STORAGE_KEY = "atlas_privacy_lock";
export const MASKED_AMOUNT = "$•••";

export function parsePrivacyFlag(value: string | null | undefined): boolean | null {
  if (value === "1" || value === "true" || value === "on") return true;
  if (value === "0" || value === "false" || value === "off") return false;
  return null;
}

export type PrivacyKeyEventLike = {
  key: string;
  metaKey?: boolean;
  ctrlKey?: boolean;
  altKey?: boolean;
  repeat?: boolean;
  target?: EventTarget | null;
};

/** Returns true when a keydown event is an unmodified `P` shortcut outside editable controls. */
export function shouldTogglePrivacyKey(event: PrivacyKeyEventLike): boolean {
  if (event.metaKey || event.ctrlKey || event.altKey || event.repeat) return false;
  if (event.key !== "p" && event.key !== "P") return false;
  const target = event.target;
  if (target && typeof target === "object") {
    const el = target as { tagName?: string; isContentEditable?: boolean; closest?: (sel: string) => unknown };
    if (el.isContentEditable) return false;
    const tag = el.tagName?.toUpperCase();
    if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return false;
    if (typeof el.closest === "function" && el.closest("input, textarea, select, [contenteditable]")) return false;
  }
  return true;
}
