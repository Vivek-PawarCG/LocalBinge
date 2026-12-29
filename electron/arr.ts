import path from 'node:path';
import { Api } from 'telegram';
import {
  ArrActivityRow,
  ArrCandidateRow,
  WishlistItemRow,
  getArrCandidateById,
  getTelegramChannelCursor,
  getTelegramChannels,
  listArrActivity,
  listArrCandidates,
  listMonitoredWishlistItems,
  listTelegramChannelCursors,
  listWishlistItems,
  logArrActivity,
  markWishlistFulfilled,
  saveDatabase,
  setTelegramChannelCursor,
  updateArrCandidateDecision,
  upsertArrCandidate,
  upsertMediaItem,
  upsertSeries,
} from './db';
import { enrichLibraryMetadata } from './metadata';
import { cleanName, parseMediaPath } from './scanner';
import {
  detectQualityBucket,
  getTelegramClient,
  getTelegramStatus,
  importTelegramMessages,
  isCombinedSeriesFile,
  isSplitMoviePart,
  normalizeChannelName,
  runTelegramAutoForwarder,
} from './telegram';

const VIDEO_EXTS = new Set(['.mp4', '.mkv', '.avi', '.mov', '.webm', '.m4v', '.ts', '.flv']);

function tokenizeTitle(s: string): string[] {
  return cleanName(s)
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((t) => t.length > 0);
}

export interface MatchScoreResult {
  confidence: number;
  quality: number;
  mediaType: 'movie' | 'episode';
  seasonNumber: number | null;
  episodeNumber: number | null;
  parsedTitle: string;
  year: number | null;
}

export function scoreCandidateMatch(
  wishlist: Pick<WishlistItemRow, 'title' | 'year' | 'media_type' | 'preferred_quality'>,
  fileName: string,
  channelCategory: 'auto' | 'movie' | 'series' | 'anime' = 'auto'
): MatchScoreResult {
  const fakePath = path.join('Telegram', fileName);
  const parsed = parseMediaPath(fakePath, 'Telegram', channelCategory);
  const quality = detectQualityBucket(fileName, null);

  const candidateTitle =
    parsed.mediaType === 'episode'
      ? parsed.cleanSeriesTitle || parsed.seriesTitle || parsed.episodeTitle
      : parsed.episodeTitle;

  const wishTokens = tokenizeTitle(wishlist.title);
  const candTokens = tokenizeTitle(candidateTitle);
  const wishJoined = wishTokens.join(' ');
  const candJoined = candTokens.join(' ');

  let score = 0;
  if (!wishJoined || !candJoined) {
    score = 0;
  } else if (wishJoined === candJoined) {
    score = 80;
  } else {
    const candSet = new Set(candTokens);
    const matched = wishTokens.filter((t) => candSet.has(t)).length;
    const ratio = matched / Math.max(wishTokens.length, candTokens.length);
    if (ratio >= 0.8) {
      score = 72;
    } else if (matched === wishTokens.length && wishTokens.length >= 2) {
      score = 68;
    } else if (ratio >= 0.6) {
      score = 55;
    } else {
      score = Math.round(ratio * 45);
    }
  }

  // Year check
  if (wishlist.year && parsed.year) {
    if (wishlist.year === parsed.year) score += 15;
    else if (Math.abs(wishlist.year - parsed.year) <= 1) score += 5;
    else score -= 25;
  }

  // Media type alignment
  const expectedType = wishlist.media_type === 'series' ? 'episode' : 'movie';
  if (parsed.mediaType === expectedType) score += 5;
  else score -= 15;

  // Quality preference
  if (wishlist.preferred_quality !== 'any' && quality > 0) {
    const targetQ = parseInt(wishlist.preferred_quality, 10);
    if (quality === targetQ) score += 5;
    else if (quality < targetQ) score -= 10;
  }

  const confidence = Math.max(0, Math.min(100, score));
  return {
    confidence,
    quality,
    mediaType: parsed.mediaType === 'episode' ? 'episode' : 'movie',
    seasonNumber: parsed.seasonNumber,
    episodeNumber: parsed.episodeNumber,
    parsedTitle: candidateTitle,
    year: parsed.year,
  };
}

export interface ArrCheckResult {
  checkedChannels: number;
  newMessagesScanned: number;
  autoMatched: number;
  queuedForReview: number;
  skippedReason?: string;
}

let isChecking = false;

