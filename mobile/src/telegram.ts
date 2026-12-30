import { NativeEventEmitter, NativeModules } from 'react-native';
import { Api, TelegramClient } from 'telegram';
import { StringSession } from 'telegram/sessions/StringSession';
import { File } from 'expo-file-system';
import { Buffer } from 'buffer';
import { getSetting, setSetting, upsertMobileMedia } from './storage';
import { fetchMobileMetadata } from './resolvers';
import { cleanMobileTitle, detectMobileQuality, isCombinedOrSplit, parseMobileFilename } from './utils';

// eslint-disable-next-line @typescript-eslint/no-require-imports
const bigInt = require('big-integer');

const VIDEO_EXTS = ['.mp4', '.mkv', '.avi', '.mov', '.webm', '.m4v', '.ts', '.flv'];

let activeClient: TelegramClient | null = null;
let pendingPhoneCodeHash = '';
let pendingPhone = '';
let pendingApiId = 0;
let pendingApiHash = '';

// Scan control state (Pause / Resume / Stop)
let scanRunning = false;
let scanPaused = false;
let scanStopped = false;
let pauseWaiters: Array<() => void> = [];

export function pauseMobileScan() {
  scanPaused = true;
}

export function resumeMobileScan() {
  scanPaused = false;
  const waiters = pauseWaiters;
  pauseWaiters = [];
  waiters.forEach((fn) => fn());
}

export function stopMobileScan() {
  scanStopped = true;
  resumeMobileScan();
}

export function getMobileScanState() {
  return { running: scanRunning, paused: scanPaused, stopped: scanStopped };
}

async function waitIfPaused(): Promise<boolean> {
  if (scanStopped) return false;
  if (!scanPaused) return true;
  await new Promise<void>((resolve) => {
    pauseWaiters.push(resolve);
  });
  return !scanStopped;
}

export interface MobileTgStatus {
  connected: boolean;
  hasCredentials: boolean;
  user?: string;
  apiId?: number;
}

export interface MobileTgDialog {
  id: string;
  title: string;
  username?: string;
  target: string;
}

async function getClient(): Promise<TelegramClient> {
  if (activeClient && activeClient.connected) return activeClient;

  const apiIdStr = await getSetting('tg_api_id');
  const apiHash = await getSetting('tg_api_hash');
  const sessionStr = await getSetting('tg_session');
  const apiId = parseInt(apiIdStr, 10);

  if (!apiId || !apiHash || !sessionStr) {
    throw new Error('Telegram not signed in');
  }

  const client = new TelegramClient(new StringSession(sessionStr), apiId, apiHash, {
    connectionRetries: 3,
    useWSS: true,
    deviceModel: 'LocalBinge Android',
    systemVersion: 'Android 14',
    appVersion: '0.4.5',
  });
  await client.connect();
  activeClient = client;
  return client;
}

export async function getMobileTelegramStatus(): Promise<MobileTgStatus> {
  const [apiIdStr, apiHash, sessionStr, user] = await Promise.all([
    getSetting('tg_api_id'),
    getSetting('tg_api_hash'),
    getSetting('tg_session'),
    getSetting('tg_user'),
  ]);
  const apiId = parseInt(apiIdStr, 10) || undefined;
  return {
    connected: Boolean(apiId && apiHash && sessionStr),
    hasCredentials: Boolean(apiId && apiHash),
    user: user || undefined,
    apiId,
  };
}

export async function sendMobileTelegramCode(apiId: number, apiHash: string, phone: string): Promise<void> {
  if (activeClient) {
    try {
      await activeClient.disconnect();
    } catch {
      // ignore
    }
    activeClient = null;
  }

  pendingApiId = apiId;
  pendingApiHash = apiHash.trim();
  pendingPhone = phone.trim();

  await setSetting('tg_api_id', String(apiId));
  await setSetting('tg_api_hash', pendingApiHash);

  const client = new TelegramClient(new StringSession(''), apiId, pendingApiHash, {
    connectionRetries: 3,
    useWSS: true,
    deviceModel: 'LocalBinge Android',
    systemVersion: 'Android 14',
    appVersion: '0.4.5',
  });
  await client.connect();
  const res = await client.sendCode({ apiId, apiHash: pendingApiHash }, pendingPhone);
  pendingPhoneCodeHash = res.phoneCodeHash;
  activeClient = client;
}

