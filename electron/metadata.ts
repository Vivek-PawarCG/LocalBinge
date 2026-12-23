import {
  getAllSeries,
  getMovies,
  getSettings,
  getStreams,
  updateMovieMetadata,
  updateSeriesMetadata,
} from './db';
import { isScanStopped, waitIfPaused } from './scanControl';
import { MetadataCandidate, OnlineSubtitle, ScanProgress } from './types';

function stripHtml(html: string | null | undefined): string | null {
  if (!html) return null;
  return html.replace(/<[^>]+>/g, ' ').replace(/\s{2,}/g, ' ').trim();
}

async function fetchAniList(queryTitle: string) {
  const query = `
    query ($search: String) {
      Media(search: $search, type: ANIME, sort: SEARCH_MATCH) {
        title { english romaji }
        description(asHtml: false)
        coverImage { extraLarge large }
        bannerImage
        genres
        seasonYear
        averageScore
        episodes
      }
    }
  `;
  const res = await fetch('https://graphql.anilist.co', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({ query, variables: { search: queryTitle } }),
  });
  if (!res.ok) return null;
  const json = (await res.json()) as {
    data?: {
      Media?: {
        title?: { english?: string; romaji?: string };
        description?: string;
        coverImage?: { extraLarge?: string; large?: string };
        bannerImage?: string;
        genres?: string[];
        seasonYear?: number;
        averageScore?: number;
        episodes?: number;
      };
    };
  };
  const m = json?.data?.Media;
  if (!m) return null;

  return {
    title: m.title?.english || m.title?.romaji || queryTitle,
    poster_url: m.coverImage?.extraLarge || m.coverImage?.large || null,
    backdrop_url: m.bannerImage || m.coverImage?.extraLarge || null,
    overview: stripHtml(m.description),
    genres: Array.isArray(m.genres) ? m.genres.join(', ') : null,
    year: m.seasonYear ?? null,
    rating: m.averageScore ? Number((m.averageScore / 10).toFixed(1)) : null,
    total_episodes: m.episodes ?? null,
    metadata_source: 'anilist',
  };
}

async function fetchTVMaze(queryTitle: string) {
  const res = await fetch(
    `https://api.tvmaze.com/singlesearch/shows?q=${encodeURIComponent(queryTitle)}`
  );
  if (!res.ok) return null;
  const data = (await res.json()) as {
    name?: string;
    summary?: string;
    image?: { original?: string; medium?: string };
    genres?: string[];
    premiered?: string;
    rating?: { average?: number };
  };
  if (!data?.name) return null;

  const yearMatch = data.premiered?.match(/^(\d{4})/);
  return {
    title: data.name,
    poster_url: data.image?.original || data.image?.medium || null,
    backdrop_url: data.image?.original || null,
    overview: stripHtml(data.summary),
    genres: Array.isArray(data.genres) ? data.genres.join(', ') : null,
    year: yearMatch ? parseInt(yearMatch[1], 10) : null,
    rating: data.rating?.average ?? null,
    total_episodes: null,
    metadata_source: 'tvmaze',
  };
}

async function fetchTMDBSeries(queryTitle: string, apiKey: string) {
  const res = await fetch(
    `https://api.themoviedb.org/3/search/tv?api_key=${encodeURIComponent(apiKey)}&query=${encodeURIComponent(queryTitle)}`
  );
  if (!res.ok) return null;
  const data = (await res.json()) as {
    results?: Array<{
      name?: string;
      overview?: string;
      poster_path?: string;
      backdrop_path?: string;
      first_air_date?: string;
      vote_average?: number;
    }>;
  };
  const first = data.results?.[0];
  if (!first) return null;
  const yearMatch = first.first_air_date?.match(/^(\d{4})/);
  return {
    title: first.name || queryTitle,
    poster_url: first.poster_path ? `https://image.tmdb.org/t/p/w500${first.poster_path}` : null,
    backdrop_url: first.backdrop_path
      ? `https://image.tmdb.org/t/p/w1280${first.backdrop_path}`
      : null,
    overview: first.overview || null,
    genres: null,
    year: yearMatch ? parseInt(yearMatch[1], 10) : null,
    rating: first.vote_average ? Number(first.vote_average.toFixed(1)) : null,
    total_episodes: null,
    metadata_source: 'tmdb',
  };
}

