import { BrowserWindow, session } from 'electron';

export const TERABOX_PARTITION = 'persist:terabox';

let activeTbProfileId = 1;

export function getTeraBoxPartition(profileId = activeTbProfileId): string {
  return profileId <= 1 ? TERABOX_PARTITION : `persist:terabox-p${profileId}`;
}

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

export interface TeraBoxStatus {
  connected: boolean;
  user?: string;
  quotaUsed?: number;
  quotaTotal?: number;
}

export interface TeraBoxEntry {
  fsId: string;
  path: string;
  name: string;
  isDir: boolean;
  size: number;
  thumbnailUrl: string | null;
}

interface CachedTeraBoxItem extends TeraBoxResolvedItem {
  expiresAt: number;
}

const DEFAULT_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

const VIDEO_EXTS = ['.mp4', '.mkv', '.avi', '.mov', '.webm', '.m4v', '.ts', '.flv'];

const streamCache = new Map<string, CachedTeraBoxItem>();
const CACHE_TTL_MS = 20 * 60 * 1000;
const TB_ORIGINS = ['https://www.1024terabox.com', 'https://www.terabox.com', 'https://www.1024tera.com'];
let preferredTbOrigin = 'https://www.1024terabox.com';
let reusableTbWin: BrowserWindow | null = null;
let reusableTbReady = false;

export function setActiveTeraBoxProfile(profileId: number): void {
  const next = profileId > 0 ? profileId : 1;
  if (next === activeTbProfileId) return;
  activeTbProfileId = next;
  preferredTbOrigin = 'https://www.1024terabox.com';
  streamCache.clear();
  if (reusableTbWin && !reusableTbWin.isDestroyed()) {
    reusableTbWin.destroy();
  }
  reusableTbWin = null;
  reusableTbReady = false;
}

async function ensureReusableTbBrowser(): Promise<BrowserWindow> {
  if (reusableTbWin && !reusableTbWin.isDestroyed() && reusableTbReady) {
    return reusableTbWin;
  }
  if (reusableTbWin && !reusableTbWin.isDestroyed()) {
    reusableTbWin.destroy();
  }
  const win = new BrowserWindow({
    show: false,
    width: 960,
    height: 720,
    webPreferences: {
      partition: getTeraBoxPartition(),
      nodeIntegration: false,
      contextIsolation: true,
    },
  });
  reusableTbWin = win;
  reusableTbReady = false;
  win.webContents.setUserAgent(DEFAULT_UA);
  win.on('closed', () => {
    if (reusableTbWin === win) {
      reusableTbWin = null;
      reusableTbReady = false;
    }
  });
  await Promise.race([
    win.loadURL(`${preferredTbOrigin}/main`),
    new Promise<void>((resolve) => setTimeout(resolve, 12000)),
  ]);
  await new Promise((r) => setTimeout(r, 1500));
  try {
    const u = win.webContents.getURL();
    if (u && /^https?:\/\//i.test(u)) {
      preferredTbOrigin = new URL(u).origin;
    }
  } catch {
    // ignore
  }
  reusableTbReady = true;
  return win;
}

async function fetchJsonViaTbBrowser<T>(pathAndQuery: string): Promise<T | null> {
  try {
    const win = await ensureReusableTbBrowser();
    return (await win.webContents.executeJavaScript(`
      (async () => {
        try {
          const r = await fetch(${JSON.stringify(pathAndQuery)}, { credentials: 'include' });
          if (!r.ok) return null;
          return await r.json();
        } catch {
          return null;
        }
      })()
    `)) as T | null;
  } catch {
    return null;
  }
}

