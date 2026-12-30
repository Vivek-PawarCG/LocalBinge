import { MobileMediaItem } from './types';
import { cleanMobileTitle } from './utils';
import { getSetting } from './storage';

const TERABOX_HOSTS = ['terabox.com', '1024tera.com', 'teraboxapp.com', 'teraboxlink.com', 'mirrobox.com'];
const DISKWALA_HOSTS = ['diskwala.com', 'www.diskwala.com', 'diskwala.in'];

export function isTeraBoxUrl(rawUrl: string): boolean {
  try {
    const u = new URL(rawUrl);
    return TERABOX_HOSTS.some((h) => u.hostname === h || u.hostname.endsWith(`.${h}`));
  } catch {
    return false;
  }
}

export function isDiskwalaUrl(rawUrl: string): boolean {
  try {
    const u = new URL(rawUrl);
    return DISKWALA_HOSTS.some((h) => u.hostname === h || u.hostname.endsWith(`.${h}`));
  } catch {
    return false;
  }
}

export async function resolveMobileStreamUrl(
  rawUrl: string,
  titleHint: string
): Promise<{ title: string; streamUrl: string }> {
  const clean = rawUrl.trim();
  if (isTeraBoxUrl(clean)) {
    const parsed = new URL(clean);
    const shortUrl = parsed.searchParams.get('surl') || parsed.pathname.split('/s/')[1]?.split('/')[0];
    if (shortUrl) {
      const infoUrl = `https://${parsed.hostname}/api/shorturlinfo?app_id=250528&shorturl=${encodeURIComponent(
        shortUrl
      )}&root=1`;
      const res = await fetch(infoUrl);
      if (res.ok) {
        const data = (await res.json()) as {
          errno?: number;
          list?: Array<{ server_filename?: string; dlink?: string; isdir?: number }>;
        };
        if (data.errno && data.errno !== 0) {
          throw new Error('TeraBox link requires login or verification.');
        }
        const file = (data.list || []).find((f) => f.isdir !== 1 && f.dlink);
        if (file?.dlink) {
          return {
            title: titleHint.trim() || file.server_filename || 'TeraBox Video',
            streamUrl: file.dlink,
          };
        }
      }
    }
  }

  // Diskwala share link -> extract direct stream URL
  if (isDiskwalaUrl(clean)) {
    const idMatch = clean.match(/diskwala\.[^/]+\/(?:app|file|s|v)\/([a-zA-Z0-9_-]+)/i);
    const fileId = idMatch?.[1] || '';
    const headers = {
      'User-Agent': 'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/126.0 Mobile Safari/537.36',
      Accept: 'application/json, text/html;q=0.9,*/*;q=0.8',
    };

    if (fileId) {
      const apiCandidates = [
        `https://www.diskwala.com/api/v1/file/info?id=${encodeURIComponent(fileId)}`,
        `https://www.diskwala.com/api/file/get_file_by_id?id=${encodeURIComponent(fileId)}`,
        `https://api.diskwala.com/api/v1/file/${encodeURIComponent(fileId)}`,
      ];
      for (const apiUrl of apiCandidates) {
        try {
          const res = await fetch(apiUrl, { headers });
          if (res.ok) {
            const text = await res.text();
            const directMatch = text.match(/https?:\/\/[^"'\s\\]+\.(?:mp4|m3u8|mkv|webm)(?:\?[^"'\s\\]*)?/i);
            const nameMatch = text.match(/"(?:file_name|fileName|title|name)"\s*:\s*"([^"]+)"/i);
            if (directMatch) {
              return {
                title: titleHint.trim() || nameMatch?.[1] || 'Diskwala Video',
                streamUrl: directMatch[0].replace(/\\\//g, '/'),
              };
            }
          }
        } catch {
          // try next endpoint
        }
      }
    }

    try {
      const pageRes = await fetch(clean, { headers });
      if (pageRes.ok) {
        const html = await pageRes.text();
        const ogTitle = html.match(/<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']+)["']/i)?.[1];
        const videoMatch =
          html.match(/https?:\/\/[^"'\s\\<>]+\.(?:mp4|m3u8|mkv|webm)(?:\?[^"'\s\\<>]*)?/i) ||
          html.match(/"(?:streamUrl|videoUrl|downloadUrl|download_url|fileUrl|url)"\s*:\s*"(https?:[^"]+)"/i);
        const resolvedUrl = (videoMatch?.[1] || videoMatch?.[0] || '').replace(/\\\//g, '/');
        if (resolvedUrl && !isDiskwalaUrl(resolvedUrl)) {
          return {
            title: titleHint.trim() || ogTitle || 'Diskwala Video',
            streamUrl: resolvedUrl,
          };
        }
      }
    } catch {
      // fall through to error
    }

    throw new Error('Diskwala link could not be resolved to a direct video stream (may require browser verification).');
  }

  // Google Drive share link -> direct download/stream URL
  const driveMatch = clean.match(/drive\.google\.com\/file\/d\/([^/]+)/i);
  if (driveMatch) {
    return {
      title: titleHint.trim() || 'Google Drive Video',
      streamUrl: `https://drive.google.com/uc?export=download&id=${driveMatch[1]}`,
    };
  }

  return { title: titleHint.trim() || 'Stream Video', streamUrl: clean };
}

export async function fetchMobileMetadata(
  queryTitle: string,
  kind: 'movie' | 'series' = 'movie'
): Promise<{
  title: string;
  poster_url: string | null;
  backdrop_url: string | null;
  overview: string | null;
  genres: string | null;
  year: number | null;
} | null> {
  const q = queryTitle.trim();
  if (!q) return null;
  try {
    const firstChar = /^[a-z0-9]/i.test(q) ? q[0].toLowerCase() : 'x';
    const res = await fetch(
      `https://v3.sg.media-imdb.com/suggestion/${firstChar}/${encodeURIComponent(q.toLowerCase())}.json`
    );
    if (!res.ok) return null;
    const json = (await res.json()) as {
      d?: Array<{ id?: string; l?: string; y?: number; qid?: string; i?: { imageUrl?: string } }>;
    };
    const match =
      (json.d || []).find(
        (it) =>
          it.id?.startsWith('tt') &&
          (kind === 'series'
            ? it.qid === 'tvSeries' || it.qid === 'tvMiniSeries'
            : it.qid === 'movie' || it.qid === 'tvMovie')
      ) || (json.d || []).find((it) => it.id?.startsWith('tt'));
    if (!match?.id) return null;

    const cRes = await fetch(
      `https://v3-cinemeta.strem.io/meta/${kind}/${match.id}.json`
    );
    const meta = cRes.ok
      ? ((await cRes.json()) as {
          meta?: {
            name?: string;
            poster?: string;
            background?: string;
            description?: string;
            genres?: string[];
            releaseInfo?: string;
          };
        }).meta
      : null;

    return {
      title: match.l || meta?.name || q,
      poster_url: meta?.poster || match.i?.imageUrl || null,
      backdrop_url: meta?.background || meta?.poster || match.i?.imageUrl || null,
      overview: meta?.description || null,
      genres: meta?.genres?.slice(0, 3).join(', ') || null,
      year: match.y || (meta?.releaseInfo ? parseInt(meta.releaseInfo, 10) || null : null),
    };
  } catch {
    return null;
  }
}

export type FixMatchSource = 'imdb' | 'cinemeta' | 'tvmaze' | 'anilist' | 'tmdb' | 'omdb';

export const FIX_MATCH_SOURCE_LABELS: Record<FixMatchSource, string> = {
  imdb: 'IMDb',
  cinemeta: 'Cinemeta',
  tvmaze: 'TVMaze',
  anilist: 'AniList',
  tmdb: 'TMDB',
  omdb: 'OMDb',
};

export interface MobileMetadataCandidate {
  id: string;
  imdbId?: string | null;
  title: string;
  year: number | null;
  poster_url: string | null;
  backdrop_url: string | null;
  overview: string | null;
  genres: string | null;
  source: FixMatchSource;
  sources: FixMatchSource[];
  mediaType?: 'movie' | 'series' | 'anime';
}

export interface MultiSourceSearchResult {
  candidates: MobileMetadataCandidate[];
  failedSources: Array<{ source: FixMatchSource; label: string; reason: string }>;
  succeededSources: FixMatchSource[];
  availableSources: FixMatchSource[];
}

const SOURCE_ORDER: Record<FixMatchSource, number> = {
  imdb: 0,
  cinemeta: 1,
  tmdb: 2,
  omdb: 3,
  tvmaze: 4,
  anilist: 5,
};

const BROWSER_HEADERS = {
  'User-Agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
  Accept: 'application/json',
};

async function fetchWithTimeout(
  url: string,
  timeoutMs = 5000,
  externalSignal?: AbortSignal,
  init?: RequestInit
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const onAbort = () => controller.abort();
  externalSignal?.addEventListener('abort', onAbort);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
    externalSignal?.removeEventListener('abort', onAbort);
  }
}

export function cleanFixMatchQuery(raw: string): string {
  const cleaned = cleanMobileTitle(raw)
    .replace(/\bS\d{1,2}\s*E\d{1,3}\b.*$/i, '')
    .replace(/\b(?:season|seasson)\s*\d+\b.*$/i, '')
    .replace(/\b(?:episode|ep)\.?\s*\d+\b.*$/i, '')
    .replace(/\(\s*(?:19|20)\d{2}\s*\)/g, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
  if (!cleaned || /^untitled$/i.test(cleaned)) return '';
  return cleaned;
}

function normalizeTitleKey(title: string): string {
  return title.toLowerCase().replace(/[^a-z0-9]+/g, '');
}

function stripHtml(html: string | null | undefined): string | null {
  if (!html) return null;
  const text = html.replace(/<[^>]*>/g, ' ').replace(/\s{2,}/g, ' ').trim();
  return text || null;
}

async function searchImdbSource(q: string, signal?: AbortSignal): Promise<MobileMetadataCandidate[]> {
  const res = await fetchWithTimeout(
    `https://v3.sg.media-imdb.com/suggestion/x/${encodeURIComponent(q.toLowerCase())}.json`,
    5000,
    signal,
    { headers: BROWSER_HEADERS }
  );
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const json = (await res.json()) as {
    d?: Array<{ id?: string; l?: string; y?: number; qid?: string; i?: { imageUrl?: string } }>;
  };
  return (json.d || [])
    .filter((it) => it.id?.startsWith('tt'))
    .slice(0, 8)
    .map((match) => {
      const poster = match.i?.imageUrl || null;
      return {
        id: match.id!,
        imdbId: match.id!,
        title: match.l || q,
        year: match.y || null,
        poster_url: poster,
        backdrop_url: poster,
        overview: null,
        genres: null,
        source: 'imdb' as const,
        sources: ['imdb' as const],
        mediaType: match.qid === 'tvSeries' || match.qid === 'tvMiniSeries' ? ('series' as const) : ('movie' as const),
      };
    });
}

async function searchCinemetaSource(
  q: string,
  kind: 'movie' | 'series',
  signal?: AbortSignal
): Promise<MobileMetadataCandidate[]> {
  const enc = encodeURIComponent(q);
  const endpoints: Array<{ type: 'movie' | 'series'; url: string }> =
    kind === 'series'
      ? [
          { type: 'series', url: `https://v3-cinemeta.strem.io/catalog/series/top/search=${enc}.json` },
          { type: 'movie', url: `https://v3-cinemeta.strem.io/catalog/movie/top/search=${enc}.json` },
        ]
      : [
          { type: 'movie', url: `https://v3-cinemeta.strem.io/catalog/movie/top/search=${enc}.json` },
          { type: 'series', url: `https://v3-cinemeta.strem.io/catalog/series/top/search=${enc}.json` },
        ];

  const settled = await Promise.allSettled(
    endpoints.map(async (ep) => {
      const res = await fetchWithTimeout(ep.url, 5000, signal, {
        headers: { Accept: 'application/json' },
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json = (await res.json()) as {
        metas?: Array<{
          id?: string;
          imdb_id?: string;
          name?: string;
          releaseInfo?: string;
          poster?: string;
          background?: string;
          description?: string;
          genres?: string[];
        }>;
      };
      return (json.metas || []).slice(0, 8).map((m): MobileMetadataCandidate => {
        const imdbId = m.imdb_id?.startsWith('tt')
          ? m.imdb_id
          : m.id?.startsWith('tt')
            ? m.id
            : null;
        const yearNum = m.releaseInfo ? parseInt(m.releaseInfo, 10) || null : null;
        const poster = m.poster || null;
        return {
          id: imdbId || m.id || `cm_${ep.type}_${m.name || q}`,
          imdbId,
          title: m.name || q,
          year: yearNum,
          poster_url: poster,
          backdrop_url: m.background || poster,
          overview: m.description || null,
          genres: m.genres?.slice(0, 3).join(', ') || null,
          source: 'cinemeta',
          sources: ['cinemeta'],
          mediaType: ep.type,
        };
      });
    })
  );

  const merged: MobileMetadataCandidate[] = [];
  let anySucceeded = false;
  let firstErr: unknown = null;
  for (const r of settled) {
    if (r.status === 'fulfilled') {
      anySucceeded = true;
      merged.push(...r.value);
    } else if (!firstErr) {
      firstErr = r.reason;
    }
  }
  if (!anySucceeded) {
    throw firstErr instanceof Error ? firstErr : new Error('Cinemeta unreachable');
  }
  return merged;
}

async function searchTvMazeSource(q: string, signal?: AbortSignal): Promise<MobileMetadataCandidate[]> {
  const res = await fetchWithTimeout(
    `https://api.tvmaze.com/search/shows?q=${encodeURIComponent(q)}`,
    5000,
    signal,
    { headers: { Accept: 'application/json' } }
  );
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const json = (await res.json()) as Array<{
    show?: {
      id?: number;
      name?: string;
      premiered?: string | null;
      genres?: string[];
      image?: { original?: string; medium?: string } | null;
      summary?: string | null;
      externals?: { imdb?: string | null } | null;
    };
  }>;
  return (json || [])
    .slice(0, 8)
    .filter((row) => row.show?.name)
    .map((row) => {
      const s = row.show!;
      const imdbId = s.externals?.imdb?.startsWith('tt') ? s.externals.imdb : null;
      const poster = s.image?.original || s.image?.medium || null;
      const year = s.premiered ? parseInt(s.premiered.slice(0, 4), 10) || null : null;
      return {
        id: imdbId || `tvmaze_${s.id}`,
        imdbId,
        title: s.name!,
        year,
        poster_url: poster,
        backdrop_url: poster,
        overview: stripHtml(s.summary),
        genres: s.genres?.slice(0, 3).join(', ') || null,
        source: 'tvmaze' as const,
        sources: ['tvmaze' as const],
        mediaType: 'series' as const,
      };
    });
}

async function searchAniListSource(q: string, signal?: AbortSignal): Promise<MobileMetadataCandidate[]> {
  const query = `query ($search: String) {
    Page(perPage: 8) {
      media(search: $search, type: ANIME) {
        id
        title { romaji english }
        coverImage { extraLarge large }
        bannerImage
        seasonYear
        genres
        description(asHtml: false)
      }
    }
  }`;
  const res = await fetchWithTimeout('https://graphql.anilist.co', 5000, signal, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({ query, variables: { search: q } }),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const json = (await res.json()) as {
    data?: {
      Page?: {
        media?: Array<{
          id?: number;
          title?: { romaji?: string | null; english?: string | null };
          coverImage?: { extraLarge?: string | null; large?: string | null };
          bannerImage?: string | null;
          seasonYear?: number | null;
          genres?: string[];
          description?: string | null;
        }>;
      };
    };
  };
  return (json.data?.Page?.media || []).map((m) => {
    const poster = m.coverImage?.extraLarge || m.coverImage?.large || null;
    return {
      id: `anilist_${m.id}`,
      imdbId: null,
      title: m.title?.english || m.title?.romaji || q,
      year: m.seasonYear || null,
      poster_url: poster,
      backdrop_url: m.bannerImage || poster,
      overview: stripHtml(m.description),
      genres: m.genres?.slice(0, 3).join(', ') || null,
      source: 'anilist' as const,
      sources: ['anilist' as const],
      mediaType: 'anime' as const,
    };
  });
}

async function searchTmdbSource(
  q: string,
  apiKey: string,
  signal?: AbortSignal
): Promise<MobileMetadataCandidate[]> {
  const res = await fetchWithTimeout(
    `https://api.themoviedb.org/3/search/multi?api_key=${encodeURIComponent(apiKey)}&query=${encodeURIComponent(q)}`,
    5000,
    signal,
    { headers: { Accept: 'application/json' } }
  );
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const json = (await res.json()) as {
    results?: Array<{
      id?: number;
      media_type?: string;
      title?: string;
      name?: string;
      release_date?: string;
      first_air_date?: string;
      poster_path?: string | null;
      backdrop_path?: string | null;
      overview?: string | null;
    }>;
  };
  return (json.results || [])
    .filter((r) => r.media_type === 'movie' || r.media_type === 'tv')
    .slice(0, 8)
    .map((r) => {
      const date = r.release_date || r.first_air_date || '';
      const poster = r.poster_path ? `https://image.tmdb.org/t/p/w500${r.poster_path}` : null;
      const backdrop = r.backdrop_path ? `https://image.tmdb.org/t/p/w780${r.backdrop_path}` : poster;
      return {
        id: `tmdb_${r.id}`,
        imdbId: null,
        title: r.title || r.name || q,
        year: date ? parseInt(date.slice(0, 4), 10) || null : null,
        poster_url: poster,
        backdrop_url: backdrop,
        overview: r.overview || null,
        genres: null,
        source: 'tmdb' as const,
        sources: ['tmdb' as const],
        mediaType: r.media_type === 'tv' ? ('series' as const) : ('movie' as const),
      };
    });
}

async function searchOmdbSource(
  q: string,
  apiKey: string,
  signal?: AbortSignal
): Promise<MobileMetadataCandidate[]> {
  const res = await fetchWithTimeout(
    `https://www.omdbapi.com/?apikey=${encodeURIComponent(apiKey)}&s=${encodeURIComponent(q)}`,
    5000,
    signal,
    { headers: { Accept: 'application/json' } }
  );
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const json = (await res.json()) as {
    Response?: string;
    Error?: string;
    Search?: Array<{
      Title?: string;
      Year?: string;
      imdbID?: string;
      Type?: string;
      Poster?: string;
    }>;
  };
  if (json.Response === 'False' && !json.Search) {
    if (json.Error && !/not found/i.test(json.Error)) {
      throw new Error(json.Error);
    }
    return [];
  }
  return (json.Search || []).slice(0, 8).map((r) => {
    const imdbId = r.imdbID?.startsWith('tt') ? r.imdbID : null;
    const poster = r.Poster && r.Poster !== 'N/A' ? r.Poster : null;
    return {
      id: imdbId || `omdb_${r.Title || q}`,
      imdbId,
      title: r.Title || q,
      year: r.Year ? parseInt(r.Year, 10) || null : null,
      poster_url: poster,
      backdrop_url: poster,
      overview: null,
      genres: null,
      source: 'omdb' as const,
      sources: ['omdb' as const],
      mediaType: r.Type === 'series' ? ('series' as const) : ('movie' as const),
    };
  });
}

export async function searchMobileMetadataCandidates(
  queryTitle: string,
  kind: 'movie' | 'series' = 'movie',
  options?: {
    hintYear?: number | null;
    signal?: AbortSignal;
  }
): Promise<MultiSourceSearchResult> {
  const q = cleanFixMatchQuery(queryTitle);
  if (!q) {
    return {
      candidates: [],
      failedSources: [],
      succeededSources: [],
      availableSources: kind === 'series' ? ['imdb', 'cinemeta', 'tvmaze', 'anilist'] : ['imdb', 'cinemeta', 'anilist'],
    };
  }

  const [tmdbKey, omdbKey] = await Promise.all([
    getSetting('tmdb_api_key').catch(() => ''),
    getSetting('omdb_api_key').catch(() => ''),
  ]);

  const tasks: Array<{
    source: FixMatchSource;
    run: () => Promise<MobileMetadataCandidate[]>;
  }> = [
    { source: 'imdb', run: () => searchImdbSource(q, options?.signal) },
    { source: 'cinemeta', run: () => searchCinemetaSource(q, kind, options?.signal) },
  ];
  if (kind === 'series') {
    tasks.push({ source: 'tvmaze', run: () => searchTvMazeSource(q, options?.signal) });
  }
  tasks.push({ source: 'anilist', run: () => searchAniListSource(q, options?.signal) });
  if (tmdbKey.trim()) {
    tasks.push({ source: 'tmdb', run: () => searchTmdbSource(q, tmdbKey.trim(), options?.signal) });
  }
  if (omdbKey.trim()) {
    tasks.push({ source: 'omdb', run: () => searchOmdbSource(q, omdbKey.trim(), options?.signal) });
  }

  const availableSources = tasks.map((t) => t.source);
  const settled = await Promise.allSettled(tasks.map((t) => t.run()));

  if (options?.signal?.aborted) {
    throw new Error('Search aborted');
  }

  const succeededSources: FixMatchSource[] = [];
  const failedSources: Array<{ source: FixMatchSource; label: string; reason: string }> = [];
  const rawAll: MobileMetadataCandidate[] = [];

  settled.forEach((res, idx) => {
    const src = tasks[idx].source;
    if (res.status === 'fulfilled') {
      succeededSources.push(src);
      rawAll.push(...res.value);
    } else {
      const reason = res.reason instanceof Error ? res.reason.message : 'unreachable';
      failedSources.push({
        source: src,
        label: FIX_MATCH_SOURCE_LABELS[src],
        reason: /abort|timeout/i.test(reason) ? 'timed out' : 'unreachable',
      });
    }
  });

  // Dedupe by IMDb id, fallback to normalized title + year
  const deduped: MobileMetadataCandidate[] = [];
  const byImdb = new Map<string, MobileMetadataCandidate>();
  const byTitleYear = new Map<string, MobileMetadataCandidate>();

  for (const item of rawAll) {
    const titleKey = `${normalizeTitleKey(item.title)}|${item.year ?? ''}`;
    const existing =
      (item.imdbId ? byImdb.get(item.imdbId) : undefined) || byTitleYear.get(titleKey);

    if (existing) {
      if (!existing.sources.includes(item.source)) {
        existing.sources.push(item.source);
      }
      if (!existing.imdbId && item.imdbId) {
        existing.imdbId = item.imdbId;
        byImdb.set(item.imdbId, existing);
      }
      if (!existing.poster_url && item.poster_url) existing.poster_url = item.poster_url;
      if (!existing.backdrop_url && item.backdrop_url) existing.backdrop_url = item.backdrop_url;
      if (!existing.overview && item.overview) existing.overview = item.overview;
      if (!existing.genres && item.genres) existing.genres = item.genres;
      if (!existing.year && item.year) existing.year = item.year;
    } else {
      const clone: MobileMetadataCandidate = { ...item, sources: [...item.sources] };
      deduped.push(clone);
      if (clone.imdbId) byImdb.set(clone.imdbId, clone);
      byTitleYear.set(titleKey, clone);
    }
  }

  // Rank: exact title match first, then year match, then source order
  const normQ = normalizeTitleKey(q);
  const hintYear = options?.hintYear || null;

  const titleMatchScore = (title: string): number => {
    const n = normalizeTitleKey(title);
    if (n === normQ) return 0;
    if (n.startsWith(normQ)) return 1;
    if (n.includes(normQ)) return 2;
    return 3;
  };

  deduped.sort((a, b) => {
    const ta = titleMatchScore(a.title);
    const tb = titleMatchScore(b.title);
    if (ta !== tb) return ta - tb;

    if (hintYear) {
      const ya = a.year === hintYear ? 0 : 1;
      const yb = b.year === hintYear ? 0 : 1;
      if (ya !== yb) return ya - yb;
    }

    const sa = SOURCE_ORDER[a.source] ?? 99;
    const sb = SOURCE_ORDER[b.source] ?? 99;
    return sa - sb;
  });

  return {
    candidates: deduped,
    failedSources,
    succeededSources,
    availableSources,
  };
}

export async function enrichCandidateByImdbId(
  candidate: MobileMetadataCandidate,
  fallbackKind: 'movie' | 'series' = 'movie'
): Promise<MobileMetadataCandidate> {
  if ((candidate.overview && candidate.genres) || !candidate.imdbId) {
    return candidate;
  }
  const kind =
    candidate.mediaType === 'series'
      ? 'series'
      : candidate.mediaType === 'movie'
        ? 'movie'
        : fallbackKind;
  try {
    const res = await fetchWithTimeout(
      `https://v3-cinemeta.strem.io/meta/${kind}/${candidate.imdbId}.json`,
      3500,
      undefined,
      { headers: { Accept: 'application/json' } }
    );
    if (!res.ok) return candidate;
    const json = (await res.json()) as {
      meta?: {
        poster?: string;
        background?: string;
        description?: string;
        genres?: string[];
        releaseInfo?: string;
      };
    };
    const m = json.meta;
    if (!m) return candidate;
    const poster = candidate.poster_url || m.poster || null;
    return {
      ...candidate,
      poster_url: poster,
      backdrop_url: candidate.backdrop_url || m.background || poster,
      overview: candidate.overview || m.description || null,
      genres: candidate.genres || m.genres?.slice(0, 3).join(', ') || null,
      year: candidate.year || (m.releaseInfo ? parseInt(m.releaseInfo, 10) || null : null),
    };
  } catch {
    return candidate;
  }
}

export async function fetchFromLanServer(lanUrl: string): Promise<Array<Omit<MobileMediaItem, 'id' | 'position' | 'in_my_list'> & { position?: number }>> {
  const base = lanUrl.trim().replace(/\/+$/, '');
  if (!base) return [];
  const res = await fetch(`${base}/api/library?profileId=1`);
  if (!res.ok) throw new Error(`LAN server returned ${res.status}`);
  const data = (await res.json()) as {
    series?: Array<Record<string, unknown>>;
    movies?: Array<Record<string, unknown>>;
    streams?: Array<Record<string, unknown>>;
  };
  const items: Array<Omit<MobileMediaItem, 'id' | 'position' | 'in_my_list'> & { position?: number }> = [];

  const toStreamUrl = (m: Record<string, unknown>, id: number) =>
    m.stream_url
      ? String(m.stream_url).startsWith('tg://')
        ? `${base}/tg-stream/${encodeURIComponent(String(m.stream_url).slice(5).split('/')[0])}/${String(m.stream_url).split('/').pop()}`
        : String(m.stream_url)
      : `${base}/stream/${id}`;

  for (const m of [...(data.movies || []), ...(data.streams || [])]) {
    const id = Number(m.id);
    items.push({
      title: String(m.title || 'Untitled'),
      media_type: (m.media_type as MobileMediaItem['media_type']) || 'movie',
      category: (m.category as MobileMediaItem['category']) || 'movie',
      stream_url: toStreamUrl(m, id),
      poster_url: (m.poster_url as string) || null,
      backdrop_url: (m.backdrop_url as string) || null,
      overview: (m.overview as string) || null,
      genres: (m.genres as string) || null,
      year: (m.year as number) || null,
      duration: Number(m.duration || 0),
      position: Number(m.position || 0),
    });
  }

  for (const s of data.series || []) {
    const sid = Number(s.id);
    try {
      const sRes = await fetch(`${base}/api/series/${sid}?profileId=1`);
      if (!sRes.ok) continue;
      const sData = (await sRes.json()) as { episodes?: Array<Record<string, unknown>> };
      for (const ep of sData.episodes || []) {
        const epId = Number(ep.id);
        items.push({
          title: String(ep.title || `${s.title} S${ep.season_number || 1}E${ep.episode_number || 1}`),
          media_type: 'episode',
          category: (s.category as MobileMediaItem['category']) === 'anime' ? 'anime' : 'series',
          stream_url: toStreamUrl(ep, epId),
          poster_url: (s.poster_url as string) || (ep.poster_url as string) || null,
          backdrop_url: (s.backdrop_url as string) || (s.poster_url as string) || null,
          overview: (s.overview as string) || null,
          genres: (s.genres as string) || null,
          year: (s.year as number) || null,
          duration: Number(ep.duration || 0),
          position: Number(ep.position || 0),
          series_title: String(s.title || 'Series'),
          season_number: ep.season_number ? Number(ep.season_number) : 1,
          episode_number: ep.episode_number ? Number(ep.episode_number) : 1,
        });
      }
    } catch {
      // skip unreachable series
    }
  }

  return items;
}
