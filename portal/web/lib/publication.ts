import "server-only";
import { readFile, stat } from "node:fs/promises";
import path from "node:path";
import { ManagedIdentityCredential } from "@azure/identity";
import { BlobServiceClient, RestError, type ContainerClient } from "@azure/storage-blob";
import { environmentConfig, validateConfig } from "./auth";
import { BlobCache, type Version } from "./blob-cache";
import { getDatabase, isPostgresEnabled } from "./db";
import { readState } from "./db-store";
import { financePublicationName, readFinancePublication } from "./finance/postgres";
import { parseLinkStatus, type LinkStatus } from "./link";
import { parseReport, type FinanceReport } from "./report";
import { parseFocusData } from "./focus/decoder";
import { focusStore } from "./focus/postgres";
import type { FocusData } from "./focus/types";
import { parseLifeData } from "./life/decoder";
import { lifeStore } from "./life/postgres";
import type { LifeData } from "./life/types";

type Published = "finance.json" | "link.json" | "review.json" | "focus.json" | "life.json";

const cache = new BlobCache();
let container: ContainerClient | null = null;
let parsed: { version: string; report: FinanceReport } | null = null;
let parsedLink: { version: string; link: LinkStatus | null } | null = null;
let parsedFocus: { version: string; data: FocusData } | null = null;
let parsedLife: { version: string; data: LifeData } | null = null;

export function localPublicationDir(): string {
  return process.env.ATLAS_PUBLICATION_DIR ??
    path.resolve(process.cwd(), ".atlas-local-data");
}

/** One credential and client per process, so tokens are reused until they near expiry. */
function publishedContainer(): ContainerClient {
  if (container) return container;
  const endpoint = new URL(process.env.ATLAS_STORAGE_URL ?? "");
  if (endpoint.protocol !== "https:" || !/^[a-z0-9]+\.blob\.core\.windows\.net$/.test(endpoint.hostname) ||
      endpoint.username || endpoint.password || endpoint.port || endpoint.search || endpoint.hash ||
      !["", "/"].includes(endpoint.pathname) || !process.env.AZURE_CLIENT_ID) {
    throw new Error("Invalid Azure publication configuration");
  }
  const identity = new ManagedIdentityCredential({ clientId: process.env.AZURE_CLIENT_ID });
  container = new BlobServiceClient(endpoint.href, identity).getContainerClient("published");
  return container;
}

export async function readPublication(): Promise<FinanceReport | null> {
  return (await readPublicationVersion())?.report ?? null;
}

/** The parsed report plus an opaque version that changes whenever the publication does. */
export async function readPublicationVersion(): Promise<{ report: FinanceReport; version: string } | null> {
  const published = await readPublishedVersion("finance.json");
  if (!published) return null;
  if (parsed?.version !== published.etag) {
    parsed = { version: published.etag, report: parseReport(JSON.parse(published.text)) };
  }
  return parsed;
}

export async function readPublished(name: Published): Promise<string | null> {
  return (await readPublishedVersion(name))?.text ?? null;
}

/** Cached parsed `link.json`, avoiding repeated JSON parsing when its version has not changed. */
export async function readLinkPublication(): Promise<LinkStatus | null> {
  const published = await readPublishedVersion("link.json");
  if (!published) {
    parsedLink = null;
    return null;
  }
  if (parsedLink?.version !== published.etag) {
    parsedLink = { version: published.etag, link: parseLinkStatus(JSON.parse(published.text)) };
  }
  return parsedLink.link;
}

export async function readFocusPublication(): Promise<FocusData | null> {
  return (await readFocusVersion())?.data ?? null;
}

/** Postgres when `DATABASE_URL` is set, except that an unwritten database still shows the publication. */
export async function readFocusVersion(): Promise<{ data: FocusData; version: string } | null> {
  if (isPostgresEnabled()) {
    const data = await readState(await getDatabase(), focusStore);
    if (data) return { data, version: data.updated_at };
  }
  return readPublishedFocusVersion();
}

export async function readPublishedFocusVersion(): Promise<{ data: FocusData; version: string } | null> {
  const published = await readPublishedVersion("focus.json");
  if (!published) return null;
  if (parsedFocus?.version !== published.etag) {
    parsedFocus = { version: published.etag, data: parseFocusData(JSON.parse(published.text)) };
  }
  return parsedFocus;
}

/** Postgres when `DATABASE_URL` is set, except that an unwritten database still shows the publication. */
export async function readLifeVersion(): Promise<{ data: LifeData; version: string } | null> {
  if (isPostgresEnabled()) {
    const data = await readState(await getDatabase(), lifeStore);
    if (data) return { data, version: data.updated_at };
  }
  return readPublishedLifeVersion();
}

export async function readPublishedLifeVersion(): Promise<{ data: LifeData; version: string } | null> {
  const published = await readPublishedVersion("life.json");
  if (!published) return null;
  if (parsedLife?.version !== published.etag) {
    parsedLife = { version: published.etag, data: parseLifeData(JSON.parse(published.text)) };
  }
  return parsedLife;
}

/** Reads one published document from Postgres when seeded, falling back to Blob/local before migration. */
async function readPublishedVersion(name: Published): Promise<Version | null> {
  const config = environmentConfig();
  validateConfig(config);
  const pgName = financePublicationName(name);
  if (pgName && isPostgresEnabled()) {
    const fromPostgres = await readFinancePublication(await getDatabase(), cache, pgName);
    if (fromPostgres) return fromPostgres;
  }
  if (config.mode === "local") {
    const directory = localPublicationDir();
    const file = path.join(directory, name);
    return cache.read(name, {
      etag: async () => {
        try {
          const info = await stat(file);
          return `${info.mtimeMs}-${info.size}`;
        } catch (error) {
          if (error instanceof Error && "code" in error && error.code === "ENOENT") return null;
          throw error;
        }
      },
      download: async () => {
        const info = await stat(file);
        return { etag: `${info.mtimeMs}-${info.size}`, text: await readFile(file, "utf8") };
      }
    });
  }
  const blob = publishedContainer().getBlobClient(name);
  return cache.read(name, {
    etag: async () => {
      try {
        return (await blob.getProperties()).etag ?? null;
      } catch (error) {
        if (error instanceof RestError && error.statusCode === 404) return null;
        throw error;
      }
    },
    download: async () => {
      const response = await blob.download();
      if (!response.etag) throw new Error("Publication download has no ETag");
      return { etag: response.etag, text: await streamText(response.readableStreamBody) };
    }
  });
}

async function streamText(stream: NodeJS.ReadableStream | undefined): Promise<string> {
  if (!stream) throw new Error("Empty publication download");
  const chunks: Buffer[] = [];
  for await (const chunk of stream) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  return Buffer.concat(chunks).toString("utf8");
}