export function isTeraBoxUrl(rawUrl: string): boolean {
  const s = rawUrl.trim();
  if (/^terabox(?:-own)?:\/\//i.test(s)) return true;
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

export function buildOwnTeraBoxUri(fsId: string, filePath: string): string {
  return `terabox-own://${encodeURIComponent(fsId)}?path=${encodeURIComponent(filePath)}`;
}

export function parseOwnTeraBoxUri(tbUri: string): { fsId: string; path: string } | null {
  const m = tbUri.match(/^terabox-own:\/\/([^?]+)(?:\?path=(.*))?$/i);
  if (!m) return null;
  return {
    fsId: decodeURIComponent(m[1]),
    path: m[2] ? decodeURIComponent(m[2]) : '',
  };
}

function isVideoFileName(name: string, category?: number): boolean {
  if (category === 1) return true;
  const lower = name.toLowerCase();
  return VIDEO_EXTS.some((ext) => lower.endsWith(ext));
}

export async function getTeraBoxCookieHeader(targetUrl = 'https://www.1024terabox.com'): Promise<string> {
  try {
    const ses = session.fromPartition(getTeraBoxPartition());
    const allCookies = await ses.cookies.get({});
    const tbCookies = allCookies.filter((c) =>
      /(?:terabox|1024tera|teraboxapp|terasharelink|nephobox|mirrobox|freeterabox)/i.test(c.domain || '')
    );
    const source = tbCookies.length > 0 ? tbCookies : await ses.cookies.get({ url: targetUrl });
    const dedup = new Map<string, string>();
    for (const c of source) {
      dedup.set(c.name, c.value);
    }
    return [...dedup.entries()].map(([k, v]) => `${k}=${v}`).join('; ');
  } catch {
    return '';
  }
}

export async function setTeraBoxNdusCookie(ndusValue: string): Promise<TeraBoxStatus> {
  const clean = ndusValue.trim().replace(/^ndus=/i, '');
  if (!clean) throw new Error('Please paste a valid ndus cookie value.');
  const ses = session.fromPartition(getTeraBoxPartition());
  const exp = Math.floor(Date.now() / 1000) + 365 * 24 * 3600;
  for (const domain of ['.1024terabox.com', '.1024tera.com', '.teraboxapp.com']) {
    await ses.cookies.set({
      url: `https://www${domain}`,
      name: 'ndus',
      value: clean,
      domain,
      path: '/',
      secure: true,
      httpOnly: false,
      expirationDate: exp,
    });
  }
  return getTeraBoxStatus();
}

export async function getTeraBoxStatus(): Promise<TeraBoxStatus> {
  const cookieHeader = await getTeraBoxCookieHeader();
  if (!cookieHeader || !/\bndus=/i.test(cookieHeader)) {
    return { connected: false };
  }
  for (const origin of Array.from(new Set([preferredTbOrigin, ...TB_ORIGINS]))) {
    try {
      const res = await fetch(`${origin}/api/quota?checkexpire=1&checkfree=1`, {
        headers: {
          'User-Agent': DEFAULT_UA,
          Cookie: cookieHeader,
          Referer: `${origin}/main`,
        },
        signal: AbortSignal.timeout(6000),
      });
      if (res.ok) {
        const q = (await res.json()) as { errno?: number; used?: number; total?: number };
        if (q.errno === 0) {
          preferredTbOrigin = origin;
          return {
            connected: true,
            user: 'TeraBox Account',
            quotaUsed: Number(q.used || 0),
            quotaTotal: Number(q.total || 0),
          };
        }
      }
    } catch {
      // try next origin
    }
  }
  const bq = await fetchJsonViaTbBrowser<{ errno?: number; used?: number; total?: number }>(
    '/api/quota?checkexpire=1&checkfree=1'
  );
  if (bq && bq.errno === 0) {
    return {
      connected: true,
      user: 'TeraBox Account',
      quotaUsed: Number(bq.used || 0),
      quotaTotal: Number(bq.total || 0),
    };
  }
  return { connected: true, user: 'TeraBox Account' };
}

export async function openTeraBoxLoginWindow(): Promise<TeraBoxStatus> {
  const ses = session.fromPartition(getTeraBoxPartition());
  const win = new BrowserWindow({
    width: 980,
    height: 740,
    title: 'Sign in to TeraBox — LocalBinge',
    autoHideMenuBar: true,
    webPreferences: {
      partition: getTeraBoxPartition(),
      nodeIntegration: false,
      contextIsolation: true,
    },
  });

  return new Promise<TeraBoxStatus>((resolve) => {
    let settled = false;
    const finish = async () => {
      if (settled) return;
      settled = true;
      try {
        if (!win.isDestroyed()) {
          const u = win.webContents.getURL();
          if (u && /^https?:\/\//i.test(u)) preferredTbOrigin = new URL(u).origin;
        }
      } catch {
        // ignore
      }
      if (reusableTbWin && !reusableTbWin.isDestroyed()) {
        reusableTbWin.destroy();
      }
      reusableTbWin = null;
      reusableTbReady = false;
      ses.cookies.removeListener('changed', onCookieChanged);
      if (!win.isDestroyed()) win.close();
      resolve(await getTeraBoxStatus());
    };

    const onCookieChanged = (
      _event: Electron.Event,
      cookie: Electron.Cookie,
      _cause: string,
      removed: boolean
    ) => {
      if (!removed && cookie.name === 'ndus' && cookie.value) {
        setTimeout(() => {
          void finish();
        }, 1200);
      }
    };

    ses.cookies.on('changed', onCookieChanged);
    win.on('closed', () => {
      void finish();
    });
    win.webContents.setUserAgent(DEFAULT_UA);
    void win.loadURL('https://www.1024terabox.com');
  });
}

export async function logoutTeraBox(): Promise<void> {
  if (reusableTbWin && !reusableTbWin.isDestroyed()) {
    reusableTbWin.destroy();
  }
  reusableTbWin = null;
  reusableTbReady = false;
  const ses = session.fromPartition(getTeraBoxPartition());
  await ses.clearStorageData({ storages: ['cookies', 'localstorage'] });
  streamCache.clear();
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

export async function listTeraBoxFolder(dir = '/'): Promise<TeraBoxEntry[]> {
  const cookieHeader = await getTeraBoxCookieHeader();
  if (!cookieHeader || !/\bndus=/i.test(cookieHeader)) {
    throw new Error('Please connect your TeraBox account first.');
  }
  const apiPath = `/api/list?dir=${encodeURIComponent(
    dir || '/'
  )}&num=200&order=name&desc=0&showempty=0&web=1&channel=dubbed&clienttype=0&app_id=250528`;

  let json: { errno?: number; errmsg?: string; list?: RawTbFile[] } | null = null;
  for (const origin of Array.from(new Set([preferredTbOrigin, ...TB_ORIGINS]))) {
    try {
      const res = await fetch(`${origin}${apiPath}`, {
        headers: {
          'User-Agent': DEFAULT_UA,
          Cookie: cookieHeader,
          Referer: `${origin}/main`,
        },
        signal: AbortSignal.timeout(10000),
      });
      if (!res.ok) continue;
      const parsed = (await res.json()) as { errno?: number; errmsg?: string; list?: RawTbFile[] };
      if (parsed.errno === 0 && Array.isArray(parsed.list)) {
        preferredTbOrigin = origin;
        json = parsed;
        break;
      }
      json = parsed;
    } catch {
      // try next origin
    }
  }

  if (!json || json.errno !== 0 || !Array.isArray(json.list)) {
    const bJson = await fetchJsonViaTbBrowser<{ errno?: number; errmsg?: string; list?: RawTbFile[] }>(apiPath);
    if (bJson && bJson.errno === 0 && Array.isArray(bJson.list)) {
      json = bJson;
    }
  }

  if (!json || json.errno !== 0 || !Array.isArray(json.list)) {
    throw new Error(
      `Could not read TeraBox folder (errno=${json?.errno ?? 'unknown'}${json?.errmsg ? `: ${json.errmsg}` : ''
      } — try Disconnect and reconnect TeraBox).`
    );
  }
  const out: TeraBoxEntry[] = [];
  for (const f of json.list) {
    const isDir = Number(f.isdir) === 1;
    const name = String(f.server_filename || '').trim();
    if (!name) continue;
    if (!isDir && !isVideoFileName(name, f.category)) continue;
    out.push({
      fsId: String(f.fs_id || ''),
      path: String(f.path || `${dir.replace(/\/$/, '')}/${name}`),
      name,
      isDir,
      size: Number(f.size || 0) || 0,
      thumbnailUrl: f.thumbs?.url3 || f.thumbs?.url2 || f.thumbs?.url1 || null,
    });
  }
  return out;
}

export async function searchTeraBoxFiles(query: string): Promise<TeraBoxEntry[]> {
  const q = query.trim();
  if (!q) return [];
  const cookieHeader = await getTeraBoxCookieHeader();
  if (!cookieHeader || !/\bndus=/i.test(cookieHeader)) return [];
  const apiPath = `/api/search?key=${encodeURIComponent(
    q
  )}&recursion=1&order=time&desc=1&page=1&num=50&web=1&clienttype=0&app_id=250528`;
  try {
    let json: { errno?: number; list?: RawTbFile[] } | null = null;
    for (const origin of Array.from(new Set([preferredTbOrigin, ...TB_ORIGINS]))) {
      try {
        const res = await fetch(`${origin}${apiPath}`, {
          headers: {
            'User-Agent': DEFAULT_UA,
            Cookie: cookieHeader,
            Referer: `${origin}/main`,
          },
          signal: AbortSignal.timeout(8000),
        });
        if (!res.ok) continue;
        const parsed = (await res.json()) as { errno?: number; list?: RawTbFile[] };
        if (parsed.errno === 0 && Array.isArray(parsed.list)) {
          json = parsed;
          break;
        }
      } catch {
        // try next
      }
    }
    if (!json || json.errno !== 0 || !Array.isArray(json.list)) {
      json = await fetchJsonViaTbBrowser<{ errno?: number; list?: RawTbFile[] }>(apiPath);
    }
    if (!json || json.errno !== 0 || !Array.isArray(json.list)) return [];
    const out: TeraBoxEntry[] = [];
    for (const f of json.list) {
      if (Number(f.isdir) === 1) continue;
      const name = String(f.server_filename || '').trim();
      if (!name || !isVideoFileName(name, f.category)) continue;
      out.push({
        fsId: String(f.fs_id || ''),
        path: String(f.path || `/${name}`),
        name,
        isDir: false,
        size: Number(f.size || 0) || 0,
        thumbnailUrl: f.thumbs?.url3 || f.thumbs?.url2 || f.thumbs?.url1 || null,
      });
    }
    return out;
  } catch {
    return [];
  }
}

export async function resolveOwnTeraBoxFile(tbUri: string): Promise<TeraBoxResolvedItem | null> {
  const cached = streamCache.get(tbUri);
  if (cached && cached.expiresAt > Date.now()) return cached;

  const parsed = parseOwnTeraBoxUri(tbUri);
  if (!parsed) return null;
  const cookieHeader = await getTeraBoxCookieHeader();
  if (!cookieHeader) return null;

  if (parsed.path) {
    const metaPath = `/api/filemetas?blocks=0&dlink=1&target=${encodeURIComponent(
      JSON.stringify([parsed.path])
    )}&web=1&clienttype=0&app_id=250528`;
    try {
      type FileMetasResponse = {
        errno?: number;
        info?: Array<{ fs_id?: string | number; server_filename?: string; size?: number; dlink?: string; thumbs?: { url3?: string; url1?: string } }>;
      };
      let json: FileMetasResponse | null = null;

      for (const origin of Array.from(new Set([preferredTbOrigin, ...TB_ORIGINS]))) {
        try {
          const res = await fetch(`${origin}${metaPath}`, {
            headers: {
              'User-Agent': DEFAULT_UA,
              Cookie: cookieHeader,
              Referer: `${origin}/main`,
            },
            signal: AbortSignal.timeout(8000),
          });
          if (!res.ok) continue;
          const p = (await res.json()) as FileMetasResponse;
          if (p && p.errno === 0 && p.info?.[0]?.dlink) {
            preferredTbOrigin = origin;
            json = p;
            break;
          }
        } catch {
          // try next
        }
      }
      if (!json || !json.info?.[0]?.dlink) {
        json = await fetchJsonViaTbBrowser<FileMetasResponse>(metaPath);
      }

      const info = json?.info?.[0];
      if (json?.errno === 0 && info?.dlink) {
        const item: TeraBoxResolvedItem = {
          tbUri,
          fileName: info.server_filename || parsed.path.split('/').pop() || 'TeraBox Video',
          sizeBytes: Number(info.size || 0) || 0,
          dlink: info.dlink,
          isHls: false,
          thumbnailUrl: info.thumbs?.url3 || info.thumbs?.url1 || null,
          cookieHeader,
          userAgent: DEFAULT_UA,
          referer: `${preferredTbOrigin}/main`,
        };
        streamCache.set(tbUri, { ...item, expiresAt: Date.now() + CACHE_TTL_MS });
        return item;
      }
    } catch {
      // Fall back to authenticated /api/streaming M3U8
    }

    const m3u8Url = `${preferredTbOrigin}/api/streaming?path=${encodeURIComponent(
      parsed.path
    )}&type=M3U8_AUTO_720&vip=1&clienttype=0&app_id=250528`;
    const item: TeraBoxResolvedItem = {
      tbUri,
      fileName: parsed.path.split('/').pop() || 'TeraBox Video',
      sizeBytes: 0,
      dlink: m3u8Url,
      isHls: true,
      thumbnailUrl: null,
      cookieHeader,
      userAgent: DEFAULT_UA,
      referer: `${preferredTbOrigin}/main`,
    };
    streamCache.set(tbUri, { ...item, expiresAt: Date.now() + CACHE_TTL_MS });
    return item;
  }

  return null;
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

function isShortPreviewM3u8(m3u8Text: string): boolean {
  const matches = m3u8Text.match(/#EXTINF:([\d.]+)/g);
  if (!matches || matches.length === 0) return false;
  let total = 0;
  for (const m of matches) {
    const val = parseFloat(m.slice(8));
    if (Number.isFinite(val)) total += val;
  }
  return total > 0 && total <= 45;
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
      return 'https://www.1024terabox.com';
    }
  })();

  const persistedCookies = await getTeraBoxCookieHeader(shareUrl);
  const normalizedOrigin = /terabox\.com$/i.test(parsedOrigin)
    ? 'https://www.1024terabox.com'
    : parsedOrigin;
  const origins = Array.from(
    new Set([normalizedOrigin, 'https://www.1024terabox.com', 'https://www.1024tera.com', 'https://www.terabox.com'])
  );

  const hasAuthCookie = /\bndus=/i.test(persistedCookies);
  for (const origin of origins) {
    const originShareUrl = `${origin}/s/${surl}`;
    try {
      const apiUrl = `${origin}/api/shorturlinfo?shorturl=${encodeURIComponent(surl)}&root=1`;
      const res = await fetch(apiUrl, {
        headers: {
          'User-Agent': DEFAULT_UA,
          Referer: originShareUrl,
          Accept: 'application/json, text/plain, */*',
          ...(persistedCookies ? { Cookie: persistedCookies } : {}),
        },
        signal: AbortSignal.timeout(8000),
      });
      if (!res.ok) continue;
      const setCookies = typeof res.headers.getSetCookie === 'function' ? res.headers.getSetCookie() : [];
      const freshCookie = setCookies.map((c) => c.split(';')[0]).join('; ');
      const cookieHeader = [persistedCookies, freshCookie].filter(Boolean).join('; ');
      const json = (await res.json()) as ShortUrlInfoResp;
      if (json.errno !== 0 || !Array.isArray(json.list) || json.list.length === 0) continue;

      let fileList = json.list;
      if (fileList.length === 1 && Number(fileList[0].isdir) === 1 && fileList[0].path) {
        try {
          const listRes = await fetch(
            `${origin}/share/list?shorturl=${encodeURIComponent(surl)}&dir=${encodeURIComponent(
              fileList[0].path
            )}&root=0&page=1&num=100`,
            {
              headers: { 'User-Agent': DEFAULT_UA, Referer: originShareUrl, Cookie: cookieHeader },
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
              headers: { 'User-Agent': DEFAULT_UA, Referer: originShareUrl, Cookie: cookieHeader },
              signal: AbortSignal.timeout(6000),
            });
            if (dlRes.ok) {
              const dlJson = (await dlRes.json()) as { errno?: number; dlink?: string; list?: Array<{ dlink?: string }> };
              const got = dlJson.dlink || dlJson.list?.[0]?.dlink;
              if (got) f.dlink = got;
            }
          } catch {
            // fallback to streaming m3u8
          }
        }
      }

      if (json.uk && json.shareid && json.sign && json.timestamp) {
        for (const f of fileList) {
          if (Number(f.isdir) === 1 || f.dlink || !f.fs_id) continue;
          const m3u8Url = buildStreamingM3u8Url(origin, json, String(f.fs_id));
          if (!m3u8Url) continue;
          try {
            const sr = await fetch(m3u8Url, {
              headers: { 'User-Agent': DEFAULT_UA, Referer: originShareUrl, Cookie: cookieHeader },
              signal: AbortSignal.timeout(6000),
            });
            if (sr.ok) {
              const txt = await sr.text();
              if (txt.trimStart().startsWith('#EXTM3U')) {
                // If logged in with ndus and /share/streaming only returned a <=45s guest preview,
                // skip it so resolveViaHiddenBrowser can capture the full authenticated stream.
                if (hasAuthCookie && isShortPreviewM3u8(txt)) {
                  continue;
                }
                f.dlink = m3u8Url;
              }
            }
          } catch {
            // fallback to BrowserWindow
          }
        }
      }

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
      partition: getTeraBoxPartition(),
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
        return 'https://www.1024terabox.com';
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
  const shareUrl = /^https?:\/\//i.test(rawUrl) ? rawUrl : `https://www.1024terabox.com/s/${surl}`;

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
  if (/^terabox-own:\/\//i.test(tbUri)) {
    return resolveOwnTeraBoxFile(tbUri);
  }
  const cached = streamCache.get(tbUri);
  if (cached && cached.expiresAt > Date.now()) {
    return cached;
  }

  const surl = extractTeraBoxShortUrl(tbUri);
  if (!surl) return null;
  for (const host of ['https://www.1024terabox.com', 'https://terasharelink.com', 'https://www.terabox.com']) {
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