async function fetchTMDBMovie(queryTitle: string, year: number | null, apiKey: string) {
  const yearParam = year ? `&year=${year}` : '';
  const res = await fetch(
    `https://api.themoviedb.org/3/search/movie?api_key=${encodeURIComponent(apiKey)}&query=${encodeURIComponent(queryTitle)}${yearParam}`
  );
  if (!res.ok) return null;
  const data = (await res.json()) as {
    results?: Array<{
      title?: string;
      overview?: string;
      poster_path?: string;
      backdrop_path?: string;
      release_date?: string;
    }>;
  };
  const first = data.results?.[0];
  if (!first) return null;
  const yearMatch = first.release_date?.match(/^(\d{4})/);
  return {
    title: first.title || queryTitle,
    poster_url: first.poster_path ? `https://image.tmdb.org/t/p/w500${first.poster_path}` : null,
    backdrop_url: first.backdrop_path
      ? `https://image.tmdb.org/t/p/w1280${first.backdrop_path}`
      : null,
    logo_url: null,
    overview: first.overview || null,
    genres: null,
    year: yearMatch ? parseInt(yearMatch[1], 10) : year,
  };
}

const SEARCH_JUNK_RE =
  /\b(?:1080[pi]?|720[pi]?|576[pi]?|480[pi]?|360[pi]?|2160[pi]?|4k|8k|uhd|hdr|hdr10|dv|dolby|vision|ds4k|imax|bluray|blu-ray|bdrip|brrip|web-dl|webdl|webrip|web|hdrip|tvdl|tvrip|vcdrip|vcd|svcd|dvdrip|dvdscr|dvd|ntsc|pal|predvd|hdtc|hdts|hdcam|camrip|cam|ts|telesync|hdtv|remux|rip|mpeg|mpg|divx|xvid|x264|x265|h264|h265|hevc|avc|av1|aac|he-aac|ac3|eac3|ddp|ddp5|dd5|dd2|dd7|dts|truehd|atmos|flac|mp3|\d+\s*kbps|\d+(?:\.\d+)?\s*fps|10bit|8bit|6ch|2ch|dual|audio|multi|hindi|english|eng|tamil|telugu|malayalam|kannada|bengali|marathi|punjabi|korean|japanese|chinese|dubbed|subbed|esub|esubs|msub|uncut|uncensored|unrated|version|extended|remastered|repack|proper|theatrical|directors|cut|exclusive|trailer|teaser|official|promo|full\s*movie|org|yt|amzn|nf|dsnp|zee5|sonyliv|jio|hs|psa|yify|rarbg|evo|sparks|fgt|apdbug|anime)\b/gi;

function cleanSearchQuery(raw: string): string {
  return raw
    .replace(/\[[^\]]*\]/g, ' ')
    .replace(/\[[^\]]*$/g, ' ')
    .replace(/\([^)]*\)?/g, ' ')
    .replace(/\(\s*\)/g, ' ')
    .replace(/[._]+/g, ' ')
    .replace(/\b(?:a\.?\s*k\.?\s*a\.?)\b.*$/gi, ' ')
    .replace(/(?<=\S\s+)(?:19|20)\d{2}\b.*$/g, ' ')
    .replace(/\b(?:se+a*s+o+n|seas+on)\s*\d+\b/gi, ' ')
    .replace(/(?<=\S\s+)S\d{1,2}\s*$/gi, ' ')
    .replace(SEARCH_JUNK_RE, ' ')
    .replace(/\b(?:5\s+1|7\s+1|2\s+0|1)\b(?=\s*(?:[-–—]+\s*[A-Z]\b|$))/gi, ' ')
    .replace(/\s+-\s+[A-Z]\s*$/g, ' ')
    .replace(/\s+[-–—:]+\s+/g, ' ')
    .replace(/[+|]+/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .replace(/^[\s-]+|[\s-]+$/g, '')
    .trim();
}

