import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import {
  getFolders,
  getMediaByFilePath,
  removeMissingFilesForFolder,
  upsertMediaItem,
  upsertSeries,
} from './db';
import { getFfmpegPath, getFfprobePath } from './ffmpegPath';
import { AudioTrack, ChapterMarker, FolderCategory, MediaCategory, MediaType, ScanProgress, SubtitleTrack } from './types';

const execFileAsync = promisify(execFile);

const VIDEO_EXTENSIONS = new Set([
  '.mp4',
  '.mkv',
  '.avi',
  '.mov',
  '.webm',
  '.m4v',
  '.ts',
  '.flv',
  '.wmv',
]);

const SUBTITLE_EXTENSIONS = new Set(['.srt', '.vtt', '.ass', '.ssa']);

const SUPPORTED_SUB_CODECS = new Set([
  'subrip',
  'srt',
  'ass',
  'ssa',
  'webvtt',
  'mov_text',
  'text',
  'tx3g',
  'hdmv_pgs_subtitle',
  'pgssub',
  'dvd_subtitle',
  'vobsub',
]);

interface ParsedMedia {
  mediaType: MediaType;
  category: MediaCategory;
  seriesTitle: string | null;
  cleanSeriesTitle: string | null;
  episodeTitle: string;
  seasonNumber: number | null;
  episodeNumber: number | null;
  year: number | null;
}

const RELEASE_JUNK_RE =
  /\b(?:1080[pi]?|720[pi]?|576[pi]?|480[pi]?|360[pi]?|2160[pi]?|4k|8k|uhd|hdr|hdr10|dv|dolby|vision|ds4k|imax|bluray|blu-ray|bdrip|brrip|web-dl|webdl|webrip|web|hdrip|tvdl|tvrip|vcdrip|vcd|svcd|dvdrip|dvdscr|dvd|ntsc|pal|predvd|hdtc|hdts|hdcam|camrip|cam|ts|telesync|hdtv|remux|rip|mpeg|mpg|divx|xvid|x264|x265|h264|h265|hevc|avc|av1|aac|he-aac|ac3|eac3|ddp|ddp5|dd5|dd2|dd7|dts|truehd|atmos|flac|mp3|\d+\s*kbps|\d+(?:\.\d+)?\s*fps|10bit|8bit|6ch|2ch|dual[\s.-]?audio|multi|hindi|english|eng|tamil|telugu|malayalam|kannada|bengali|marathi|punjabi|korean|japanese|chinese|dubbed|subbed|esub|esubs|msub|uncut|uncensored|unrated|version|extended|remastered|repack|proper|theatrical|directors[\s.-]?cut|exclusive|trailer|teaser|official|promo|full[\s.-]?movie|org|yt|amzn|nf|dsnp|zee5|sonyliv|jio|hs|psa|yify|rarbg|evo|sparks|fgt|apdbug|anime)\b/gi;

