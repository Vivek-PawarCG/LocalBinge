import { MediaItem } from '../types';

function getQualityLabel(item: MediaItem): string {
  const h = item.height ?? 0;
  if (h >= 2000) return '4K';
  if (h >= 1000) return '1080p';
  if (h >= 700) return '720p';
  if (h >= 400) return '480p';
  return 'HD';
}

function qualityRank(item: MediaItem): number {
  const h = item.height ?? 0;
  if (h >= 1000 && h < 2000) return 0; // 1080p preferred primary
  if (h >= 700 && h < 1000) return 1;  // 720p
  if (h >= 2000) return 2;             // 4K
  if (h >= 400) return 3;              // 480p
  return 4;
}

export function formatQualitySummary(versions: MediaItem[]): string {
  const labels = Array.from(new Set(versions.map(getQualityLabel)));
  return labels.join(' / ');
}

/**
 * Merges multi-quality copies of the same movie into a single card entry
 * with `versions` attached so the player can switch between 1080p / 720p / 4K.
 */
export function groupMoviesByTitle(movies: MediaItem[]): MediaItem[] {
  const groups = new Map<string, MediaItem[]>();

  for (const m of movies) {
    const normTitle = m.title
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, ' ')
      .trim();
    const key = `${normTitle}::${m.year ?? ''}`;
    const list = groups.get(key);
    if (list) list.push(m);
    else groups.set(key, [m]);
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
      return qualityRank(a) - qualityRank(b);
    });

    const primary: MediaItem = { ...sorted[0], versions: sorted };
    for (const v of sorted) {
      if (!primary.poster_url && v.poster_url) primary.poster_url = v.poster_url;
      if (!primary.backdrop_url && v.backdrop_url) primary.backdrop_url = v.backdrop_url;
      if (!primary.logo_url && v.logo_url) primary.logo_url = v.logo_url;
      if (!primary.overview && v.overview) primary.overview = v.overview;
      if (!primary.genres && v.genres) primary.genres = v.genres;
    }
    merged.push(primary);
  }

  return merged;
}
