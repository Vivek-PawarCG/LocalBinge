import path from 'node:path';
import { Api, TelegramClient } from 'telegram';
import { StringSession } from 'telegram/sessions';
import {
  addTelegramChannel,
  getTelegramChannels,
  getTelegramConfig,
  saveTelegramConfig,
  upsertMediaItem,
  upsertSeries,
} from './db';
import { parseMediaPath } from './scanner';
import { FolderCategory, ScanProgress, TelegramDialogItem, TelegramStatus } from './types';

// big-integer is a dependency of telegram; load dynamically to avoid needing @types/big-integer
// eslint-disable-next-line @typescript-eslint/no-require-imports
const bigInt = require('big-integer');

const VIDEO_EXTS = new Set(['.mp4', '.mkv', '.avi', '.mov', '.webm', '.m4v', '.ts', '.flv', '.wmv']);

let activeClient: TelegramClient | null = null;
let pendingAuth: {
  client: TelegramClient;
  apiId: number;
  apiHash: string;
  phoneNumber: string;
  phoneCodeHash: string;
} | null = null;

export function normalizeChannelName(input: string): string {
  const trimmed = input.trim();
  if (!trimmed || trimmed.toLowerCase() === 'me' || trimmed.toLowerCase() === 'saved') {
    return 'me';
  }
  if (/^-?\d+$/.test(trimmed)) {
    return trimmed;
  }
  const urlMatch = trimmed.match(/t\.me\/(?:s\/)?([a-zA-Z0-9_]+)/i);
  if (urlMatch && urlMatch[1]) return urlMatch[1];
  return trimmed.replace(/^@/, '');
}

async function resolveTelegramEntity(client: TelegramClient, channelKey: string) {
  if (/^-?\d+$/.test(channelKey)) {
    return client.getEntity(bigInt(channelKey));
  }
  return client.getEntity(channelKey);
}

export async function listJoinedTelegramDialogs(): Promise<TelegramDialogItem[]> {
  const client = await getClient();
  const authorized = await client.isUserAuthorized();
  if (!authorized) return [];

  const items: TelegramDialogItem[] = [{ id: 'me', title: 'Saved Messages' }];
  for await (const dialog of client.iterDialogs({ limit: 250 })) {
    if (!dialog.isChannel && !dialog.isGroup) continue;
    const entity = dialog.entity as { username?: string } | undefined;
    const idStr = dialog.id ? String(dialog.id) : '';
    if (!idStr) continue;
    items.push({
      id: entity?.username ? entity.username : idStr,
      title: dialog.title || entity?.username || idStr,
      username: entity?.username,
    });
  }
  return items;
}

async function getClient(): Promise<TelegramClient> {
  const cfg = getTelegramConfig();
  if (!cfg.apiId || !cfg.apiHash) {
    throw new Error('Telegram API ID and API Hash are not configured');
  }
  if (activeClient && activeClient.connected) {
    return activeClient;
  }
  const client = new TelegramClient(new StringSession(cfg.session), cfg.apiId, cfg.apiHash, {
    connectionRetries: 5,
  });
  await client.connect();
  activeClient = client;
  return client;
}

export async function getTelegramStatus(): Promise<TelegramStatus> {
  const cfg = getTelegramConfig();
  const hasCredentials = Boolean(cfg.apiId && cfg.apiHash);
  if (!hasCredentials || !cfg.session) {
    return { hasCredentials, authorized: false };
  }
  try {
    const client = await getClient();
    const authorized = await client.isUserAuthorized();
    if (!authorized) return { hasCredentials, authorized: false };
    const me = (await client.getMe()) as Api.User;
    const userLabel = [me.firstName, me.lastName].filter(Boolean).join(' ') || me.username || 'Telegram User';
    return { hasCredentials, authorized: true, user: userLabel };
  } catch {
    return { hasCredentials, authorized: false };
  }
}

