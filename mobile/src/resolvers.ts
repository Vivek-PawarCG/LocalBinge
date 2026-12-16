import { MobileMediaItem } from './types';

const TERABOX_HOSTS = ['terabox.com', '1024tera.com', 'teraboxapp.com', 'teraboxlink.com', 'mirrobox.com'];

export function isTeraBoxUrl(rawUrl: string): boolean {
  try {
    const u = new URL(rawUrl);
    return TERABOX_HOSTS.some((h) => u.hostname === h || u.hostname.endsWith(`.${h}`));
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
      title: meta?.name || match.l || q,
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

export async function fetchFromLanServer(lanUrl: string): Promise<MobileMediaItem[]> {
  const base = lanUrl.trim().replace(/\/+$/, '');
  if (!base) return [];
  const res = await fetch(`${base}/api/library?profileId=1`);
  if (!res.ok) throw new Error(`LAN server returned ${res.status}`);
  const data = (await res.json()) as {
    movies?: Array<Record<string, unknown>>;
    streams?: Array<Record<string, unknown>>;
  };
  const items: MobileMediaItem[] = [];
  for (const m of [...(data.movies || []), ...(data.streams || [])]) {
    const id = Number(m.id);
    const streamUrl = m.stream_url
      ? String(m.stream_url).startsWith('tg://')
        ? `${base}/tg-stream/${encodeURIComponent(String(m.stream_url).slice(5).split('/')[0])}/${String(m.stream_url).split('/').pop()}`
        : String(m.stream_url)
      : `${base}/stream/${id}`;
    items.push({
      id,
      title: String(m.title || 'Untitled'),
      media_type: (m.media_type as MobileMediaItem['media_type']) || 'movie',
      category: (m.category as MobileMediaItem['category']) || 'movie',
      stream_url: streamUrl,
      poster_url: (m.poster_url as string) || null,
      backdrop_url: (m.backdrop_url as string) || null,
      overview: (m.overview as string) || null,
      genres: (m.genres as string) || null,
      year: (m.year as number) || null,
      duration: Number(m.duration || 0),
      position: Number(m.position || 0),
      in_my_list: 0,
    });
  }
  return items;
}