export async function checkTelegramForWishlist(
  profileId?: number,
  onImported?: () => void
): Promise<ArrCheckResult> {
  if (isChecking) {
    return {
      checkedChannels: 0,
      newMessagesScanned: 0,
      autoMatched: 0,
      queuedForReview: 0,
      skippedReason: 'Check already in progress',
    };
  }

  const status = await getTelegramStatus();
  if (!status.authorized) {
    return {
      checkedChannels: 0,
      newMessagesScanned: 0,
      autoMatched: 0,
      queuedForReview: 0,
      skippedReason: 'Telegram is not connected',
    };
  }

  const monitored = listMonitoredWishlistItems(profileId);
  if (monitored.length === 0) {
    return {
      checkedChannels: 0,
      newMessagesScanned: 0,
      autoMatched: 0,
      queuedForReview: 0,
      skippedReason: 'No monitored items in Wishlist',
    };
  }

  const channels = getTelegramChannels();
  if (channels.length === 0) {
    return {
      checkedChannels: 0,
      newMessagesScanned: 0,
      autoMatched: 0,
      queuedForReview: 0,
      skippedReason: 'No Telegram channels configured',
    };
  }

  isChecking = true;
  let checkedChannels = 0;
  let newMessagesScanned = 0;
  let autoMatched = 0;
  let queuedForReview = 0;
  const profilesNeedingEnrich = new Set<number>();

  try {
    const client = await getTelegramClient();

    for (const ch of channels) {
      const normalized = normalizeChannelName(ch.channel);
      const cursor = getTelegramChannelCursor(normalized);
      let maxMsgId = cursor;

      try {
        const entity = await client.getEntity(normalized);
        const iterOpts = cursor > 0 ? { minId: cursor, limit: 200 } : { limit: 60 };

        for await (const msg of client.iterMessages(entity, iterOpts)) {
          if (!msg || typeof msg.id !== 'number') continue;
          if (msg.id <= cursor) continue;
          if (msg.id > maxMsgId) maxMsgId = msg.id;
          newMessagesScanned += 1;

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
          if (duration > 0 && duration < 300) continue;

          const videoCodec = /x265|hevc|h\.?265/i.test(fileName) ? 'hevc' : 'h264';
          const audioCodec = /ddp|eac3|dd\+/i.test(fileName)
            ? 'eac3'
            : /\bac3\b|\bdts\b/i.test(fileName)
              ? 'ac3'
              : 'aac';

          for (const wish of monitored) {
            if (wish.media_type === 'movie' && isSplitMoviePart(fileName)) continue;
            if (wish.media_type === 'series' && isCombinedSeriesFile(fileName)) continue;

            const scored = scoreCandidateMatch(wish, fileName, ch.category);
            if (scored.confidence < 60) continue;

            const quality = scored.quality || detectQualityBucket(fileName, height);
            if (!height && quality > 0) height = quality;

            if (scored.confidence >= 85) {
              const cand = upsertArrCandidate({
                profile_id: wish.profile_id,
                wishlist_id: wish.id,
                channel: normalized,
                msg_id: msg.id,
                raw_name: fileName,
                parsed_quality: quality,
                season_number: scored.seasonNumber,
                episode_number: scored.episodeNumber,
                confidence: scored.confidence,
                decision: 'accepted',
              });
              if (!cand || cand.decision !== 'accepted') continue;

              const tgUri = `tg://${normalized}/${msg.id}`;
              let seriesId: number | null = null;
              if (wish.media_type === 'series') {
                const s = upsertSeries({
                  title: wish.title,
                  cleanTitle: cleanName(wish.title) || wish.title,
                  category: wish.category === 'anime' ? 'anime' : 'series',
                  profileId: wish.profile_id,
                });
                seriesId = s.id;
              }

              upsertMediaItem({
                profile_id: wish.profile_id,
                series_id: seriesId,
                folder_id: null,
                title:
                  wish.media_type === 'series'
                    ? `${wish.title} S${String(scored.seasonNumber ?? 1).padStart(2, '0')}E${String(
                        scored.episodeNumber ?? 1
                      ).padStart(2, '0')}`
                    : wish.title,
                file_path: tgUri,
                stream_url: tgUri,
                media_type: wish.media_type === 'series' ? 'episode' : 'movie',
                category: wish.category,
                season_number: wish.media_type === 'series' ? scored.seasonNumber ?? 1 : null,
                episode_number: wish.media_type === 'series' ? scored.episodeNumber ?? 1 : null,
                duration,
                video_codec: videoCodec,
                audio_codec: audioCodec,
                width,
                height,
                thumbnail_path: null,
                poster_url: wish.media_type === 'movie' ? wish.poster_url : null,
                year: wish.year ?? scored.year,
                subtitles_json: '[]',
              });

              if (wish.media_type === 'movie') {
                markWishlistFulfilled(wish.id);
              }
              logArrActivity(
                wish.profile_id,
                wish.id,
                'matched',
                `Auto-added stream for "${wish.title}" from @${normalized} (${quality ? `${quality}p` : 'HD'}, ${scored.confidence}% match)`
              );
              autoMatched += 1;
              profilesNeedingEnrich.add(wish.profile_id);
            } else {
              const cand = upsertArrCandidate({
                profile_id: wish.profile_id,
                wishlist_id: wish.id,
                channel: normalized,
                msg_id: msg.id,
                raw_name: fileName,
                parsed_quality: quality,
                season_number: scored.seasonNumber,
                episode_number: scored.episodeNumber,
                confidence: scored.confidence,
                decision: 'pending_review',
              });
              if (cand && cand.decision === 'pending_review') {
                logArrActivity(
                  wish.profile_id,
                  wish.id,
                  'review',
                  `Needs review for "${wish.title}": ${fileName} (${scored.confidence}% match)`
                );
                queuedForReview += 1;
              }
            }
          }
        }

        if (maxMsgId > cursor) {
          setTelegramChannelCursor(normalized, maxMsgId);
        }
        checkedChannels += 1;
      } catch (err) {
        logArrActivity(
          profileId ?? 1,
          null,
          'error',
          `Failed checking @${normalized}: ${(err as Error).message}`
        );
      }
    }

    saveDatabase();

    for (const pid of profilesNeedingEnrich) {
      await enrichLibraryMetadata(undefined, false, pid).catch(() => {});
    }

    if (autoMatched > 0) {
      onImported?.();
    }
  } finally {
    isChecking = false;
  }

  return {
    checkedChannels,
    newMessagesScanned,
    autoMatched,
    queuedForReview,
  };
}

