import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { app } from 'electron';
import { Api, TelegramClient } from 'telegram';
import { StringSession } from 'telegram/sessions';
import {
  addTelegramChannel,
  getAllProfileMedia,
  getAllSeries,
  getMovies,
  getSettings,
  getTelegramChannels,
  getTelegramConfig,
  listTelegramForwardRules,
  saveTelegramConfig,
  updateMovieMetadata,
  updateSeriesMetadata,
  updateTelegramForwardRuleProgress,
  upsertMediaItem,
  upsertSeries,
} from './db';
import { enrichLibraryMetadata, fetchMovieMetadata } from './metadata';
import { isScanStopped, waitIfPaused } from './scanControl';
import { cleanName, parseMediaPath } from './scanner';
import { getMediaServerPort } from './server';
import { isTeraBoxUrl, resolveTeraBoxShare } from './terabox';
import { FolderCategory, MediaCategory, MediaItem, MediaType, ScanProgress, SeriesItem, TelegramDialogItem, TelegramStatus } from './types';

// big-integer is a dependency of telegram; load dynamically to avoid needing @types/big-integer
// eslint-disable-next-line @typescript-eslint/no-require-imports
const bigInt = require('big-integer');

const VIDEO_EXTS = new Set(['.mp4', '.mkv', '.avi', '.mov', '.webm', '.m4v', '.ts', '.flv', '.wmv']);

export function isCombinedSeriesFile(fileName: string): boolean {
  const norm = fileName.replace(/_/g, ' ');
  if (/\b(combined|complete|pack|batch)\b/i.test(norm)) return true;
  if (/S\d{1,2}\s*E\d{1,3}\s*[-–~]\s*E?\d{1,3}\b/i.test(norm)) return true;
  if (/\bS\d{1,2}\s+\d{1,2}\s+\d{1,2}\b/i.test(norm)) return true;
  if (/\bS\d{1,2}\b/i.test(norm) && !/S\d{1,2}\s*E\d{1,3}\b/i.test(norm)) return true;
  return false;
}

export function isSplitMoviePart(fileName: string): boolean {
  const norm = fileName.replace(/[._-]+/g, ' ');
  return /\b(?:part|pt|cd|disc|disk)\s*0*\d+\b/i.test(norm);
}

export function detectQualityBucket(fileName: string, height: number | null): number {
  if (/2160p|4k/i.test(fileName)) return 2160;
  if (/1080p/i.test(fileName)) return 1080;
  if (/720p/i.test(fileName)) return 720;
  if (/480p/i.test(fileName)) return 480;
  if (/360p/i.test(fileName)) return 360;
  if (height) {
    if (height >= 2000) return 2160;
    if (height >= 1000) return 1080;
    if (height >= 700) return 720;
    if (height >= 400) return 480;
    if (height >= 300) return 360;
  }
  return 0;
}

const MOVIE_QUALITY_PRIORITY = [1080, 720, 2160, 480, 360, 0];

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

