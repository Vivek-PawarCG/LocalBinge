import { getSetting, setSetting } from './storage';

const TB_ORIGINS = [
  'https://www.1024terabox.com',
  'https://www.terabox.com',
  'https://www.1024tera.com',
];

const DEFAULT_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

const VIDEO_EXTS = ['.mp4', '.mkv', '.avi', '.mov', '.webm', '.m4v', '.ts', '.flv'];

let preferredOrigin = TB_ORIGINS[0];
const jsTokenCache = new Map<string, string>();

export interface MobileTbStatus {
  connected: boolean;
  quotaUsed?: number;
  quotaTotal?: number;
  ndus?: string;
}

export interface MobileTbEntry {
  fsId: string;
  path: string;
  name: string;
  isDir: boolean;
  size: number;
  thumbnailUrl: string | null;
}

export interface MobileTbResolvedStream {
  uri: string;
  headers: Record<string, string>;
  fileName: string;
  isHls?: boolean;
  thumbnailUrl?: string | null;
  size?: number;
}

export function isTeraBoxShareUrl(url: string): boolean {
  return /^https?:\/\/(?:www\.)?(?:terabox|1024terabox|1024tera|teraboxapp|terasharelink|nephobox|freeterabox|4funbox|momerybox)\.[a-z.]+\/s\//i.test(
    url.trim()
  );
}

export function extractTeraBoxShortUrl(rawUrl: string): string | null {
  const m = rawUrl.trim().match(/\/s\/([A-Za-z0-9_-]+)/);
  return m ? m[1] : null;
}

export async function resolveTeraBoxShareUrl(
  profileId: string,
  shareUrl: string
): Promise<MobileTbResolvedStream | null> {
  const shorturl = extractTeraBoxShortUrl(shareUrl);
  if (!shorturl) return null;
  const ndus = await getSavedNdus(profileId);
  const cookieHeader = ndus ? `ndus=${ndus}` : '';

  for (const origin of getOrderedOrigins()) {
    try {
      const headers: Record<string, string> = {
        'User-Agent': DEFAULT_UA,
        Referer: `${origin}/sharing/link?surl=${encodeURIComponent(shorturl)}`,
      };
      if (cookieHeader) headers.Cookie = cookieHeader;

      // Step 1: fetch share info (root=1)
      const infoRes = await fetch(
        `${origin}/api/shorturlinfo?app_id=250528&web=1&channel=dubox&clienttype=0&shorturl=${encodeURIComponent(shorturl)}&root=1`,
        { headers }
      );
      if (!infoRes.ok) continue;
      const infoJson = (await infoRes.json()) as {
        errno?: number;
        shareid?: number | string;
        uk?: number | string;
        list?: Array<{
          fs_id?: number | string;
          server_filename?: string;
          isdir?: number;
          size?: number;
          dlink?: string;
          thumbs?: { url3?: string; url1?: string };
        }>;
      };
      if (infoJson.errno !== 0 || !infoJson.list?.length) continue;

      let candidate = infoJson.list.find((it) => it.isdir !== 1 && isVideoFile(it.server_filename || '')) ||
        infoJson.list.find((it) => it.isdir !== 1);
      if (!candidate) continue;

      if (candidate.dlink) {
        preferredOrigin = origin;
        return {
          uri: candidate.dlink,
          fileName: candidate.server_filename || 'video.mp4',
          isHls: candidate.dlink.toLowerCase().includes('.m3u8'),
          thumbnailUrl: candidate.thumbs?.url3 || candidate.thumbs?.url1 || null,
          size: Number(candidate.size || 0),
          headers,
        };
      }

      // Step 2: if no dlink directly, try /share/streaming (M3U8) and verify it returns #EXTM3U
      if (infoJson.shareid && infoJson.uk && candidate.fs_id) {
        const m3u8Url = `${origin}/share/streaming?app_id=250528&web=1&channel=dubox&clienttype=0&uk=${encodeURIComponent(
          String(infoJson.uk)
        )}&shareid=${encodeURIComponent(String(infoJson.shareid))}&type=M3U8_AUTO_480&fid=${encodeURIComponent(
          String(candidate.fs_id)
        )}`;
        const probe = await fetch(m3u8Url, { headers }).catch(() => null);
        if (probe && probe.ok) {
          const text = await probe.text().catch(() => '');
          if (text.trimStart().startsWith('#EXTM3U')) {
            preferredOrigin = origin;
            return {
              uri: m3u8Url,
              fileName: candidate.server_filename || 'video.mp4',
              isHls: true,
              thumbnailUrl: candidate.thumbs?.url3 || candidate.thumbs?.url1 || null,
              size: Number(candidate.size || 0),
              headers,
            };
          }
        }
      }
    } catch {
      // try next origin
    }
  }
  return null;
}

function ndusKey(profileId: string): string {
  return `terabox_ndus_p${profileId || '1'}`;
}

export function cloudPinKey(profileId: string): string {
  return `terabox_pin_p${profileId || '1'}`;
}