export function cleanName(raw: string): string {
  return raw
    // Strip leading Telegram channel handles/tags like "@MC_4U - - ", "@MC 4U -", "@ChannelName | ", "Join @Channel - "
    .replace(/^\s*(?:join\s+)?@[^-–—:|]{1,45}[-–—:|]+\s*/gi, ' ')
    // Strip known underscore-joined Telegram channel prefixes (e.g. "@Movie_Time_GURU_Peddi_2026_...")
    .replace(/^\s*@?(?:Movie[_\s]?Time[_\s]?GURU|MC[_\s]?4U|HDHub4u|FilmyZilla|Vegamovies|MoviesMod|KatMovieHD)[_\s-]+/gi, ' ')
    // Strip space-delimited @handle tokens (only when separated by whitespace so underscore-joined names aren't wiped)
    .replace(/(?:^|\s)@[A-Za-z0-9_.]{1,32}(?=\s|$)/g, ' ')
    // Strip hashtag tags like #HEVC, #HDCAM, #Hindi
    .replace(/#[A-Za-z0-9_]+/g, ' ')
    .replace(/\[[^\]]*\]/g, ' ') // Remove [SubsPlease], [1080p], etc.
    .replace(/\[[^\]]*$/g, ' ') // Remove unclosed trailing [DDP, [TVDL, [Hind...
    .replace(/\((?:19|20)\d{2}\)/g, ' ')
    .replace(/\((?:1080p|720p|480p|2160p|4k|bd|web|bluray|hevc|x264|x265|aac|flac|unrated|hindi|dual)[^)]*\)?/gi, ' ')
    .replace(/\([^)]*$/g, ' ') // Remove unclosed trailing (
    .replace(/\(\s*\)/g, ' ') // Remove empty ()
    .replace(/[._]+/g, ' ')
    // Strip "AKA ..." / "A K A ..." alternate titles
    .replace(/\b(?:a\.?\s*k\.?\s*a\.?)\b.*$/gi, ' ')
    // Strip everything from a bare trailing 4-digit year onwards (but preserve titles like "1917" / "1941" at start)
    .replace(/(?<=\S\s+)(?:19|20)\d{2}\b.*$/g, ' ')
    // Strip "Season 1", "Seasson 1", trailing "S04" from folder/series names
    .replace(/\b(?:se+a*s+o+n|seas+on)\s*\d+\b/gi, ' ')
    .replace(/(?<=\S\s+)S\d{1,2}\s*$/gi, ' ')
    .replace(RELEASE_JUNK_RE, ' ')
    // Strip leftover audio channel numbers like "5 1", "2 0", "7 1", "1 - A"
    .replace(/\b(?:5\s+1|7\s+1|2\s+0|1)\b(?=\s*(?:[-–—]+\s*[A-Z]\b|$))/gi, ' ')
    .replace(/\s+-\s+[A-Z]\s*$/g, ' ')
    .replace(/[+|]+/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .replace(/^[\s-]+|[\s-]+$/g, '')
    .trim();
}

function extractYear(raw: string): number | null {
  const match = raw.match(/\b(19\d{2}|20\d{2})\b/);
  return match ? parseInt(match[1], 10) : null;
}

