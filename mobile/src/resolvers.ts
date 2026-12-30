import { MobileMediaItem } from './types';
import { cleanMobileTitle } from './utils';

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

export interface MobileMetadataCandidate {
  id: string;
  title: string;
  year: number | null;
  poster_url: string | null;
  backdrop_url: string | null;
  overview: string | null;
  genres: string | null;
}

async function fetchWithTimeout(url: string, timeoutMs = 4000, externalSignal?: AbortSignal): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const onAbort = () => controller.abort();
  externalSignal?.addEventListener('abort', onAbort);
  try {
    return await fetch(url, { signal: controller.signal });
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

export async function searchMobileMetadataCandidates(
  queryTitle: string,
  kind: 'movie' | 'series' = 'movie',
  options?: {
    onEnrich?: (updated: MobileMetadataCandidate) => void;
    signal?: AbortSignal;
  }
): Promise<MobileMetadataCandidate[]> {
  const q = cleanFixMatchQuery(queryTitle);
  if (!q) return [];

  const firstChar = /^[a-z0-9]/i.test(q) ? q[0].toLowerCase() : 'x';
  const res = await fetchWithTimeout(
    `https://v3.sg.media-imdb.com/suggestion/${firstChar}/${encodeURIComponent(q.toLowerCase())}.json`,
    4000,
    options?.signal
  );
  if (!res.ok) {
    throw new Error(`IMDb search HTTP ${res.status}`);
  }
  const json = (await res.json()) as {
    d?: Array<{ id?: string; l?: string; y?: number; qid?: string; i?: { imageUrl?: string } }>;
  };
  const raw = (json.d || []).filter((it) => it.id?.startsWith('tt')).slice(0, 6);

  const initial: MobileMetadataCandidate[] = raw.map((match) => {
    const poster = match.i?.imageUrl || null;
    return {
      id: match.id!,
      title: match.l || q,
      year: match.y || null,
      poster_url: poster,
      backdrop_url: poster,
      overview: null,
      genres: null,
    };
  });

  if (options?.onEnrich && initial.length > 0) {
    for (const base of initial) {
      void (async () => {
        try {
          const cRes = await fetchWithTimeout(
            `https://v3-cinemeta.strem.io/meta/${kind}/${base.id}.json`,
            4000,
            options.signal
          );
          if (!cRes.ok) return;
          const cJson = (await cRes.json()) as {
            meta?: {
              poster?: string;
              background?: string;
              description?: string;
              genres?: string[];
              releaseInfo?: string;
            };
          };
          const m = cJson.meta;
          if (!m) return;
          const poster = m.poster || base.poster_url;
          const backdrop = m.background || poster;
          options.onEnrich?.({
            ...base,
            poster_url: poster,
            backdrop_url: backdrop,
            overview: m.description || base.overview,
            genres: m.genres?.slice(0, 3).join(', ') || base.genres,
            year: base.year || (m.releaseInfo ? parseInt(m.releaseInfo, 10) || null : null),
          });
        } catch {
          // Cinemeta enrichment timeout/error leaves IMDb candidate intact
        }
      })();
    }
  }

  return initial;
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
