import { BrowserWindow } from 'electron';

export interface TeraBoxResolvedItem {
  tbUri: string;
  fileName: string;
  sizeBytes: number;
  dlink: string;
  isHls: boolean;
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
  path?: string;
  thumbs?: { url3?: string; url2?: string; url1?: string };
}

interface ShortUrlInfoResp {
  errno?: number;
  shareid?: string | number;
  uk?: string | number;
  sign?: string;
  timestamp?: string | number;
  list?: RawTbFile[];
}

function buildStreamingM3u8Url(
  origin: string,
  info: ShortUrlInfoResp,
  fsId: string
): string | null {
  if (!info.uk || !info.shareid || !info.sign || !info.timestamp) return null;
  const params = new URLSearchParams({
    uk: String(info.uk),
    shareid: String(info.shareid),
    type: 'M3U8_AUTO_480',
    fid: fsId,
    sign: String(info.sign),
    timestamp: String(info.timestamp),
    esl: '1',
    isplayer: '1',
    ehps: '1',
    clienttype: '0',
    app_id: '250528',
  });
  return `${origin}/share/streaming?${params.toString()}`;
}

function normalizeItems(
  origin: string,
  surl: string,
  info: ShortUrlInfoResp,
  list: RawTbFile[],
  cookieHeader: string,
  referer: string
): TeraBoxResolvedItem[] {
  const out: TeraBoxResolvedItem[] = [];
  for (const f of list) {
    if (Number(f.isdir) === 1) continue;
    const fileName = String(f.server_filename || '').trim();
    if (!fileName || !isVideoFileName(fileName, f.category)) continue;
    const fsId = String(f.fs_id || fileName);
    let dlink = String(f.dlink || '').trim();
    let isHls = false;

    if (!dlink) {
      const m3u8 = buildStreamingM3u8Url(origin, info, fsId);
      if (m3u8) {
        dlink = m3u8;
        isHls = true;
      }
    }
    if (!dlink) continue;

    const tbUri = `terabox://${surl}/${fsId}`;
    const item: TeraBoxResolvedItem = {
      tbUri,
      fileName,
      sizeBytes: Number(f.size || 0) || 0,
      dlink,
      isHls: isHls || dlink.includes('.m3u8') || dlink.includes('/share/streaming'),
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
  const parsedOrigin = (() => {
    try {
      return new URL(shareUrl).origin;
    } catch {
      return 'https://www.terabox.com';
    }
  })();

  const origins = Array.from(
    new Set([parsedOrigin, 'https://www.terabox.com', 'https://www.1024tera.com'])
  );

  for (const origin of origins) {
    try {
      const apiUrl = `${origin}/api/shorturlinfo?shorturl=${encodeURIComponent(surl)}&root=1`;
      const res = await fetch(apiUrl, {
        headers: {
          'User-Agent': DEFAULT_UA,
          Referer: shareUrl,
          Accept: 'application/json, text/plain, */*',
        },
        signal: AbortSignal.timeout(8000),
      });
      if (!res.ok) continue;
      const setCookies = typeof res.headers.getSetCookie === 'function' ? res.headers.getSetCookie() : [];
      const cookieHeader = setCookies.map((c) => c.split(';')[0]).join('; ');
      const json = (await res.json()) as ShortUrlInfoResp;
      if (json.errno !== 0 || !Array.isArray(json.list) || json.list.length === 0) continue;

      let fileList = json.list;
      // If root is a single folder, fetch its contents
      if (fileList.length === 1 && Number(fileList[0].isdir) === 1 && fileList[0].path) {
        try {
          const listRes = await fetch(
            `${origin}/share/list?shorturl=${encodeURIComponent(surl)}&dir=${encodeURIComponent(
              fileList[0].path
            )}&root=0&page=1&num=100`,
            {
              headers: { 'User-Agent': DEFAULT_UA, Referer: shareUrl, Cookie: cookieHeader },
              signal: AbortSignal.timeout(8000),
            }
          );
          if (listRes.ok) {
            const listJson = (await listRes.json()) as { errno?: number; list?: RawTbFile[] };
            if (listJson.errno === 0 && Array.isArray(listJson.list) && listJson.list.length > 0) {
              fileList = listJson.list;
            }
          }
        } catch {
          // keep original fileList
        }
      }

      // If dlink is missing, try /share/download for the first video file
      if (json.sign && json.timestamp && json.shareid && json.uk) {
        for (const f of fileList) {
          if (Number(f.isdir) === 1 || f.dlink || !f.fs_id) continue;
          try {
            const dlUrl = `${origin}/share/download?sign=${encodeURIComponent(
              String(json.sign)
            )}&timestamp=${encodeURIComponent(String(json.timestamp))}&fid_list=${encodeURIComponent(
              `[${f.fs_id}]`
            )}&shareid=${encodeURIComponent(String(json.shareid))}&uk=${encodeURIComponent(String(json.uk))}`;
            const dlRes = await fetch(dlUrl, {
              headers: { 'User-Agent': DEFAULT_UA, Referer: shareUrl, Cookie: cookieHeader },
              signal: AbortSignal.timeout(6000),
            });
            if (dlRes.ok) {
              const dlJson = (await dlRes.json()) as { errno?: number; dlink?: string; list?: Array<{ dlink?: string }> };
              const got = dlJson.dlink || dlJson.list?.[0]?.dlink;
              if (got) f.dlink = got;
            }
          } catch {
            // fallback to streaming m3u8 in normalizeItems
          }
        }
      }

      // Verify /share/streaming actually returns #EXTM3U before accepting fallback HLS URL
      if (json.uk && json.shareid && json.sign && json.timestamp) {
        for (const f of fileList) {
          if (Number(f.isdir) === 1 || f.dlink || !f.fs_id) continue;
          const m3u8Url = buildStreamingM3u8Url(origin, json, String(f.fs_id));
          if (!m3u8Url) continue;
          try {
            const sr = await fetch(m3u8Url, {
              headers: { 'User-Agent': DEFAULT_UA, Referer: shareUrl, Cookie: cookieHeader },
              signal: AbortSignal.timeout(6000),
            });
            if (sr.ok) {
              const txt = await sr.text();
              if (txt.trimStart().startsWith('#EXTM3U')) {
                f.dlink = m3u8Url;
              }
            }
          } catch {
            // Leave f.dlink empty so we fall back to resolveViaHiddenBrowser
          }
        }
      }

      // Only accept files that actually got a verified dlink or verified M3U8
      const verifiedList = fileList.filter((f) => Number(f.isdir) === 1 || Boolean(f.dlink));
      if (verifiedList.length === 0) continue;

      const items = normalizeItems(origin, surl, json, verifiedList, cookieHeader, `${origin}/`);
      if (items.length > 0) return items;
    } catch {
      // try next origin
    }
  }
  return [];
}

async function resolveViaHiddenBrowser(surl: string, shareUrl: string): Promise<TeraBoxResolvedItem[]> {
  const win = new BrowserWindow({
    show: false,
    width: 960,
    height: 720,
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
    },
  });

  const capturedUrls: string[] = [];
  try {
    win.webContents.setUserAgent(DEFAULT_UA);
    win.webContents.session.webRequest.onBeforeRequest(
      { urls: ['*://*/*'] },
      (details, callback) => {
        const u = details.url || '';
        if (
          u.includes('/share/streaming') ||
          u.includes('.m3u8') ||
          u.includes('teraboxcdn.com') ||
          u.includes('/file/dlink')
        ) {
          capturedUrls.push(u);
        }
        callback({});
      }
    );

    await Promise.race([
      win.loadURL(shareUrl),
      new Promise<void>((resolve) => setTimeout(resolve, 12000)),
    ]);

    await new Promise((r) => setTimeout(r, 3000));
    const currentUrl = win.webContents.getURL() || shareUrl;
    const currentOrigin = (() => {
      try {
        return new URL(currentUrl).origin;
      } catch {
        return 'https://www.terabox.com';
      }
    })();

    const resp = (await win.webContents.executeJavaScript(`
      (async () => {
        try {
          const res = await fetch('/api/shorturlinfo?shorturl=' + encodeURIComponent(${JSON.stringify(surl)}) + '&root=1', {
            credentials: 'include'
          });
          if (res.ok) {
            const json = await res.json();
            if (json && json.errno === 0 && Array.isArray(json.list) && json.list.length > 0) {
              if (json.list.length === 1 && Number(json.list[0].isdir) === 1 && json.list[0].path) {
                try {
                  const lr = await fetch('/share/list?shorturl=' + encodeURIComponent(${JSON.stringify(surl)}) + '&dir=' + encodeURIComponent(json.list[0].path) + '&root=0&page=1&num=100', { credentials: 'include' });
                  const lj = await lr.json();
                  if (lj && lj.errno === 0 && Array.isArray(lj.list) && lj.list.length > 0) {
                    json.list = lj.list;
                  }
                } catch {}
              }
              if (json.sign && json.timestamp && json.shareid && json.uk) {
                for (const f of json.list) {
                  if (Number(f.isdir) === 1 || f.dlink || !f.fs_id) continue;
                  try {
                    const dlUrl = '/share/download?sign=' + encodeURIComponent(String(json.sign))
                      + '&timestamp=' + encodeURIComponent(String(json.timestamp))
                      + '&fid_list=' + encodeURIComponent('[' + f.fs_id + ']')
                      + '&shareid=' + encodeURIComponent(String(json.shareid))
                      + '&uk=' + encodeURIComponent(String(json.uk));
                    const dr = await fetch(dlUrl, { credentials: 'include' });
                    const dj = await dr.json();
                    const got = (dj && dj.dlink) || (dj && dj.list && dj.list[0] && dj.list[0].dlink);
                    if (got) f.dlink = got;
                  } catch {}
                }
              }
              return json;
            }
          }
        } catch {}
        return null;
      })()
    `)) as ShortUrlInfoResp | null;

    if (!resp || !Array.isArray(resp.list) || resp.list.length === 0) return [];
    const cookies = await win.webContents.session.cookies.get({ url: currentUrl });
    const cookieHeader = cookies.map((c) => `${c.name}=${c.value}`).join('; ');

    // If page player already triggered a streaming URL, attach it to the first video without dlink
    if (capturedUrls.length > 0) {
      const firstVid = resp.list.find((f) => Number(f.isdir) !== 1 && !f.dlink);
      if (firstVid) firstVid.dlink = capturedUrls[0];
    }

    return normalizeItems(currentOrigin, surl, resp, resp.list, cookieHeader, currentUrl);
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
    'Could not extract a playable video stream from this TeraBox link (link may be expired or require login).'
  );
}

export async function resolveTeraBoxStream(tbUri: string): Promise<TeraBoxResolvedItem | null> {
  const cached = streamCache.get(tbUri);
  if (cached && cached.expiresAt > Date.now()) {
    return cached;
  }

  const surl = extractTeraBoxShortUrl(tbUri);
  if (!surl) return null;
  for (const host of ['https://www.terabox.com', 'https://terasharelink.com', 'https://www.1024terabox.com']) {
    try {
      const items = await resolveTeraBoxShare(`${host}/s/${surl}`);
      const found = items.find((i) => i.tbUri === tbUri) || items[0];
      if (found) return found;
    } catch {
      // try next host
    }
  }
  return null;
}
