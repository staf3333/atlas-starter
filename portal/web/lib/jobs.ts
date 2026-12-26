import "server-only";
import { ManagedIdentityCredential } from "@azure/identity";
import { environmentConfig } from "./auth";
import { readLinkPublication } from "./publication";
import { validJobId, workerExecution, type Kind, type LinkStatus } from "./link";

const ARM = "https://management.azure.com";
const VERSION = "api-version=2024-03-01";
const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]", "::1"]);
const SYNC_REQUEST_TIMEOUT_MS = 15_000;

export type WorkerDispatchResult = "saved" | "failed" | "queued";

export async function readLinkStatus(): Promise<LinkStatus | null> {
  return readLinkPublication();
}

let credential: ManagedIdentityCredential | null = null;

/** Validates the warm internal worker URL (https, or http for loopback in local/test). */
export function validateWorkerUrl(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed || !URL.canParse(trimmed)) throw new Error("Invalid ATLAS_WORKER_URL");
  const parsed = new URL(trimmed);
  if (parsed.username || parsed.password || parsed.search || parsed.hash) {
    throw new Error("Invalid ATLAS_WORKER_URL");
  }
  const isHttps = parsed.protocol === "https:" && Boolean(parsed.hostname);
  const isLoopbackHttp = parsed.protocol === "http:" && LOOPBACK_HOSTS.has(parsed.hostname.toLowerCase());
  if (!isHttps && !isLoopbackHttp) throw new Error("Invalid ATLAS_WORKER_URL");
  return parsed.href.replace(/\/+$/, "");
}

function warmWorker(): { baseUrl: string; headers: Record<string, string> } | null {
  const rawUrl = process.env.ATLAS_WORKER_URL?.trim();
  if (!rawUrl) return null;
  const baseUrl = validateWorkerUrl(rawUrl);
  const token = process.env.ATLAS_WORKER_TOKEN?.trim();
  if (!token) throw new Error("ATLAS_WORKER_TOKEN is not configured");
  return {
    baseUrl,
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }
  };
}

async function warmStatus(worker: { baseUrl: string; headers: Record<string, string> }): Promise<{ running: boolean; links: string[] }> {
  const response = await fetch(`${worker.baseUrl}/status`, {
    headers: { Authorization: worker.headers.Authorization },
    cache: "no-store"
  });
  if (!response.ok) throw new Error(`Worker status failed: ${response.status}`);
  const body = await response.json();
  return {
    running: Boolean(body?.running),
    links: Array.isArray(body?.links) ? body.links.filter((id: unknown): id is string => typeof id === "string") : []
  };
}

/** Uses the web identity's job-operator role only: read the worker job and its executions, start one. */
async function management() {
  const job = process.env.ATLAS_LINK_JOB_ID;
  if (!validJobId(job) || !process.env.AZURE_CLIENT_ID) throw new Error("Worker job is not configured");
  credential ??= new ManagedIdentityCredential({ clientId: process.env.AZURE_CLIENT_ID });
  const token = await credential.getToken(`${ARM}/.default`);
  if (!token) throw new Error("No management token");
  return { job, headers: { Authorization: `Bearer ${token.token}`, "Content-Type": "application/json" } };
}

/** Starts one execution of the worker; `args` overrides the command (link, reconnect, classify), otherwise a normal sync. */
export async function startWorker(
  args?: string[],
  options?: { sync?: boolean; timeoutMs?: number }
): Promise<WorkerDispatchResult> {
  const worker = warmWorker();
  if (worker) {
    const sync = Boolean(options?.sync);
    const payload = sync ? { args: args ?? [], sync: true } : { args: args ?? [] };
    const response = await fetch(`${worker.baseUrl}/run`, {
      method: "POST",
      headers: worker.headers,
      cache: "no-store",
      ...(sync ? { signal: AbortSignal.timeout(options?.timeoutMs ?? SYNC_REQUEST_TIMEOUT_MS) } : {}),
      body: JSON.stringify(payload)
    });
    if (!response.ok) throw new Error(`Worker request failed: ${response.status}`);
    if (sync && response.status === 200) {
      const body = await response.json().catch(() => null);
      if (body?.status === "saved") return "saved";
      if (body?.status === "failed") return "failed";
    }
    return "queued";
  }
  const { job, headers } = await management();
  const current = await fetch(`${ARM}${job}?${VERSION}`, { headers, cache: "no-store" });
  if (!current.ok) throw new Error(`Job read failed: ${current.status}`);
  const template = (await current.json()).properties.template;
  const started = await fetch(`${ARM}${job}/start?${VERSION}`, {
    method: "POST", headers, cache: "no-store", body: JSON.stringify(workerExecution(template, args))
  });
  if (!started.ok) throw new Error(`Job start failed: ${started.status}`);
  return "queued";
}

