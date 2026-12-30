import { NativeEventEmitter, NativeModules } from 'react-native';
import { Api, TelegramClient } from 'telegram';
import { StringSession } from 'telegram/sessions/StringSession';
import { File } from 'expo-file-system';
import { Buffer } from 'buffer';
import { getSetting, setSetting, upsertMobileMedia } from './storage';
import { fetchMobileMetadata } from './resolvers';
import {
  cleanMobileTitle,
  detectMobileQuality,
  isCombinedOrSplit,
  parseMobileFilename,
  resolveTelegramBrowseTitle,
} from './utils';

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
    appVersion: '0.4.8',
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
    appVersion: '0.4.8',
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

export class TelegramUnsupportedStreamError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'TelegramUnsupportedStreamError';
  }
}

interface DetectedContainer {
  ext: string;
  mimeType: string;
  supported: boolean;
  label: string;
}

function detectContainerFromMagic(buf: Buffer, fallbackExt: string): DetectedContainer {
  if (buf.length >= 8) {
    const box = buf.toString('ascii', 4, 8);
    if (box === 'ftyp' || box === 'moov' || box === 'mdat' || box === 'free' || box === 'wide') {
      return { ext: '.mp4', mimeType: 'video/mp4', supported: true, label: 'MP4' };
    }
  }
  if (buf.length >= 4 && buf[0] === 0x1a && buf[1] === 0x45 && buf[2] === 0xdf && buf[3] === 0xa3) {
    const headStr = Buffer.from(buf.subarray(0, Math.min(64, buf.length))).toString('ascii').toLowerCase();
    if (headStr.includes('webm')) {
      return { ext: '.webm', mimeType: 'video/webm', supported: true, label: 'WebM' };
    }
    return { ext: '.mkv', mimeType: 'video/x-matroska', supported: true, label: 'MKV' };
  }
  if (buf.length >= 12 && buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'AVI ') {
    return { ext: '.avi', mimeType: 'video/x-msvideo', supported: false, label: 'AVI' };
  }
  if (buf.length >= 3 && buf.toString('ascii', 0, 3) === 'FLV') {
    return { ext: '.flv', mimeType: 'video/x-flv', supported: false, label: 'FLV' };
  }
  if (buf.length >= 4 && buf[0] === 0x30 && buf[1] === 0x26 && buf[2] === 0xb2 && buf[3] === 0x75) {
    return { ext: '.wmv', mimeType: 'video/x-ms-wmv', supported: false, label: 'WMV' };
  }
  if (buf.length >= 4 && buf.toString('ascii', 0, 4) === '.RMF') {
    return { ext: '.rmvb', mimeType: 'application/vnd.rn-realmedia-vbr', supported: false, label: 'RMVB' };
  }
  if (buf.length >= 1 && buf[0] === 0x47 && (buf.length < 189 || buf[188] === 0x47)) {
    return { ext: '.ts', mimeType: 'video/mp2t', supported: true, label: 'MPEG-TS' };
  }
  if (['.avi', '.flv', '.wmv', '.rmvb'].includes(fallbackExt)) {
    return { ext: fallbackExt, mimeType: 'application/octet-stream', supported: false, label: fallbackExt.slice(1).toUpperCase() };
  }
  return { ext: fallbackExt || '.mp4', mimeType: 'application/octet-stream', supported: false, label: 'UNKNOWN' };
}

const PROXY_BLOCK_SIZE = 256 * 1024;
const READ_AHEAD_MAX_BLOCKS = 16; // ~4 MB per stream
const MAX_CONCURRENT_FETCHES = 3;

interface SemaphoreWaiter {
  resolve: () => void;
  reject: (err: Error) => void;
  gen: number;
}

interface ActiveProxyStream {
  streamId: string;
  client: TelegramClient;
  entity: unknown;
  msgId: number;
  media: Api.MessageMediaDocument;
  totalSize: number;
  firstChunk?: Buffer;
  generation: number;
  lastReadOffset: number;
  inFlight: number;
  waiters: SemaphoreWaiter[];
  readAheadCache: Map<number, Buffer>;
  prefetchingOffsets: Set<number>;
  deadConns: Set<number>;
  lastError?: string;
  errorListeners: Set<(msg: string) => void>;
}

