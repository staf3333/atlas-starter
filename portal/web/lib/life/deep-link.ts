import { activeBranches } from "./analytics";
import type { LifeBranch, LifeData } from "./types";

export const LIFE_BRANCH_QUERY_PARAM = "branch";

/** Build the deep-link URL to a specific branch card inside /life#branches. */
export function branchHref(branchId: string): string {
  const cleaned = branchId.trim();
  if (!cleaned) return "/life#branches";
  return `/life?${LIFE_BRANCH_QUERY_PARAM}=${encodeURIComponent(cleaned)}#branches`;
}

/** Stable DOM element id for a branch card in BranchesView. */
export function branchElementId(branchId: string): string {
  return `life-branch-${branchId}`;
}

/** Extract the optional `branch` search param from a URL query string or Next.js searchParams record. */
export function readBranchParam(
  source: string | Record<string, string | string[] | undefined> | null | undefined
): string | null {
  if (!source) return null;
  let raw: string | null = null;
  if (typeof source === "string") {
    const query = source.startsWith("?") ? source.slice(1) : source;
    raw = new URLSearchParams(query).get(LIFE_BRANCH_QUERY_PARAM);
  } else {
    const value = source[LIFE_BRANCH_QUERY_PARAM];
    if (Array.isArray(value)) {
      raw = value.find((entry): entry is string => typeof entry === "string" && entry.trim().length > 0) ?? null;
    } else if (typeof value === "string") {
      raw = value;
    }
  }
  const cleaned = raw?.trim() ?? "";
  return cleaned.length > 0 ? cleaned : null;
}

/** Resolve a requested branch ID against currently active (non-archived) branches. */
export function resolveDeepLinkedBranch(
  data: LifeData,
  requestedBranchId: string | null | undefined
): LifeBranch | null {
  const cleaned = requestedBranchId?.trim() ?? "";
  if (!cleaned) return null;
  return activeBranches(data).find(branch => branch.id === cleaned) ?? null;
}

/** Remove a branch ID from the collapsed list when present; returns the original array if already expanded. */
export function expandBranchInCollapsed(collapsed: readonly string[], branchId: string): string[] {
  if (!collapsed.includes(branchId)) return collapsed as string[];
  return collapsed.filter(id => id !== branchId);
}

/** Strip the `branch` query parameter while preserving any other params and applying an optional hash. */
export function stripBranchParamFromUrl(
  location: { pathname: string; search: string; hash: string },
  nextHash?: string
): string {
  const params = new URLSearchParams(location.search.startsWith("?") ? location.search.slice(1) : location.search);
  params.delete(LIFE_BRANCH_QUERY_PARAM);
  const query = params.toString();
  const hash = nextHash !== undefined ? nextHash : location.hash;
  return `${location.pathname}${query ? `?${query}` : ""}${hash}`;
}