export async function verifyMobileTelegramCode(code: string, password?: string): Promise<MobileTgStatus> {
  if (!activeClient || !pendingPhoneCodeHash) {
    throw new Error('Please request a login code first.');
  }
  try {
    await activeClient.invoke(
      new Api.auth.SignIn({
        phoneNumber: pendingPhone,
        phoneCodeHash: pendingPhoneCodeHash,
        phoneCode: code.trim(),
      })
    );
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    if (msg.includes('SESSION_PASSWORD_NEEDED')) {
      if (!password?.trim()) {
        throw new Error('2FA_REQUIRED');
      }
      await activeClient.signInWithPassword(
        { apiId: pendingApiId, apiHash: pendingApiHash },
        {
          password: async () => password.trim(),
          onError: async (e) => {
            throw e;
          },
        }
      );
    } else {
      throw err;
    }
  }

  const me = await activeClient.getMe();
  const displayName =
    [me?.firstName, me?.lastName].filter(Boolean).join(' ') || me?.username || pendingPhone;
  const sessionStr = (activeClient.session as unknown as { save: () => string }).save() || '';

  await setSetting('tg_session', sessionStr);
  await setSetting('tg_user', displayName);

  return { connected: true, hasCredentials: true, user: displayName, apiId: pendingApiId };
}

export async function logoutMobileTelegram(): Promise<void> {
  if (activeClient) {
    try {
      await activeClient.disconnect();
    } catch {
      // ignore
    }
    activeClient = null;
  }
  await setSetting('tg_session', '');
  await setSetting('tg_user', '');
}

export async function getMobileJoinedChannels(): Promise<MobileTgDialog[]> {
  const client = await getClient();
  const dialogs = await client.getDialogs({ limit: 80 });
  const results: MobileTgDialog[] = [{ id: 'me', title: 'Saved Messages', target: 'me' }];
  for (const d of dialogs) {
    if (!d.isChannel && !d.isGroup) continue;
    const entity = d.entity as { username?: string; id?: unknown };
    const username = entity?.username;
    const idStr = entity?.id ? String(entity.id) : '';
    results.push({
      id: idStr || d.title || 'channel',
      title: d.title || username || idStr,
      username,
      target: username ? `@${username}` : idStr,
    });
  }
  return results;
}

function normalizeChannelTarget(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed.toLowerCase() === 'me') return 'me';
  const linkMatch = trimmed.match(/t\.me\/([^/?]+)/i);
  if (linkMatch) return linkMatch[1];
  return trimmed.replace(/^@/, '');
}

async function resolveEntity(client: TelegramClient, channelKey: string) {
  if (channelKey.toLowerCase() === 'me') return 'me';
  if (/^-?\d+$/.test(channelKey)) {
    try {
      return await client.getEntity(bigInt(channelKey));
    } catch {
      const dialogs = await client.getDialogs({ limit: 100 });
      const found = dialogs.find((d) => String((d.entity as { id?: unknown })?.id) === channelKey);
      if (found?.entity) return found.entity;
    }
  }
  return await client.getEntity(channelKey);
}

interface TgCandidate {
  msg: Api.Message;
  msgId: number;
  hasThumb: boolean;
  fileName: string;
  parsed: ReturnType<typeof parseMobileFilename>;
  quality: number;
  duration: number;
}