/** `returnTo` is where Plaid sends the browser when the user finishes. */
export async function startLinkJob(kind: Kind, returnTo: string): Promise<void> {
  await startWorker(["link", kind, returnTo]);
}

/** Repairs an existing connection's bank login in place. */
export async function startReconnectJob(connectionId: string, returnTo: string): Promise<void> {
  await startWorker(["reconnect", connectionId, returnTo]);
}

type Execution = { name?: string; properties?: { status?: string; template?: { containers?: { args?: string[] | null }[] } } };

async function executions(): Promise<{ job: string; headers: Record<string, string>; list: Execution[] }> {
  const { job, headers } = await management();
  const response = await fetch(`${ARM}${job}/executions?${VERSION}`, { headers, cache: "no-store" });
  if (!response.ok) throw new Error(`Execution list failed: ${response.status}`);
  return { job, headers, list: (await response.json()).value ?? [] };
}

const isRunning = (e: Execution) => ["Running", "Processing"].includes(e.properties?.status ?? "");
const isLink = (e: Execution) => ["link", "reconnect"].includes(e.properties?.template?.containers?.[0]?.args?.[0] ?? "");

export async function financeJobs(): Promise<
  { available: true; running: boolean; links: string[] } | { available: false; error: string }
> {
  if (environmentConfig().mode === "local") return { available: true, running: false, links: [] };
  try {
    const worker = warmWorker();
    if (worker) {
      const status = await warmStatus(worker);
      return { available: true, running: status.running, links: status.links };
    }
    const { list } = await executions();
    return { available: true, running: list.some(isRunning),
      links: list.filter(e => isRunning(e) && isLink(e)).map(e => e.name ?? "") };
  } catch (error) {
    console.error("Finance job status unavailable:", error instanceof Error ? error.name : "unknown");
    return { available: false, error: "Worker status is unavailable. Connection progress may be delayed." };
  }
}

/** Names of connection (link or reconnect) executions still running; null when the management plane can't be read. */
export async function runningLinks(): Promise<string[] | null> {
  if (environmentConfig().mode === "local") return [];
  try {
    const worker = warmWorker();
    if (worker) return (await warmStatus(worker)).links;
    return (await executions()).list.filter(e => isRunning(e) && isLink(e)).map(e => e.name ?? "");
  } catch {
    return null;
  }
}

/** Stops every running connection execution. Scheduled syncs are never touched. */
export async function cancelLinks(): Promise<number> {
  const worker = warmWorker();
  if (worker) {
    const stopped = await fetch(`${worker.baseUrl}/cancel-links`, {
      method: "POST",
      headers: { Authorization: worker.headers.Authorization },
      cache: "no-store"
    });
    if (!stopped.ok) throw new Error(`Worker cancel failed: ${stopped.status}`);
    const body = await stopped.json().catch(() => ({}));
    return typeof body?.cancelled === "number" ? body.cancelled : 0;
  }
  const { job, headers, list } = await executions();
  const names = list.filter(e => isRunning(e) && isLink(e)).map(e => e.name ?? "");
  for (const name of names) {
    if (!/^[\w-]+$/.test(name)) throw new Error("Unexpected execution name");
    const stopped = await fetch(`${ARM}${job}/stop/${name}?${VERSION}`, { method: "POST", headers, cache: "no-store" });
    if (!stopped.ok && stopped.status !== 202) throw new Error(`Execution stop failed: ${stopped.status}`);
  }
  return names.length;
}

/** True while any worker execution (scheduled, sync-now, edit or link) is still running. */
export async function workerRunning(): Promise<boolean> {
  const worker = warmWorker();
  if (worker) return (await warmStatus(worker)).running;
  return (await executions()).list.some(isRunning);
}

/** For page rendering: a management-plane hiccup must not break the page, so failures read as idle. */
export async function syncing(): Promise<boolean> {
  if (environmentConfig().mode === "local") return false;
  try {
    return await workerRunning();
  } catch {
    return false;
  }
}
