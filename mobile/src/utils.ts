export interface MobileProfile {
  id: string;
  name: string;
  color: string;
  pin?: string;
}

export function cleanMobileTitle(raw: string): string {
  return raw
    .replace(/\.[a-z0-9]{2,4}$/i, '')
    .replace(/^\s*(?:join\s+)?@[^-–—:|]{1,45}[-–—:|]+\s*/gi, ' ')
    .replace(/@\S+/g, ' ')
    .replace(/\[[^\]]*\]/g, ' ')
    .replace(/\[[^\]]*$/g, ' ')
    .replace(/\((?:19|20)\d{2}\)/g, ' ')
    .replace(/\((?:1080p|720p|480p|2160p|4k|bd|web|bluray|hevc|x264|x265|aac|unrated|hindi|dual)[^)]*\)?/gi, ' ')
    .replace(/\([^)]*$/g, ' ')
    .replace(/[._]+/g, ' ')
    .replace(/\b(?:a\.?\s*k\.?\s*a\.?)\b.*$/gi, ' ')
    .replace(/(?<=\S\s+)(?:19|20)\d{2}\b.*$/g, ' ')
    .replace(/\b(?:1080p|720p|480p|2160p|4k|web-?dl|webrip|hdrip|bluray|brrip|dvdrip|hdts|hdtc|camrip|x264|x265|hevc|aac|ddp|eac3|ac3|dts|dual\s*audio|hindi|english|tamil|telugu|malayalam|esub|hc|unrated|uncensored|exclusive|trailer|teaser)\b.*$/gi, ' ')
    .replace(/\s{2,}/g, ' ')
    .replace(/^[\s\-–—:|]+|[\s\-–—:|]+$/g, '')
    .trim();
}

export function parseMobileFilename(
  fileName: string,
  defaultCategory: 'auto' | 'movie' | 'series' | 'anime' = 'auto'
) {
  const norm = fileName.replace(/_/g, ' ');
  const yearMatch = norm.match(/\b(19\d{2}|20\d{2})\b/);
  const year = yearMatch ? parseInt(yearMatch[1], 10) : null;

  const sxeMatch = norm.match(/^(.*?)[.\s-]*S(\d{1,2})E(\d{1,3})\b/i);
  const epMatch = !sxeMatch ? norm.match(/^(.*?)[.\s-]+(?:Episode|Ep)\.?\s*(\d{1,3})\b/i) : null;

  let mediaType: 'movie' | 'episode' = 'movie';
  let seriesTitle: string | null = null;
  let seasonNumber: number | null = null;
  let episodeNumber: number | null = null;
  let title = cleanMobileTitle(fileName) || 'Untitled';

  if (sxeMatch) {
    mediaType = 'episode';
    seriesTitle = cleanMobileTitle(sxeMatch[1]) || title;
    seasonNumber = parseInt(sxeMatch[2], 10);
    episodeNumber = parseInt(sxeMatch[3], 10);
    title = `${seriesTitle} S${String(seasonNumber).padStart(2, '0')}E${String(episodeNumber).padStart(2, '0')}`;
  } else if (epMatch) {
    mediaType = 'episode';
    seriesTitle = cleanMobileTitle(epMatch[1]) || title;
    seasonNumber = 1;
    episodeNumber = parseInt(epMatch[2], 10);
    title = `${seriesTitle} S01E${String(episodeNumber).padStart(2, '0')}`;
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

export function verifyProfilePin(profile: MobileProfile, enteredPin: string): boolean {
  if (!profile.pin) return true;
  return profile.pin.trim() === enteredPin.trim();
}
