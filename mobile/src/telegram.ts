import { Api, TelegramClient } from 'telegram';
import { StringSession } from 'telegram/sessions/StringSession';
import { File } from 'expo-file-system';
import { getSetting, setSetting, upsertMobileMedia } from './storage';
import { fetchMobileMetadata } from './resolvers';

// eslint-disable-next-line @typescript-eslint/no-require-imports
const bigInt = require('big-integer');

const VIDEO_EXTS = ['.mp4', '.mkv', '.avi', '.mov', '.webm', '.m4v', '.ts', '.flv'];

let activeClient: TelegramClient | null = null;
let pendingPhoneCodeHash = '';
let pendingPhone = '';
let pendingApiId = 0;
let pendingApiHash = '';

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

function cleanMobileTitle(raw: string): string {
  return raw
    .replace(/\.[a-z0-9]{2,4}$/i, '')
    .replace(/^\s*(?:join\s+)?@[^-–—:|]{1,45}[-–—:|]+\s*/gi, ' ')
    .replace(/@\S+/g, ' ')
    .replace(/\[[^\]]*\]/g, ' ')
    .replace(/\[[^\]]*$/g, ' ')
    .replace(/\((?:19|20)\d{2}\)/g, ' ')
    .replace(/\((?:1080p|720p|480p|2160p|4k|bd|web|bluray|hevc|x264|x265|aac|unrated|hindi|dual)[^)]*\)?/gi, ' ')
    .replace(/\([^)]*$/g, ' ')
    .replace(/[._]+/g, ' ')
    .replace(/\b(?:a\.?\s*k\.?\s*a\.?)\b.*$/gi, ' ')
    .replace(/(?<=\S\s+)(?:19|20)\d{2}\b.*$/g, ' ')
    .replace(/\b(?:1080p|720p|480p|2160p|4k|web-?dl|webrip|hdrip|bluray|brrip|dvdrip|hdts|hdtc|camrip|x264|x265|hevc|aac|ddp|eac3|ac3|dts|dual\s*audio|hindi|english|tamil|telugu|malayalam|esub|hc|unrated|uncensored|exclusive|trailer|teaser)\b.*$/gi, ' ')
    .replace(/\s{2,}/g, ' ')
    .replace(/^[\s\-–—:|]+|[\s\-–—:|]+$/g, '')
    .trim();
}

function parseMobileFilename(fileName: string, defaultCategory: 'auto' | 'movie' | 'series' | 'anime') {
  const norm = fileName.replace(/_/g, ' ');
  const yearMatch = norm.match(/\b(19\d{2}|20\d{2})\b/);
  const year = yearMatch ? parseInt(yearMatch[1], 10) : null;

  const sxeMatch = norm.match(/^(.*?)[.\s-]*S(\d{1,2})E(\d{1,3})\b/i);
  const epMatch = !sxeMatch ? norm.match(/^(.*?)[.\s-]+(?:Episode|Ep)\.?\s*(\d{1,3})\b/i) : null;

  let mediaType: 'movie' | 'episode' = 'movie';
  let seriesTitle: string | null = null;
  let seasonNumber: number | null = null;
  let episodeNumber: number | null = null;
  let title = cleanMobileTitle(fileName) || 'Untitled';

  if (sxeMatch) {
    mediaType = 'episode';
    seriesTitle = cleanMobileTitle(sxeMatch[1]) || title;
    seasonNumber = parseInt(sxeMatch[2], 10);
    episodeNumber = parseInt(sxeMatch[3], 10);
    title = `${seriesTitle} S${String(seasonNumber).padStart(2, '0')}E${String(episodeNumber).padStart(2, '0')}`;
  } else if (epMatch) {
    mediaType = 'episode';
    seriesTitle = cleanMobileTitle(epMatch[1]) || title;
    seasonNumber = 1;
    episodeNumber = parseInt(epMatch[2], 10);
    title = `${seriesTitle} S01E${String(episodeNumber).padStart(2, '0')}`;
  }

  let category: 'movie' | 'series' | 'anime' =
    defaultCategory === 'anime'
      ? 'anime'
      : mediaType === 'episode'
      ? 'series'
      : defaultCategory === 'series'
      ? 'series'
      : 'movie';

  if (defaultCategory === 'auto' && /\b(anime|subbed|dubbed|crunchyroll)\b/i.test(norm)) {
    category = 'anime';
  }

  return { title, mediaType, category, seriesTitle, seasonNumber, episodeNumber, year };
}

function isCombinedOrSplit(fileName: string): boolean {
  const norm = fileName.replace(/_/g, ' ');
  if (/\b(combined|complete|pack|batch)\b/i.test(norm)) return true;
  if (/S\d{1,2}\s*E\d{1,3}\s*[-–~]\s*E?\d{1,3}\b/i.test(norm)) return true;
  if (/\b(?:part|pt)\s*0*\d{1,3}\b/i.test(norm)) return true;
  return false;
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
    connectionRetries: 5,
    useWSS: true,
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
    connectionRetries: 5,
    useWSS: true,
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
  const results: MobileTgDialog[] = [
    { id: 'me', title: 'Saved Messages', target: 'me' },
  ];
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

export async function scanMobileTelegramChannel(
  channelInput: string,
  category: 'auto' | 'movie' | 'series' | 'anime' = 'auto',
  onProgress?: (msg: string) => void
): Promise<number> {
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

  onProgress?.(`Scanning ${channelTitle}...`);

  let added = 0;
  let checked = 0;
  const maxMessages = 250; // Mobile-friendly fast scan

  for await (const msg of client.iterMessages(entity, { limit: maxMessages })) {
    checked += 1;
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

    const parsed = parseMobileFilename(fileName, category);
    const tgUri = `tg://${target}/${msg.id}`;

    const metaQuery = parsed.seriesTitle || parsed.title;
    const meta = await fetchMobileMetadata(
      metaQuery,
      parsed.mediaType === 'episode' ? 'series' : 'movie'
    );

    await upsertMobileMedia({
      title: parsed.title,
      media_type: parsed.mediaType,
      category: parsed.category,
      stream_url: tgUri,
      offline_uri: null,
      poster_url: meta?.poster_url || null,
      backdrop_url: meta?.backdrop_url || null,
      overview: meta?.overview || null,
      genres: meta?.genres || null,
      year: meta?.year || parsed.year,
      duration,
      series_title: parsed.seriesTitle,
      season_number: parsed.seasonNumber,
      episode_number: parsed.episodeNumber,
    });

    added += 1;
    if (added % 5 === 0 || checked % 25 === 0) {
      onProgress?.(`Scanned ${checked} msgs • Added ${added} videos from ${channelTitle}`);
    }
  }

  return added;
}

export async function downloadMobileTelegramVideo(
  tgUri: string,
  destUri: string,
  onProgress?: (pct: number) => void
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
      const u8 = new Uint8Array(chunk);
      handle.writeBytes(u8);
      downloaded += u8.length;
      if (totalBytes > 0 && onProgress) {
        onProgress(Math.min(99, Math.round((downloaded / totalBytes) * 100)));
      }
    }
  } finally {
    handle.close();
  }

  onProgress?.(100);
  return outFile.uri;
}
