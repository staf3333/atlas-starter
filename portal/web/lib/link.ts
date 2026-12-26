export const KINDS = {
  transactions: "Bank or credit card",
  investments: "Investment or retirement",
  liabilities: "Student loan"
} as const;
export type Kind = keyof typeof KINDS;

export type LinkStatus = {
  status: "starting" | "ready" | "saving" | "syncing" | "done" | "failed";
  kind: Kind | "reconnect";
  started_at: string;
  updated_at: string;
  url?: string | null;
  institution?: string;
  error?: string;
};

const ACTIVE = new Set(["starting", "ready", "saving", "syncing"]);
const STALE_MS = 35 * 60 * 1000;

export function isKind(value: unknown): value is Kind {
  return typeof value === "string" && Object.hasOwn(KINDS, value);
}

/** The opaque hashed key the publication exposes for a connection; never Plaid's own item ID. */
export function isConnectionId(value: unknown): value is string {
  return typeof value === "string" && /^[0-9a-f]{24}$/.test(value);
}

export function linkActive(status: LinkStatus): boolean {
  return ACTIVE.has(status.status);
}

export function parseLinkStatus(value: unknown): LinkStatus | null {
  if (typeof value !== "object" || value === null) return null;
  const v = value as Record<string, unknown>;
  if (!["starting", "ready", "saving", "syncing", "done", "failed"].includes(v.status as string) ||
      !(isKind(v.kind) || v.kind === "reconnect") || typeof v.started_at !== "string" || typeof v.updated_at !== "string") return null;
  // Only Plaid's own Hosted Link host is ever rendered as a link.
  let url: string | null = null;
  if (typeof v.url === "string") {
    const parsed = URL.canParse(v.url) ? new URL(v.url) : null;
    if (parsed?.protocol === "https:" && parsed.hostname === "secure.plaid.com") url = parsed.href;
  }
  return {
    status: v.status as LinkStatus["status"], kind: v.kind, started_at: v.started_at, updated_at: v.updated_at, url,
    ...(typeof v.institution === "string" ? { institution: v.institution.slice(0, 100) } : {}),
    ...(typeof v.error === "string" ? { error: v.error.slice(0, 200) } : {})
  };
}

/** An in-flight link blocks a second one; a silent job (e.g. killed) stops blocking after 35 minutes. */
export function linkInProgress(status: LinkStatus | null, now = Date.now()): boolean {
  if (!status || !linkActive(status)) return false;
  const updated = Date.parse(status.updated_at);
  return Number.isFinite(updated) && now - updated < STALE_MS;
}

const jobId = /^\/subscriptions\/[0-9a-f-]{36}\/resourceGroups\/[\w.-]+\/providers\/Microsoft\.App\/jobs\/[\w-]+$/i;

export function validJobId(value: string | undefined): value is string {
  return typeof value === "string" && jobId.test(value);
}

type Container = { name: string; image: string; command?: string[]; args?: string[]; env?: unknown[]; resources?: unknown };

/** One-off execution of the existing worker image; never changes the scheduled job. */
export function workerExecution(template: { containers: Container[] }, args?: string[]) {
  const [container] = template.containers;
  if (!container || template.containers.length !== 1) throw new Error("Unexpected worker template");
  return {
    containers: [{
      name: container.name, image: container.image, env: container.env, resources: container.resources,
      ...(args ? { command: ["python", "-m", "portal.worker"], args } : {})
    }]
  };
}

export function linkExecution(template: { containers: Container[] }, kind: Kind) {
  return workerExecution(template, ["link", kind]);
}
