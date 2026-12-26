import type { LearningItem } from "./types";

export const MEAL_PICK_NOW_WEIGHT = 0.7;

export type PickMealOptions = {
  random?: () => number;
  excludeId?: string | null;
};

function clampUnit(value: number): number {
  if (!Number.isFinite(value) || value <= 0) return 0;
  if (value >= 1) return 1 - Number.EPSILON;
  return value;
}

/**
 * Weighted "Meal Pick" selector for quick between-block or mealtime picks:
 * - Considers only `status === "queued"` items
 * - Avoids repeating `excludeId` whenever > 1 queued item exists
 * - Weights ~70% toward `now` and ~30% toward `next` + `variation`
 * - Gracefully falls back when one bucket is empty
 */
export function pickMealItem(
  items: readonly LearningItem[],
  options: PickMealOptions = {}
): LearningItem | null {
  const queued = items.filter(item => item.status === "queued");
  if (queued.length === 0) return null;
  if (queued.length === 1) return queued[0]!;

  const excluded = options.excludeId ? queued.filter(item => item.id !== options.excludeId) : queued;
  const candidates = excluded.length > 0 ? excluded : queued;

  const nowBucket = candidates.filter(item => item.priority === "now");
  const otherBucket = candidates.filter(item => item.priority === "next" || item.priority === "variation");

  const rand = options.random ?? Math.random;
  let chosenBucket: LearningItem[];
  if (nowBucket.length > 0 && otherBucket.length > 0) {
    chosenBucket = clampUnit(rand()) < MEAL_PICK_NOW_WEIGHT ? nowBucket : otherBucket;
  } else if (nowBucket.length > 0) {
    chosenBucket = nowBucket;
  } else {
    chosenBucket = otherBucket;
  }

  if (chosenBucket.length === 0) return null;
  const index = Math.floor(clampUnit(rand()) * chosenBucket.length);
  return chosenBucket[index] ?? chosenBucket[0]!;
}