export function parseMediaPath(
  filePath: string,
  rootFolderPath: string,
  folderCategory: FolderCategory
): ParsedMedia {
  const ext = path.extname(filePath);
  const baseName = path.basename(filePath, ext);
  const year = extractYear(baseName);

  const relPath = path.relative(rootFolderPath, filePath);
  const parts = relPath.split(path.sep);
  // parts[0] is top-level item inside rootFolderPath
  const parentDir = parts.length >= 2 ? parts[parts.length - 2] : '';
  const grandParentDir = parts.length >= 3 ? parts[parts.length - 3] : '';

  // Check if parentDir is a season folder like "Season 1", "Season 02", "S01"
  const seasonFolderMatch = parentDir.match(/^(?:season|seasson|s)\s*0*(\d+)$/i);
  const trailingSeasonMatch = parentDir.match(/\b(?:se+a*s+o+n)\s*0*(\d+)\b/i);
  const inferredSeasonFromFolder = seasonFolderMatch
    ? parseInt(seasonFolderMatch[1], 10)
    : trailingSeasonMatch
      ? parseInt(trailingSeasonMatch[1], 10)
      : null;

  // Patterns for S01E02, 1x02, Episode 12, Ep 12, - 12
  let seasonNumber: number | null = inferredSeasonFromFolder;
  let episodeNumber: number | null = null;
  let titleBeforeEp = '';
  let isAnimeStyle = false;

  // Normalize underscores so \b matches after S01E03_Title, S01E09_DDP, etc.
  const matchTarget = baseName.replace(/_/g, ' ');

  const sxeMatch = matchTarget.match(/^(.*?)(?:^|[.\s-]+)S(\d{1,2})[\s._-]*E(\d{1,3})\b/i);
  const xMatch = !sxeMatch ? matchTarget.match(/^(.*?)(?:^|[.\s-]+)(\d{1,2})x(\d{1,3})\b(?!\.\d)/i) : null;
  const epMatch =
    !sxeMatch && !xMatch
      ? matchTarget.match(/^(.*?)(?:^|[.\s-]+)(?:Episode|Ep|E)\s*0*(\d{1,3})\b(?!\.\d)/i)
      : null;
  const animeDashMatch =
    !sxeMatch && !xMatch && !epMatch
      ? matchTarget.match(/^(?:\[[^\]]+\]\s*)?(.*?)\s+-\s+0*(\d{1,3})(?!\.\d)(?:\s|\[|\(|v\d|$)/i)
      : null;
  const seasonPackMatch =
    !sxeMatch && !xMatch && !epMatch && !animeDashMatch
      ? matchTarget.match(/^(.*?)[.\s-]+S(\d{1,2})\b/i)
      : null;

  if (sxeMatch) {
    titleBeforeEp = cleanName(sxeMatch[1]);
    seasonNumber = parseInt(sxeMatch[2], 10);
    episodeNumber = parseInt(sxeMatch[3], 10);
  } else if (xMatch) {
    titleBeforeEp = cleanName(xMatch[1]);
    seasonNumber = parseInt(xMatch[2], 10);
    episodeNumber = parseInt(xMatch[3], 10);
  } else if (epMatch) {
    titleBeforeEp = cleanName(epMatch[1]);
    seasonNumber = seasonNumber ?? 1;
    episodeNumber = parseInt(epMatch[2], 10);
  } else if (animeDashMatch) {
    titleBeforeEp = cleanName(animeDashMatch[1]);
    seasonNumber = seasonNumber ?? 1;
    episodeNumber = parseInt(animeDashMatch[2], 10);
    isAnimeStyle = true;
  } else if (seasonPackMatch) {
    titleBeforeEp = cleanName(seasonPackMatch[1]);
    seasonNumber = parseInt(seasonPackMatch[2], 10);
    episodeNumber = 1;
  }

  const hasEpisodePattern = episodeNumber !== null;

  // Determine mediaType & category
  let mediaType: MediaType = 'movie';
  let category: MediaCategory = 'movie';

  if (folderCategory === 'movie') {
    mediaType = 'movie';
    category = 'movie';
  } else if (folderCategory === 'series') {
    mediaType = 'episode';
    category = 'series';
  } else if (folderCategory === 'anime') {
    mediaType = 'episode';
    category = 'anime';
  } else {
    // auto
    if (hasEpisodePattern || inferredSeasonFromFolder !== null) {
      mediaType = 'episode';
      category =
        isAnimeStyle || /^\[[^\]]+\]/.test(baseName) || /\banime\b|\bjapanese\b/i.test(filePath)
          ? 'anime'
          : 'series';
    } else {
      mediaType = 'movie';
      category = 'movie';
    }
  }

  if (mediaType === 'movie') {
    const cleaned = cleanName(baseName) || baseName;
    return {
      mediaType: 'movie',
      category: 'movie',
      seriesTitle: null,
      cleanSeriesTitle: null,
      episodeTitle: cleaned,
      seasonNumber: null,
      episodeNumber: null,
      year,
    };
  }

  // Determine series title: prefer folder name if nested, else titleBeforeEp
  let rawSeriesTitle = '';
  if (seasonFolderMatch && grandParentDir) {
    rawSeriesTitle = cleanName(grandParentDir);
  } else if (parentDir && parts.length >= 2) {
    rawSeriesTitle = cleanName(parentDir);
  } else if (titleBeforeEp) {
    rawSeriesTitle = titleBeforeEp;
  } else {
    rawSeriesTitle = cleanName(baseName);
  }

  if (!rawSeriesTitle) {
    rawSeriesTitle = titleBeforeEp || cleanName(baseName) || 'Unknown Series';
  }

  const finalSeason = seasonNumber ?? 1;
  const finalEpisode = episodeNumber ?? 1;
  const cleanedEpName = cleanName(baseName);
  const episodeTitle =
    cleanedEpName && cleanedEpName.toLowerCase() !== rawSeriesTitle.toLowerCase()
      ? cleanedEpName
      : `Episode ${finalEpisode}`;

  return {
    mediaType: 'episode',
    category,
    seriesTitle: rawSeriesTitle,
    cleanSeriesTitle: rawSeriesTitle.toLowerCase(),
    episodeTitle,
    seasonNumber: finalSeason,
    episodeNumber: finalEpisode,
    year,
  };
}

