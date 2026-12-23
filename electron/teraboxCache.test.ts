import { describe, expect, it } from 'vitest';
import {
  computeChunkRange,
  parseHttpRange,
  parseTotalSizeFromContentRange,
  TB_CHUNK_SIZE,
  TeraBoxCdnUrlCache,
  TeraBoxChunkCache,
} from './teraboxCache';

describe('TeraBox chunk cache & range math', () => {
  it('parses open-ended, bounded, and suffix HTTP ranges', () => {
    expect(parseHttpRange('bytes=0-1023', 5000)).toEqual({ start: 0, end: 1023 });
    expect(parseHttpRange('bytes=1000-', 5000)).toEqual({ start: 1000, end: 4999 });
    expect(parseHttpRange('bytes=-500', 5000)).toEqual({ start: 4500, end: 4999 });
    expect(parseHttpRange(undefined, 5000)).toEqual({ start: 0, end: 4999 });
  });

  it('computes aligned chunk ranges and clamps final chunk', () => {
    const total = TB_CHUNK_SIZE * 2 + 1234;
    expect(computeChunkRange(0, total)).toEqual({ start: 0, end: TB_CHUNK_SIZE - 1 });
    expect(computeChunkRange(1, total)).toEqual({ start: TB_CHUNK_SIZE, end: TB_CHUNK_SIZE * 2 - 1 });
    expect(computeChunkRange(2, total)).toEqual({ start: TB_CHUNK_SIZE * 2, end: total - 1 });
    expect(computeChunkRange(3, total)).toBeNull();
  });

  it('extracts total size from Content-Range header', () => {
    expect(parseTotalSizeFromContentRange('bytes 0-1/12345678')).toBe(12345678);
    expect(parseTotalSizeFromContentRange('bytes 0-1/*')).toBe(0);
    expect(parseTotalSizeFromContentRange(null)).toBe(0);
  });

  it('evicts least-recently-used chunks when cache exceeds maxBytes', () => {
    const cache = new TeraBoxChunkCache(10);
    cache.set('tb://a', 0, Buffer.alloc(4, 1));
    cache.set('tb://a', 1, Buffer.alloc(4, 2));
    // Touch chunk 0 so chunk 1 becomes oldest
    expect(cache.get('tb://a', 0)).not.toBeNull();
    cache.set('tb://a', 2, Buffer.alloc(4, 3));

    expect(cache.byteSize).toBe(8);
    expect(cache.get('tb://a', 1)).toBeNull(); // evicted
    expect(cache.get('tb://a', 0)).not.toBeNull();
    expect(cache.get('tb://a', 2)).not.toBeNull();
  });

  it('caches and invalidates final CDN URLs', () => {
    const urls = new TeraBoxCdnUrlCache(5000);
    urls.set('tb://1', 'https://cdn.example/video.mp4', 'video/mp4', 999);
    expect(urls.get('tb://1')?.url).toBe('https://cdn.example/video.mp4');
    urls.delete('tb://1');
    expect(urls.get('tb://1')).toBeNull();
  });
});
