import { MediaItem, SeriesItem } from '../types';

const MOOD_SYNONYMS: Record<string, string[]> = {
  scary: ['horror', 'thriller', 'supernatural', 'ghost', 'zombie', 'haunted'],
  funny: ['comedy', 'hilarious', 'laugh', 'parody', 'sitcom'],
  romantic: ['romance', 'love', 'wedding', 'heart'],
  sad: ['drama', 'emotional', 'tragedy', 'tear'],
  emotional: ['drama', 'family', 'heartwarming'],
  mind: ['sci-fi', 'mystery', 'thriller', 'psychological', 'time'],
  space: ['sci-fi', 'galaxy', 'alien', 'planet', 'astronaut'],
  fight: ['action', 'martial', 'war', 'assassin', 'revenge'],
  kids: ['animation', 'family', 'adventure'],
  short: [],
  dark: ['crime', 'thriller', 'noir', 'mystery', 'horror'],
  feelgood: ['comedy', 'family', 'romance', 'music'],
};

const STOP_WORDS = new Set([
  'movie', 'movies', 'series', 'show', 'shows', 'film', 'films',
  'with', 'like', 'about', 'under', 'less', 'than', 'hours', 'hour',
  'min', 'mins', 'minutes', 'good', 'best', 'top', 'something', 'for', 'the', 'and', 'in',
]);

export function matchesMoodOrPlot(
  query: string,
  item: { title: string; genres?: string | null; overview?: string | null; year?: number | null; duration?: number }
): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;

  const haystack = `${item.title} ${item.genres || ''} ${item.overview || ''} ${item.year ?? ''}`.toLowerCase();
  if (haystack.includes(q)) return true;

  // Duration constraints: "under 2 hours", "under 90 min"
  const underHr = q.match(/\bunder\s+(\d+(?:\.\d+)?)\s*(?:h|hr|hrs|hour|hours)\b/);
  if (underHr && item.duration && item.duration > parseFloat(underHr[1]) * 3600) {
    return false;
  }
  const underMin = q.match(/\bunder\s+(\d+)\s*(?:m|min|mins|minute|minutes)\b/);
  if (underMin && item.duration && item.duration > parseInt(underMin[1], 10) * 60) {
    return false;
  }
  if (/\bshort\b/.test(q) && item.duration && item.duration > 5400) {
    return false;
  }

  // Decade hint: "90s", "2000s"
  const decadeMatch = q.match(/\b(19\d0|20\d0|\d0)s\b/);
  if (decadeMatch && item.year) {
    let start = parseInt(decadeMatch[1], 10);
    if (start < 100) start += start >= 30 ? 1900 : 2000;
    if (item.year < start || item.year >= start + 10) return false;
  }

  const tokens = q
    .split(/[^a-z0-9]+/)
    .filter((t) => t.length >= 2 && !STOP_WORDS.has(t));
  if (tokens.length === 0) return true;

  let matched = 0;
  for (const tok of tokens) {
    if (haystack.includes(tok)) {
      matched += 1;
      continue;
    }
    const syns = MOOD_SYNONYMS[tok];
    if (syns && syns.some((s) => haystack.includes(s))) {
      matched += 1;
    }
  }

  // Require all meaningful tokens for 1-2 tokens, or at least half for longer mood sentences
  const required = tokens.length <= 2 ? tokens.length : Math.ceil(tokens.length * 0.5);
  return matched >= required;
}

export function filterMediaByMood(movies: MediaItem[], query: string): MediaItem[] {
  return movies.filter((m) => matchesMoodOrPlot(query, m));
}

export function filterSeriesByMood(series: SeriesItem[], query: string): SeriesItem[] {
  return series.filter((s) => matchesMoodOrPlot(query, s));
}