// Zero-key movie/series poster + 16:9 landscape backdrop + logo lookup via IMDb Suggestion + Cinemeta
async function fetchIMDbAndCinemeta(
  queryTitle: string,
  year: number | null,
  kind: 'movie' | 'series'
) {
  const cleaned = cleanSearchQuery(queryTitle);
  const q = (cleaned || queryTitle).toLowerCase();
  const firstChar = /^[a-z0-9]/.test(q) ? q[0] : 'x';
  const url = `https://v3.sg.media-imdb.com/suggestion/${firstChar}/${encodeURIComponent(q)}.json`;

  const res = await fetch(url);
  if (!res.ok) return null;
  const data = (await res.json()) as {
    d?: Array<{
      id?: string;
      l?: string;
      y?: number;
      qid?: string;
      i?: { imageUrl?: string };
    }>;
  };
  const items = (data.d || []).filter((item) => item.id && item.i?.imageUrl);
  if (items.length === 0) return null;

  const allowedQids =
    kind === 'movie' ? new Set(['movie', 'tvMovie']) : new Set(['tvSeries', 'tvMiniSeries']);

  const best =
    items.find((it) => allowedQids.has(it.qid || '') && (!year || it.y === year)) ||
    items.find((it) => allowedQids.has(it.qid || '')) ||
    items[0];

  if (!best || !best.id) return null;

  const imdbPoster = best.i?.imageUrl
    ? best.i.imageUrl.replace(/\._V1_.*\.jpg$/i, '._V1_UX500_.jpg')
    : null;

  // Fetch official 16:9 landscape backdrop, logo, genres, and description from Cinemeta
  let backdropUrl: string | null = null;
  let logoUrl: string | null = null;
  let overview: string | null = null;
  let genres: string | null = null;
  let rating: number | null = null;
  let title = best.l || cleaned || queryTitle;
  let resolvedYear = best.y ?? year;

  try {
    const cRes = await fetch(
      `https://v3-cinemeta.strem.io/meta/${kind === 'movie' ? 'movie' : 'series'}/${best.id}.json`
    );
    if (cRes.ok) {
      const cJson = (await cRes.json()) as {
        meta?: {
          name?: string;
          background?: string;
          logo?: string;
          poster?: string;
          description?: string;
          genres?: string[];
          year?: string | number;
          imdbRating?: string | number;
        };
      };
      const cm = cJson?.meta;
      if (cm) {
        title = title || cm.name || title;
        backdropUrl = cm.background || null;
        logoUrl = cm.logo || null;
        overview = cm.description || null;
        genres = Array.isArray(cm.genres) ? cm.genres.slice(0, 3).join(', ') : null;
        if (cm.imdbRating) {
          const parsed = parseFloat(String(cm.imdbRating));
          if (!Number.isNaN(parsed)) rating = parsed;
        }
        if (cm.year && !resolvedYear) {
          const ym = String(cm.year).match(/^(\d{4})/);
          if (ym) resolvedYear = parseInt(ym[1], 10);
        }
      }
    }
  } catch {
    // Cinemeta optional; keep IMDb poster
  }

  return {
    title,
    poster_url: imdbPoster,
    backdrop_url: backdropUrl,
    logo_url: logoUrl,
    overview,
    genres,
    rating,
    year: resolvedYear,
  };
}

// Fallback movie poster lookup without API key using iTunes Search API
async function fetchItunesMovie(queryTitle: string) {
  const res = await fetch(
    `https://itunes.apple.com/search?term=${encodeURIComponent(queryTitle)}&media=movie&country=US&limit=1`
  );
  if (!res.ok) return null;
  const data = (await res.json()) as {
    results?: Array<{
      trackName?: string;
      longDescription?: string;
      shortDescription?: string;
      artworkUrl100?: string;
      releaseDate?: string;
    }>;
  };
  const first = data.results?.[0];
  if (!first) return null;
  const poster = first.artworkUrl100
    ? first.artworkUrl100.replace('100x100bb', '600x600bb')
    : null;
  const yearMatch = first.releaseDate?.match(/^(\d{4})/);
  return {
    title: first.trackName || queryTitle,
    poster_url: poster,
    backdrop_url: null,
    logo_url: null,
    overview: first.longDescription || first.shortDescription || null,
    genres: null,
    year: yearMatch ? parseInt(yearMatch[1], 10) : null,
  };
}