export async function sendTelegramCode(
  apiId: number,
  apiHash: string,
  phoneNumber: string
): Promise<{ ok: boolean; error?: string }> {
  try {
    saveTelegramConfig({ apiId, apiHash });
    const client = new TelegramClient(new StringSession(''), apiId, apiHash, {
      connectionRetries: 5,
    });
    await client.connect();
    const res = await client.sendCode({ apiId, apiHash }, phoneNumber.trim());
    pendingAuth = {
      client,
      apiId,
      apiHash,
      phoneNumber: phoneNumber.trim(),
      phoneCodeHash: res.phoneCodeHash,
    };
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

export async function signInTelegram(
  code: string,
  password?: string
): Promise<{ ok: boolean; needsPassword?: boolean; error?: string }> {
  if (!pendingAuth) {
    return { ok: false, error: 'No pending login. Request a code first.' };
  }
  const { client, apiId, apiHash, phoneNumber, phoneCodeHash } = pendingAuth;
  try {
    try {
      await client.invoke(
        new Api.auth.SignIn({
          phoneNumber,
          phoneCodeHash,
          phoneCode: code.trim(),
        })
      );
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.includes('SESSION_PASSWORD_NEEDED')) {
        if (!password) {
          return { ok: false, needsPassword: true, error: '2FA password required' };
        }
        await client.signInWithPassword(
          { apiId, apiHash },
          {
            password: async () => password,
            onError: async (e) => {
              throw e;
            },
          }
        );
      } else {
        throw err;
      }
    }

    const saved = client.session.save();
    const sessionStr = typeof saved === 'string' ? saved : '';
    saveTelegramConfig({ apiId, apiHash, session: sessionStr });
    activeClient = client;
    pendingAuth = null;
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

export async function logoutTelegram(): Promise<void> {
  if (activeClient) {
    try {
      await activeClient.disconnect();
    } catch {
      // Ignore
    }
    activeClient = null;
  }
  saveTelegramConfig({ session: '' });
}

export async function scanTelegramChannel(
  channelInput: string,
  category: FolderCategory,
  onProgress?: (progress: ScanProgress) => void
): Promise<{ added: number; title: string }> {
  const normalized = normalizeChannelName(channelInput);
  const client = await getClient();
  const authorized = await client.isUserAuthorized();
  if (!authorized) {
    throw new Error('Telegram account is not signed in');
  }

  const entity = await resolveTelegramEntity(client, normalized);
  const channelTitle =
    normalized === 'me'
      ? 'Saved Messages'
      : (entity as { title?: string; username?: string }).title ||
        (entity as { username?: string }).username ||
        normalized;

  addTelegramChannel(normalized, channelTitle, category);

  onProgress?.({
    status: 'scanning',
    total: 0,
    processed: 0,
    message: `Scanning Telegram: ${channelTitle}...`,
  });

  let added = 0;
  let scannedMsgs = 0;

  for await (const msg of client.iterMessages(entity, { limit: 1500 })) {
    scannedMsgs += 1;
    if (!(msg.media instanceof Api.MessageMediaDocument)) continue;
    const doc = msg.media.document;
    if (!(doc instanceof Api.Document)) continue;

    const mime = (doc.mimeType || '').toLowerCase();
    let fileName = '';
    let duration = 0;
    let width: number | null = null;
    let height: number | null = null;

    for (const attr of doc.attributes) {
      if (attr instanceof Api.DocumentAttributeFilename) {
        fileName = attr.fileName;
      } else if (attr instanceof Api.DocumentAttributeVideo) {
        duration = attr.duration || 0;
        width = attr.w || null;
        height = attr.h || null;
      }
    }

    if (!fileName) {
      const captionFirst = (msg.message || '').split('\n')[0].trim();
      fileName = captionFirst ? `${captionFirst}.mp4` : `tg_${msg.id}.mp4`;
    }

    const ext = path.extname(fileName).toLowerCase();
    const isVideo = mime.startsWith('video/') || VIDEO_EXTS.has(ext);
    if (!isVideo) continue;

    const fakeRoot = channelTitle;
    const fakePath = path.join(fakeRoot, fileName);
    const parsed = parseMediaPath(fakePath, fakeRoot, category);

    let seriesId: number | null = null;
    if (parsed.mediaType === 'episode' && parsed.seriesTitle && parsed.cleanSeriesTitle) {
      const series = upsertSeries({
        title: parsed.seriesTitle,
        cleanTitle: parsed.cleanSeriesTitle,
        category: parsed.category === 'anime' ? 'anime' : 'series',
      });
      seriesId = series.id;
    }

    const detectedVideoCodec = /x265|hevc|h\.?265/i.test(fileName) ? 'hevc' : 'h264';
    const detectedAudioCodec = /ddp|eac3|dd\+/i.test(fileName)
      ? 'eac3'
      : /\bac3\b|\bdts\b/i.test(fileName)
      ? 'ac3'
      : 'aac';
    if (!height) {
      if (/2160p|4k/i.test(fileName)) height = 2160;
      else if (/1080p/i.test(fileName)) height = 1080;
      else if (/720p/i.test(fileName)) height = 720;
      else if (/480p/i.test(fileName)) height = 480;
    }

    const tgUri = `tg://${normalized}/${msg.id}`;
    upsertMediaItem({
      series_id: seriesId,
      folder_id: null,
      title: parsed.episodeTitle,
      file_path: tgUri,
      stream_url: tgUri,
      media_type: parsed.mediaType,
      category: parsed.category,
      season_number: parsed.seasonNumber,
      episode_number: parsed.episodeNumber,
      duration,
      video_codec: detectedVideoCodec,
      audio_codec: detectedAudioCodec,
      width,
      height,
      thumbnail_path: null,
      year: parsed.year,
      subtitles_json: '[]',
    });

    added += 1;
    if (added % 5 === 0) {
      onProgress?.({
        status: 'probing',
        total: 0,
        processed: added,
        currentFile: fileName,
        message: `Found ${added} videos in ${channelTitle} (checked ${scannedMsgs} msgs)...`,
      });
    }
  }

  return { added, title: channelTitle };
}

export async function scanAllTelegramChannels(
  onProgress?: (progress: ScanProgress) => void
): Promise<void> {
  const channels = getTelegramChannels();
  if (channels.length === 0) return;
  const status = await getTelegramStatus();
  if (!status.authorized) return;

  for (const ch of channels) {
    try {
      await scanTelegramChannel(ch.channel, ch.category, onProgress);
    } catch {
      // Skip unreachable channel
    }
  }
}

export interface TelegramMediaDescriptor {
  media: Api.MessageMediaDocument;
  totalSize: number;
  mimeType: string;
  fileName: string;
}

const msgCache = new Map<string, { data: TelegramMediaDescriptor; ts: number }>();

export async function getTelegramMediaDescriptor(
  channel: string,
  messageId: number
): Promise<TelegramMediaDescriptor | null> {
  const key = `${channel}/${messageId}`;
  const cached = msgCache.get(key);
  if (cached && Date.now() - cached.ts < 10 * 60 * 1000) {
    return cached.data;
  }

  const client = await getClient();
  const entity = await resolveTelegramEntity(client, channel);
  const msgs = await client.getMessages(entity, { ids: [messageId] });
  const msg = msgs[0];
  if (!msg || !(msg.media instanceof Api.MessageMediaDocument)) return null;
  const doc = msg.media.document;
  if (!(doc instanceof Api.Document)) return null;

  let fileName = `video_${messageId}.mp4`;
  for (const attr of doc.attributes) {
    if (attr instanceof Api.DocumentAttributeFilename) {
      fileName = attr.fileName;
      break;
    }
  }

  const data: TelegramMediaDescriptor = {
    media: msg.media,
    totalSize: Number(doc.size),
    mimeType: doc.mimeType || 'video/mp4',
    fileName,
  };
  msgCache.set(key, { data, ts: Date.now() });
  return data;
}

export async function* iterTelegramBytes(
  descriptor: TelegramMediaDescriptor,
  start: number,
  end: number
): AsyncGenerator<Buffer> {
  const client = await getClient();
  // Telegram MTProto requires offset aligned to 4096 bytes
  const align = 4096;
  const alignedStart = Math.floor(start / align) * align;
  let skipBytes = start - alignedStart;
  let remaining = end - start + 1;

  for await (const chunk of client.iterDownload({
    file: descriptor.media,
    offset: bigInt(alignedStart),
    requestSize: 512 * 1024,
  })) {
    if (remaining <= 0) break;
    let buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    if (skipBytes > 0) {
      if (buf.length <= skipBytes) {
        skipBytes -= buf.length;
        continue;
      }
      buf = buf.subarray(skipBytes);
      skipBytes = 0;
    }
    if (buf.length > remaining) {
      buf = buf.subarray(0, remaining);
    }
    remaining -= buf.length;
    yield buf;
  }
}