function walkVideoFiles(dirPath: string): string[] {
  const results: string[] = [];
  if (!fs.existsSync(dirPath)) return results;

  const entries = fs.readdirSync(dirPath, { withFileTypes: true });
  for (const entry of entries) {
    if (entry.name.startsWith('.') || entry.name === '$RECYCLE.BIN' || entry.name === 'System Volume Information') {
      continue;
    }
    const fullPath = path.join(dirPath, entry.name);
    if (entry.isDirectory()) {
      results.push(...walkVideoFiles(fullPath));
    } else if (entry.isFile()) {
      const ext = path.extname(entry.name).toLowerCase();
      if (VIDEO_EXTENSIONS.has(ext)) {
        results.push(fullPath);
      }
    }
  }
  return results;
}

function findExternalSubtitles(videoPath: string): SubtitleTrack[] {
  const dir = path.dirname(videoPath);
  const base = path.basename(videoPath, path.extname(videoPath));
  const tracks: SubtitleTrack[] = [];

  const dirsToCheck = [dir, path.join(dir, 'Subs'), path.join(dir, 'Subtitles')];

  for (const checkDir of dirsToCheck) {
    try {
      if (!fs.existsSync(checkDir)) continue;
      const files = fs.readdirSync(checkDir);
      for (const file of files) {
        const ext = path.extname(file).toLowerCase();
        if (!SUBTITLE_EXTENSIONS.has(ext)) continue;
        const subBase = path.basename(file, ext);
        const matchesDirect =
          subBase === base || subBase.startsWith(`${base}.`) || subBase.startsWith(`${base}_`);
        const matchesSubfolder = checkDir !== dir;
        if (matchesDirect || matchesSubfolder) {
          const suffix = matchesDirect
            ? subBase.slice(base.length).replace(/^[._-]+/, '')
            : subBase;
          const lang = suffix || 'und';
          const fullSubPath = path.join(checkDir, file);
          tracks.push({
            id: `ext-${Buffer.from(fullSubPath).toString('base64url')}`,
            label: suffix ? `External (${suffix})` : 'External Subtitle',
            language: lang.slice(0, 12),
            source: 'external',
            filePath: fullSubPath,
            codec: ext.slice(1),
          });
        }
      }
    } catch {
      // Ignore directory read errors
    }
  }

  return tracks;
}

interface ProbeResult {
  duration: number;
  videoCodec: string | null;
  audioCodec: string | null;
  width: number | null;
  height: number | null;
  embeddedSubtitles: SubtitleTrack[];
  audioTracks: AudioTrack[];
  chapters: ChapterMarker[];
}

async function probeMedia(filePath: string): Promise<ProbeResult> {
  try {
    const { stdout } = await execFileAsync(
      getFfprobePath(),
      ['-v', 'quiet', '-print_format', 'json', '-show_format', '-show_streams', '-show_chapters', filePath],
      { timeout: 15000, maxBuffer: 1024 * 1024 * 5 }
    );
    const data = JSON.parse(stdout);
    const duration = parseFloat(data?.format?.duration ?? '0') || 0;
    const streams: Array<Record<string, unknown>> = Array.isArray(data?.streams) ? data.streams : [];

    const videoStream = streams.find((s) => s.codec_type === 'video');
    const audioStream = streams.find((s) => s.codec_type === 'audio');
    const embeddedSubtitles: SubtitleTrack[] = [];
    const audioTracks: AudioTrack[] = [];

    for (const s of streams) {
      if (s.codec_type === 'audio') {
        const tags = (s.tags ?? {}) as Record<string, string>;
        const lang = tags.language || 'und';
        const codec = String(s.codec_name ?? '').toLowerCase();
        const title = tags.title || lang.toUpperCase();
        const index = Number(s.index);
        audioTracks.push({
          index,
          label: `${title} (${lang}, ${codec.toUpperCase()})`,
          language: lang,
          codec,
          channels: s.channels ? Number(s.channels) : undefined,
        });
      } else if (s.codec_type === 'subtitle') {
        const codec = String(s.codec_name ?? '').toLowerCase();
        if (!SUPPORTED_SUB_CODECS.has(codec)) continue;
        const tags = (s.tags ?? {}) as Record<string, string>;
        const lang = tags.language || 'und';
        const title = tags.title || lang.toUpperCase();
        const index = Number(s.index);
        embeddedSubtitles.push({
          id: `emb-${index}`,
          label: `${title} (${lang})`,
          language: lang,
          source: 'embedded',
          streamIndex: index,
          codec,
        });
      }
    }

    const rawChapters: Array<Record<string, unknown>> = Array.isArray(data?.chapters) ? data.chapters : [];
    const chapters: ChapterMarker[] = rawChapters
      .map((ch) => {
        const tags = (ch.tags ?? {}) as Record<string, string>;
        return {
          title: String(tags.title || ''),
          start: parseFloat(String(ch.start_time ?? '0')) || 0,
          end: parseFloat(String(ch.end_time ?? '0')) || 0,
        };
      })
      .filter((ch) => ch.end > ch.start);

    return {
      duration,
      videoCodec: videoStream ? String(videoStream.codec_name ?? '') : null,
      audioCodec: audioStream ? String(audioStream.codec_name ?? '') : null,
      width: videoStream?.width ? Number(videoStream.width) : null,
      height: videoStream?.height ? Number(videoStream.height) : null,
      embeddedSubtitles,
      audioTracks,
      chapters,
    };
  } catch {
    return {
      duration: 0,
      videoCodec: null,
      audioCodec: null,
      width: null,
      height: null,
      embeddedSubtitles: [],
      audioTracks: [],
      chapters: [],
    };
  }
}