export async function fetchMovieMetadata(
  title: string,
  year: number | null = null,
  kind: 'movie' | 'series' = 'movie'
): Promise<{
  title: string;
  poster_url: string | null;
  backdrop_url: string | null;
  logo_url: string | null;
  overview: string | null;
  genres: string | null;
  year: number | null;
} | null> {
  const settings = getSettings();
  if (!settings.onlineMetadata) return null;
  const cleaned = cleanSearchQuery(title) || title;
  try {
    let meta: {
      title: string;
      poster_url: string | null;
      backdrop_url: string | null;
      logo_url?: string | null;
      overview: string | null;
      genres: string | null;
      year: number | null;
    } | null = null;
    if (kind === 'series') {
      if (settings.tmdbApiKey) {
        meta = await fetchTMDBSeries(cleaned, settings.tmdbApiKey);
      }
      if (!meta) {
        meta = await fetchIMDbAndCinemeta(cleaned, year, 'series');
      }
      if (!meta) {
        meta = await fetchTVMaze(cleaned);
      }
      return meta ? { ...meta, logo_url: meta.logo_url ?? null } : null;
    }

    if (settings.tmdbApiKey) {
      meta = await fetchTMDBMovie(cleaned, year, settings.tmdbApiKey);
    }
    if (!meta) {
      meta = await fetchIMDbAndCinemeta(cleaned, year, 'movie');
    }
    if (!meta) {
      meta = await fetchItunesMovie(cleaned);
    }
    return meta ? { ...meta, logo_url: meta.logo_url ?? null } : null;
  } catch {
    return null;
  }
}

async function runWithConcurrency<T>(
  items: T[],
  concurrency: number,
  worker: (item: T) => Promise<void>
): Promise<void> {
  if (items.length === 0) return;
  let index = 0;
  const runners = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (index < items.length) {
      if (isScanStopped()) break;
      const canContinue = await waitIfPaused();
      if (!canContinue) break;
      const current = items[index++];
      await worker(current);
    }
  });
  await Promise.all(runners);
}

let isEnrichingMetadata = false;

