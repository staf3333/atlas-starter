export type DrillShortcutAction = "reveal" | "missed" | "got_it";

export type DrillShortcutTarget = {
  tagName?: string;
  isContentEditable?: boolean;
  classList?: { contains: (token: string) => boolean };
  getAttribute?: (name: string) => string | null;
  closest?: (selector: string) => DrillShortcutTarget | null;
};

export type DrillShortcutEvent = {
  key?: string;
  code?: string;
  metaKey?: boolean;
  ctrlKey?: boolean;
  altKey?: boolean;
  repeat?: boolean;
  target?: unknown;
};

const FORM_INPUT_TAGS = new Set(["INPUT", "TEXTAREA", "SELECT", "A", "SUMMARY"]);
const FORM_INPUT_SELECTOR = "input, textarea, select, a, summary, [contenteditable]";

function isFormTarget(target: unknown): boolean {
  if (!target || typeof target !== "object") return false;
  const el = target as DrillShortcutTarget;
  if (el.isContentEditable) return true;
  if (typeof el.closest === "function" && el.closest(FORM_INPUT_SELECTOR)) return true;
  const tag = typeof el.tagName === "string" ? el.tagName.toUpperCase() : "";
  if (FORM_INPUT_TAGS.has(tag)) return true;
  if (typeof el.getAttribute === "function") {
    const editable = el.getAttribute("contenteditable");
    if (editable !== null && editable !== "false") return true;
  }
  return false;
}

function isNonCardButton(target: unknown): boolean {
  if (!target || typeof target !== "object") return false;
  const el = target as DrillShortcutTarget;
  const button =
    typeof el.closest === "function"
      ? el.closest("button")
      : typeof el.tagName === "string" && el.tagName.toUpperCase() === "BUTTON"
        ? el
        : null;
  if (!button) return false;
  return !button.classList?.contains("dr-card");
}

export function resolveDrillShortcut(
  event: DrillShortcutEvent,
  state: { revealed: boolean; completed: boolean; hasActiveCard: boolean }
): DrillShortcutAction | null {
  if (event.metaKey || event.ctrlKey || event.altKey || event.repeat) return null;
  if (state.completed || !state.hasActiveCard) return null;
  if (isFormTarget(event.target)) return null;

  if (!state.revealed) {
    if (event.key === " " || event.code === "Space" || event.key === "Enter") {
      if (isNonCardButton(event.target)) return null;
      return "reveal";
    }
    return null;
  }

  if (event.key === "1" || event.key === "ArrowLeft") return "missed";
  if (event.key === "2" || event.key === "ArrowRight") return "got_it";
  return null;
}