export function extractNdusToken(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const match = trimmed.match(/(?:^|;\s*)ndus=([^;\s]+)/i);
  if (match) return match[1].trim();
  if (!trimmed.includes('=') && !trimmed.includes(' ')) {
    return trimmed;
  }
  return null;
}

export async function getSavedNdus(profileId: string): Promise<string> {
  return (await getSetting(ndusKey(profileId))) || '';
}

export async function saveNdus(profileId: string, rawCookie: string): Promise<string> {
  const token = extractNdusToken(rawCookie);
  if (!token) {
    throw new Error('Could not find a valid ndus cookie value.');
  }
  const trimmed = rawCookie.trim();
  const toStore = trimmed.includes('ndus=') && trimmed.includes(';') ? trimmed : token;
  jsTokenCache.clear();
  await setSetting(ndusKey(profileId), toStore);
  return toStore;
}

export async function clearNdus(profileId: string): Promise<void> {
  jsTokenCache.clear();
  await setSetting(ndusKey(profileId), '');
}

export async function getSavedCloudPin(profileId: string): Promise<string> {
  return (await getSetting(cloudPinKey(profileId))) || '';
}

export async function saveCloudPin(profileId: string, pin: string): Promise<void> {
  await setSetting(cloudPinKey(profileId), pin.trim());
}

