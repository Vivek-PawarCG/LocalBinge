import { MobileGroupedItem, MobileMediaItem } from './types';

export interface MobileProfile {
  id: string;
  name: string;
  color: string;
  pin?: string;
  isKids?: boolean;
}

export function stripSeriesSeasonSuffix(raw: string): string {
  return raw
    .replace(/\b(?:season|seasson)\s*0*\d{1,2}\b.*$/i, '')
    .replace(/\bS0*\d{1,2}\b(?:\s*(?:combined|complete|pack|batch|ep|episodes?).*)?$/i, '')
    .replace(/\((?:ep|eps|episodes?)[^)]*\)/gi, '')
    .replace(/\b(?:ep|eps|episodes?)\s*\d+\s*[-–~to]+\s*\d+\b/gi, '')
    .replace(/\b(?:combined|complete|pack|batch)\b/gi, '')
    .replace(/\s{2,}/g, ' ')
    .replace(/^[\s\-–—:|]+|[\s\-–—:|]+$/g, '')
    .trim();
}

const LEADING_TAG_RE =
  /^(?:1080p|720p|480p|2160p|4k|uhd|hdr|web-?dl|webrip|hdrip|bluray|brrip|dvdrip|hdts|hdtc|camrip|x264|x265|hevc|h\.?264|h\.?265|aac|ddp|eac3|ac3|dts|dual\s*audio|multi\s*audio|hindi|english|tamil|telugu|malayalam|kannada|bengali|punjabi|dubbed|subbed|esub|hc|unrated|uncensored|exclusive|trailer|teaser)\b[\s\-–—:|.]*/i;

const TRAILING_TAG_RE =
  /\b(?:1080p|720p|480p|2160p|4k|web-?dl|webrip|hdrip|bluray|brrip|dvdrip|hdts|hdtc|camrip|x264|x265|hevc|aac|ddp|eac3|ac3|dts|dual\s*audio|hindi|english|tamil|telugu|malayalam|esub|hc|unrated|uncensored|exclusive|trailer|teaser)\b.*$/gi;

export function cleanMobileTitle(raw: string): string {
  let s = raw
    .replace(/\.[a-z0-9]{2,4}$/i, '')
    .replace(/^\s*(?:join\s+)?@\S+\s*[-–—:|]*\s*/gi, ' ')
    .replace(/@\S+/g, ' ')
    .replace(/\[[^\]]*\]/g, ' ')
    .replace(/\[[^\]]*$/g, ' ')
    .replace(/\((?:19|20)\d{2}\)/g, ' ')
    .replace(/\((?:1080p|720p|480p|2160p|4k|bd|web|bluray|hevc|x264|x265|aac|unrated|hindi|dual)[^)]*\)?/gi, ' ')
    .replace(/\([^)]*$/g, ' ')
    .replace(/[._]+/g, ' ')
    .replace(/\b(?:a\.?\s*k\.?\s*a\.?)\b.*$/gi, ' ')
    .replace(/(?<=\S\s+)(?:19|20)\d{2}\b.*$/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .replace(/^[\s\-–—:|]+|[\s\-–—:|]+$/g, '')
    .trim();

  // Strip leading quality/language tokens so "1080p Mistry" or "Hindi Dubbed Mistry" keeps "Mistry"
  let prev = '';
  while (s && s !== prev) {
    prev = s;
    s = s.replace(LEADING_TAG_RE, '').trim();
  }

  // Only strip from trailing keyword to end if a non-empty title remains before it
  const strippedTrailing = s.replace(TRAILING_TAG_RE, '').replace(/^[\s\-–—:|]+|[\s\-–—:|]+$/g, '').trim();
  if (strippedTrailing.length > 0) {
    s = strippedTrailing;
  }

  return s.replace(/\s{2,}/g, ' ').replace(/^[\s\-–—:|]+|[\s\-–—:|]+$/g, '').trim();
}

