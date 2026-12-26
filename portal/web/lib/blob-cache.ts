export type Version = { etag: string; text: string };

export interface BlobSource {
  /** Current ETag, or null if the blob does not exist. */
  etag(): Promise<string | null>;
  download(): Promise<Version>;
}

/**
 * Keeps the last downloaded copy of each blob and re-downloads only when its ETag changes,
 * so a page view costs one small metadata request instead of a 1.6 MB transfer.
 */
export class BlobCache {
  private readonly entries = new Map<string, Version>();

  async read(name: string, source: BlobSource): Promise<Version | null> {
    const etag = await source.etag();
    if (etag === null) {
      this.entries.delete(name);
      return null;
    }
    const cached = this.entries.get(name);
    if (cached?.etag === etag) return cached;
    const fresh = await source.download();
    this.entries.set(name, fresh);
    return fresh;
  }
}