const activeProxyStreams = new Map<string, ActiveProxyStream>();
let proxyListenerInstalled = false;

export function getTelegramProxyError(streamId: string): string | undefined {
  return activeProxyStreams.get(streamId)?.lastError;
}

export function subscribeTelegramProxyError(
  streamId: string,
  listener: (msg: string) => void
): () => void {
  const entry = activeProxyStreams.get(streamId);
  if (!entry) return () => {};
  if (entry.lastError) listener(entry.lastError);
  entry.errorListeners.add(listener);
  return () => {
    entry.errorListeners.delete(listener);
  };
}

function recordStreamError(entry: ActiveProxyStream, streamId: string, offset: number, rawMsg: string) {
  const friendly = `Connection interrupted — tap Download & Play Locally, or try again.`;
  entry.lastError = friendly;
  console.error(`[tg-stream] ${streamId} failed at offset ${offset}: ${rawMsg}`);
  for (const fn of entry.errorListeners) {
    try {
      fn(friendly);
    } catch {
      // ignore
    }
  }
}

async function withStreamSemaphore<T>(
  entry: ActiveProxyStream,
  connId: number,
  gen: number,
  isSeek: boolean,
  fn: () => Promise<T>
): Promise<T> {
  const cap = isSeek ? MAX_CONCURRENT_FETCHES + 1 : MAX_CONCURRENT_FETCHES;
  if (entry.inFlight >= cap) {
    await new Promise<void>((resolve, reject) => {
      const waiter: SemaphoreWaiter = { resolve, reject, gen };
      if (isSeek) {
        entry.waiters.unshift(waiter);
      } else {
        entry.waiters.push(waiter);
      }
    });
  }
  if (!activeProxyStreams.has(entry.streamId)) {
    throw new Error('Stream closed');
  }
  if (gen < entry.generation) {
    throw new Error('Superseded by seek');
  }
  if (connId >= 0 && entry.deadConns.has(connId)) {
    throw new Error('Connection closed');
  }
  entry.inFlight += 1;
  try {
    return await fn();
  } finally {
    entry.inFlight = Math.max(0, entry.inFlight - 1);
    while (entry.waiters.length > 0) {
      const next = entry.waiters.shift()!;
      if (next.gen < entry.generation) {
        next.reject(new Error('Superseded by seek'));
        continue;
      }
      next.resolve();
      break;
    }
  }
}

function cacheReadAheadBlock(entry: ActiveProxyStream, blockOffset: number, buf: Buffer) {
  if (buf.length === 0) return;
  if (entry.readAheadCache.has(blockOffset)) {
    entry.readAheadCache.delete(blockOffset);
  }
  entry.readAheadCache.set(blockOffset, buf);
  while (entry.readAheadCache.size > READ_AHEAD_MAX_BLOCKS) {
    const oldestKey = entry.readAheadCache.keys().next().value;
    if (oldestKey === undefined) break;
    entry.readAheadCache.delete(oldestKey);
  }
}

function scheduleReadAhead(entry: ActiveProxyStream, nextOffset: number, gen: number) {
  if (gen !== entry.generation) return;
  const alignedBlock = Math.floor(nextOffset / PROXY_BLOCK_SIZE) * PROXY_BLOCK_SIZE;
  if (
    alignedBlock <= 0 ||
    alignedBlock >= entry.totalSize ||
    entry.readAheadCache.has(alignedBlock) ||
    entry.prefetchingOffsets.has(alignedBlock) ||
    entry.inFlight >= MAX_CONCURRENT_FETCHES ||
    !activeProxyStreams.has(entry.streamId)
  ) {
    return;
  }
  const len = Math.min(PROXY_BLOCK_SIZE, entry.totalSize - alignedBlock);
  entry.prefetchingOffsets.add(alignedBlock);
  void withStreamSemaphore(entry, -1, gen, false, async () => {
    const block = await readWithRetryAndRefresh(entry, alignedBlock, len, gen);
    if (gen === entry.generation) {
      cacheReadAheadBlock(entry, alignedBlock, block);
    }
  })
    .catch(() => {
      // background prefetch failure is non-fatal
    })
    .finally(() => {
      entry.prefetchingOffsets.delete(alignedBlock);
    });
}