export async function reviewArrCandidate(
  candidateId: number,
  accept: boolean,
  onImported?: () => void
): Promise<boolean> {
  const cand = getArrCandidateById(candidateId);
  if (!cand) return false;

  if (!accept) {
    updateArrCandidateDecision(candidateId, 'rejected');
    logArrActivity(cand.profile_id, cand.wishlist_id, 'rejected', `Rejected ${cand.raw_name}`);
    saveDatabase();
    return true;
  }

  const wishList = listMonitoredWishlistItems(cand.profile_id);
  const wish = wishList.find((w) => w.id === cand.wishlist_id);

  await importTelegramMessages(
    cand.channel,
    [cand.msg_id],
    wish?.category ?? 'auto',
    cand.profile_id
  );

  updateArrCandidateDecision(candidateId, 'accepted');
  if (wish?.media_type === 'movie') {
    markWishlistFulfilled(wish.id);
  }
  logArrActivity(
    cand.profile_id,
    cand.wishlist_id,
    'accepted',
    `Accepted ${cand.raw_name} from @${cand.channel}`
  );
  saveDatabase();
  onImported?.();
  return true;
}

export function getArrOverview(profileId = 1): {
  wishlist: WishlistItemRow[];
  reviewQueue: ArrCandidateRow[];
  activity: ArrActivityRow[];
  cursors: Array<{ channel: string; last_msg_id: number; last_checked_at: string | null }>;
} {
  return {
    wishlist: listWishlistItems(profileId),
    reviewQueue: listArrCandidates(profileId, 'pending_review'),
    activity: listArrActivity(profileId, 60),
    cursors: listTelegramChannelCursors(),
  };
}

let arrTimer: ReturnType<typeof setInterval> | null = null;

export function startArrScheduler(onImported?: () => void): void {
  if (arrTimer) return;
  // Poll every 15 minutes for new Telegram messages matching monitored Wishlist items & Auto-Forward rules
  arrTimer = setInterval(() => {
    void checkTelegramForWishlist(undefined, onImported).catch(() => {});
    void runTelegramAutoForwarder().catch(() => {});
  }, 15 * 60 * 1000);
}

export function stopArrScheduler(): void {
  if (arrTimer) {
    clearInterval(arrTimer);
    arrTimer = null;
  }
}