export async function scanMobileTelegramChannel(
  channelInput: string,
  profileId = '1',
  category: 'auto' | 'movie' | 'series' | 'anime' = 'auto',
  onProgress?: (msg: string) => void,
  onBatchCommitted?: () => Promise<void>
): Promise<number> {
  scanRunning = true;
  scanPaused = false;
  scanStopped = false;
  pauseWaiters = [];

  try {
    const client = await getClient();
    const target = normalizeChannelTarget(channelInput);
    onProgress?.(`Connecting to ${channelInput}...`);
    const entity = await resolveEntity(client, target);
    const channelTitle =
      typeof entity === 'string'
        ? 'Saved Messages'
        : ((entity as { title?: string; username?: string }).title ||
            (entity as { username?: string }).username ||
            target);

    onProgress?.(`Scanning ${channelTitle} (fast batched sync)...`);

    const BATCH_SIZE = 20;
    const episodeSeen = new Map<string, number>(); // key -> best quality
    const firstEpBySeries = new Map<string, TgCandidate>();
    const multiEpSeries = new Set<string>();
    const movieQualities = new Map<string, Set<number>>();
    const metaCache = new Map<string, Awaited<ReturnType<typeof fetchMobileMetadata>>>();
    const photoPosts: Array<{
      msg: Api.Message;
      cleanTitle: string;
      akaTitle: string;
      overview: string | null;
      genres: string | null;
      dataUrl?: string | null;
    }> = [];

    let pendingBatch: TgCandidate[] = [];
    let added = 0;
    let checked = 0;

    const getCachedMeta = async (queryTitle: string, kind: 'movie' | 'series') => {
      const cacheKey = `${kind}:${queryTitle.toLowerCase()}`;
      if (metaCache.has(cacheKey)) return metaCache.get(cacheKey) || null;
      const meta = await fetchMobileMetadata(queryTitle, kind);
      metaCache.set(cacheKey, meta);
      return meta;
    };

    const findMatchingPhotoDataUrl = async (targetTitle: string): Promise<{ dataUrl: string | null; overview: string | null; genres: string | null }> => {
      const norm = targetTitle.toLowerCase().replace(/[^a-z0-9\s]/g, ' ').trim();
      if (!norm || norm.length < 2) return { dataUrl: null, overview: null, genres: null };
      const match = photoPosts.find((p) => {
        const cands = [p.cleanTitle, p.akaTitle]
          .map((t) => t.toLowerCase().replace(/[^a-z0-9\s]/g, ' ').trim())
          .filter((t) => t.length >= 2);
        return cands.some((c) => norm === c || norm.includes(c) || c.includes(norm));
      });
      if (!match) return { dataUrl: null, overview: null, genres: null };
      if (match.dataUrl === undefined) {
        try {
          const buf = await client.downloadMedia(match.msg, {});
          match.dataUrl = buf && (buf as Buffer).length > 0
            ? `data:image/jpeg;base64,${Buffer.from(buf as Uint8Array).toString('base64')}`
            : null;
        } catch {
          match.dataUrl = null;
        }
      }
      return { dataUrl: match.dataUrl, overview: match.overview, genres: match.genres };
    };

    const flushBatch = async () => {
      if (pendingBatch.length === 0) return;
      const batch = pendingBatch;
      pendingBatch = [];

      onProgress?.(`Fetching posters for batch (${added + batch.length} videos)...`);

      for (const item of batch) {
        if (scanStopped) break;
        const tgUri = `tg://${target}/${item.msgId}`;
        const metaQuery = item.parsed.seriesTitle || item.parsed.title;
        const kind = item.parsed.mediaType === 'episode' ? 'series' : 'movie';
        const meta = await getCachedMeta(metaQuery, kind);

        let posterUrl = meta?.poster_url || null;
        let backdropUrl = meta?.backdrop_url || null;
        let overview = meta?.overview || null;
        let genres = meta?.genres || null;

        if (!posterUrl) {
          const photoMatch = await findMatchingPhotoDataUrl(metaQuery);
          if (photoMatch.dataUrl) {
            posterUrl = photoMatch.dataUrl;
            backdropUrl = photoMatch.dataUrl;
            overview = overview || photoMatch.overview;
            genres = genres || photoMatch.genres;
          }
        }

        // Yield briefly to keep React Native UI responsive during batch flush
        await new Promise((r) => setTimeout(r, 10));
        await upsertMobileMedia(
          {
            title: item.parsed.title,
            media_type: item.parsed.mediaType,
            category: item.parsed.category,
            stream_url: tgUri,
            offline_uri: null,
            poster_url: posterUrl,
            backdrop_url: backdropUrl,
            overview,
            genres,
            year: meta?.year || item.parsed.year,
            duration: item.duration,
            series_title: item.parsed.seriesTitle,
            season_number: item.parsed.seasonNumber,
            episode_number: item.parsed.episodeNumber,
          },
          profileId
        );
        added += 1;
      }

      if (onBatchCommitted) await onBatchCommitted();
    };

    for await (const msg of client.iterMessages(entity, { limit: 300 })) {
      if (scanStopped) break;
      if (!(await waitIfPaused())) break;
      checked += 1;
      if (checked % 10 === 0) {
        await new Promise((r) => setTimeout(r, 12));
      }

      if (msg.media instanceof Api.MessageMediaPhoto) {
        const caption = msg.message || '';
        const rawTitle =
          caption.match(/^(?:Title|TV Series|Series|Movie|Name)\s*:\s*(.+)$/im)?.[1] ||
          caption.split('\n')[0] ||
          '';
        const cleanedPhoto = cleanMobileTitle(rawTitle);
        if (cleanedPhoto.length >= 2) {
          const akaRaw = caption.match(/^Also Known As\s*:\s*(.+)$/im)?.[1] || '';
          const storyLine = caption.match(/^Story\s*Line\s*:\s*(.+)$/im)?.[1]?.trim() || null;
          const genreRaw = caption.match(/^Genre\s*:\s*(.+)$/im)?.[1] || '';
          const genres = genreRaw
            ? genreRaw.replace(/#/g, '').replace(/[^\w\s,/-]/g, '').replace(/\s{2,}/g, ' ').trim()
            : null;
          photoPosts.push({
            msg,
            cleanTitle: cleanedPhoto,
            akaTitle: akaRaw ? cleanMobileTitle(akaRaw) : '',
            overview: storyLine,
            genres: genres || null,
          });
          if (photoPosts.length > 300) photoPosts.shift();
        }
        continue;
      }

      if (!(msg.media instanceof Api.MessageMediaDocument)) continue;
      const doc = msg.media.document;
      if (!(doc instanceof Api.Document)) continue;

      const mime = (doc.mimeType || '').toLowerCase();
      let fileName = '';
      let duration = 0;

      for (const attr of doc.attributes) {
        if (attr instanceof Api.DocumentAttributeFilename) {
          fileName = attr.fileName;
        } else if (attr instanceof Api.DocumentAttributeVideo) {
          duration = attr.duration || 0;
        }
      }

      if (!fileName) {
        const firstLine = (msg.message || '').split('\n')[0].trim();
        fileName = firstLine ? `${firstLine}.mp4` : `tg_${msg.id}.mp4`;
      }

      const lower = fileName.toLowerCase();
      const isVideo = mime.startsWith('video/') || VIDEO_EXTS.some((ext) => lower.endsWith(ext));
      if (!isVideo || isCombinedOrSplit(fileName)) continue;
      if (duration > 0 && duration < 300) continue;

      const parsed = parseMobileFilename(fileName, category);
      const quality = detectMobileQuality(fileName);
      const cand: TgCandidate = {
        msg,
        msgId: msg.id,
        hasThumb: Boolean(doc.thumbs && doc.thumbs.length > 0),
        fileName,
        parsed,
        quality,
        duration,
      };

      if (parsed.mediaType === 'episode' && parsed.seriesTitle && parsed.episodeNumber !== null) {
        const seriesKey = parsed.seriesTitle.toLowerCase().trim();
        const epKey = `${seriesKey}:s${parsed.seasonNumber || 1}e${parsed.episodeNumber}`;
        const prevQ = episodeSeen.get(epKey);
        if (prevQ !== undefined && (prevQ === 720 || quality !== 720)) continue;
        episodeSeen.set(epKey, quality);
        if (multiEpSeries.has(seriesKey)) {
          pendingBatch.push(cand);
        } else {
          const held = firstEpBySeries.get(seriesKey);
          if (held) {
            firstEpBySeries.delete(seriesKey);
            multiEpSeries.add(seriesKey);
            pendingBatch.push(held, cand);
          } else {
            firstEpBySeries.set(seriesKey, cand);
          }
        }
      } else {
        const movKey = `${cleanMobileTitle(parsed.title).toLowerCase()}:${parsed.year || ''}`;
        const qSet = movieQualities.get(movKey) || new Set<number>();
        if (qSet.has(quality) || qSet.size >= 2) continue;
        qSet.add(quality);
        movieQualities.set(movKey, qSet);
        pendingBatch.push(cand);
      }

      if (checked % 25 === 0) {
        onProgress?.(`Scanning ${channelTitle} (${checked} msgs • ${added + pendingBatch.length} videos)...`);
      }

      if (pendingBatch.length >= BATCH_SIZE) {
        await flushBatch();
      }
    }

    if (!scanStopped) {
      await flushBatch();
    }

    return added;
  } finally {
    scanRunning = false;
    scanPaused = false;
    scanStopped = false;
    pauseWaiters = [];
  }
}

export async function downloadMobileTelegramVideo(
  tgUri: string,
  destUri: string,
  onProgress?: (pct: number, downloadedBytes: number, totalBytes: number) => void,
  signal?: AbortSignal
): Promise<string> {
  const match = tgUri.match(/^tg:\/\/([^/]+)\/(\d+)$/i);
  if (!match) throw new Error('Invalid Telegram stream URI');
  const [, channelKey, msgIdStr] = match;
  const msgId = parseInt(msgIdStr, 10);

  const client = await getClient();
  const entity = await resolveEntity(client, channelKey);
  const msgs = await client.getMessages(entity, { ids: [msgId] });
  const msg = msgs[0];
  if (!msg || !(msg.media instanceof Api.MessageMediaDocument)) {
    throw new Error('Telegram video message no longer exists.');
  }
  const doc = msg.media.document;
  if (!(doc instanceof Api.Document)) {
    throw new Error('Message does not contain a downloadable video.');
  }

  const totalBytes = Number(doc.size || 0);
  let downloaded = 0;

  const outFile = new File(destUri);
  if (outFile.exists) outFile.delete();
  outFile.create();
  const handle = outFile.open();

  try {
    for await (const chunk of client.iterDownload({
      file: msg.media,
      requestSize: 512 * 1024,
    })) {
      if (signal?.aborted) {
        throw new Error('CANCELLED');
      }
      const u8 = new Uint8Array(chunk);
      handle.writeBytes(u8);
      downloaded += u8.length;
      if (totalBytes > 0 && onProgress) {
        onProgress(Math.min(99, Math.round((downloaded / totalBytes) * 100)), downloaded, totalBytes);
      }
    }
  } catch (err) {
    handle.close();
    if (outFile.exists) {
      try {
        outFile.delete();
      } catch {
        // ignore cleanup error
      }
    }
    throw err;
  }

  handle.close();
  onProgress?.(100, totalBytes, totalBytes);
  return outFile.uri;
}

interface ActiveProxyStream {
  client: TelegramClient;
  media: Api.MessageMediaDocument;
  totalSize: number;
  firstChunk?: Buffer;
  queue: Promise<void>;
}

const activeProxyStreams = new Map<string, ActiveProxyStream>();
let proxyListenerInstalled = false;

function ensureProxyListener() {
  if (proxyListenerInstalled) return;
  const mod = NativeModules.LocalStreamProxy;
  if (!mod) return;
  proxyListenerInstalled = true;
  const emitter = new NativeEventEmitter(mod);
  emitter.addListener(
    'LocalStreamRead',
    (rawEvt: unknown) => {
      const evt = rawEvt as { reqId: string; streamId: string; offset: number; length: number };
      const entry = activeProxyStreams.get(evt.streamId);
      if (!entry) {
        mod.rejectChunk(evt.reqId, 'Stream closed');
        return;
      }
      entry.queue = entry.queue
        .catch(() => {})
        .then(async () => {
          const current = activeProxyStreams.get(evt.streamId);
          if (!current) {
            mod.rejectChunk(evt.reqId, 'Stream closed');
            return;
          }
          try {
            const reqOffset = Math.max(0, Math.floor(evt.offset));
            const reqLen = Math.max(1, Math.floor(evt.length));
            if (reqOffset === 0 && current.firstChunk && reqLen <= current.firstChunk.length) {
              mod.resolveChunk(evt.reqId, current.firstChunk.subarray(0, reqLen).toString('base64'));
              return;
            }
            if (!current.client.connected) {
              await current.client.connect();
            }
            const ALIGN = 4096;
            const alignedOffset = Math.floor(reqOffset / ALIGN) * ALIGN;
            const skip = reqOffset - alignedOffset;
            const need = skip + reqLen;

            const chunks: Buffer[] = [];
            let collected = 0;
            for await (const part of current.client.iterDownload({
              file: current.media,
              offset: bigInt(alignedOffset),
              requestSize: 512 * 1024,
            })) {
              const buf = Buffer.isBuffer(part) ? part : Buffer.from(part as Uint8Array);
              if (buf.length === 0) break;
              chunks.push(buf);
              collected += buf.length;
              if (collected >= need) break;
            }
            const merged = Buffer.concat(chunks, collected);
            const exact = merged.subarray(skip, Math.min(merged.length, skip + reqLen));
            mod.resolveChunk(evt.reqId, exact.toString('base64'));
          } catch (err: unknown) {
            mod.rejectChunk(evt.reqId, err instanceof Error ? err.message : 'Chunk read failed');
          }
        });
    }
  );
}

export async function startMobileTelegramStream(
  tgUri: string
): Promise<{ streamUrl: string; stop: () => void } | null> {
  const mod = NativeModules.LocalStreamProxy;
  if (!mod?.startStream) return null;

  const match = tgUri.match(/^tg:\/\/([^/]+)\/(\d+)$/i);
  if (!match) throw new Error('Invalid Telegram stream URI');
  const [, channelKey, msgIdStr] = match;
  const msgId = parseInt(msgIdStr, 10);

  const client = await getClient();
  const entity = await resolveEntity(client, channelKey);
  const msgs = await client.getMessages(entity, { ids: [msgId] });
  const msg = msgs[0];
  if (!msg || !(msg.media instanceof Api.MessageMediaDocument)) {
    throw new Error('Telegram video message no longer exists.');
  }
  const doc = msg.media.document;
  if (!(doc instanceof Api.Document)) {
    throw new Error('Message does not contain a streamable video.');
  }

  // Pre-fetch the first 512 KB chunk to verify stream readability and give ExoPlayer instant sniff
  const initChunks: Buffer[] = [];
  let initLen = 0;
  for await (const part of client.iterDownload({
    file: msg.media,
    offset: bigInt.zero,
    requestSize: 512 * 1024,
  })) {
    const buf = Buffer.isBuffer(part) ? part : Buffer.from(part as Uint8Array);
    if (buf.length === 0) break;
    initChunks.push(buf);
    initLen += buf.length;
    if (initLen >= 512 * 1024) break;
  }
  if (initLen === 0) {
    throw new Error('Telegram stream returned 0 bytes.');
  }
  const firstChunk = Buffer.concat(initChunks, initLen);

  let ext = '.mp4';
  for (const attr of doc.attributes) {
    if (attr instanceof Api.DocumentAttributeFilename && attr.fileName) {
      const dot = attr.fileName.lastIndexOf('.');
      if (dot >= 0) ext = attr.fileName.slice(dot).toLowerCase();
    }
  }

  ensureProxyListener();
  const streamId = `${channelKey.replace(/[^a-z0-9]/gi, '')}_${msgId}_${Date.now()}${ext}`;
  const totalSize = Number(doc.size || 0);
  const mimeType = doc.mimeType || 'video/mp4';

  activeProxyStreams.set(streamId, {
    client,
    media: msg.media,
    totalSize,
    firstChunk,
    queue: Promise.resolve(),
  });
  try {
    const streamUrl: string = await mod.startStream(streamId, String(totalSize), mimeType);
    return {
      streamUrl,
      stop: () => {
        activeProxyStreams.delete(streamId);
        try {
          mod.stopStream(streamId);
        } catch {
          // ignore
        }
      },
    };
  } catch (err) {
    activeProxyStreams.delete(streamId);
    throw err;
  }
}

// ── Mobile Telegram PIN & Channel Explorer ─────────────────────────────────

export async function getSavedTelegramPin(profileId: string): Promise<string> {
  return (await getSetting(`tg_pin_p${profileId}`)) || '';
}

export async function saveTelegramPin(profileId: string, pin: string): Promise<void> {
  await setSetting(`tg_pin_p${profileId}`, pin.trim());
}

export interface MobileTgBrowseEntry {
  msgId: number;
  fileName: string;
  title: string;
  cleanTitle: string;
  mediaType: 'movie' | 'episode';
  category: 'movie' | 'series' | 'anime';
  seasonNumber: number | null;
  episodeNumber: number | null;
  year: number | null;
  quality: number;
  duration: number;
  size: number;
  date: number;
  thumbBase64?: string | null;
  teraboxUrl?: string | null;
}

const TERABOX_LINK_RE =
  /(https?:\/\/(?:www\.)?(?:terabox\.com|1024terabox\.com|teraboxapp\.com|4funbox\.com|mirrobox\.com|nephobox\.com|momerybox\.com)\/s\/[A-Za-z0-9_-]+)/i;

export async function browseMobileTelegramChannel(
  channelInput: string,
  opts: { offsetId?: number; limit?: number; query?: string } = {}
): Promise<{
  channelTitle: string;
  normalizedChannel: string;
  entries: MobileTgBrowseEntry[];
  nextOffsetId: number;
  hasMore: boolean;
}> {
  const client = await getClient();
  const target = normalizeChannelTarget(channelInput);
  const entity = await resolveEntity(client, target);
  const channelTitle =
    typeof entity === 'string'
      ? 'Saved Messages'
      : ((entity as { title?: string; username?: string }).title ||
          (entity as { username?: string }).username ||
          target);

  const pageSize = opts.limit ?? 12;
  const entries: MobileTgBrowseEntry[] = [];
  let lastSeenMsgId = opts.offsetId ?? 0;
  let scanned = 0;
  const maxScan = opts.query ? 220 : 80;
  let hasMore = false;

  const iterOpts: Record<string, unknown> = { limit: maxScan };
  if (opts.offsetId && opts.offsetId > 0) iterOpts.offsetId = opts.offsetId;
  if (opts.query?.trim()) iterOpts.search = opts.query.trim();

  for await (const msg of client.iterMessages(entity, iterOpts)) {
    if (!msg || typeof msg.id !== 'number') continue;
    lastSeenMsgId = msg.id;
    scanned += 1;

    const msgText = typeof msg.message === 'string' ? msg.message : '';
    const tbMatch = msgText.match(TERABOX_LINK_RE);

    if (msg.media instanceof Api.MessageMediaDocument && msg.media.document instanceof Api.Document) {
      const doc = msg.media.document;
      const mime = (doc.mimeType || '').toLowerCase();
      let fileName = '';
      let duration = 0;
      let height: number | null = null;
      for (const attr of doc.attributes) {
        if (attr instanceof Api.DocumentAttributeFilename) fileName = attr.fileName;
        else if (attr instanceof Api.DocumentAttributeVideo) {
          duration = attr.duration || 0;
          height = attr.h || null;
        }
      }
      if (!fileName) {
        const cap = msgText.split('\n')[0].trim();
        fileName = cap ? `${cap}.mp4` : `tg_${msg.id}.mp4`;
      }
      const ext = fileName.slice(fileName.lastIndexOf('.')).toLowerCase();
      const isVideo = mime.startsWith('video/') || VIDEO_EXTS.includes(ext);
      if (!isVideo) continue;
      if (duration > 0 && duration < 300) continue;

      const parsed = parseMobileFilename(fileName);
      const quality = detectMobileQuality(fileName) || (height && height >= 2000 ? 2160 : height && height >= 1000 ? 1080 : height && height >= 700 ? 720 : 0);

      entries.push({
        msgId: msg.id,
        fileName,
        title: parsed.mediaType === 'episode' ? parsed.seriesTitle || parsed.title : parsed.title,
        cleanTitle: cleanMobileTitle(parsed.mediaType === 'episode' ? parsed.seriesTitle || parsed.title : parsed.title),
        mediaType: parsed.mediaType,
        category: parsed.category,
        seasonNumber: parsed.seasonNumber,
        episodeNumber: parsed.episodeNumber,
        year: parsed.year,
        quality,
        duration,
        size: Number(doc.size || 0),
        date: msg.date || 0,
        thumbBase64: null,
        teraboxUrl: tbMatch ? tbMatch[1] : null,
      });

      if (entries.length >= pageSize) {
        hasMore = true;
        break;
      }
    } else if (tbMatch) {
      const cap = msgText.split('\n')[0].trim() || `TeraBox Video #${msg.id}`;
      const parsed = parseMobileFilename(cap);
      entries.push({
        msgId: msg.id,
        fileName: cap,
        title: parsed.title || cap,
        cleanTitle: cleanMobileTitle(parsed.title || cap),
        mediaType: 'movie',
        category: 'movie',
        seasonNumber: null,
        episodeNumber: null,
        year: parsed.year,
        quality: detectMobileQuality(cap),
        duration: 0,
        size: 0,
        date: msg.date || 0,
        thumbBase64: null,
        teraboxUrl: tbMatch[1],
      });
      if (entries.length >= pageSize) {
        hasMore = true;
        break;
      }
    }
  }

  return {
    channelTitle,
    normalizedChannel: target,
    entries,
    nextOffsetId: lastSeenMsgId,
    hasMore: hasMore || scanned >= maxScan,
  };
}

export async function fetchMobileChannelThumbs(
  channelInput: string,
  msgIds: number[]
): Promise<Record<number, string>> {
  const out: Record<number, string> = {};
  if (msgIds.length === 0) return out;
  try {
    const client = await getClient();
    const target = normalizeChannelTarget(channelInput);
    const entity = await resolveEntity(client, target);
    const msgs = await client.getMessages(entity, { ids: msgIds });
    for (let i = 0; i < msgs.length; i += 4) {
      const slice = msgs.slice(i, i + 4);
      await Promise.all(
        slice.map(async (msg) => {
          if (!msg || typeof msg.id !== 'number') return;
          if (!(msg.media instanceof Api.MessageMediaDocument)) return;
          const doc = msg.media.document;
          if (!(doc instanceof Api.Document) || !doc.thumbs || doc.thumbs.length === 0) return;
          try {
            const downloadable = doc.thumbs.filter(
              (t) => t instanceof Api.PhotoSize || t instanceof Api.PhotoSizeProgressive
            );
            const bestThumb =
              downloadable[downloadable.length - 1] || doc.thumbs[doc.thumbs.length - 1];
            const thumbBuf = await client.downloadMedia(msg.media, { thumb: bestThumb });
            if (thumbBuf && Buffer.isBuffer(thumbBuf) && thumbBuf.length > 100) {
              out[msg.id] = `data:image/jpeg;base64,${thumbBuf.toString('base64')}`;
            }
          } catch {
            // ignore
          }
        })
      );
    }
  } catch {
    // ignore
  }
  return out;
}

export async function importMobileTelegramEntries(
  normalizedChannel: string,
  entries: MobileTgBrowseEntry[],
  targetCategory: 'auto' | 'movie' | 'series' | 'anime' = 'auto',
  profileId = '1'
): Promise<number> {
  let added = 0;
  for (let i = 0; i < entries.length; i += 4) {
    const chunk = entries.slice(i, i + 4);
    const metas = await Promise.all(
      chunk.map(async (entry) => {
        const resolvedCat = targetCategory === 'auto' ? entry.category : targetCategory;
        const isSeries =
          resolvedCat === 'series' || resolvedCat === 'anime'
            ? entry.mediaType === 'episode'
            : false;
        try {
          return await Promise.race([
            fetchMobileMetadata(entry.cleanTitle || entry.title, isSeries ? 'series' : 'movie'),
            new Promise<null>((resolve) => setTimeout(() => resolve(null), 3000)),
          ]);
        } catch {
          return null;
        }
      })
    );

    for (let j = 0; j < chunk.length; j++) {
      const entry = chunk[j];
      const meta = metas[j];
      const resolvedCat = targetCategory === 'auto' ? entry.category : targetCategory;
      const isSeries =
        resolvedCat === 'series' || resolvedCat === 'anime'
          ? entry.mediaType === 'episode'
          : false;
      const tgUri = `tg://${normalizedChannel}/${entry.msgId}`;
      const posterUrl = meta?.poster_url || entry.thumbBase64 || null;
      const backdropUrl = meta?.backdrop_url || meta?.poster_url || entry.thumbBase64 || null;

      await upsertMobileMedia(
        {
          title: entry.title,
          media_type: isSeries ? 'episode' : 'movie',
          category: resolvedCat,
          stream_url: tgUri,
          poster_url: posterUrl,
          backdrop_url: backdropUrl,
          overview: meta?.overview || null,
          genres: meta?.genres || null,
          year: entry.year,
          duration: entry.duration,
          series_title: isSeries ? entry.title : null,
          season_number: isSeries ? entry.seasonNumber ?? 1 : null,
          episode_number: isSeries ? entry.episodeNumber ?? 1 : null,
        },
        profileId
      );
      added += 1;
    }
  }
  return added;
}

export interface MobileTgSearchHit {
  channelTarget: string;
  channelTitle: string;
  entry: MobileTgBrowseEntry;
}

export async function searchMobileTelegramChannels(
  query: string,
  maxChannels = 6
): Promise<MobileTgSearchHit[]> {
  const q = query.trim();
  if (q.length < 2) return [];
  const status = await getMobileTelegramStatus();
  if (!status.connected) return [];

  const dialogs = await getMobileJoinedChannels();
  const targets = dialogs.slice(0, maxChannels);
  const hits: MobileTgSearchHit[] = [];

  for (const d of targets) {
    try {
      const res = await browseMobileTelegramChannel(d.target, { limit: 4, query: q });
      for (const entry of res.entries) {
        hits.push({
          channelTarget: res.normalizedChannel,
          channelTitle: res.channelTitle,
          entry,
        });
      }
    } catch {
      // skip inaccessible channel
    }
  }
  return hits;
}