export function formatBytes(bytes?: number): string {
  if (!bytes || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let idx = 0;
  let val = bytes;
  while (val >= 1024 && idx < units.length - 1) {
    val /= 1024;
    idx += 1;
  }
  return `${val.toFixed(idx >= 3 ? 1 : 0)} ${units[idx]}`;
}

export function cleanTbTitle(rawName: string): string {
  return (
    rawName
      .replace(/\.[^.]+$/, '')
      .replace(/@[A-Za-z0-9_]+/g, ' ')
      .replace(/\[[^\]]*\]/g, ' ')
      .replace(/[._]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim() || rawName
  );
}

export function buildOwnTeraBoxUri(fsId: string, filePath: string): string {
  return `terabox-own://${encodeURIComponent(fsId)}?path=${encodeURIComponent(filePath)}`;
}

export function parseOwnTeraBoxUri(uri: string): { fsId: string; path: string } | null {
  if (!uri.startsWith('terabox-own://')) return null;
  const rest = uri.slice('terabox-own://'.length);
  const [rawFsId, query] = rest.split('?');
  const params = new URLSearchParams(query || '');
  return {
    fsId: decodeURIComponent(rawFsId || ''),
    path: params.get('path') ? decodeURIComponent(params.get('path')!) : '',
  };
}

function isVideoFile(name: string): boolean {
  const lower = name.toLowerCase();
  return VIDEO_EXTS.some((ext) => lower.endsWith(ext));
}

function getOrderedOrigins(): string[] {
  return Array.from(new Set([preferredOrigin, ...TB_ORIGINS]));
}

async function fetchJsToken(origin: string, ndus: string): Promise<string> {
  const cacheKey = `${origin}::${ndus.slice(0, 16)}`;
  const cached = jsTokenCache.get(cacheKey);
  if (cached) return cached;
  try {
    const res = await fetch(`${origin}/main`, {
      headers: {
        'User-Agent': DEFAULT_UA,
        Cookie: ndus.includes('=') ? ndus : `ndus=${ndus}`,
        Referer: `${origin}/`,
      },
    });
    if (!res.ok) return '';
    const html = await res.text();
    const patterns = [
      /fn\("([a-fA-F0-9]{64,})"\)/,
      /fn%28%22([a-fA-F0-9]{64,})%22%29/,
      /jsToken['"]?\s*[:=]\s*['"]([a-fA-F0-9]{64,})['"]/,
    ];
    for (const re of patterns) {
      const m = html.match(re);
      if (m?.[1]) {
        jsTokenCache.set(cacheKey, m[1]);
        return m[1];
      }
    }
  } catch {
    // Ignore
  }
  return '';
}

function withJsToken(apiPath: string, jsToken: string): string {
  let out = apiPath;
  if (!out.includes('channel=')) {
    out += `${out.includes('?') ? '&' : '?'}channel=dubox`;
  }
  if (jsToken && !out.includes('jsToken=')) {
    out += `${out.includes('?') ? '&' : '?'}jsToken=${encodeURIComponent(jsToken)}`;
  }
  return out;
}

async function tbFetchJson<T>(
  profileId: string,
  apiPath: string
): Promise<{ data: T | null; origin: string; lastErrno?: number }> {
  const ndus = await getSavedNdus(profileId);
  if (!ndus) return { data: null, origin: preferredOrigin };
  const cookieHeader = ndus.includes('=') ? ndus : `ndus=${ndus}`;
  let lastErrno: number | undefined;

  for (const origin of getOrderedOrigins()) {
    try {
      const jsToken = await fetchJsToken(origin, ndus);
      const fullPath = withJsToken(apiPath, jsToken);
      const res = await fetch(`${origin}${fullPath}`, {
        headers: {
          'User-Agent': DEFAULT_UA,
          Cookie: cookieHeader,
          Referer: `${origin}/main`,
        },
      });
      if (!res.ok) continue;
      const json = (await res.json()) as T & { errno?: number };
      if (json && typeof json.errno === 'number') {
        lastErrno = json.errno;
        if (json.errno === 0) {
          preferredOrigin = origin;
          return { data: json, origin, lastErrno: 0 };
        }
        // Clear cached jsToken and retry once on auth/token errors (-5, -6, 111)
        if (json.errno === -5 || json.errno === -6 || json.errno === 111) {
          jsTokenCache.delete(`${origin}::${ndus.slice(0, 16)}`);
        }
      }
    } catch {
      // try next origin
    }
  }
  return { data: null, origin: preferredOrigin, lastErrno };
}

export async function getTeraBoxStatus(profileId: string): Promise<MobileTbStatus> {
  const ndus = await getSavedNdus(profileId);
  if (!ndus) return { connected: false };

  const { data } = await tbFetchJson<{
    errno?: number;
    used?: number;
    total?: number;
  }>(profileId, '/api/quota?checkexpire=1&checkfree=1');

  if (data && data.errno === 0) {
    return {
      connected: true,
      quotaUsed: data.used,
      quotaTotal: data.total,
      ndus,
    };
  }
  // Still mark connected if ndus is stored, so user can retry or disconnect cleanly
  return { connected: true, ndus };
}

interface RawTbItem {
  fs_id?: string | number;
  path?: string;
  server_filename?: string;
  isdir?: number;
  size?: number;
  thumbs?: { url3?: string; url2?: string; url1?: string };
}

function mapEntries(list: RawTbItem[]): MobileTbEntry[] {
  const out: MobileTbEntry[] = [];
  for (const item of list) {
    const isDir = item.isdir === 1;
    const name = item.server_filename || '';
    if (!name) continue;
    if (!isDir && !isVideoFile(name)) continue;
    out.push({
      fsId: String(item.fs_id ?? ''),
      path: item.path || `/${name}`,
      name,
      isDir,
      size: Number(item.size || 0),
      thumbnailUrl: item.thumbs?.url3 || item.thumbs?.url2 || item.thumbs?.url1 || null,
    });
  }
  out.sort((a, b) => {
    if (a.isDir !== b.isDir) return a.isDir ? -1 : 1;
    return a.name.localeCompare(b.name);
  });
  return out;
}

export async function listTeraBoxFolder(
  profileId: string,
  dir = '/'
): Promise<MobileTbEntry[]> {
  const apiPath = `/api/list?dir=${encodeURIComponent(dir)}&order=name&desc=0&num=100&page=1&web=1&clienttype=0&app_id=250528`;
  const { data, lastErrno } = await tbFetchJson<{ errno?: number; list?: RawTbItem[] }>(
    profileId,
    apiPath
  );
  if (!data || data.errno !== 0) {
    throw new Error(
      lastErrno !== undefined
        ? `Could not read TeraBox folder (errno ${lastErrno}). Reconnect TeraBox or update your ndus cookie.`
        : 'Could not read TeraBox folder. Session may have expired — reconnect TeraBox.'
    );
  }
  return mapEntries(data.list || []);
}

export async function searchTeraBoxFiles(
  profileId: string,
  query: string
): Promise<MobileTbEntry[]> {
  const q = query.trim();
  if (!q) return [];
  const apiPath = `/api/search?key=${encodeURIComponent(q)}&recursion=1&order=name&desc=0&num=60&page=1&web=1&clienttype=0&app_id=250528`;
  const { data } = await tbFetchJson<{ errno?: number; list?: RawTbItem[] }>(profileId, apiPath);
  if (!data || data.errno !== 0) return [];
  return mapEntries((data.list || []).filter((i) => i.isdir !== 1));
}

export async function resolveOwnTeraBoxStream(
  profileId: string,
  tbUri: string
): Promise<MobileTbResolvedStream | null> {
  const parsed = parseOwnTeraBoxUri(tbUri);
  if (!parsed || !parsed.path) return null;
  const ndus = await getSavedNdus(profileId);
  if (!ndus) return null;

  const metaPath = `/api/filemetas?blocks=0&dlink=1&target=${encodeURIComponent(
    JSON.stringify([parsed.path])
  )}&web=1&clienttype=0&app_id=250528`;

  const { data, origin } = await tbFetchJson<{
    errno?: number;
    info?: Array<{ dlink?: string; server_filename?: string }>;
  }>(profileId, metaPath);

  const info = data?.info?.[0];
  if (!info?.dlink) return null;

  return {
    uri: info.dlink,
    fileName: info.server_filename || parsed.path.split('/').pop() || 'video.mp4',
    isHls: info.dlink.toLowerCase().includes('.m3u8'),
    headers: {
      'User-Agent': DEFAULT_UA,
      Cookie: `ndus=${ndus}`,
      Referer: `${origin}/main`,
    },
  };
}