async function readTelegramRangeAligned(
  entry: ActiveProxyStream,
  startOffset: number,
  reqLen: number,
  gen: number
): Promise<Buffer> {
  const ALIGN = 4096;
  const ONE_MB = 1024 * 1024;
  const maxAvailable = entry.totalSize > 0 ? Math.max(0, entry.totalSize - startOffset) : reqLen;
  const targetLen = Math.min(reqLen, maxAvailable);
  if (targetLen <= 0) return Buffer.alloc(0);

  const alignedStart = Math.floor(startOffset / ALIGN) * ALIGN;
  const skip = startOffset - alignedStart;
  const need = skip + targetLen;

  const chunks: Buffer[] = [];
  let collected = 0;
  let cursor = alignedStart;
  let emptyLoops = 0;

  while (collected < need && (entry.totalSize <= 0 || cursor < entry.totalSize)) {
    if (gen < entry.generation || !activeProxyStreams.has(entry.streamId)) {
      throw new Error('Superseded by seek');
    }
    if (!entry.client.connected) {
      await entry.client.connect();
    }
    // Keep each upload.getFile request 4096-aligned and within a single 1 MB boundary
    const bytesToBoundary = ONE_MB - (cursor % ONE_MB);
    const reqSize = Math.min(PROXY_BLOCK_SIZE, bytesToBoundary);
    let gotThisPass = 0;
    for await (const part of entry.client.iterDownload({
      file: entry.media,
      offset: bigInt(cursor),
      requestSize: reqSize,
    })) {
      if (gen < entry.generation || !activeProxyStreams.has(entry.streamId)) {
        throw new Error('Superseded by seek');
      }
      const buf = Buffer.isBuffer(part) ? part : Buffer.from(part as Uint8Array);
      if (buf.length === 0) break;
      chunks.push(buf);
      collected += buf.length;
      cursor += buf.length;
      gotThisPass += buf.length;
      if (collected >= need || cursor % ONE_MB === 0 || (entry.totalSize > 0 && cursor >= entry.totalSize)) {
        break;
      }
    }
    if (gotThisPass === 0) {
      emptyLoops += 1;
      if (emptyLoops >= 2) break;
    } else {
      emptyLoops = 0;
    }
  }

  const merged = Buffer.concat(chunks, collected);
  return Buffer.from(merged.subarray(skip, Math.min(merged.length, skip + targetLen)));
}

async function readWithRetryAndRefresh(
  entry: ActiveProxyStream,
  startOffset: number,
  reqLen: number,
  gen: number
): Promise<Buffer> {
  const backoffs = [500, 1000, 2000, 4000];
  let refreshedFileRef = false;
  let attempt = 0;

  while (attempt < 4) {
    if (gen < entry.generation || !activeProxyStreams.has(entry.streamId)) {
      throw new Error('Superseded by seek');
    }
    try {
      const buf = await readTelegramRangeAligned(entry, startOffset, reqLen, gen);
      const expected = entry.totalSize > 0 ? Math.min(reqLen, Math.max(0, entry.totalSize - startOffset)) : reqLen;
      if (buf.length >= expected || (entry.totalSize > 0 && startOffset + buf.length >= entry.totalSize)) {
        return buf;
      }
      throw new Error(`Short read: requested=${reqLen} received=${buf.length}`);
    } catch (err: unknown) {
      const errName = err instanceof Error ? err.name : 'Error';
      const errMsg = err instanceof Error ? err.message : String(err);

      if (errMsg === 'Superseded by seek' || gen < entry.generation) {
        throw err;
      }

      // Handle FLOOD_WAIT without consuming failure budget
      const floodMatch = errMsg.match(/FLOOD_WAIT_(\d+)/i);
      const floodSec = floodMatch ? parseInt(floodMatch[1], 10) : (err as { seconds?: number })?.seconds;
      if (floodSec && floodSec > 0) {
        const waitMs = Math.min(30, floodSec) * 1000;
        console.warn(`[tg-stream] FLOOD_WAIT ${floodSec}s on ${entry.streamId}, waiting ${waitMs}ms`);
        await new Promise((r) => setTimeout(r, waitMs));
        continue;
      }

      // Refresh expired file reference once before counting as a failed attempt
      if (!refreshedFileRef && /FILE_REFERENCE_EXPIRED|FILEREF_UPGRADE_NEEDED|file.?reference/i.test(errMsg)) {
        refreshedFileRef = true;
        try {
          const msgs = await entry.client.getMessages(entry.entity as never, { ids: [entry.msgId] });
          const fresh = msgs[0];
          if (fresh && fresh.media instanceof Api.MessageMediaDocument) {
            entry.media = fresh.media;
            continue;
          }
        } catch {
          // fall through to retry count
        }
      }

      attempt += 1;
      console.error('[tg-stream] chunk failed', {
        streamId: entry.streamId,
        offset: startOffset,
        requested: reqLen,
        received: 0,
        attempt,
        generation: gen,
        errorName: errName,
        errorMessage: errMsg,
      });
      if (attempt >= 4 || gen < entry.generation || !activeProxyStreams.has(entry.streamId)) {
        throw err;
      }
      await new Promise((r) => setTimeout(r, backoffs[attempt - 1] || 2000));
    }
  }
  throw new Error('Exhausted chunk retries');
}

