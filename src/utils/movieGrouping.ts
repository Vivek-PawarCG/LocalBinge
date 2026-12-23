import { MediaItem } from '../types';

function getQualityLabel(item: MediaItem): string {
  const h = item.height ?? 0;
  if (h >= 2000) return '4K';
  if (h >= 1000) return '1080p';
  if (h >= 700) return '720p';
  if (h >= 400) return '480p';
  if (/2160p|4k/i.test(item.title)) return '4K';
  if (/1080p/i.test(item.title)) return '1080p';
  if (/720p/i.test(item.title)) return '720p';
  if (/480p/i.test(item.title)) return '480p';
  return 'HD';
}

function qualityRank(item: MediaItem): number {
  const label = getQualityLabel(item);
  if (label === '1080p') return 0; // 1080p preferred primary
  if (label === '720p') return 1;
  if (label === '4K') return 2;
  if (label === '480p') return 3;
  return 4;
}

export function formatQualitySummary(versions: MediaItem[]): string {
  const labels = Array.from(new Set(versions.map(getQualityLabel)));
  return labels.join(' / ');
}

export function normalizeMovieGroupTitle(rawTitle: string): string {
  return rawTitle
    .replace(/^\s*\[[^\]]*\]\s*/g, ' ')
    .replace(/^\s*(?:join\s+)?@[^-–—:|]{1,45}[-–—:|]+\s*/gi, ' ')
    .replace(/^\s*@?(?:Movie[_\s]?Time[_\s]?GURU|MC[_\s]?4U|HDHub4u|FilmyZilla|Vegamovies|MoviesMod|KatMovieHD)[_\s-]+/gi, ' ')
    .replace(/(?:^|\s)@[A-Za-z0-9_.]{1,32}(?=\s|$)/g, ' ')
    .replace(/#[A-Za-z0-9_]+/g, ' ')
    .replace(/\.[^.]{2,4}$/i, ' ')
    .replace(/[._]+/g, ' ')
    .replace(/\((?:19|20)\d{2}\)/g, ' ')
    .replace(/(?<=\S\s+)(?:19|20)\d{2}\b.*$/g, ' ')
    .replace(
      /\b(?:2160p|1080p|720p|576p|480p|360p|4k|8k|uhd|hdr|hdr10|hevc|x264|x265|h264|h265|hdcam|camrip|cam|predvd|hdtc|hdts|web-?dl|webrip|bluray|blu-?ray|bdrip|brrip|hdrip|dvdrip|remux|aac|ac3|eac3|ddp5|dual\s*audio|multi|hindi|english|eng|tamil|telugu|malayalam|kannada|south\s*movies|esubs?|msubs?|org)\b/gi,
      ' '
    )
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

function isRemoteArtUrl(url?: string | null): url is string {
  return Boolean(url && /^https?:\/\//i.test(url));
}

/**
 * Merges repeat/multi-quality copies of the same movie into a single card entry
 * with deduplicated `versions` attached so the player can switch between 1080p / 720p / 4K.
 * Handles:
 *  - Raw Telegram filenames with @channel prefixes, #HEVC tags, and resolution tags
 *  - Mismatched or missing `year` values for the same normalized title
 *  - Cards that resolved to the exact same remote IMDb/Cinemeta poster or logo URL
 */
export function groupMoviesByTitle(movies: MediaItem[]): MediaItem[] {
  if (movies.length <= 1) return movies;

  const parent = movies.map((_, i) => i);
  const find = (x: number): number => {
    while (parent[x] !== x) {
      parent[x] = parent[parent[x]];
      x = parent[x];
    }
    return x;
  };
  const union = (a: number, b: number) => {
    const ra = find(a);
    const rb = find(b);
    if (ra !== rb) parent[rb] = ra;
  };

  const titleBuckets = new Map<string, number[]>();
  const artBuckets = new Map<string, number>();

  for (let i = 0; i < movies.length; i += 1) {
    const m = movies[i];
    const normTitle = normalizeMovieGroupTitle(m.title);
    if (normTitle) {
      const bucket = titleBuckets.get(normTitle);
      if (bucket) {
        for (const otherIdx of bucket) {
          const other = movies[otherIdx];
          // Merge if years match or either copy is missing a year
          if (!m.year || !other.year || m.year === other.year) {
            union(i, otherIdx);
          }
        }
        bucket.push(i);
      } else {
        titleBuckets.set(normTitle, [i]);
      }
    }

    if (isRemoteArtUrl(m.logo_url)) {
      const key = `logo::${m.logo_url}`;
      const prev = artBuckets.get(key);
      if (prev !== undefined) union(i, prev);
      else artBuckets.set(key, i);
    }
    if (isRemoteArtUrl(m.poster_url)) {
      const key = `poster::${m.poster_url}`;
      const prev = artBuckets.get(key);
      if (prev !== undefined) union(i, prev);
      else artBuckets.set(key, i);
    }
    if (isRemoteArtUrl(m.backdrop_url)) {
      const key = `backdrop::${m.backdrop_url}`;
      const prev = artBuckets.get(key);
      if (prev !== undefined) union(i, prev);
      else artBuckets.set(key, i);
    }
    const sourceKey = (m.stream_url || m.file_path || '').trim();
    if (sourceKey) {
      const key = `src::${sourceKey}`;
      const prev = artBuckets.get(key);
      if (prev !== undefined) union(i, prev);
      else artBuckets.set(key, i);
    }
  }

  const groups = new Map<number, MediaItem[]>();
  for (let i = 0; i < movies.length; i += 1) {
    const root = find(i);
    const list = groups.get(root);
    if (list) list.push(movies[i]);
    else groups.set(root, [movies[i]]);
  }

  const merged: MediaItem[] = [];
  for (const list of groups.values()) {
    if (list.length === 1) {
      merged.push(list[0]);
      continue;
    }

    const sorted = [...list].sort((a, b) => {
      const progA = a.position && a.position > 5 ? 0 : 1;
      const progB = b.position && b.position > 5 ? 0 : 1;
      if (progA !== progB) return progA - progB;
      const artA = a.poster_url || a.backdrop_url ? 0 : 1;
      const artB = b.poster_url || b.backdrop_url ? 0 : 1;
      if (artA !== artB) return artA - artB;
      return qualityRank(a) - qualityRank(b);
    });

    // Keep one version per quality tier (preferring watched / higher-metadata copy)
    const seenQuality = new Set<string>();
    const dedupVersions: MediaItem[] = [];
    for (const v of sorted) {
      const ql = getQualityLabel(v);
      if (!seenQuality.has(ql)) {
        seenQuality.add(ql);
        dedupVersions.push(v);
      }
    }

    const primary: MediaItem = { ...sorted[0], versions: dedupVersions };
    for (const v of sorted) {
      if (!primary.poster_url && v.poster_url) primary.poster_url = v.poster_url;
      if (!primary.backdrop_url && v.backdrop_url) primary.backdrop_url = v.backdrop_url;
      if (!primary.logo_url && v.logo_url) primary.logo_url = v.logo_url;
      if (!primary.overview && v.overview) primary.overview = v.overview;
      if (!primary.genres && v.genres) primary.genres = v.genres;
      if (!primary.year && v.year) primary.year = v.year;
    }
    merged.push(primary);
  }

  return merged;
}