export async function enrichLibraryMetadata(
  onProgress?: (progress: ScanProgress) => void,
  forceAll = false,
  profileId = 1
): Promise<void> {
  if (isEnrichingMetadata) return;
  const settings = getSettings();
  if (!settings.onlineMetadata) return;

  isEnrichingMetadata = true;
  try {
    const allSeries = getAllSeries(profileId);
    const seriesList = forceAll
      ? allSeries
      : allSeries.filter(
        (s) =>
          !s.backdrop_url ||
          !s.poster_url ||
          (!s.logo_url && s.category !== 'anime' && s.metadata_source !== 'cinemeta')
      );
    const allMovies = getMovies(profileId);
    const allStreams = getStreams(profileId).filter((s) => s.title !== 'Untitled Stream');
    const moviesList = forceAll
      ? [...allMovies, ...allStreams]
      : [
        ...allMovies.filter((m) => !m.backdrop_url || !m.poster_url || !m.genres),
        ...allStreams.filter((s) => !s.backdrop_url || !s.poster_url || !s.genres),
      ];
    const total = seriesList.length + moviesList.length;
    if (total === 0) return;

    let processed = 0;
    onProgress?.({
      status: 'metadata',
      total,
      processed: 0,
      message: `Fetching posters & info (0/${total})...`,
    });

    // Deduplicate identical title+year lookups within the same batch
    const seriesMetaCache = new Map<string, Promise<Record<string, unknown> | null>>();
    const movieMetaCache = new Map<string, Promise<Record<string, unknown> | null>>();

    const resolveSeriesMeta = (s: typeof seriesList[number]) => {
      const cleanTitle = cleanSearchQuery(s.title) || s.title;
      const cacheKey = `${s.category}:${cleanTitle.toLowerCase()}:${s.year ?? ''}`;
      let pending = seriesMetaCache.get(cacheKey);
      if (!pending) {
        pending = (async () => {
          let meta: Record<string, unknown> | null = null;
          if (s.category === 'anime') {
            meta = await fetchAniList(cleanTitle);
            const imdb = await fetchIMDbAndCinemeta(cleanTitle, s.year, 'series');
            if (imdb) {
              if (!meta) {
                meta = { ...imdb, total_episodes: null, metadata_source: 'cinemeta' };
              } else {
                meta = {
                  ...meta,
                  backdrop_url: meta.backdrop_url || imdb.backdrop_url,
                  logo_url: imdb.logo_url || null,
                };
              }
            }
          } else if (settings.tmdbApiKey) {
            meta = await fetchTMDBSeries(cleanTitle, settings.tmdbApiKey);
          }
          if (!meta) {
            const imdb = await fetchIMDbAndCinemeta(cleanTitle, s.year, 'series');
            if (imdb) {
              meta = {
                ...imdb,
                total_episodes: null,
                metadata_source: 'cinemeta',
              };
            }
          }
          if (!meta) {
            meta = await fetchTVMaze(cleanTitle);
          }
          if (!meta && s.category !== 'anime') {
            meta = await fetchAniList(cleanTitle);
          }
          if (meta) {
            const genresStr = String(meta.genres || '');
            if (s.category === 'series' && /\banimation\b/i.test(genresStr)) {
              const ani = await fetchAniList(cleanTitle);
              const norm = (str: string) => str.toLowerCase().replace(/[^a-z0-9]/g, '');
              if (ani && (norm(ani.title) === norm(cleanTitle) || norm(ani.title).includes(norm(cleanTitle)))) {
                meta.category = 'anime';
              }
            }
          }
          return meta;
        })();
        seriesMetaCache.set(cacheKey, pending);
      }
      return pending;
    };

    const resolveMovieMeta = (m: typeof moviesList[number]) => {
      const cleanTitle = cleanSearchQuery(m.title) || m.title;
      const cacheKey = `${cleanTitle.toLowerCase()}:${m.year ?? ''}`;
      let pending = movieMetaCache.get(cacheKey);
      if (!pending) {
        pending = (async () => {
          const candidates = [cleanTitle];
          const splitParts = cleanTitle.split(/\s+[-–:|]\s+/).map((p) => p.trim()).filter((p) => p.length >= 2);
          if (splitParts.length > 1) {
            candidates.push(...splitParts);
          }

          let meta: Record<string, unknown> | null = null;
          for (const qTitle of candidates) {
            if (settings.tmdbApiKey) {
              meta = await fetchTMDBMovie(qTitle, m.year, settings.tmdbApiKey);
            }
            if (!meta) {
              meta = await fetchIMDbAndCinemeta(qTitle, m.year, 'movie');
            }
            if (!meta) {
              meta = await fetchItunesMovie(qTitle);
            }
            if (meta) break;
          }
          return meta;
        })();
        movieMetaCache.set(cacheKey, pending);
      }
      return pending;
    };

    await runWithConcurrency(seriesList, 8, async (s) => {
      try {
        const meta = await resolveSeriesMeta(s);
        if (meta) {
          updateSeriesMetadata(s.id, meta as Parameters<typeof updateSeriesMetadata>[1]);
        }
      } catch {
        // Offline or rate-limited; keep local metadata
      } finally {
        processed += 1;
        onProgress?.({
          status: 'metadata',
          total,
          processed,
          currentFile: s.title,
          message: `Fetching metadata for ${s.title}...`,
        });
      }
    });

    await runWithConcurrency(moviesList, 8, async (m) => {
      try {
        const meta = await resolveMovieMeta(m);
        if (meta) {
          updateMovieMetadata(m.id, meta as Parameters<typeof updateMovieMetadata>[1]);
        }
      } catch {
        // Offline or rate-limited
      } finally {
        processed += 1;
        onProgress?.({
          status: 'metadata',
          total,
          processed,
          currentFile: m.title,
          message: `Fetching metadata for ${m.title}...`,
        });
      }
    });
  } finally {
    isEnrichingMetadata = false;
  }
}

export type MetadataProvider = 'all' | 'cinemeta' | 'imdb' | 'anilist' | 'tvmaze' | 'itunes';