function ensureProxyListener() {
  if (proxyListenerInstalled) return;
  const mod = NativeModules.LocalStreamProxy;
  if (!mod) return;
  proxyListenerInstalled = true;
  const emitter = new NativeEventEmitter(mod);

  emitter.addListener('LocalStreamConnClosed', (rawEvt: unknown) => {
    const evt = rawEvt as { streamId?: string; connId?: number };
    if (!evt?.streamId || typeof evt.connId !== 'number') return;
    const entry = activeProxyStreams.get(evt.streamId);
    if (entry) entry.deadConns.add(evt.connId);
  });

  emitter.addListener('LocalStreamError', (rawEvt: unknown) => {
    const evt = rawEvt as { streamId?: string; offset?: number; message?: string };
    if (!evt?.streamId) return;
    const entry = activeProxyStreams.get(evt.streamId);
    if (entry && evt.message) {
      recordStreamError(entry, evt.streamId, evt.offset ?? 0, evt.message);
    }
  });

  emitter.addListener(
    'LocalStreamRead',
    (rawEvt: unknown) => {
      const evt = rawEvt as {
        reqId: string;
        streamId: string;
        connId?: number;
        offset: number;
        length: number;
      };
      const entry = activeProxyStreams.get(evt.streamId);
      if (!entry) {
        mod.rejectChunk(evt.reqId, 'Stream closed');
        return;
      }
      const connId = typeof evt.connId === 'number' ? evt.connId : -1;
      if (connId >= 0 && entry.deadConns.has(connId)) {
        mod.rejectChunk(evt.reqId, 'Connection closed');
        return;
      }

      const reqOffset = Math.max(0, Math.floor(evt.offset));
      const reqLen = Math.max(1, Math.floor(evt.length));
      const isSeek = reqOffset > 0 && Math.abs(reqOffset - entry.lastReadOffset) > 1024 * 1024;
      const t0 = Date.now();

      if (isSeek) {
        entry.generation += 1;
        entry.prefetchingOffsets.clear();
        const genNow = entry.generation;
        const kept: SemaphoreWaiter[] = [];
        for (const w of entry.waiters) {
          if (w.gen < genNow) {
            w.reject(new Error('Superseded by seek'));
          } else {
            kept.push(w);
          }
        }
        entry.waiters = kept;
        console.log('[tg-stream] seek', {
          streamId: evt.streamId,
          offset: reqOffset,
          alignedOffset: Math.floor(reqOffset / 4096) * 4096,
          generation: genNow,
          connId,
        });
      }

      const gen = entry.generation;
      entry.lastReadOffset = reqOffset + reqLen;

      // Serve offset-0 sniff reads from cached firstChunk immediately
      if (reqOffset === 0 && entry.firstChunk && reqLen <= entry.firstChunk.length) {
        mod.resolveChunk(
          evt.reqId,
          Buffer.from(entry.firstChunk.subarray(0, reqLen)).toString('base64')
        );
        scheduleReadAhead(entry, reqOffset + reqLen, gen);
        return;
      }

      // Check read-ahead cache
      const blockOffset = Math.floor(reqOffset / PROXY_BLOCK_SIZE) * PROXY_BLOCK_SIZE;
      const cachedBlock = entry.readAheadCache.get(blockOffset);
      const offsetInBlock = reqOffset - blockOffset;
      if (cachedBlock && offsetInBlock + reqLen <= cachedBlock.length) {
        mod.resolveChunk(
          evt.reqId,
          Buffer.from(cachedBlock.subarray(offsetInBlock, offsetInBlock + reqLen)).toString('base64')
        );
        scheduleReadAhead(entry, reqOffset + reqLen, gen);
        return;
      }

      if (isSeek) {
        // Seek-target prefetch: immediately warm the next sequential block at the target
        scheduleReadAhead(entry, blockOffset + PROXY_BLOCK_SIZE, gen);
      }

      void withStreamSemaphore(entry, connId, gen, isSeek, async () => {
        let exact: Buffer;
        if (reqOffset === 0 && entry.firstChunk && reqLen > entry.firstChunk.length) {
          const cachedPart = entry.firstChunk;
          const tail = await readWithRetryAndRefresh(entry, cachedPart.length, reqLen - cachedPart.length, gen);
          exact = Buffer.concat([cachedPart, tail], cachedPart.length + tail.length);
        } else {
          exact = await readWithRetryAndRefresh(entry, reqOffset, reqLen, gen);
        }
        if (exact.length === 0) {
          throw new Error(`Empty read at offset ${reqOffset}`);
        }
        if (gen === entry.generation && reqOffset === blockOffset && exact.length === PROXY_BLOCK_SIZE) {
          cacheReadAheadBlock(entry, blockOffset, exact);
        }
        if (isSeek) {
          console.log('[tg-stream] seek-first-byte', {
            streamId: evt.streamId,
            offset: reqOffset,
            generation: gen,
            latencyMs: Date.now() - t0,
          });
        }
        mod.resolveChunk(evt.reqId, exact.toString('base64'));
        scheduleReadAhead(entry, reqOffset + exact.length, gen);
      }).catch((err: unknown) => {
        const msg = err instanceof Error ? err.message : 'Chunk read failed';
        if (isSeek && msg !== 'Superseded by seek') {
          console.error('[tg-stream] seek failed', {
            streamId: evt.streamId,
            offset: reqOffset,
            generation: gen,
            latencyMs: Date.now() - t0,
            error: msg,
          });
        }
        if (msg !== 'Connection closed' && msg !== 'Stream closed' && msg !== 'Superseded by seek') {
          recordStreamError(entry, evt.streamId, reqOffset, msg);
        }
        mod.rejectChunk(evt.reqId, msg);
      });
    }
  );
}