async function generateThumbnail(
  filePath: string,
  duration: number,
  thumbsDir: string
): Promise<string | null> {
  fs.mkdirSync(thumbsDir, { recursive: true });
  const hash = crypto.createHash('md5').update(filePath).digest('hex');
  const outPath = path.join(thumbsDir, `${hash}_hd.jpg`);
  if (fs.existsSync(outPath)) return outPath;

  const seekSec = duration > 20 ? Math.min(Math.floor(duration * 0.25), 600) : 2;
  try {
    await execFileAsync(
      getFfmpegPath(),
      [
        '-y',
        '-ss',
        String(seekSec),
        '-i',
        filePath,
        '-vframes',
        '1',
        '-vf',
        'thumbnail=n=24,scale=1280:-1',
        '-q:v',
        '3',
        outPath,
      ],
      { timeout: 15000 }
    );
    return fs.existsSync(outPath) ? outPath : null;
  } catch {
    return null;
  }
}

export async function scanAllFolders(
  userDataDir: string,
  onProgress?: (progress: ScanProgress) => void,
  profileId = 1,
  onlyFolderId?: number
): Promise<{ totalScanned: number }> {
  const allFolders = getFolders(profileId);
  const folders = onlyFolderId !== undefined ? allFolders.filter((f) => f.id === onlyFolderId) : allFolders;
  const thumbsDir = path.join(userDataDir, 'thumbnails');

  const folderFiles: Array<{ folderId: number; rootPath: string; category: FolderCategory; files: string[] }> = [];
  let totalFiles = 0;

  for (const folder of folders) {
    onProgress?.({
      status: 'scanning',
      total: 0,
      processed: 0,
      message: `Scanning ${folder.path}...`,
    });
    const files = walkVideoFiles(folder.path);
    folderFiles.push({
      folderId: folder.id,
      rootPath: folder.path,
      category: folder.category,
      files,
    });
    totalFiles += files.length;
  }

  let processed = 0;
  for (const entry of folderFiles) {
    const existingSet = new Set(entry.files);
    removeMissingFilesForFolder(entry.folderId, existingSet);

    for (const filePath of entry.files) {
      processed += 1;
      onProgress?.({
        status: 'probing',
        total: totalFiles,
        processed,
        currentFile: path.basename(filePath),
      });

      const parsed = parseMediaPath(filePath, entry.rootPath, entry.category);
      const existing = getMediaByFilePath(filePath, profileId);
      const externalSubs = findExternalSubtitles(filePath);

      // Reuse probe info if already scanned, HD thumbnail exists, and subtitles were probed
      const expectedHdThumb = path.join(
        thumbsDir,
        `${crypto.createHash('md5').update(filePath).digest('hex')}_hd.jpg`
      );
      let existingSubs: SubtitleTrack[] = [];
      try {
        existingSubs = existing ? JSON.parse(existing.subtitles_json) : [];
      } catch {
        existingSubs = [];
      }
      const hasEmbeddedSubs = existingSubs.some((s) => s.source === 'embedded');
      if (existing && existing.duration > 0 && fs.existsSync(expectedHdThumb) && hasEmbeddedSubs) {
        let seriesId: number | null = null;
        if (parsed.mediaType === 'episode' && parsed.seriesTitle && parsed.cleanSeriesTitle) {
          const series = upsertSeries({
            title: parsed.seriesTitle,
            cleanTitle: parsed.cleanSeriesTitle,
            category: parsed.category === 'anime' ? 'anime' : 'series',
            profileId,
          });
          seriesId = series.id;
        }
        // Refresh external subtitles in case user added .srt/.ass later
        let oldSubs: SubtitleTrack[] = [];
        try {
          oldSubs = JSON.parse(existing.subtitles_json);
        } catch {
          oldSubs = [];
        }
        const embeddedSubs = oldSubs.filter((s) => s.source === 'embedded');
        const mergedSubs = [...externalSubs, ...embeddedSubs];

        upsertMediaItem({
          profile_id: profileId,
          series_id: seriesId,
          folder_id: entry.folderId,
          title: parsed.episodeTitle,
          file_path: filePath,
          media_type: parsed.mediaType,
          category: parsed.category,
          season_number: parsed.seasonNumber,
          episode_number: parsed.episodeNumber,
          duration: existing.duration,
          video_codec: existing.video_codec,
          audio_codec: existing.audio_codec,
          width: existing.width,
          height: existing.height,
          thumbnail_path: existing.thumbnail_path,
          year: parsed.year,
          subtitles_json: JSON.stringify(mergedSubs),
          audio_tracks_json: existing.audio_tracks_json ?? '[]',
          chapters_json: existing.chapters_json ?? '[]',
        });
        continue;
      }

      const probe = await probeMedia(filePath);
      const thumbPath = await generateThumbnail(filePath, probe.duration, thumbsDir);

      let seriesId: number | null = null;
      if (parsed.mediaType === 'episode' && parsed.seriesTitle && parsed.cleanSeriesTitle) {
        const series = upsertSeries({
          title: parsed.seriesTitle,
          cleanTitle: parsed.cleanSeriesTitle,
          category: parsed.category === 'anime' ? 'anime' : 'series',
          profileId,
        });
        seriesId = series.id;
      }

      const allSubs = [...externalSubs, ...probe.embeddedSubtitles];

      upsertMediaItem({
        profile_id: profileId,
        series_id: seriesId,
        folder_id: entry.folderId,
        title: parsed.episodeTitle,
        file_path: filePath,
        media_type: parsed.mediaType,
        category: parsed.category,
        season_number: parsed.seasonNumber,
        episode_number: parsed.episodeNumber,
        duration: probe.duration,
        video_codec: probe.videoCodec,
        audio_codec: probe.audioCodec,
        width: probe.width,
        height: probe.height,
        thumbnail_path: thumbPath,
        year: parsed.year,
        subtitles_json: JSON.stringify(allSubs),
        audio_tracks_json: JSON.stringify(probe.audioTracks),
        chapters_json: JSON.stringify(probe.chapters),
      });
    }
  }

  onProgress?.({
    status: 'done',
    total: totalFiles,
    processed,
    message: `Scanned ${totalFiles} media files`,
  });

  return { totalScanned: totalFiles };
}

const activeWatchers: fs.FSWatcher[] = [];
let watchDebounce: NodeJS.Timeout | null = null;

export function refreshFolderWatchers(onChange: () => void): void {
  while (activeWatchers.length > 0) {
    const w = activeWatchers.pop();
    try {
      w?.close();
    } catch {
      // Ignore close error
    }
  }

  for (const folder of getFolders()) {
    if (!fs.existsSync(folder.path)) continue;
    try {
      const watcher = fs.watch(folder.path, { recursive: true }, (_event, filename) => {
        if (!filename) return;
        const ext = path.extname(filename).toLowerCase();
        if (!VIDEO_EXTENSIONS.has(ext) && !SUBTITLE_EXTENSIONS.has(ext)) return;
        if (watchDebounce) clearTimeout(watchDebounce);
        watchDebounce = setTimeout(() => {
          onChange();
        }, 3500);
      });
      activeWatchers.push(watcher);
    } catch {
      // Ignore unwatchable path
    }
  }
}