export async function searchMetadataCandidates(
  queryTitle: string,
  kind: 'movie' | 'series' | 'anime',
  provider: MetadataProvider = 'all'
): Promise<MetadataCandidate[]> {
  const raw = queryTitle.trim();
  if (!raw) return [];
  const q = cleanSearchQuery(raw) || raw.replace(/[-_:]+/g, ' ').replace(/\s{2,}/g, ' ').trim();
  if (!q) return [];
  const imdbQ = q.replace(/[^\w\s]/g, ' ').replace(/\s{2,}/g, ' ').trim() || q;
  const cinemetaType = kind === 'movie' ? 'movie' : 'series';

  const fetchOpts = {
    headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36' },
    signal: AbortSignal.timeout(7000),
  };

  const want = (p: MetadataProvider) => provider === 'all' || provider === p;

  const fetchAniList = async (): Promise<MetadataCandidate[]> => {
    const out: MetadataCandidate[] = [];
    const gql = `
      query ($search: String) {
        Page(perPage: 6) {
          media(search: $search, type: ANIME, sort: SEARCH_MATCH) {
            id
            title { english romaji }
            description(asHtml: false)
            coverImage { extraLarge large }
            bannerImage
            genres
            seasonYear
            averageScore
          }
        }
      }
    `;
    try {
      const res = await fetch('https://graphql.anilist.co', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ query: gql, variables: { search: q } }),
        signal: AbortSignal.timeout(7000),
      });
      if (!res.ok) return out;
      const json = (await res.json()) as {
        data?: {
          Page?: {
            media?: Array<{
              id: number;
              title?: { english?: string; romaji?: string };
              description?: string;
              coverImage?: { extraLarge?: string; large?: string };
              bannerImage?: string;
              genres?: string[];
              seasonYear?: number;
              averageScore?: number;
            }>;
          };
        };
      };
      for (const m of json.data?.Page?.media || []) {
        out.push({
          id: `anilist-${m.id}`,
          title: m.title?.english || m.title?.romaji || q,
          year: m.seasonYear ?? null,
          poster_url: m.coverImage?.extraLarge || m.coverImage?.large || null,
          backdrop_url: m.bannerImage || m.coverImage?.extraLarge || null,
          logo_url: null,
          overview: stripHtml(m.description),
          genres: Array.isArray(m.genres) ? m.genres.slice(0, 3).join(', ') : null,
          rating: m.averageScore ? Number((m.averageScore / 10).toFixed(1)) : null,
          source: 'anilist',
        });
      }
    } catch {
      // Optional provider
    }
    return out;
  };

  const fetchImdb = async (): Promise<MetadataCandidate[]> => {
    const out: MetadataCandidate[] = [];
    const firstChar = /^[a-z0-9]/i.test(imdbQ) ? imdbQ[0].toLowerCase() : 'x';
    try {
      const imdbRes = await fetch(
        `https://v3.sg.media-imdb.com/suggestion/${firstChar}/${encodeURIComponent(imdbQ.toLowerCase())}.json`,
        fetchOpts
      );
      if (!imdbRes.ok) return out;
      const imdbJson = (await imdbRes.json()) as {
        d?: Array<{
          id?: string;
          l?: string;
          y?: number;
          i?: { imageUrl?: string };
        }>;
      };
      const items = (imdbJson.d || []).filter((it) => it.id && it.id.startsWith('tt') && it.i?.imageUrl).slice(0, 6);
      for (const it of items) {
        const poster = it.i?.imageUrl
          ? it.i.imageUrl.replace(/\._V1_.*\.jpg$/i, '._V1_UX500_.jpg')
          : null;
        out.push({
          id: it.id!,
          title: it.l || q,
          year: it.y ?? null,
          poster_url: poster,
          backdrop_url: null,
          logo_url: null,
          overview: null,
          genres: null,
          rating: null,
          source: 'imdb',
        });
      }
    } catch {
      // Optional provider (may fail SSL on some ISPs)
    }
    return out;
  };

  const fetchCinemeta = async (): Promise<MetadataCandidate[]> => {
    const out: MetadataCandidate[] = [];
    try {
      const catRes = await fetch(
        `https://v3-cinemeta.strem.io/catalog/${cinemetaType}/top/search=${encodeURIComponent(imdbQ)}.json`,
        fetchOpts
      );
      if (!catRes.ok) return out;
      const catJson = (await catRes.json()) as {
        metas?: Array<{
          id?: string;
          name?: string;
          poster?: string;
          background?: string;
          logo?: string;
          description?: string;
          genres?: string[];
          releaseInfo?: string;
          year?: number;
          imdbRating?: string | number;
        }>;
      };
      const metas = (catJson.metas || []).filter((m) => m.id && m.name).slice(0, 6);
      await Promise.all(
        metas.map(async (m) => {
          const yearMatch = String(m.releaseInfo || m.year || '').match(/\d{4}/);
          let candidate: MetadataCandidate = {
            id: m.id!,
            title: m.name || q,
            year: yearMatch ? parseInt(yearMatch[0], 10) : null,
            poster_url: m.poster || null,
            backdrop_url: m.background || null,
            logo_url: m.logo || null,
            overview: m.description || null,
            genres: Array.isArray(m.genres) ? m.genres.slice(0, 3).join(', ') : null,
            rating: m.imdbRating ? parseFloat(String(m.imdbRating)) || null : null,
            source: 'cinemeta',
          };
          if (!candidate.backdrop_url || !candidate.logo_url) {
            try {
              const metaRes = await fetch(
                `https://v3-cinemeta.strem.io/meta/${cinemetaType}/${m.id}.json`,
                fetchOpts
              );
              if (metaRes.ok) {
                const metaJson = (await metaRes.json()) as {
                  meta?: {
                    poster?: string;
                    background?: string;
                    logo?: string;
                    description?: string;
                    genres?: string[];
                    imdbRating?: string | number;
                  };
                };
                const cm = metaJson.meta;
                if (cm) {
                  candidate = {
                    ...candidate,
                    poster_url: candidate.poster_url || cm.poster || null,
                    backdrop_url: cm.background || candidate.backdrop_url,
                    logo_url: cm.logo || candidate.logo_url,
                    overview: cm.description || candidate.overview,
                    genres: Array.isArray(cm.genres) ? cm.genres.slice(0, 3).join(', ') : candidate.genres,
                    rating: cm.imdbRating ? parseFloat(String(cm.imdbRating)) || candidate.rating : candidate.rating,
                  };
                }
              }
            } catch {
              // Keep catalog fields
            }
          }
          out.push(candidate);
        })
      );
    } catch {
      // Optional provider
    }
    return out;
  };

  const fetchTvMaze = async (): Promise<MetadataCandidate[]> => {
    const out: MetadataCandidate[] = [];
    try {
      const tvRes = await fetch(
        `https://api.tvmaze.com/search/shows?q=${encodeURIComponent(imdbQ)}`,
        fetchOpts
      );
      if (!tvRes.ok) return out;
      const shows = (await tvRes.json()) as Array<{
        show?: {
          id: number;
          name: string;
          premiered?: string;
          summary?: string;
          genres?: string[];
          rating?: { average?: number | null };
          image?: { medium?: string; original?: string };
        };
      }>;
      for (const entry of shows.slice(0, 6)) {
        const s = entry.show;
        if (!s?.name) continue;
        const img = s.image?.original || s.image?.medium || null;
        out.push({
          id: `tvmaze-${s.id}`,
          title: s.name,
          year: s.premiered ? parseInt(s.premiered.slice(0, 4), 10) || null : null,
          poster_url: img,
          backdrop_url: img,
          logo_url: null,
          overview: stripHtml(s.summary),
          genres: Array.isArray(s.genres) ? s.genres.slice(0, 3).join(', ') : null,
          rating: s.rating?.average ?? null,
          source: 'tvmaze',
        });
      }
    } catch {
      // Optional provider
    }
    return out;
  };

  const fetchItunes = async (): Promise<MetadataCandidate[]> => {
    const out: MetadataCandidate[] = [];
    try {
      const itMedia = kind === 'movie' ? 'movie' : 'tvShow';
      const itRes = await fetch(
        `https://itunes.apple.com/search?term=${encodeURIComponent(imdbQ)}&media=${itMedia}&limit=6`,
        fetchOpts
      );
      if (!itRes.ok) return out;
      const itJson = (await itRes.json()) as {
        results?: Array<{
          trackId?: number;
          collectionId?: number;
          trackName?: string;
          collectionName?: string;
          releaseDate?: string;
          primaryGenreName?: string;
          longDescription?: string;
          artworkUrl100?: string;
        }>;
      };
      for (const r of itJson.results || []) {
        const title = r.trackName || r.collectionName;
        if (!title) continue;
        const art = r.artworkUrl100 ? r.artworkUrl100.replace(/100x100bb/i, '600x600bb') : null;
        out.push({
          id: `itunes-${r.trackId || r.collectionId || title}`,
          title,
          year: r.releaseDate ? parseInt(r.releaseDate.slice(0, 4), 10) || null : null,
          poster_url: art,
          backdrop_url: art,
          logo_url: null,
          overview: r.longDescription || null,
          genres: r.primaryGenreName || null,
          rating: null,
          source: 'itunes',
        });
      }
    } catch {
      // Optional provider
    }
    return out;
  };

  const tasks: Promise<MetadataCandidate[]>[] = [];
  if (want('cinemeta')) tasks.push(fetchCinemeta());
  if (want('imdb')) tasks.push(fetchImdb());
  if (want('anilist') && (provider === 'anilist' || kind === 'anime')) tasks.push(fetchAniList());
  if (want('tvmaze') && (provider === 'tvmaze' || kind !== 'movie')) tasks.push(fetchTvMaze());
  if (want('itunes') && (provider === 'itunes' || kind === 'movie')) tasks.push(fetchItunes());

  const settled = await Promise.allSettled(tasks);
  const seen = new Set<string>();
  const results: MetadataCandidate[] = [];
  for (const s of settled) {
    if (s.status !== 'fulfilled') continue;
    for (const c of s.value) {
      const k = `${c.source}:${c.id}`;
      if (!seen.has(k)) {
        seen.add(k);
        results.push(c);
      }
    }
  }
  return results;
}