const tgMsgCache = new Map<string, { entity: unknown; msg: Api.Message; ts: number }>();

export async function startMobileTelegramStream(
  tgUri: string
): Promise<{ streamUrl: string; streamId: string; stop: () => void } | null> {
  const mod = NativeModules.LocalStreamProxy;
  if (!mod?.startStream) return null;

  const match = tgUri.match(/^tg:\/\/([^/]+)\/(\d+)$/i);
  if (!match) throw new Error('Invalid Telegram stream URI');
  const [, channelKey, msgIdStr] = match;
  const msgId = parseInt(msgIdStr, 10);

  const client = await getClient();
  const cacheKey = `${channelKey}/${msgId}`;
  const cached = tgMsgCache.get(cacheKey);
  let entity: unknown;
  let msg: Api.Message | undefined;

  if (cached && Date.now() - cached.ts < 10 * 60 * 1000) {
    entity = cached.entity;
    msg = cached.msg;
  } else {
    entity = await resolveEntity(client, channelKey);
    const msgs = await client.getMessages(entity as never, { ids: [msgId] });
    msg = msgs[0];
    if (msg) {
      tgMsgCache.set(cacheKey, { entity, msg, ts: Date.now() });
    }
  }

  if (!msg || !(msg.media instanceof Api.MessageMediaDocument)) {
    throw new Error('Telegram video message no longer exists.');
  }
  const doc = msg.media.document;
  if (!(doc instanceof Api.Document)) {
    throw new Error('Message does not contain a streamable video.');
  }

  // Pre-fetch the first 64 KB chunk to verify stream readability and detect container magic
  const PREFETCH_BYTES = 64 * 1024;
  const initChunks: Buffer[] = [];
  let initLen = 0;
  for await (const part of client.iterDownload({
    file: msg.media,
    offset: bigInt.zero,
    requestSize: PREFETCH_BYTES,
  })) {
    const buf = Buffer.isBuffer(part) ? part : Buffer.from(part as Uint8Array);
    if (buf.length === 0) break;
    initChunks.push(buf);
    initLen += buf.length;
    if (initLen >= PREFETCH_BYTES) break;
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

  const totalSize = Number(doc.size || 0);
  const headHex = Buffer.from(firstChunk.subarray(0, 16)).toString('hex');
  const detected = detectContainerFromMagic(firstChunk, ext);
  console.log('[tg-stream]', {
    ext,
    detectedExt: detected.ext,
    detectedLabel: detected.label,
    docMimeType: doc.mimeType || '',
    size: totalSize,
    headHex,
  });

  if (!detected.supported) {
    throw new TelegramUnsupportedStreamError(
      "This format can't stream on mobile — downloading to play locally."
    );
  }

  ensureProxyListener();
  const streamId = `${channelKey.replace(/[^a-z0-9]/gi, '')}_${msgId}_${Date.now()}${detected.ext}`;
  const mimeType = detected.mimeType;

  activeProxyStreams.set(streamId, {
    streamId,
    client,
    entity,
    msgId,
    media: msg.media,
    totalSize,
    firstChunk,
    generation: 0,
    lastReadOffset: 0,
    inFlight: 0,
    waiters: [],
    readAheadCache: new Map<number, Buffer>(),
    prefetchingOffsets: new Set<number>(),
    deadConns: new Set<number>(),
    errorListeners: new Set(),
  });
  try {
    const streamUrl: string = await mod.startStream(streamId, String(totalSize), mimeType);
    return {
      streamUrl,
      streamId,
      stop: () => {
        const entry = activeProxyStreams.get(streamId);
        activeProxyStreams.delete(streamId);
        if (entry) {
          entry.generation += 1;
          entry.readAheadCache.clear();
          entry.prefetchingOffsets.clear();
          const waiters = entry.waiters.splice(0, entry.waiters.length);
          for (const w of waiters) w.reject(new Error('Stream closed'));
        }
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
      const rawTitle = parsed.mediaType === 'episode' ? parsed.seriesTitle || parsed.title : parsed.title;
      const resolvedTitle = resolveTelegramBrowseTitle(rawTitle, fileName, msgText, msg.id);

      entries.push({
        msgId: msg.id,
        fileName,
        title: resolvedTitle,
        cleanTitle: cleanMobileTitle(resolvedTitle) || resolvedTitle,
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
      const resolvedTitle = resolveTelegramBrowseTitle(parsed.title, cap, msgText, msg.id);
      entries.push({
        msgId: msg.id,
        fileName: cap,
        title: resolvedTitle,
        cleanTitle: cleanMobileTitle(resolvedTitle) || resolvedTitle,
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
      const safeTitle = resolveTelegramBrowseTitle(
        entry.title,
        entry.fileName,
        '',
        entry.msgId
      );
      const posterUrl = meta?.poster_url || entry.thumbBase64 || null;
      const backdropUrl = meta?.backdrop_url || meta?.poster_url || entry.thumbBase64 || null;

      await upsertMobileMedia(
        {
          title: safeTitle,
          media_type: isSeries ? 'episode' : 'movie',
          category: resolvedCat,
          stream_url: tgUri,
          poster_url: posterUrl,
          backdrop_url: backdropUrl,
          overview: meta?.overview || null,
          genres: meta?.genres || null,
          year: entry.year,
          duration: entry.duration,
          series_title: isSeries ? safeTitle : null,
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