export function lightlyDenoiseFilename(fileName: string): string {
  return fileName
    .replace(/\.[a-z0-9]{2,4}$/i, '')
    .replace(/[._]+/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

export function resolveTelegramBrowseTitle(
  parsedTitle: string,
  fileName: string,
  captionText: string,
  msgId: number
): string {
  const cleanParsed = parsedTitle.trim();
  if (cleanParsed && !/^untitled$/i.test(cleanParsed)) {
    return cleanParsed;
  }

  const rawBase = lightlyDenoiseFilename(fileName);
  if (rawBase && !/^tg\s+\d+$/i.test(rawBase) && !/^untitled$/i.test(rawBase)) {
    return rawBase;
  }

  if (captionText) {
    const labeled = captionText.match(/^(?:Title|TV Series|Series|Movie|Name)\s*:\s*(.+)$/im)?.[1]?.trim();
    if (labeled) {
      const cleanedLabel = cleanMobileTitle(labeled) || labeled;
      if (cleanedLabel && !/^untitled$/i.test(cleanedLabel)) return cleanedLabel;
    }

    const lines = captionText.split('\n').map((l) => l.trim()).filter(Boolean);
    for (const line of lines) {
      if (/^https?:\/\//i.test(line)) continue;
      if (/^(@\S+\s*)+$/.test(line)) continue;
      if (/^(#\S+\s*)+$/.test(line)) continue;
      const candidate = cleanMobileTitle(line);
      if (candidate && candidate.length >= 2 && !/^untitled$/i.test(candidate)) {
        return candidate;
      }
    }
  }

  return `Video #${msgId}`;
}

export function parseMobileFilename(
  fileName: string,
  defaultCategory: 'auto' | 'movie' | 'series' | 'anime' = 'auto'
) {
  const norm = fileName.replace(/_/g, ' ');
  const yearMatch = norm.match(/\b(19\d{2}|20\d{2})\b/);
  const year = yearMatch ? parseInt(yearMatch[1], 10) : null;

  const sxeMatch = norm.match(/^(.*?)[.\s-]*S(\d{1,2})[\s._-]*E(\d{1,3})\b/i);
  const xMatch = !sxeMatch ? norm.match(/^(.*?)[.\s-]+(\d{1,2})x(\d{2,3})\b/i) : null;
  const epMatch = !sxeMatch && !xMatch ? norm.match(/^(.*?)[.\s-]+(?:Episode|Ep)\.?\s*(\d{1,3})\b/i) : null;
  const seasonPackMatch =
    !sxeMatch && !xMatch && !epMatch
      ? norm.match(/^(.*?)[.\s-]+(?:season|seasson|s)\s*0*(\d{1,2})\b/i)
      : null;

  let mediaType: 'movie' | 'episode' = 'movie';
  let seriesTitle: string | null = null;
  let seasonNumber: number | null = null;
  let episodeNumber: number | null = null;
  let title = cleanMobileTitle(fileName) || lightlyDenoiseFilename(fileName) || 'Video';

  if (sxeMatch) {
    mediaType = 'episode';
    seriesTitle = stripSeriesSeasonSuffix(cleanMobileTitle(sxeMatch[1])) || cleanMobileTitle(sxeMatch[1]) || title;
    seasonNumber = parseInt(sxeMatch[2], 10);
    episodeNumber = parseInt(sxeMatch[3], 10);
    title = `${seriesTitle} S${String(seasonNumber).padStart(2, '0')}E${String(episodeNumber).padStart(2, '0')}`;
  } else if (xMatch) {
    mediaType = 'episode';
    seriesTitle = stripSeriesSeasonSuffix(cleanMobileTitle(xMatch[1])) || cleanMobileTitle(xMatch[1]) || title;
    seasonNumber = parseInt(xMatch[2], 10);
    episodeNumber = parseInt(xMatch[3], 10);
    title = `${seriesTitle} S${String(seasonNumber).padStart(2, '0')}E${String(episodeNumber).padStart(2, '0')}`;
  } else if (epMatch) {
    mediaType = 'episode';
    seriesTitle = stripSeriesSeasonSuffix(cleanMobileTitle(epMatch[1])) || cleanMobileTitle(epMatch[1]) || title;
    seasonNumber = 1;
    episodeNumber = parseInt(epMatch[2], 10);
    title = `${seriesTitle} S01E${String(episodeNumber).padStart(2, '0')}`;
  } else if (seasonPackMatch) {
    mediaType = 'episode';
    seriesTitle = stripSeriesSeasonSuffix(cleanMobileTitle(seasonPackMatch[1])) || cleanMobileTitle(seasonPackMatch[1]) || title;
    seasonNumber = parseInt(seasonPackMatch[2], 10);
    const rangeMatch = norm.match(/\b(?:ep|eps|episodes?)\s*0*(\d{1,3})/i);
    episodeNumber = rangeMatch ? parseInt(rangeMatch[1], 10) : 1;
    title = `${seriesTitle} S${String(seasonNumber).padStart(2, '0')}E${String(episodeNumber).padStart(2, '0')}`;
  }

  let category: 'movie' | 'series' | 'anime' =
    defaultCategory === 'anime'
      ? 'anime'
      : mediaType === 'episode'
      ? 'series'
      : defaultCategory === 'series'
      ? 'series'
      : 'movie';

  if (defaultCategory === 'auto' && /\b(anime|subbed|dubbed|crunchyroll)\b/i.test(norm)) {
    category = 'anime';
  }

  return { title, mediaType, category, seriesTitle, seasonNumber, episodeNumber, year };
}

export function isCombinedOrSplit(fileName: string): boolean {
  const norm = fileName.replace(/_/g, ' ');
  if (/\b(combined|complete|pack|batch)\b/i.test(norm)) return true;
  if (/S\d{1,2}\s*E\d{1,3}\s*[-–~]\s*E?\d{1,3}\b/i.test(norm)) return true;
  if (/\b(?:part|pt)\s*0*\d{1,3}\b/i.test(norm)) return true;
  return false;
}

export function detectMobileQuality(fileName: string): number {
  if (/2160p|4k/i.test(fileName)) return 2160;
  if (/1080p/i.test(fileName)) return 1080;
  if (/720p/i.test(fileName)) return 720;
  if (/480p/i.test(fileName)) return 480;
  return 0;
}

export function verifyProfilePin(profile: MobileProfile, enteredPin: string): boolean {
  if (!profile.pin) return true;
  return profile.pin.trim() === enteredPin.trim();
}

export function groupMobileLibrary(items: MobileMediaItem[]): MobileGroupedItem[] {
  const seriesGroups = new Map<string, MobileMediaItem[]>();
  const movieGroups = new Map<string, MobileMediaItem[]>();

  for (const item of items) {
    const reparsed = parseMobileFilename(
      item.title,
      item.category === 'anime' ? 'anime' : 'auto'
    );
    const isEp =
      item.media_type === 'episode' ||
      Boolean(item.series_title) ||
      reparsed.mediaType === 'episode';

    if (isEp) {
      const baseSeriesTitle =
        stripSeriesSeasonSuffix(
          item.series_title || reparsed.seriesTitle || cleanMobileTitle(item.title)
        ) ||
        item.series_title ||
        reparsed.seriesTitle ||
        cleanMobileTitle(item.title);
      const normalizedItem: MobileMediaItem = {
        ...item,
        media_type: 'episode',
        series_title: baseSeriesTitle,
        season_number: item.season_number ?? reparsed.seasonNumber ?? 1,
        episode_number: item.episode_number ?? reparsed.episodeNumber ?? 1,
      };
      const key = `series:${baseSeriesTitle.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()}`;
      const list = seriesGroups.get(key) || [];
      list.push(normalizedItem);
      seriesGroups.set(key, list);
    } else {
      const clean = cleanMobileTitle(item.title) || item.title;
      const normClean = clean.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
      const keyWithYear = `movie:${normClean}:${item.year || ''}`;
      const existingNoYear = `movie:${normClean}:`;
      let targetKey = keyWithYear;
      if (!movieGroups.has(keyWithYear)) {
        if (!item.year) {
          const matchKey = [...movieGroups.keys()].find((k) => k.startsWith(`movie:${normClean}:`));
          if (matchKey) targetKey = matchKey;
        } else if (movieGroups.has(existingNoYear)) {
          const prev = movieGroups.get(existingNoYear)!;
          movieGroups.delete(existingNoYear);
          movieGroups.set(keyWithYear, prev);
        }
      }
      const list = movieGroups.get(targetKey) || [];
      list.push(item);
      movieGroups.set(targetKey, list);
    }
  }

  const result: MobileGroupedItem[] = [];

  for (const [key, eps] of seriesGroups.entries()) {
    const sorted = [...eps].sort((a, b) => {
      const sa = a.season_number || 1;
      const sb = b.season_number || 1;
      if (sa !== sb) return sa - sb;
      return (a.episode_number || 0) - (b.episode_number || 0);
    });
    const first = sorted[0];
    const withPoster = sorted.find((e) => e.poster_url || e.backdrop_url) || first;
    const inProgress = sorted.find((e) => e.position > 5);
    const primary = inProgress || first;
    const displayTitle = first.series_title || cleanMobileTitle(first.title) || first.title;

    result.push({
      key,
      isSeries: true,
      title: displayTitle,
      category: sorted.some((e) => e.category === 'anime') ? 'anime' : 'series',
      poster_url: withPoster.poster_url,
      backdrop_url: withPoster.backdrop_url,
      overview: withPoster.overview,
      genres: withPoster.genres,
      year: withPoster.year,
      in_my_list: sorted.some((e) => e.in_my_list === 1) ? 1 : 0,
      position: primary.position,
      duration: primary.duration,
      offline_uri: sorted.some((e) => !!e.offline_uri) ? primary.offline_uri : null,
      primaryItem: primary,
      episodes: sorted,
      versions: [],
    });
  }

  for (const [key, versions] of movieGroups.entries()) {
    const sorted = [...versions].sort((a, b) => {
      const qa = detectMobileQuality(a.title);
      const qb = detectMobileQuality(b.title);
      return qb - qa;
    });
    const primary = sorted.find((v) => v.offline_uri) || sorted[0];
    const withPoster = sorted.find((v) => v.poster_url || v.backdrop_url) || primary;
    const displayTitle = cleanMobileTitle(primary.title) || primary.title;

    result.push({
      key,
      isSeries: false,
      title: displayTitle,
      category: primary.category,
      poster_url: withPoster.poster_url,
      backdrop_url: withPoster.backdrop_url,
      overview: withPoster.overview,
      genres: withPoster.genres,
      year: withPoster.year,
      in_my_list: sorted.some((v) => v.in_my_list === 1) ? 1 : 0,
      position: Math.max(...sorted.map((v) => v.position || 0)),
      duration: primary.duration,
      offline_uri: sorted.find((v) => v.offline_uri)?.offline_uri || null,
      primaryItem: primary,
      episodes: [],
      versions: sorted,
    });
  }

  return result;
}
