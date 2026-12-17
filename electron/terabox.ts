import { BrowserWindow } from 'electron';

export interface TeraBoxResolvedItem {
  tbUri: string;
  fileName: string;
  sizeBytes: number;
  dlink: string;
  thumbnailUrl: string | null;
  cookieHeader: string;
  userAgent: string;
  referer: string;
}

interface CachedTeraBoxItem extends TeraBoxResolvedItem {
  expiresAt: number;
}

const DEFAULT_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

const VIDEO_EXTS = ['.mp4', '.mkv', '.avi', '.mov', '.webm', '.m4v', '.ts', '.flv'];

const streamCache = new Map<string, CachedTeraBoxItem>();
const CACHE_TTL_MS = 20 * 60 * 1000;

export function isTeraBoxUrl(rawUrl: string): boolean {
  const s = rawUrl.trim();
  if (/^terabox:\/\//i.test(s)) return true;
  return /^https?:\/\/(?:www\.)?(?:terabox\.com|1024terabox\.com|1024tera\.com|teraboxapp\.com|terabox\.app|freeterabox\.com|nephobox\.com|mirrobox\.com|4funbox\.com|momerybox\.com|teraboxlink\.com|terasharelink\.com)\//i.test(
    s
  );
}

export function extractTeraBoxShortUrl(rawUrl: string): string | null {
  const tbMatch = rawUrl.match(/^terabox:\/\/([^/]+)\//i);
  if (tbMatch) return tbMatch[1];
  const sMatch = rawUrl.match(/\/s\/([A-Za-z0-9_-]+)/);
  if (sMatch) return sMatch[1];
  const qMatch = rawUrl.match(/[?&]surl=([A-Za-z0-9_-]+)/i);
  if (qMatch) return qMatch[1];
  return null;
}

function isVideoFileName(name: string, category?: number): boolean {
  if (category === 1) return true;
  const lower = name.toLowerCase();
  return VIDEO_EXTS.some((ext) => lower.endsWith(ext));
}

interface RawTbFile {
  fs_id?: string | number;
  server_filename?: string;
  size?: string | number;
  dlink?: string;
  isdir?: number | string;
  category?: number;
  thumbs?: { url3?: string; url2?: string; url1?: string };
}

function normalizeItems(
  surl: string,
  list: RawTbFile[],
  cookieHeader: string,
  referer: string
): TeraBoxResolvedItem[] {
  const out: TeraBoxResolvedItem[] = [];
  for (const f of list) {
    if (Number(f.isdir) === 1) continue;
    const fileName = String(f.server_filename || '').trim();
    if (!fileName || !isVideoFileName(fileName, f.category)) continue;
    const dlink = String(f.dlink || '').trim();
    if (!dlink) continue;
    const fsId = String(f.fs_id || fileName);
    const tbUri = `terabox://${surl}/${fsId}`;
    const item: TeraBoxResolvedItem = {
      tbUri,
      fileName,
      sizeBytes: Number(f.size || 0) || 0,
      dlink,
      thumbnailUrl: f.thumbs?.url3 || f.thumbs?.url2 || f.thumbs?.url1 || null,
      cookieHeader,
      userAgent: DEFAULT_UA,
      referer,
    };
    streamCache.set(tbUri, { ...item, expiresAt: Date.now() + CACHE_TTL_MS });
    out.push(item);
  }
  return out;
}

async function resolveViaDirectApi(surl: string, shareUrl: string): Promise<TeraBoxResolvedItem[]> {
  const apiUrl = `https://www.terabox.com/api/shorturlinfo?shorturl=${encodeURIComponent(surl)}&root=1`;
  const res = await fetch(apiUrl, {
    headers: {
      'User-Agent': DEFAULT_UA,
      Referer: shareUrl,
      Accept: 'application/json, text/plain, */*',
    },
    signal: AbortSignal.timeout(8000),
  });
  if (!res.ok) return [];
  const setCookies = typeof res.headers.getSetCookie === 'function' ? res.headers.getSetCookie() : [];
  const cookieHeader = setCookies.map((c) => c.split(';')[0]).join('; ');
  const json = (await res.json()) as { errno?: number; list?: RawTbFile[] };
  if (json.errno !== 0 || !Array.isArray(json.list)) return [];
  return normalizeItems(surl, json.list, cookieHeader, 'https://www.terabox.com/');
}

async function resolveViaHiddenBrowser(surl: string, shareUrl: string): Promise<TeraBoxResolvedItem[]> {
  const win = new BrowserWindow({
    show: false,
    width: 900,
    height: 700,
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
    },
  });

  try {
    win.webContents.setUserAgent(DEFAULT_UA);
    await Promise.race([
      win.loadURL(shareUrl),
      new Promise<void>((resolve) => setTimeout(resolve, 12000)),
    ]);

    // Give client-side JS/challenges a moment to populate cookies/yunData
    await new Promise((r) => setTimeout(r, 2000));

    const data = (await win.webContents.executeJavaScript(`
      (async () => {
        try {
          const res = await fetch('/api/shorturlinfo?shorturl=' + encodeURIComponent(${JSON.stringify(surl)}) + '&root=1', {
            credentials: 'include'
          });
          if (res.ok) {
            const json = await res.json();
            if (json && json.errno === 0 && Array.isArray(json.list) && json.list.length > 0) {
              return json.list;
            }
          }
        } catch {}
        try {
          if (window.yunData && Array.isArray(window.yunData.file_list)) {
            return window.yunData.file_list;
          }
        } catch {}
        return [];
      })()
    `)) as RawTbFile[];

    const cookies = await win.webContents.session.cookies.get({ url: shareUrl });
    const cookieHeader = cookies.map((c) => `${c.name}=${c.value}`).join('; ');
    return normalizeItems(surl, Array.isArray(data) ? data : [], cookieHeader, shareUrl);
  } catch {
    return [];
  } finally {
    if (!win.isDestroyed()) {
      win.destroy();
    }
  }
}

export async function resolveTeraBoxShare(rawUrl: string): Promise<TeraBoxResolvedItem[]> {
  const surl = extractTeraBoxShortUrl(rawUrl);
  if (!surl) {
    throw new Error('Could not extract TeraBox share ID from this URL.');
  }
  const shareUrl = /^https?:\/\//i.test(rawUrl) ? rawUrl : `https://www.terabox.com/s/${surl}`;

  try {
    const fast = await resolveViaDirectApi(surl, shareUrl);
    if (fast.length > 0) return fast;
  } catch {
    // Fall back to hidden Electron BrowserWindow
  }

  const browserItems = await resolveViaHiddenBrowser(surl, shareUrl);
  if (browserItems.length > 0) return browserItems;

  throw new Error(
    'Could not extract a direct video stream from this TeraBox link (link may require login or be expired).'
  );
}

export async function resolveTeraBoxStream(tbUri: string): Promise<TeraBoxResolvedItem | null> {
  const cached = streamCache.get(tbUri);
  if (cached && cached.expiresAt > Date.now()) {
    return cached;
  }

  const surl = extractTeraBoxShortUrl(tbUri);
  if (!surl) return null;
  try {
    const items = await resolveTeraBoxShare(`https://www.terabox.com/s/${surl}`);
    return items.find((i) => i.tbUri === tbUri) || items[0] || null;
  } catch {
    return null;
  }
}
