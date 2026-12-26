import bundledDeckJson from "./deck.json";

export type DrillCard = {
  id: string;
  category: string;
  front: string;
  back: string;
};

export type DrillCategoryInfo = {
  name: string;
  count: number;
};

const CATEGORY_DISPLAY_LABELS: Readonly<Record<string, string>> = {
  smell: "Code smells",
  "system-design": "System Design",
  "algorithms": "Algorithms",
  "python-fundamentals": "Python Fundamentals"
};

export function formatCategoryLabel(category: string): string {
  const trimmed = category.trim();
  const mapped = CATEGORY_DISPLAY_LABELS[trimmed];
  if (mapped) {
    return mapped;
  }
  if (trimmed.includes(" ") || /[A-Z]/.test(trimmed)) {
    return trimmed;
  }
  return trimmed
    .split(/[-_]+/)
    .filter(Boolean)
    .map(part => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readRequiredText(
  obj: Record<string, unknown>,
  field: "id" | "category" | "front" | "back",
  index: number
): string {
  const value = obj[field];
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new Error(`Drill card at index ${index} has invalid "${field}": expected non-empty string`);
  }
  // Preserve exact newlines in front/back; trim identifier/category metadata cleanly.
  return field === "id" || field === "category" ? value.trim() : value;
}

export function parseDeck(raw: unknown): DrillCard[] {
  if (!Array.isArray(raw)) {
    throw new Error("Drill deck must be a JSON array of cards");
  }
  const seenIds = new Set<string>();
  const cards: DrillCard[] = [];

  for (let i = 0; i < raw.length; i += 1) {
    const entry = raw[i];
    if (!isPlainObject(entry)) {
      throw new Error(`Drill card at index ${i} must be an object`);
    }
    const id = readRequiredText(entry, "id", i);
    if (seenIds.has(id)) {
      throw new Error(`Duplicate drill card id "${id}" at index ${i}`);
    }
    seenIds.add(id);

    const category = readRequiredText(entry, "category", i);
    const front = readRequiredText(entry, "front", i);
    const back = readRequiredText(entry, "back", i);

    cards.push({ id, category, front, back });
  }

  return cards;
}

let cachedBundledDeck: readonly DrillCard[] | null = null;

export function loadBundledDeck(): readonly DrillCard[] {
  if (!cachedBundledDeck) {
    cachedBundledDeck = Object.freeze(parseDeck(bundledDeckJson));
  }
  return cachedBundledDeck;
}

export function getDeckCategories(cards: readonly DrillCard[]): DrillCategoryInfo[] {
  const counts = new Map<string, number>();
  for (const card of cards) {
    counts.set(card.category, (counts.get(card.category) ?? 0) + 1);
  }
  return [...counts.entries()].map(([name, count]) => ({ name, count }));
}