export async function getTelegramClient(): Promise<TelegramClient> {
  return getClient();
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
  onProgress?: (progress: ScanProgress) => void,
  profileId = 1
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

  addTelegramChannel(normalized, channelTitle, category, profileId);

  onProgress?.({
    status: 'scanning',
    total: 0,
    processed: 0,
    message: `Scanning Telegram: ${channelTitle}...`,
  });

  let scannedMsgs = 0;

  interface TgCandidate {
    msgId: number;
    media: Api.MessageMediaDocument;
    doc: Api.Document;
    fileName: string;
    parsed: ReturnType<typeof parseMediaPath>;
    quality: number;
    duration: number;
    width: number | null;
    height: number | null;
    videoCodec: string;
    audioCodec: string;
  }

  const episodeByKey = new Map<string, TgCandidate>();
  const firstEpBySeriesKey = new Map<string, TgCandidate>();
  const multiEpSeriesKeys = new Set<string>(
    getAllSeries(profileId).map((s) => (s.clean_title || s.title).toLowerCase().trim())
  );
  const movieByKey = new Map<string, Map<number, TgCandidate>>();
  const thumbCandidates: TgCandidate[] = [];
  const photoPosts: Array<{
    msgId: number;
    msg: Api.Message;
    cleanTitle: string;
    akaTitle: string;
    overview: string | null;
    genres: string | null;
    dataUrl?: string | null;
  }> = [];
  const BATCH_SIZE = 100;
  let pendingBatch: TgCandidate[] = [];
  let added = 0;

  const applyTelegramPhotoPosters = async () => {
    if (photoPosts.length === 0) return;

    const findMatchingPhoto = (targetTitle: string) => {
      const normTarget = targetTitle.toLowerCase().replace(/[^a-z0-9\s]/g, ' ').trim();
      if (!normTarget || normTarget.length < 2) return null;
      return photoPosts.find((p) => {
        const candidates = [p.cleanTitle, p.akaTitle]
          .map((t) => t.toLowerCase().replace(/[^a-z0-9\s]/g, ' ').trim())
          .filter((t) => t.length >= 2);
        return candidates.some((c) => normTarget === c || normTarget.includes(c) || c.includes(normTarget));
      }) || null;
    };

    const loadPhotoDataUrl = async (post: (typeof photoPosts)[number]): Promise<string | null> => {
      if (post.dataUrl !== undefined) return post.dataUrl;
      try {
        const buf = await client.downloadMedia(post.msg, {});
        if (Buffer.isBuffer(buf) && buf.length > 0) {
          post.dataUrl = `data:image/jpeg;base64,${buf.toString('base64')}`;
        } else {
          post.dataUrl = null;
        }
      } catch {
        post.dataUrl = null;
      }
      return post.dataUrl;
    };

    for (const s of getAllSeries(profileId)) {
      if (s.poster_url) continue;
      const match = findMatchingPhoto(s.clean_title || s.title);
      if (!match) continue;
      const dataUrl = await loadPhotoDataUrl(match);
      if (dataUrl) {
        updateSeriesMetadata(s.id, {
          poster_url: dataUrl,
          overview: s.overview || match.overview,
          genres: s.genres || match.genres,
          metadata_source: 'telegram-photo',
        });
      }
    }

    for (const m of getMovies(profileId)) {
      if (m.poster_url) continue;
      if (!m.stream_url?.startsWith(`tg://${normalized}/`)) continue;
      const match = findMatchingPhoto(cleanName(m.title));
      if (!match) continue;
      const dataUrl = await loadPhotoDataUrl(match);
      if (dataUrl) {
        updateMovieMetadata(m.id, {
          poster_url: dataUrl,
          overview: m.overview || match.overview,
          genres: m.genres || match.genres,
        });
      }
    }
  };

  const flushBatch = async () => {
    if (pendingBatch.length === 0) return;
    const batch = pendingBatch;
    pendingBatch = [];

    for (const item of batch) {
      let seriesId: number | null = null;
      if (item.parsed.mediaType === 'episode' && item.parsed.seriesTitle && item.parsed.cleanSeriesTitle) {
        const series = upsertSeries({
          title: item.parsed.seriesTitle,
          cleanTitle: item.parsed.cleanSeriesTitle,
          category: item.parsed.category === 'anime' ? 'anime' : 'series',
          profileId,
        });
        seriesId = series.id;
      }

      const tgUri = `tg://${normalized}/${item.msgId}`;
      upsertMediaItem({
        profile_id: profileId,
        series_id: seriesId,
        folder_id: null,
        title: item.parsed.episodeTitle,
        file_path: tgUri,
        stream_url: tgUri,
        media_type: item.parsed.mediaType,
        category: item.parsed.category,
        season_number: item.parsed.seasonNumber,
        episode_number: item.parsed.episodeNumber,
        duration: item.duration,
        video_codec: item.videoCodec,
        audio_codec: item.audioCodec,
        width: item.width,
        height: item.height,
        thumbnail_path: null,
        year: item.parsed.year,
        subtitles_json: '[]',
      });
      added += 1;
    }

    // Notify UI immediately that this batch of media is in the DB, then fetch posters for it
    onProgress?.({
      status: 'metadata',
      total: 0,
      processed: 0,
      message: `Added ${added} videos from ${channelTitle} — fetching posters...`,
    });
    await enrichLibraryMetadata(onProgress, false, profileId);
    await applyTelegramPhotoPosters();
    for (const item of batch) {
      if (item.doc.thumbs && item.doc.thumbs.length > 0) {
        thumbCandidates.push(item);
      }
    }
  };

  for await (const msg of client.iterMessages(entity)) {
    if (isScanStopped()) break;
    if (!(await waitIfPaused())) break;

    scannedMsgs += 1;
    if (msg.media instanceof Api.MessageMediaPhoto) {
      const caption = msg.message || '';
      const rawTitle =
        caption.match(/^(?:Title|TV Series|Series|Movie|Name)\s*:\s*(.+)$/im)?.[1] ||
        caption.split('\n')[0] ||
        '';
      const cleanedPhotoTitle = cleanName(rawTitle);
      if (cleanedPhotoTitle.length >= 2) {
        const akaRaw = caption.match(/^Also Known As\s*:\s*(.+)$/im)?.[1] || '';
        const storyLine = caption.match(/^Story\s*Line\s*:\s*(.+)$/im)?.[1]?.trim() || null;
        const genreRaw = caption.match(/^Genre\s*:\s*(.+)$/im)?.[1] || '';
        const genres = genreRaw
          ? genreRaw.replace(/#/g, '').replace(/[^\w\s,/-]/g, '').replace(/\s{2,}/g, ' ').trim()
          : null;
        photoPosts.push({
          msgId: msg.id,
          msg,
          cleanTitle: cleanedPhotoTitle,
          akaTitle: akaRaw ? cleanName(akaRaw) : '',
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
    // Skip short clips/trailers under 5 minutes when Telegram reports duration
    if (duration > 0 && duration < 300) continue;

    const fakeRoot = channelTitle;
    const fakePath = path.join(fakeRoot, fileName);
    const parsed = parseMediaPath(fakePath, fakeRoot, category);
    const quality = detectQualityBucket(fileName, height);

    if (!height && quality > 0) {
      height = quality;
    }

    const detectedVideoCodec = /x265|hevc|h\.?265/i.test(fileName) ? 'hevc' : 'h264';
    const detectedAudioCodec = /ddp|eac3|dd\+/i.test(fileName)
      ? 'eac3'
      : /\bac3\b|\bdts\b/i.test(fileName)
        ? 'ac3'
        : 'aac';

    const candidate: TgCandidate = {
      msgId: msg.id,
      media: msg.media,
      doc,
      fileName,
      parsed,
      quality,
      duration,
      width,
      height,
      videoCodec: detectedVideoCodec,
      audioCodec: detectedAudioCodec,
    };

    const settings = getSettings();
    const seriesPref = settings.tgSeriesQuality || '720';
    const include4k = settings.tgInclude4kMovies !== false;

    if (parsed.mediaType === 'episode') {
      // Eliminate combined/season-pack series files and respect quality preference
      if (isCombinedSeriesFile(fileName)) continue;
      if (seriesPref === '720' && quality !== 720) continue;
      if (seriesPref === '1080' && quality !== 1080) continue;

      const seriesKey = (parsed.cleanSeriesTitle || parsed.seriesTitle || 'series').toLowerCase().trim();
      const epKey = `${seriesKey}::S${parsed.seasonNumber ?? 1}E${parsed.episodeNumber ?? 1}`;
      if (!episodeByKey.has(epKey)) {
        episodeByKey.set(epKey, candidate);
        if (multiEpSeriesKeys.has(seriesKey)) {
          pendingBatch.push(candidate);
        } else {
          const held = firstEpBySeriesKey.get(seriesKey);
          if (held) {
            firstEpBySeriesKey.delete(seriesKey);
            multiEpSeriesKeys.add(seriesKey);
            pendingBatch.push(held, candidate);
          } else {
            firstEpBySeriesKey.set(seriesKey, candidate);
          }
        }
      }
    } else {
      if (isSplitMoviePart(fileName)) continue;
      if (!include4k && quality === 2160) continue;
      const movieKey = `${parsed.episodeTitle.toLowerCase().trim()}::${parsed.year ?? ''}`;
      let qualityMap = movieByKey.get(movieKey);
      if (!qualityMap) {
        qualityMap = new Map<number, TgCandidate>();
        movieByKey.set(movieKey, qualityMap);
      }
      if (!qualityMap.has(quality)) {
        // Keep at most 2 versions per movie, preferring 1080p & 720p
        if (qualityMap.size < 2) {
          qualityMap.set(quality, candidate);
          pendingBatch.push(candidate);
        } else {
          const existingQualities = [...qualityMap.keys()];
          const worstExisting = existingQualities.sort((a, b) => {
            const idxA = MOVIE_QUALITY_PRIORITY.indexOf(a);
            const idxB = MOVIE_QUALITY_PRIORITY.indexOf(b);
            return (idxB === -1 ? 99 : idxB) - (idxA === -1 ? 99 : idxA);
          })[0];
          const newRank = MOVIE_QUALITY_PRIORITY.indexOf(quality);
          const worstRank = MOVIE_QUALITY_PRIORITY.indexOf(worstExisting);
          if ((newRank === -1 ? 99 : newRank) < (worstRank === -1 ? 99 : worstRank)) {
            qualityMap.delete(worstExisting);
            qualityMap.set(quality, candidate);
            pendingBatch.push(candidate);
          }
        }
      }
    }

    if (scannedMsgs % 25 === 0) {
      onProgress?.({
        status: 'probing',
        total: 0,
        processed: added + pendingBatch.length,
        currentFile: fileName,
        message: `Scanning ${channelTitle} (${added + pendingBatch.length} kept, ${scannedMsgs} msgs checked)...`,
      });
    }

    if (pendingBatch.length >= BATCH_SIZE) {
      await flushBatch();
    }
  }

  if (!isScanStopped()) {
    await flushBatch();
    await applyTelegramPhotoPosters();

    // Only after ALL media & IMDb/Cinemeta/photo-post posters are fetched, fill remaining posterless items from doc.thumbs
    if (thumbCandidates.length > 0 && !isScanStopped()) {
      const thumbsDir = path.join(app.getPath('userData'), 'thumbnails');
      fs.mkdirSync(thumbsDir, { recursive: true });
      const allProfileItems = getAllProfileMedia(profileId);
      const byStreamUrl = new Map(allProfileItems.map((m) => [m.stream_url || m.file_path, m]));
      const seriesById = new Map(getAllSeries(profileId).map((s) => [s.id, s]));
      const port = getMediaServerPort();

      for (const item of thumbCandidates) {
        if (isScanStopped()) break;
        if (!(await waitIfPaused())) break;
        const tgUri = `tg://${normalized}/${item.msgId}`;
        const row = byStreamUrl.get(tgUri);
        if (!row || row.poster_url || row.thumbnail_path) continue;
        if (!item.doc.thumbs || item.doc.thumbs.length === 0) continue;

        const hash = crypto.createHash('md5').update(tgUri).digest('hex');
        const tgThumbPath = path.join(thumbsDir, `${hash}_tg.jpg`);
        let savedThumb: string | null = fs.existsSync(tgThumbPath) ? tgThumbPath : null;

        if (!savedThumb) {
          const downloadable = item.doc.thumbs.filter(
            (t) => t instanceof Api.PhotoSize || t instanceof Api.PhotoSizeProgressive
          );
          const bestThumb = downloadable[downloadable.length - 1] || item.doc.thumbs[item.doc.thumbs.length - 1];
          if (bestThumb) {
            try {
              const buf = await client.downloadMedia(item.media, { thumb: bestThumb });
              if (Buffer.isBuffer(buf) && buf.length > 200) {
                fs.writeFileSync(tgThumbPath, buf);
                savedThumb = tgThumbPath;
              }
            } catch {
              // ignore thumb download error
            }
          }
        }

        if (savedThumb) {
          updateMovieMetadata(row.id, { thumbnail_path: savedThumb });
          if (row.series_id) {
            const parentSeries = seriesById.get(row.series_id);
            if (parentSeries && !parentSeries.poster_url && !parentSeries.backdrop_url) {
              const thumbUrl = `http://127.0.0.1:${port}/thumb?path=${encodeURIComponent(savedThumb)}`;
              updateSeriesMetadata(row.series_id, {
                poster_url: thumbUrl,
                backdrop_url: thumbUrl,
                metadata_source: 'telegram-thumb',
              });
              parentSeries.poster_url = thumbUrl;
              parentSeries.backdrop_url = thumbUrl;
            }
          }
        }
      }
    }
  }

  return { added, title: channelTitle };
}

export async function scanAllTelegramChannels(
  onProgress?: (progress: ScanProgress) => void,
  profileId = 1
): Promise<void> {
  const channels = getTelegramChannels(profileId);
  if (channels.length === 0) return;
  const status = await getTelegramStatus();
  if (!status.authorized) return;

  for (const ch of channels) {
    try {
      await scanTelegramChannel(ch.channel, ch.category, onProgress, profileId);
    } catch {
      // Skip unreachable channel
    }
  }
}

export async function searchAndFetchTelegramChannels(
  query: string,
  profileId = 1
): Promise<{
  added: number;
  matched: number;
  ephemeralMovies?: MediaItem[];
  ephemeralSeries?: Array<{ series: SeriesItem; episodes: MediaItem[] }>;
}> {
  const q = query.trim();
  if (q.length < 2) return { added: 0, matched: 0 };

  const channels = getTelegramChannels(profileId);
  if (channels.length === 0) return { added: 0, matched: 0 };
  const status = await getTelegramStatus();
  if (!status.authorized) return { added: 0, matched: 0 };

  const settings = getSettings();
  const isEphemeral = settings.ephemeralSearch !== false;
  const seriesPref = settings.tgSeriesQuality || '720';
  const include4k = settings.tgInclude4kMovies !== false;

  const client = await getClient();
  let totalAdded = 0;
  let totalMatched = 0;
  let nextTempId = -1;
  const ephemeralMovies: MediaItem[] = [];
  const ephemeralSeriesMap = new Map<string, { series: SeriesItem; episodes: MediaItem[] }>();

  for (const ch of channels) {
    try {
      const entity = await resolveTelegramEntity(client, ch.channel);
      const channelTitle = ch.title || ch.channel;

      const episodeByKey = new Map<string, {
        msgId: number;
        parsed: ReturnType<typeof parseMediaPath>;
        duration: number;
        width: number | null;
        height: number | null;
        videoCodec: string;
        audioCodec: string;
      }>();
      const movieByKey = new Map<string, Map<number, {
        msgId: number;
        parsed: ReturnType<typeof parseMediaPath>;
        duration: number;
        width: number | null;
        height: number | null;
        videoCodec: string;
        audioCodec: string;
      }>>();

      for await (const msg of client.iterMessages(entity, { search: q, limit: 100 })) {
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
        // Skip short clips/trailers under 5 minutes when Telegram reports duration
        if (duration > 0 && duration < 300) continue;

        totalMatched += 1;
        const fakeRoot = channelTitle;
        const fakePath = path.join(fakeRoot, fileName);
        const parsed = parseMediaPath(fakePath, fakeRoot, ch.category);
        const quality = detectQualityBucket(fileName, height);
        if (!height && quality > 0) height = quality;

        const videoCodec = /x265|hevc|h\.?265/i.test(fileName) ? 'hevc' : 'h264';
        const audioCodec = /ddp|eac3|dd\+/i.test(fileName)
          ? 'eac3'
          : /\bac3\b|\bdts\b/i.test(fileName)
            ? 'ac3'
            : 'aac';

        const cand = { msgId: msg.id, parsed, duration, width, height, videoCodec, audioCodec };

        if (parsed.mediaType === 'episode') {
          if (isCombinedSeriesFile(fileName)) continue;
          if (seriesPref === '720' && quality !== 720) continue;
          if (seriesPref === '1080' && quality !== 1080) continue;
          const epKey = `${parsed.cleanSeriesTitle || parsed.seriesTitle || 'series'}::S${parsed.seasonNumber ?? 1}E${parsed.episodeNumber ?? 1}`;
          if (!episodeByKey.has(epKey)) episodeByKey.set(epKey, cand);
        } else {
          if (!include4k && quality === 2160) continue;
          const movieKey = `${parsed.episodeTitle.toLowerCase().trim()}::${parsed.year ?? ''}`;
          let qualityMap = movieByKey.get(movieKey);
          if (!qualityMap) {
            qualityMap = new Map();
            movieByKey.set(movieKey, qualityMap);
          }
          if (!qualityMap.has(quality)) {
            if (qualityMap.size < 2) {
              qualityMap.set(quality, cand);
            } else {
              const worstExisting = [...qualityMap.keys()].sort((a, b) => {
                const idxA = MOVIE_QUALITY_PRIORITY.indexOf(a);
                const idxB = MOVIE_QUALITY_PRIORITY.indexOf(b);
                return (idxB === -1 ? 99 : idxB) - (idxA === -1 ? 99 : idxA);
              })[0];
              const newRank = MOVIE_QUALITY_PRIORITY.indexOf(quality);
              const worstRank = MOVIE_QUALITY_PRIORITY.indexOf(worstExisting);
              if ((newRank === -1 ? 99 : newRank) < (worstRank === -1 ? 99 : worstRank)) {
                qualityMap.delete(worstExisting);
                qualityMap.set(quality, cand);
              }
            }
          }
        }
      }

      const toInsert = [...episodeByKey.values()];
      for (const qualityMap of movieByKey.values()) {
        for (const cand of qualityMap.values()) toInsert.push(cand);
      }

      const now = new Date().toISOString();
      for (const item of toInsert) {
        const tgUri = `tg://${ch.channel}/${item.msgId}`;
        if (isEphemeral) {
          const tempMedia: MediaItem = {
            id: nextTempId--,
            series_id: null,
            folder_id: null,
            title: item.parsed.episodeTitle,
            file_path: tgUri,
            stream_url: tgUri,
            media_type: item.parsed.mediaType,
            category: item.parsed.category,
            season_number: item.parsed.seasonNumber,
            episode_number: item.parsed.episodeNumber,
            duration: item.duration,
            video_codec: item.videoCodec,
            audio_codec: item.audioCodec,
            width: item.width,
            height: item.height,
            thumbnail_path: null,
            poster_url: null,
            backdrop_url: null,
            logo_url: null,
            overview: null,
            genres: null,
            year: item.parsed.year,
            subtitles_json: '[]',
            added_at: now,
            series_title: item.parsed.seriesTitle,
          };

          if (item.parsed.mediaType === 'episode' && item.parsed.seriesTitle && item.parsed.cleanSeriesTitle) {
            const sKey = item.parsed.cleanSeriesTitle;
            let resolvedEntry = ephemeralSeriesMap.get(sKey);
            if (!resolvedEntry) {
              const tempSeriesId = nextTempId--;
              resolvedEntry = {
                series: {
                  id: tempSeriesId,
                  title: item.parsed.seriesTitle,
                  clean_title: item.parsed.cleanSeriesTitle,
                  category: item.parsed.category === 'anime' ? 'anime' : 'series',
                  poster_url: null,
                  backdrop_url: null,
                  logo_url: null,
                  overview: null,
                  genres: null,
                  year: item.parsed.year,
                  rating: null,
                  total_episodes: null,
                  metadata_source: null,
                  updated_at: now,
                  episode_count: 0,
                },
                episodes: [],
              };
              ephemeralSeriesMap.set(sKey, resolvedEntry);
            }
            tempMedia.series_id = resolvedEntry.series.id;
            resolvedEntry.episodes.push(tempMedia);
            resolvedEntry.series.episode_count = resolvedEntry.episodes.length;
          } else {
            ephemeralMovies.push(tempMedia);
          }
          continue;
        }

        let seriesId: number | null = null;
        if (item.parsed.mediaType === 'episode' && item.parsed.seriesTitle && item.parsed.cleanSeriesTitle) {
          const series = upsertSeries({
            title: item.parsed.seriesTitle,
            cleanTitle: item.parsed.cleanSeriesTitle,
            category: item.parsed.category === 'anime' ? 'anime' : 'series',
          });
          seriesId = series.id;
        }

        upsertMediaItem({
          series_id: seriesId,
          folder_id: null,
          title: item.parsed.episodeTitle,
          file_path: tgUri,
          stream_url: tgUri,
          media_type: item.parsed.mediaType,
          category: item.parsed.category,
          season_number: item.parsed.seasonNumber,
          episode_number: item.parsed.episodeNumber,
          duration: item.duration,
          video_codec: item.videoCodec,
          audio_codec: item.audioCodec,
          width: item.width,
          height: item.height,
          thumbnail_path: null,
          year: item.parsed.year,
          subtitles_json: '[]',
        });
        totalAdded += 1;
      }
    } catch {
      // Skip unreachable channel
    }
  }

  if (isEphemeral) {
    // Enrich transient movies/series posters in memory without touching DB
    const metaCache = new Map<string, Promise<Awaited<ReturnType<typeof fetchMovieMetadata>>>>();
    await Promise.all(
      ephemeralMovies.slice(0, 12).map(async (m) => {
        const key = `${m.title.toLowerCase()}::${m.year ?? ''}`;
        let p = metaCache.get(key);
        if (!p) {
          p = fetchMovieMetadata(m.title, m.year).catch(() => null);
          metaCache.set(key, p);
        }
        const meta = await p;
        if (meta) {
          m.poster_url = meta.poster_url;
          m.backdrop_url = meta.backdrop_url;
          m.logo_url = meta.logo_url;
          m.overview = meta.overview;
          m.genres = meta.genres;
          if (meta.year) m.year = meta.year;
        }
      })
    );

    const ephemeralSeries = Array.from(ephemeralSeriesMap.values());
    await Promise.all(
      ephemeralSeries.slice(0, 6).map(async (entry) => {
        const meta = await fetchMovieMetadata(entry.series.title, entry.series.year, 'series').catch(() => null);
        if (meta) {
          entry.series.poster_url = meta.poster_url;
          entry.series.backdrop_url = meta.backdrop_url;
          entry.series.logo_url = meta.logo_url;
          entry.series.overview = meta.overview;
          entry.series.genres = meta.genres;
          for (const ep of entry.episodes) {
            ep.series_poster = meta.poster_url;
            ep.series_backdrop = meta.backdrop_url;
            ep.series_logo = meta.logo_url;
          }
        }
      })
    );

    return { added: 0, matched: totalMatched, ephemeralMovies, ephemeralSeries };
  }

  if (totalAdded > 0) {
    await enrichLibraryMetadata(undefined, false).catch(() => { });
  }

  return { added: totalAdded, matched: totalMatched };
}

export function commitEphemeralMedia(item: MediaItem, profileId = 1): MediaItem {
  if (item.id > 0) return item;
  let seriesId: number | null = null;
  if (item.media_type === 'episode' && item.series_title) {
    const series = upsertSeries({
      title: item.series_title,
      cleanTitle: item.series_title.toLowerCase(),
      category: item.category === 'anime' ? 'anime' : 'series',
      profileId,
    });
    seriesId = series.id;
  }

  const saved = upsertMediaItem({
    profile_id: profileId,
    series_id: seriesId,
    folder_id: null,
    title: item.title,
    file_path: item.file_path,
    stream_url: item.stream_url || item.file_path,
    media_type: item.media_type,
    category: item.category,
    season_number: item.season_number,
    episode_number: item.episode_number,
    duration: item.duration,
    video_codec: item.video_codec,
    audio_codec: item.audio_codec,
    width: item.width,
    height: item.height,
    thumbnail_path: item.thumbnail_path,
    poster_url: item.poster_url,
    backdrop_url: item.backdrop_url,
    logo_url: item.logo_url,
    overview: item.overview,
    genres: item.genres,
    year: item.year,
    subtitles_json: item.subtitles_json || '[]',
  });

  if (item.versions && item.versions.length > 1) {
    const savedVersions = item.versions.map((v) =>
      v.id === item.id ? saved : commitEphemeralMedia({ ...v, versions: undefined }, profileId)
    );
    return { ...saved, versions: savedVersions };
  }
  return saved;
}

export interface TelegramMediaDescriptor {
  media: Api.MessageMediaDocument;
  totalSize: number;
  mimeType: string;
  fileName: string;
}

export interface TelegramBrowseEntry {
  msgId: number;
  fileName: string;
  title: string;
  mediaType: MediaType;
  category: MediaCategory;
  seasonNumber: number | null;
  episodeNumber: number | null;
  year: number | null;
  quality: number;
  duration: number;
  size: number;
  width: number | null;
  height: number | null;
  videoCodec: string;
  audioCodec: string;
  date: number;
  streamUrl: string;
  thumbnailUrl: string | null;
  sourceType?: 'telegram' | 'terabox';
  teraboxUrl?: string | null;
}

function extractTeraBoxUrlsFromMessage(msg: Api.Message): string[] {
  const urls = new Set<string>();
  const text = msg.message || '';
  const urlMatches = text.match(/https?:\/\/[^\s<>"')\]]+/gi) || [];
  for (const u of urlMatches) {
    if (isTeraBoxUrl(u)) urls.add(u);
  }
  if (Array.isArray(msg.entities)) {
    for (const ent of msg.entities) {
      if (ent instanceof Api.MessageEntityTextUrl && ent.url && isTeraBoxUrl(ent.url)) {
        urls.add(ent.url);
      }
    }
  }
  const markup = msg.replyMarkup;
  if (markup instanceof Api.ReplyInlineMarkup && Array.isArray(markup.rows)) {
    for (const row of markup.rows) {
      for (const btn of row.buttons) {
        if (btn instanceof Api.KeyboardButtonUrl && btn.url && isTeraBoxUrl(btn.url)) {
          urls.add(btn.url);
        }
      }
    }
  }
  return Array.from(urls);
}

function extractTeraBoxPostInfo(
  msg: Api.Message,
  channelTitle: string,
  category: FolderCategory
) {
  const urls = extractTeraBoxUrlsFromMessage(msg);
  if (urls.length === 0) return null;

  const caption = msg.message || '';
  const lines = caption
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l && !/^https?:\/\//i.test(l));
  const titleLine =
    caption.match(/^(?:Title|TV Series|Series|Movie|Name)\s*:\s*(.+)$/im)?.[1] ||
    lines[0] ||
    `TeraBox_${msg.id}`;
  const fakePath = path.join(channelTitle, `${titleLine}.mp4`);
  const parsed = parseMediaPath(fakePath, channelTitle, category);
  const quality = detectQualityBucket(caption, null);

  return {
    msgId: msg.id,
    teraboxUrl: urls[0],
    fileName: `${cleanName(titleLine) || `TeraBox ${msg.id}`}.mp4`,
    parsed,
    quality,
    date: msg.date || 0,
    hasPhoto: msg.media instanceof Api.MessageMediaPhoto,
  };
}

async function downloadTelegramPhotoThumb(
  client: TelegramClient,
  msg: Api.Message,
  tgUri: string
): Promise<{ filePath: string; url: string } | null> {
  if (!(msg.media instanceof Api.MessageMediaPhoto)) return null;
  const thumbsDir = path.join(app.getPath('userData'), 'thumbnails');
  fs.mkdirSync(thumbsDir, { recursive: true });
  const hash = crypto.createHash('md5').update(tgUri).digest('hex');
  const tgThumbPath = path.join(thumbsDir, `${hash}_tg.jpg`);

  if (!fs.existsSync(tgThumbPath)) {
    try {
      const buf = await client.downloadMedia(msg, {});
      if (Buffer.isBuffer(buf) && buf.length > 200) {
        fs.writeFileSync(tgThumbPath, buf);
      } else {
        return null;
      }
    } catch {
      return null;
    }
  }

  const port = getMediaServerPort();
  return {
    filePath: tgThumbPath,
    url: `http://127.0.0.1:${port}/thumb?path=${encodeURIComponent(tgThumbPath)}`,
  };
}

async function downloadTelegramDocThumb(
  client: TelegramClient,
  media: Api.MessageMediaDocument,
  doc: Api.Document,
  tgUri: string
): Promise<{ filePath: string; url: string } | null> {
  if (!doc.thumbs || doc.thumbs.length === 0) return null;
  const thumbsDir = path.join(app.getPath('userData'), 'thumbnails');
  fs.mkdirSync(thumbsDir, { recursive: true });
  const hash = crypto.createHash('md5').update(tgUri).digest('hex');
  const tgThumbPath = path.join(thumbsDir, `${hash}_tg.jpg`);

  if (!fs.existsSync(tgThumbPath)) {
    const downloadable = doc.thumbs.filter(
      (t) => t instanceof Api.PhotoSize || t instanceof Api.PhotoSizeProgressive
    );
    const bestThumb = downloadable[downloadable.length - 1] || doc.thumbs[doc.thumbs.length - 1];
    if (!bestThumb) return null;
    try {
      const buf = await client.downloadMedia(media, { thumb: bestThumb });
      if (Buffer.isBuffer(buf) && buf.length > 200) {
        fs.writeFileSync(tgThumbPath, buf);
      } else {
        return null;
      }
    } catch {
      return null;
    }
  }

  const port = getMediaServerPort();
  return {
    filePath: tgThumbPath,
    url: `http://127.0.0.1:${port}/thumb?path=${encodeURIComponent(tgThumbPath)}`,
  };
}

export interface TelegramBrowseResult {
  channel: string;
  title: string;
  items: TelegramBrowseEntry[];
  nextOffsetId: number | null;
  hasMore: boolean;
}

function extractTelegramVideoInfo(
  msg: Api.Message,
  channelTitle: string,
  category: FolderCategory
) {
  if (!(msg.media instanceof Api.MessageMediaDocument)) return null;
  const doc = msg.media.document;
  if (!(doc instanceof Api.Document)) return null;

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
  if (!isVideo) return null;
  // Skip short clips/trailers under 5 minutes when Telegram reports duration
  if (duration > 0 && duration < 300) return null;

  const fakePath = path.join(channelTitle, fileName);
  const parsed = parseMediaPath(fakePath, channelTitle, category);
  const quality = detectQualityBucket(fileName, height);
  if (!height && quality > 0) height = quality;

  const videoCodec = /x265|hevc|h\.?265/i.test(fileName) ? 'hevc' : 'h264';
  const audioCodec = /ddp|eac3|dd\+/i.test(fileName)
    ? 'eac3'
    : /\bac3\b|\bdts\b/i.test(fileName)
      ? 'ac3'
      : 'aac';

  return {
    msgId: msg.id,
    media: msg.media,
    doc,
    fileName,
    parsed,
    quality,
    duration,
    size: Number(doc.size || 0),
    width,
    height,
    videoCodec,
    audioCodec,
    date: msg.date || 0,
  };
}

export async function browseTelegramChannel(
  channelInput: string,
  options: {
    query?: string;
    offsetId?: number;
    limit?: number;
    category?: FolderCategory;
  } = {}
): Promise<TelegramBrowseResult> {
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

  const limit = Math.min(Math.max(options.limit ?? 12, 6), 100);
  const category = options.category ?? 'auto';
  const search = options.query?.trim() || undefined;
  const maxRawScan = limit * 5;
  const thumbsDir = path.join(app.getPath('userData'), 'thumbnails');
  const port = getMediaServerPort();

  const items: TelegramBrowseEntry[] = [];
  let rawCount = 0;
  let lastSeenId: number | null = null;
  let exhausted = true;

  for await (const msg of client.iterMessages(entity, {
    offsetId: options.offsetId && options.offsetId > 0 ? options.offsetId : undefined,
    search,
  })) {
    rawCount += 1;
    lastSeenId = msg.id;

    const info = extractTelegramVideoInfo(msg, channelTitle, category);
    if (info) {
      const displayTitle =
        info.parsed.mediaType === 'episode'
          ? info.parsed.cleanSeriesTitle || info.parsed.seriesTitle || info.parsed.episodeTitle
          : info.parsed.episodeTitle;
      const tgUri = `tg://${normalized}/${info.msgId}`;
      const hash = crypto.createHash('md5').update(tgUri).digest('hex');
      const tgThumbPath = path.join(thumbsDir, `${hash}_tg.jpg`);
      const cachedThumbUrl = fs.existsSync(tgThumbPath)
        ? `http://127.0.0.1:${port}/thumb?path=${encodeURIComponent(tgThumbPath)}`
        : null;

      items.push({
        msgId: info.msgId,
        fileName: info.fileName,
        title: displayTitle,
        mediaType: info.parsed.mediaType,
        category: info.parsed.category,
        seasonNumber: info.parsed.seasonNumber,
        episodeNumber: info.parsed.episodeNumber,
        year: info.parsed.year,
        quality: info.quality,
        duration: info.duration,
        size: info.size,
        width: info.width,
        height: info.height,
        videoCodec: info.videoCodec,
        audioCodec: info.audioCodec,
        date: info.date,
        streamUrl: tgUri,
        thumbnailUrl: cachedThumbUrl,
        sourceType: 'telegram',
      });
    } else {
      const tbInfo = extractTeraBoxPostInfo(msg, channelTitle, category);
      if (tbInfo) {
        const tgUri = `tg://${normalized}/${tbInfo.msgId}`;
        const hash = crypto.createHash('md5').update(tgUri).digest('hex');
        const tgThumbPath = path.join(thumbsDir, `${hash}_tg.jpg`);
        const cachedThumbUrl = fs.existsSync(tgThumbPath)
          ? `http://127.0.0.1:${port}/thumb?path=${encodeURIComponent(tgThumbPath)}`
          : null;
        const displayTitle =
          tbInfo.parsed.mediaType === 'episode'
            ? tbInfo.parsed.cleanSeriesTitle || tbInfo.parsed.seriesTitle || tbInfo.parsed.episodeTitle
            : tbInfo.parsed.episodeTitle;

        items.push({
          msgId: tbInfo.msgId,
          fileName: tbInfo.fileName,
          title: displayTitle,
          mediaType: 'stream',
          category: tbInfo.parsed.category === 'anime' ? 'anime' : 'stream',
          seasonNumber: tbInfo.parsed.seasonNumber,
          episodeNumber: tbInfo.parsed.episodeNumber,
          year: tbInfo.parsed.year,
          quality: tbInfo.quality,
          duration: 0,
          size: 0,
          width: null,
          height: null,
          videoCodec: 'h264',
          audioCodec: 'aac',
          date: tbInfo.date,
          streamUrl: tbInfo.teraboxUrl,
          thumbnailUrl: cachedThumbUrl,
          sourceType: 'terabox',
          teraboxUrl: tbInfo.teraboxUrl,
        });
      }
    }

    if (items.length >= limit || rawCount >= maxRawScan) {
      exhausted = false;
      break;
    }
  }

  return {
    channel: normalized,
    title: channelTitle,
    items,
    nextOffsetId: !exhausted && lastSeenId ? lastSeenId : null,
    hasMore: !exhausted && lastSeenId !== null,
  };
}

export async function fetchTelegramThumbs(
  channelInput: string,
  msgIds: number[]
): Promise<Record<number, string>> {
  const uniqueIds = Array.from(new Set(msgIds.filter((id) => Number.isFinite(id) && id > 0)));
  if (uniqueIds.length === 0) return {};

  const normalized = normalizeChannelName(channelInput);
  const client = await getClient();
  const authorized = await client.isUserAuthorized();
  if (!authorized) return {};

  const entity = await resolveTelegramEntity(client, normalized);
  const msgs = await client.getMessages(entity, { ids: uniqueIds });
  const result: Record<number, string> = {};

  const jobs = msgs.filter(
    (m): m is Api.Message =>
      Boolean(m) &&
      (m.media instanceof Api.MessageMediaPhoto ||
        (m.media instanceof Api.MessageMediaDocument &&
          m.media.document instanceof Api.Document &&
          Boolean(m.media.document.thumbs?.length)))
  );

  for (let i = 0; i < jobs.length; i += 6) {
    const chunk = jobs.slice(i, i + 6);
    await Promise.all(
      chunk.map(async (msg) => {
        const tgUri = `tg://${normalized}/${msg.id}`;
        if (msg.media instanceof Api.MessageMediaPhoto) {
          const res = await downloadTelegramPhotoThumb(client, msg, tgUri);
          if (res) result[msg.id] = res.url;
          return;
        }
        const media = msg.media as Api.MessageMediaDocument;
        const doc = media.document as Api.Document;
        const res = await downloadTelegramDocThumb(client, media, doc, tgUri);
        if (res) {
          result[msg.id] = res.url;
        }
      })
    );
  }

  return result;
}

export async function importTelegramMessages(
  channelInput: string,
  msgIds: number[],
  category: FolderCategory | MediaCategory = 'auto',
  profileId = 1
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

  const channelCategory: FolderCategory =
    category === 'movie' || category === 'series' || category === 'anime' ? category : 'auto';
  addTelegramChannel(normalized, channelTitle, channelCategory, profileId);

  const uniqueIds = Array.from(new Set(msgIds.filter((id) => Number.isFinite(id) && id > 0)));
  if (uniqueIds.length === 0) return { added: 0, title: channelTitle };

  const msgs = await client.getMessages(entity, { ids: uniqueIds });
  const seriesCache = new Map<string, number>();
  const importedItems: Array<{ tgUri: string; media: Api.MessageMediaDocument; doc: Api.Document }> = [];
  let added = 0;

  for (const msg of msgs) {
    if (!msg) continue;
    const info = extractTelegramVideoInfo(msg, channelTitle, channelCategory);
    if (!info) {
      const tbInfo = extractTeraBoxPostInfo(msg, channelTitle, channelCategory);
      if (!tbInfo) continue;
      try {
        const tbItems = await resolveTeraBoxShare(tbInfo.teraboxUrl);
        const tgUri = `tg://${normalized}/${tbInfo.msgId}`;
        const photoThumb = msg.media instanceof Api.MessageMediaPhoto
          ? await downloadTelegramPhotoThumb(client, msg, tgUri)
          : null;
        for (let idx = 0; idx < tbItems.length; idx++) {
          const tb = tbItems[idx];
          const displayTitle =
            tbItems.length === 1 && tbInfo.parsed.episodeTitle
              ? tbInfo.parsed.episodeTitle
              : tb.fileName.replace(/\.[^.]+$/, '').replace(/[._]+/g, ' ').trim() || 'TeraBox Video';
          const targetCat: MediaCategory =
            category === 'private'
              ? 'private'
              : category === 'movie'
              ? 'movie'
              : category === 'series'
              ? 'series'
              : category === 'anime'
              ? 'anime'
              : tbInfo.parsed.category === 'anime'
              ? 'anime'
              : 'stream';
          const targetType: MediaType =
            category === 'movie' ? 'movie' : category === 'series' ? 'episode' : 'stream';

          let tbSeriesId: number | null = null;
          if (targetType === 'episode') {
            const sTitle = tbInfo.parsed.seriesTitle || displayTitle;
            const sClean = tbInfo.parsed.cleanSeriesTitle || sTitle.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
            const sKey = `${targetCat}::${sClean}`;
            tbSeriesId = seriesCache.get(sKey) ?? null;
            if (!tbSeriesId) {
              const series = upsertSeries({
                title: sTitle,
                cleanTitle: sClean,
                category: 'series',
                profileId,
              });
              tbSeriesId = series.id;
              seriesCache.set(sKey, tbSeriesId);
            }
          }

          upsertMediaItem({
            profile_id: profileId,
            series_id: tbSeriesId,
            folder_id: null,
            title: displayTitle,
            file_path: tb.tbUri,
            stream_url: tb.tbUri,
            media_type: targetType,
            category: targetCat,
            season_number: targetType === 'episode' ? (tbInfo.parsed.seasonNumber ?? 1) : null,
            episode_number: targetType === 'episode' ? (tbInfo.parsed.episodeNumber ?? idx + 1) : null,
            duration: 0,
            video_codec: 'h264',
            audio_codec: 'aac',
            width: null,
            height: null,
            thumbnail_path: photoThumb?.filePath || null,
            poster_url: tb.thumbnailUrl || photoThumb?.url || null,
            backdrop_url: tb.thumbnailUrl || photoThumb?.url || null,
            year: tbInfo.parsed.year,
            subtitles_json: '[]',
          });
          added += 1;
        }
      } catch {
        // ignore unresolvable TeraBox share
      }
      continue;
    }

    const finalCategory: MediaCategory =
      category === 'private'
        ? 'private'
        : category === 'movie' || category === 'series' || category === 'anime'
        ? category
        : info.parsed.category;
    const finalMediaType: MediaType =
      category === 'movie' ? 'movie' : info.parsed.mediaType;

    let seriesId: number | null = null;
    if (finalMediaType === 'episode' && info.parsed.seriesTitle && info.parsed.cleanSeriesTitle) {
      const seriesCat: 'series' | 'anime' | 'private' =
        finalCategory === 'private' ? 'private' : finalCategory === 'anime' ? 'anime' : 'series';
      const sKey = `${seriesCat}::${info.parsed.seriesTitle.toLowerCase()}`;
      seriesId = seriesCache.get(sKey) ?? null;
      if (!seriesId) {
        const series = upsertSeries({
          title: info.parsed.seriesTitle,
          cleanTitle: info.parsed.cleanSeriesTitle,
          category: seriesCat,
          profileId,
        });
        seriesId = series.id;
        seriesCache.set(sKey, seriesId);
      }
    }

    const tgUri = `tg://${normalized}/${info.msgId}`;

    upsertMediaItem({
      profile_id: profileId,
      series_id: seriesId,
      folder_id: null,
      title: info.parsed.episodeTitle,
      file_path: tgUri,
      stream_url: tgUri,
      media_type: finalMediaType,
      category: finalCategory,
      season_number: info.parsed.seasonNumber,
      episode_number: info.parsed.episodeNumber,
      duration: info.duration,
      video_codec: info.videoCodec,
      audio_codec: info.audioCodec,
      width: info.width,
      height: info.height,
      thumbnail_path: null,
      year: info.parsed.year,
      subtitles_json: '[]',
    });
    importedItems.push({ tgUri, media: info.media, doc: info.doc });
    added += 1;
  }

  if (added > 0) {
    await enrichLibraryMetadata(undefined, false, profileId);

    // Fallback: persist Telegram doc.thumbs for any imported item still missing a poster
    const allProfileItems = getAllProfileMedia(profileId);
    const byStreamUrl = new Map(allProfileItems.map((m) => [m.stream_url || m.file_path, m]));
    const seriesById = new Map(getAllSeries(profileId).map((s) => [s.id, s]));

    for (const item of importedItems) {
      const row = byStreamUrl.get(item.tgUri);
      if (!row || row.poster_url || row.thumbnail_path) continue;
      const thumb = await downloadTelegramDocThumb(client, item.media, item.doc, item.tgUri);
      if (!thumb) continue;

      updateMovieMetadata(row.id, { thumbnail_path: thumb.filePath });
      if (row.series_id) {
        const parentSeries = seriesById.get(row.series_id);
        if (parentSeries && !parentSeries.poster_url && !parentSeries.backdrop_url) {
          updateSeriesMetadata(row.series_id, {
            poster_url: thumb.url,
            backdrop_url: thumb.url,
            metadata_source: 'telegram-thumb',
          });
          parentSeries.poster_url = thumb.url;
          parentSeries.backdrop_url = thumb.url;
        }
      }
    }
  }

  return { added, title: channelTitle };
}

export async function resolveTelegramTeraBoxUrl(rawUrl: string): Promise<{
  tbUri: string;
  fileName: string;
  thumbnailUrl: string | null;
} | null> {
  if (!isTeraBoxUrl(rawUrl)) return null;
  const items = await resolveTeraBoxShare(rawUrl);
  if (!items || items.length === 0) return null;
  const first = items[0];
  return {
    tbUri: first.tbUri,
    fileName: first.fileName,
    thumbnailUrl: first.thumbnailUrl,
  };
}

export async function forwardTelegramMessages(
  sourceChannel: string,
  msgIds: number[],
  targetPeer = 'me'
): Promise<{ forwarded: number; error?: string }> {
  const uniqueIds = Array.from(new Set(msgIds.filter((id) => Number.isFinite(id) && id > 0)));
  if (uniqueIds.length === 0) return { forwarded: 0 };

  const client = await getClient();
  if (!(await client.isUserAuthorized())) {
    throw new Error('Telegram account is not signed in');
  }

  const normalizedSrc = normalizeChannelName(sourceChannel);
  const srcEntity = await resolveTelegramEntity(client, normalizedSrc);
  const cleanTarget = targetPeer.trim() || 'me';
  const destEntity =
    cleanTarget.toLowerCase() === 'me'
      ? 'me'
      : await resolveTelegramEntity(client, normalizeChannelName(cleanTarget));

  let forwarded = 0;
  try {
    for (let i = 0; i < uniqueIds.length; i += 50) {
      const batch = uniqueIds.slice(i, i + 50);
      await client.forwardMessages(destEntity, {
        messages: batch,
        fromPeer: srcEntity,
      });
      forwarded += batch.length;
      if (i + 50 < uniqueIds.length) {
        await new Promise((r) => setTimeout(r, 1500));
      }
    }
    return { forwarded };
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    if (msg.includes('CHAT_FORWARDS_RESTRICTED')) {
      return {
        forwarded,
        error: 'This channel restricts forwarding (content-protected by channel owner).',
      };
    }
    return { forwarded, error: msg };
  }
}

export async function forwardChannelHistory(
  sourceChannel: string,
  targetPeer = 'me',
  maxMessages = 200
): Promise<{ forwarded: number; error?: string }> {
  const client = await getClient();
  if (!(await client.isUserAuthorized())) {
    throw new Error('Telegram account is not signed in');
  }

  const normalizedSrc = normalizeChannelName(sourceChannel);
  const srcEntity = await resolveTelegramEntity(client, normalizedSrc);
  const msgIds: number[] = [];

  for await (const msg of client.iterMessages(srcEntity, { limit: maxMessages })) {
    if (!msg || typeof msg.id !== 'number') continue;
    if (!(msg.media instanceof Api.MessageMediaDocument)) continue;
    const doc = msg.media.document;
    if (!(doc instanceof Api.Document)) continue;
    const mime = (doc.mimeType || '').toLowerCase();
    let fileName = '';
    let duration = 0;
    for (const attr of doc.attributes) {
      if (attr instanceof Api.DocumentAttributeFilename) fileName = attr.fileName;
      else if (attr instanceof Api.DocumentAttributeVideo) duration = attr.duration || 0;
    }
    const ext = path.extname(fileName).toLowerCase();
    const isVideo = mime.startsWith('video/') || VIDEO_EXTS.has(ext);
    if (!isVideo) continue;
    if (duration > 0 && duration < 300) continue;
    msgIds.push(msg.id);
  }

  msgIds.reverse();
  return forwardTelegramMessages(normalizedSrc, msgIds, targetPeer);
}

let isForwarding = false;

export async function runTelegramAutoForwarder(): Promise<{
  rulesChecked: number;
  forwarded: number;
}> {
  if (isForwarding) return { rulesChecked: 0, forwarded: 0 };
  const rules = listTelegramForwardRules().filter((r) => r.enabled === 1);
  if (rules.length === 0) return { rulesChecked: 0, forwarded: 0 };

  const status = await getTelegramStatus();
  if (!status.authorized) return { rulesChecked: 0, forwarded: 0 };

  isForwarding = true;
  let rulesChecked = 0;
  let totalForwarded = 0;

  try {
    const client = await getClient();
    for (const rule of rules) {
      try {
        const normalizedSrc = normalizeChannelName(rule.source_channel);
        const srcEntity = await resolveTelegramEntity(client, normalizedSrc);
        const iterOpts =
          rule.last_msg_id > 0 ? { minId: rule.last_msg_id, limit: 100 } : { limit: 25 };

        let maxMsgId = rule.last_msg_id;
        const newVideoIds: number[] = [];

        for await (const msg of client.iterMessages(srcEntity, iterOpts)) {
          if (!msg || typeof msg.id !== 'number') continue;
          if (msg.id <= rule.last_msg_id) continue;
          if (msg.id > maxMsgId) maxMsgId = msg.id;

          if (!(msg.media instanceof Api.MessageMediaDocument)) continue;
          const doc = msg.media.document;
          if (!(doc instanceof Api.Document)) continue;
          const mime = (doc.mimeType || '').toLowerCase();
          let fileName = '';
          let duration = 0;
          for (const attr of doc.attributes) {
            if (attr instanceof Api.DocumentAttributeFilename) fileName = attr.fileName;
            else if (attr instanceof Api.DocumentAttributeVideo) duration = attr.duration || 0;
          }
          const ext = path.extname(fileName).toLowerCase();
          const isVideo = mime.startsWith('video/') || VIDEO_EXTS.has(ext);
          if (!isVideo) continue;
          if (duration > 0 && duration < 300) continue;
          newVideoIds.push(msg.id);
        }

        let added = 0;
        if (newVideoIds.length > 0 && rule.last_msg_id > 0) {
          newVideoIds.reverse();
          const res = await forwardTelegramMessages(normalizedSrc, newVideoIds, rule.target_peer);
          added = res.forwarded;
          totalForwarded += added;
        }
        if (maxMsgId > rule.last_msg_id || added > 0) {
          updateTelegramForwardRuleProgress(rule.id, maxMsgId, added);
        }
        rulesChecked += 1;
      } catch {
        // continue to next rule
      }
    }
  } finally {
    isForwarding = false;
  }

  return { rulesChecked, forwarded: totalForwarded };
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