export async function searchOnlineSubtitles(
  queryTitle: string,
  season?: number | null,
  episode?: number | null
): Promise<OnlineSubtitle[]> {
  const cleaned = cleanSearchQuery(queryTitle) || queryTitle.trim();
  if (!cleaned) return [];

  const candidates = [cleaned];
  const splitParts = cleaned.split(/\s+[-–:|]\s+/).map((p) => p.trim()).filter((p) => p.length >= 2);
  if (splitParts.length > 1) {
    candidates.push(...splitParts);
  }

  try {
    const isSeries = season != null && episode != null;
    let imdbId: string | undefined;

    for (const q of candidates) {
      const firstChar = /^[a-z0-9]/i.test(q) ? q[0].toLowerCase() : 'x';
      const imdbRes = await fetch(
        `https://v3.sg.media-imdb.com/suggestion/${firstChar}/${encodeURIComponent(q.toLowerCase())}.json`
      );
      if (!imdbRes.ok) continue;
      const imdbJson = (await imdbRes.json()) as {
        d?: Array<{ id?: string; qid?: string }>;
      };
      const match =
        (imdbJson.d || []).find(
          (it) =>
            it.id?.startsWith('tt') &&
            (isSeries
              ? it.qid === 'tvSeries' || it.qid === 'tvMiniSeries'
              : it.qid === 'movie' || it.qid === 'tvMovie')
        ) || (imdbJson.d || []).find((it) => it.id?.startsWith('tt'));

      if (match?.id) {
        imdbId = match.id;
        break;
      }
    }

    if (!imdbId) return [];

    const subUrl = isSeries
      ? `https://opensubtitles-v3.strem.io/subtitles/series/${imdbId}:${season}:${episode}.json`
      : `https://opensubtitles-v3.strem.io/subtitles/movie/${imdbId}.json`;

    const sRes = await fetch(subUrl);
    if (!sRes.ok) return [];
    const sJson = (await sRes.json()) as {
      subtitles?: Array<{ id?: string; url?: string; lang?: string; subtitleFileName?: string }>;
    };

    return (sJson.subtitles || [])
      .filter((s) => s.url && s.id)
      .slice(0, 20)
      .map((s) => ({
        id: String(s.id),
        url: String(s.url),
        lang: String(s.lang || 'eng'),
        fileName: String(s.subtitleFileName || `${s.lang || 'sub'}.srt`),
      }));
  } catch {
    return [];
  }
}
