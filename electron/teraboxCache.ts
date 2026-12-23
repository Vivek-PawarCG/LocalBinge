export const TB_CHUNK_SIZE = 2 * 1024 * 1024; // 2 MB aligned chunks
export const TB_CACHE_MAX_BYTES = 128 * 1024 * 1024; // 128 MB LRU cap
export const TB_URL_CACHE_TTL_MS = 15 * 60 * 1000; // 15 minutes

export interface ByteRange {
  start: number;
  end: number;
}

export function parseHttpRange(rangeHeader: string | undefined, totalSize: number): ByteRange {
  if (!rangeHeader || totalSize <= 0) {
    return { start: 0, end: Math.max(0, totalSize - 1) };
  }
  const m = rangeHeader.trim().match(/^bytes=(\d*)-(\d*)$/i);
  if (!m) {
    return { start: 0, end: Math.max(0, totalSize - 1) };
  }
  const [, rawStart, rawEnd] = m;
  if (rawStart === '' && rawEnd !== '') {
    const suffix = parseInt(rawEnd, 10);
    const start = Math.max(0, totalSize - suffix);
    return { start, end: totalSize - 1 };
  }
  const start = rawStart === '' ? 0 : Math.min(parseInt(rawStart, 10), totalSize - 1);
  const end =
    rawEnd === ''
      ? totalSize - 1
      : Math.min(Math.max(start, parseInt(rawEnd, 10)), totalSize - 1);
  return { start, end };
}

export function computeChunkRange(
  chunkIndex: number,
  totalSize: number,
  chunkSize = TB_CHUNK_SIZE
): ByteRange | null {
  if (chunkIndex < 0 || totalSize <= 0 || chunkSize <= 0) return null;
  const start = chunkIndex * chunkSize;
  if (start >= totalSize) return null;
  const end = Math.min(start + chunkSize - 1, totalSize - 1);
  return { start, end };
}

export function parseTotalSizeFromContentRange(header: string | null): number {
  if (!header) return 0;
  const m = header.match(/\/(\d+)$/);
  return m ? parseInt(m[1], 10) || 0 : 0;
}

export class TeraBoxChunkCache {
  private map = new Map<string, Buffer>();
  private currentBytes = 0;

  constructor(private readonly maxBytes = TB_CACHE_MAX_BYTES) {}

  private key(tbUri: string, chunkIndex: number): string {
    return `${tbUri}::${chunkIndex}`;
  }

  get(tbUri: string, chunkIndex: number): Buffer | null {
    const k = this.key(tbUri, chunkIndex);
    const buf = this.map.get(k);
    if (!buf) return null;
    // Refresh LRU order
    this.map.delete(k);
    this.map.set(k, buf);
    return buf;
  }

  set(tbUri: string, chunkIndex: number, buf: Buffer): void {
    const k = this.key(tbUri, chunkIndex);
    const existing = this.map.get(k);
    if (existing) {
      this.currentBytes -= existing.length;
      this.map.delete(k);
    }
    if (buf.length > this.maxBytes) return;
    this.map.set(k, buf);
    this.currentBytes += buf.length;

    while (this.currentBytes > this.maxBytes && this.map.size > 0) {
      const oldestKey = this.map.keys().next().value;
      if (!oldestKey) break;
      const oldest = this.map.get(oldestKey);
      if (oldest) this.currentBytes -= oldest.length;
      this.map.delete(oldestKey);
    }
  }

  clearUri(tbUri: string): void {
    const prefix = `${tbUri}::`;
    for (const [k, buf] of this.map.entries()) {
      if (k.startsWith(prefix)) {
        this.currentBytes -= buf.length;
        this.map.delete(k);
      }
    }
  }

  get byteSize(): number {
    return this.currentBytes;
  }

  get entryCount(): number {
    return this.map.size;
  }
}

export interface CachedCdnTarget {
  url: string;
  contentType: string;
  totalSize: number;
  expiresAt: number;
}

export class TeraBoxCdnUrlCache {
  private map = new Map<string, CachedCdnTarget>();

  constructor(private readonly ttlMs = TB_URL_CACHE_TTL_MS) {}

  get(tbUri: string): CachedCdnTarget | null {
    const entry = this.map.get(tbUri);
    if (!entry) return null;
    if (Date.now() > entry.expiresAt) {
      this.map.delete(tbUri);
      return null;
    }
    return entry;
  }

  set(tbUri: string, url: string, contentType: string, totalSize: number): void {
    this.map.set(tbUri, {
      url,
      contentType,
      totalSize,
      expiresAt: Date.now() + this.ttlMs,
    });
  }

  delete(tbUri: string): void {
    this.map.delete(tbUri);
  }
}
