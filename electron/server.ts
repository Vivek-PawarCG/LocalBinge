import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { promisify } from 'node:util';
import {
  addSubtitleToMedia,
  createProfile,
  deleteMediaItem,
  deleteProfile,
  deleteSeries,
  getAllSeries,
  getContinueWatching,
  getFolders,
  getMediaById,
  getMovies,
  getMyList,
  getProfiles,
  getSeriesById,
  getSeriesEpisodes,
  getSettings,
  getStreams,
  getWatchStats,
  removeWatchHistory,
  saveSettings,
  toggleMyList,
  updateMovieMetadata,
  updateSeriesMetadata,
  updateWatchProgress,
  upsertMediaItem,
} from './db';
import { getFfmpegPath } from './ffmpegPath';
import {
  fetchMovieMetadata,
  searchMetadataCandidates,
  searchOnlineSubtitles,
} from './metadata';
import { getTelegramMediaDescriptor, iterTelegramBytes } from './telegram';
import { resolveTeraBoxStream } from './terabox';
import { SubtitleTrack } from './types';

export function getLanIps(): string[] {
  const nets = os.networkInterfaces();
  const ips: string[] = [];
  for (const iface of Object.values(nets)) {
    if (!iface) continue;
    for (const net of iface) {
      if (net.family === 'IPv4' && !net.internal) {
        ips.push(net.address);
      }
    }
  }
  return ips;
}

export function resolveStreamUrl(rawUrl: string): string {
  const match =
    rawUrl.match(/drive\.google\.com\/file\/d\/([a-zA-Z0-9_-]+)/) ||
    rawUrl.match(/drive\.google\.com\/(?:open|uc)\?.*?\bid=([a-zA-Z0-9_-]+)/);
  if (match && match[1]) {
    return `https://drive.usercontent.google.com/download?id=${match[1]}&export=download&confirm=t`;
  }
  return rawUrl;
}

const execFileAsync = promisify(execFile);
const vttCache = new Map<string, string>();

const MIME_TYPES: Record<string, string> = {
  '.mp4': 'video/mp4',
  '.m4v': 'video/mp4',
  '.webm': 'video/webm',
  '.mov': 'video/quicktime',
  '.mkv': 'video/x-matroska',
  '.avi': 'video/x-msvideo',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.json': 'application/json',
};

function readJsonBody(req: http.IncomingMessage): Promise<Record<string, unknown>> {
  return new Promise((resolve) => {
    const chunks: Buffer[] = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      try {
        const raw = Buffer.concat(chunks).toString('utf-8');
        resolve(raw ? JSON.parse(raw) : {});
      } catch {
        resolve({});
      }
    });
    req.on('error', () => resolve({}));
  });
}

function sendJson(res: http.ServerResponse, status: number, data: unknown) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(data));
}

const BROWSER_NATIVE_VIDEO_CODECS = new Set(['h264', 'avc1', 'hevc', 'h265', 'vp8', 'vp9', 'av1']);
const BROWSER_NATIVE_AUDIO_CODECS = new Set(['aac', 'mp3', 'opus', 'vorbis', 'flac']);

export function needsTranscoding(videoCodec: string | null, audioCodec: string | null, filePath: string): boolean {
  const ext = path.extname(filePath).toLowerCase();
  if (ext === '.avi' || ext === '.wmv' || ext === '.flv' || ext === '.ts') {
    return true;
  }
  const v = (videoCodec || '').toLowerCase();
  const a = (audioCodec || '').toLowerCase();
  if (v && !BROWSER_NATIVE_VIDEO_CODECS.has(v)) return true;
  if (a && !BROWSER_NATIVE_AUDIO_CODECS.has(a)) return true;
  return false;
}

let activeServerPort = 48921;
export function getMediaServerPort(): number {
  return activeServerPort;
}

export function startMediaServer(options?: {
  distDir?: string;
  userDataDir?: string;
  onRescan?: () => Promise<void>;
}): Promise<{ port: number; close: () => void }> {
  return new Promise((resolve, reject) => {
    const server = http.createServer(async (req, res) => {
      try {
        const urlObj = new URL(req.url || '/', 'http://127.0.0.1');
        const pathname = urlObj.pathname;

        // CORS headers for Vite dev server & LAN browsers
        res.setHeader('Access-Control-Allow-Origin', '*');
        res.setHeader('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS');
        res.setHeader('Access-Control-Allow-Headers', 'Range, Content-Type');

        if (req.method === 'OPTIONS') {
          res.writeHead(204);
          res.end();
          return;
        }

        // --- REST API for LAN / Web clients ---
        if (pathname.startsWith('/api/')) {
          const profileId = parseInt(urlObj.searchParams.get('profileId') || '1', 10) || 1;

          if (pathname === '/api/library' && req.method === 'GET') {
            return sendJson(res, 200, {
              continueWatching: getContinueWatching(profileId, 20),
              series: getAllSeries(profileId),
              movies: getMovies(profileId),
              streams: getStreams(profileId),
              myList: getMyList(profileId),
              profiles: getProfiles(),
              folders: getFolders(),
              settings: getSettings(),
            });
          }

          if (pathname === '/api/profiles' && req.method === 'GET') {
            return sendJson(res, 200, getProfiles());
          }
          if (pathname === '/api/profiles' && req.method === 'POST') {
            const body = await readJsonBody(req);
            const created = createProfile(
              String(body.name || 'User'),
              String(body.avatarColor || '#e50914'),
              Boolean(body.isKids),
              body.pin ? String(body.pin) : null
            );
            return sendJson(res, 200, created);
          }
          const delProfileMatch = pathname.match(/^\/api\/profiles\/(\d+)$/);
          if (delProfileMatch && req.method === 'DELETE') {
            return sendJson(res, 200, { ok: deleteProfile(parseInt(delProfileMatch[1], 10)) });
          }

          const seriesMatch = pathname.match(/^\/api\/series\/(\d+)$/);
          if (seriesMatch && req.method === 'GET') {
            const sid = parseInt(seriesMatch[1], 10);
            return sendJson(res, 200, {
              series: getSeriesById(sid),
              episodes: getSeriesEpisodes(sid, profileId),
            });
          }

          const mediaMatch = pathname.match(/^\/api\/media\/(\d+)$/);
          if (mediaMatch && req.method === 'GET') {
            return sendJson(res, 200, getMediaById(parseInt(mediaMatch[1], 10), profileId));
          }

          if (pathname === '/api/progress' && req.method === 'POST') {
            const body = await readJsonBody(req);
            updateWatchProgress(
              Number(body.mediaId),
              Number(body.position || 0),
              Number(body.duration || 0),
              Number(body.profileId || profileId)
            );
            return sendJson(res, 200, { ok: true });
          }

          if (pathname === '/api/continue/remove' && req.method === 'POST') {
            const body = await readJsonBody(req);
            removeWatchHistory(Number(body.mediaId), Number(body.profileId || profileId));
            return sendJson(res, 200, { ok: true });
          }

          if (pathname === '/api/my-list/toggle' && req.method === 'POST') {
            const body = await readJsonBody(req);
            const added = toggleMyList(
              Number(body.profileId || profileId),
              body.itemType === 'series' ? 'series' : 'media',
              Number(body.itemId)
            );
            return sendJson(res, 200, { added });
          }

          if (pathname === '/api/stream-url' && req.method === 'POST') {
            const body = await readJsonBody(req);
            const cleanUrl = String(body.url || '').trim();
            const finalTitle = String(body.title || '').trim() || 'Untitled Stream';
            const meta =
              finalTitle !== 'Untitled Stream' ? await fetchMovieMetadata(finalTitle, null) : null;
            const item = upsertMediaItem({
              series_id: null,
              folder_id: null,
              title: meta?.title || finalTitle,
              file_path: `stream://${cleanUrl}`,
              stream_url: cleanUrl,
              media_type: 'stream',
              category: (String(body.category || 'stream') as 'stream' | 'movie' | 'series' | 'anime'),
              season_number: null,
              episode_number: null,
              duration: 0,
              video_codec: null,
              audio_codec: null,
              width: null,
              height: null,
              thumbnail_path: null,
              poster_url: meta?.poster_url ?? null,
              backdrop_url: meta?.backdrop_url ?? null,
              logo_url: meta?.logo_url ?? null,
              overview: meta?.overview ?? null,
              genres: meta?.genres ?? null,
              year: meta?.year ?? null,
              subtitles_json: '[]',
            });
            return sendJson(res, 200, item);
          }

          if (pathname === '/api/media/delete' && req.method === 'POST') {
            const body = await readJsonBody(req);
            deleteMediaItem(Number(body.mediaId));
            return sendJson(res, 200, { ok: true });
          }

          if (pathname === '/api/series/delete' && req.method === 'POST') {
            const body = await readJsonBody(req);
            deleteSeries(Number(body.seriesId));
            return sendJson(res, 200, { ok: true });
          }

          if (pathname === '/api/settings' && req.method === 'POST') {
            const body = await readJsonBody(req);
            return sendJson(res, 200, saveSettings(body));
          }

          if (pathname === '/api/rescan' && req.method === 'POST') {
            if (options?.onRescan) await options.onRescan();
            return sendJson(res, 200, { ok: true });
          }

          if (pathname === '/api/stats' && req.method === 'GET') {
            return sendJson(res, 200, getWatchStats(profileId));
          }

          if (pathname === '/api/fix-match/search' && req.method === 'POST') {
            const body = await readJsonBody(req);
            const candidates = await searchMetadataCandidates(
              String(body.query || ''),
              (String(body.kind || 'movie') as 'movie' | 'series' | 'anime')
            );
            return sendJson(res, 200, candidates);
          }

          if (pathname === '/api/fix-match/apply' && req.method === 'POST') {
            const body = await readJsonBody(req);
            const targetType = String(body.targetType || 'media');
            const targetId = Number(body.targetId);
            const meta = (body.meta || {}) as Record<string, unknown>;
            if (targetType === 'series') {
              updateSeriesMetadata(targetId, {
                title: meta.title ? String(meta.title) : undefined,
                poster_url: (meta.poster_url as string | null) ?? null,
                backdrop_url: (meta.backdrop_url as string | null) ?? null,
                logo_url: (meta.logo_url as string | null) ?? null,
                overview: (meta.overview as string | null) ?? null,
                genres: (meta.genres as string | null) ?? null,
                year: meta.year ? Number(meta.year) : null,
                rating: meta.rating ? Number(meta.rating) : null,
                metadata_source: 'manual',
              });
            } else {
              updateMovieMetadata(targetId, {
                title: meta.title ? String(meta.title) : undefined,
                poster_url: (meta.poster_url as string | null) ?? null,
                backdrop_url: (meta.backdrop_url as string | null) ?? null,
                logo_url: (meta.logo_url as string | null) ?? null,
                overview: (meta.overview as string | null) ?? null,
                genres: (meta.genres as string | null) ?? null,
                year: meta.year ? Number(meta.year) : null,
              });
            }
            return sendJson(res, 200, { ok: true });
          }

          if (pathname === '/api/subtitles/search' && req.method === 'POST') {
            const body = await readJsonBody(req);
            const subs = await searchOnlineSubtitles(
              String(body.query || ''),
              body.season != null ? Number(body.season) : null,
              body.episode != null ? Number(body.episode) : null
            );
            return sendJson(res, 200, subs);
          }

          if (pathname === '/api/subtitles/attach' && req.method === 'POST') {
            const body = await readJsonBody(req);
            const mediaId = Number(body.mediaId);
            const subUrl = String(body.url || '');
            const lang = String(body.lang || 'eng');
            const label = String(body.label || 'Downloaded Subtitle');
            const subsDir = path.join(options?.userDataDir || process.cwd(), 'subtitles');
            fs.mkdirSync(subsDir, { recursive: true });
            const r = await fetch(subUrl);
            if (!r.ok) return sendJson(res, 502, { error: 'Failed to download subtitle' });
            const text = await r.text();
            const filePath = path.join(subsDir, `media_${mediaId}_${Date.now()}.srt`);
            fs.writeFileSync(filePath, text, 'utf-8');
            const tracks = addSubtitleToMedia(mediaId, {
              id: `dl-${Date.now()}`,
              label,
              language: lang,
              source: 'external',
              filePath,
              codec: 'srt',
            });
            return sendJson(res, 200, tracks);
          }

          return sendJson(res, 404, { error: 'Not found' });
        }

        // 1. Serve thumbnails: /thumb?path=...
        if (pathname === '/thumb') {
          const thumbPath = urlObj.searchParams.get('path');
          if (!thumbPath || !fs.existsSync(thumbPath)) {
            res.writeHead(404);
            res.end('Not found');
            return;
          }
          const ext = path.extname(thumbPath).toLowerCase();
          res.writeHead(200, {
            'Content-Type': MIME_TYPES[ext] || 'image/jpeg',
            'Cache-Control': 'public, max-age=86400',
          });
          fs.createReadStream(thumbPath).pipe(res);
          return;
        }

        // 2. Serve subtitles converted to WebVTT: /subtitle/:mediaId/:subId
        const subMatch = pathname.match(/^\/subtitle\/(\d+)\/([^/]+)$/);
        if (subMatch) {
          const mediaId = parseInt(subMatch[1], 10);
          const subId = decodeURIComponent(subMatch[2]);
          const media = getMediaById(mediaId);
          if (!media) {
            res.writeHead(404);
            res.end('Media not found');
            return;
          }

          let tracks: SubtitleTrack[] = [];
          try {
            tracks = JSON.parse(media.subtitles_json);
          } catch {
            tracks = [];
          }

          const track = tracks.find((t) => t.id === subId);
          if (!track) {
            res.writeHead(404);
            res.end('Subtitle not found');
            return;
          }

          const cacheKey = `${mediaId}:${subId}`;
          let vttContent = vttCache.get(cacheKey) || '';
          if (!vttContent) {
            if (track.source === 'external' && track.filePath && fs.existsSync(track.filePath)) {
              if (path.extname(track.filePath).toLowerCase() === '.vtt') {
                vttContent = fs.readFileSync(track.filePath, 'utf-8');
              } else {
                const { stdout } = await execFileAsync(
                  getFfmpegPath(),
                  ['-i', track.filePath, '-f', 'webvtt', 'pipe:1'],
                  { maxBuffer: 1024 * 1024 * 10, timeout: 15000 }
                );
                vttContent = stdout;
              }
            } else if (track.source === 'embedded' && track.streamIndex !== undefined) {
              const { stdout } = await execFileAsync(
                getFfmpegPath(),
                ['-i', media.file_path, '-map', `0:${track.streamIndex}`, '-f', 'webvtt', 'pipe:1'],
                { maxBuffer: 1024 * 1024 * 10, timeout: 25000 }
              );
              vttContent = stdout;
            }
            if (vttContent) {
              vttCache.set(cacheKey, vttContent);
            }
          }

          res.writeHead(200, {
            'Content-Type': 'text/vtt; charset=utf-8',
            'Cache-Control': 'public, max-age=3600',
          });
          res.end(vttContent);
          return;
        }

        // 3. Stream video: /stream/:mediaId?start=0&transcode=auto
        const streamMatch = pathname.match(/^\/stream\/(\d+)$/);
        if (streamMatch) {
          const mediaId = parseInt(streamMatch[1], 10);
          const media = getMediaById(mediaId);
          if (!media || !fs.existsSync(media.file_path)) {
            res.writeHead(404);
            res.end('Media file not found');
            return;
          }

          const forceTranscode = urlObj.searchParams.get('transcode') === '1';
          const burnSubParam = urlObj.searchParams.get('burnSub');
          const burnSubIndex = burnSubParam !== null ? parseInt(burnSubParam, 10) : null;
          const audioParam = urlObj.searchParams.get('audio');
          const audioStreamIndex = audioParam !== null ? parseInt(audioParam, 10) : null;
          const qualityParam = urlObj.searchParams.get('quality') || 'original';
          const targetHeight = qualityParam === '720' ? 720 : qualityParam === '480' ? 480 : null;
          const startSec = parseFloat(urlObj.searchParams.get('start') || '0') || 0;
          const shouldTranscode =
            forceTranscode ||
            burnSubIndex !== null ||
            audioStreamIndex !== null ||
            targetHeight !== null ||
            needsTranscoding(media.video_codec, media.audio_codec, media.file_path);

          if (!shouldTranscode && startSec === 0) {
            // Direct HTTP Range streaming (instant seeking!)
            const stat = fs.statSync(media.file_path);
            const fileSize = stat.size;
            const ext = path.extname(media.file_path).toLowerCase();
            const contentType = MIME_TYPES[ext] || 'video/mp4';
            const range = req.headers.range;

            if (range) {
              const parts = range.replace(/bytes=/, '').split('-');
              const start = parseInt(parts[0], 10);
              const end = parts[1] ? parseInt(parts[1], 10) : fileSize - 1;
              const chunkSize = end - start + 1;

              res.writeHead(206, {
                'Content-Range': `bytes ${start}-${end}/${fileSize}`,
                'Accept-Ranges': 'bytes',
                'Content-Length': chunkSize,
                'Content-Type': contentType,
              });
              fs.createReadStream(media.file_path, {
                start,
                end,
                highWaterMark: 1024 * 1024,
              }).pipe(res);
            } else {
              res.writeHead(200, {
                'Content-Length': fileSize,
                'Content-Type': contentType,
                'Accept-Ranges': 'bytes',
              });
              fs.createReadStream(media.file_path, { highWaterMark: 1024 * 1024 }).pipe(res);
            }
            return;
          }

          // FFmpeg live transmux/transcode to fragmented MP4 (low-latency tuned)
          const vCodec = (media.video_codec || '').toLowerCase();
          const aCodec = (media.audio_codec || '').toLowerCase();
          const canCopyVideo =
            burnSubIndex === null && targetHeight === null && BROWSER_NATIVE_VIDEO_CODECS.has(vCodec);
          const canCopyAudio = BROWSER_NATIVE_AUDIO_CODECS.has(aCodec);

          const ffmpegArgs = [
            '-fflags',
            '+genpts+discardcorrupt',
            '-analyzeduration',
            '2000000',
            '-probesize',
            '5000000',
            ...(startSec > 0 ? ['-ss', String(startSec)] : []),
            '-i',
            media.file_path,
            ...(burnSubIndex !== null && !Number.isNaN(burnSubIndex)
              ? [
                  '-filter_complex',
                  targetHeight
                    ? `[0:v][0:${burnSubIndex}]overlay,scale=-2:${targetHeight}[v]`
                    : `[0:v][0:${burnSubIndex}]overlay[v]`,
                  '-map',
                  '[v]',
                  '-map',
                  audioStreamIndex !== null && !Number.isNaN(audioStreamIndex)
                    ? `0:${audioStreamIndex}`
                    : '0:a:0?',
                ]
              : audioStreamIndex !== null && !Number.isNaN(audioStreamIndex)
              ? [
                  '-map',
                  '0:v:0',
                  '-map',
                  `0:${audioStreamIndex}`,
                  ...(targetHeight ? ['-vf', `scale=-2:${targetHeight}`] : []),
                ]
              : targetHeight
              ? ['-vf', `scale=-2:${targetHeight}`]
              : []),
            '-c:v',
            canCopyVideo ? 'copy' : 'libx264',
            ...(canCopyVideo
              ? []
              : ['-preset', 'ultrafast', '-tune', 'zerolatency', '-crf', targetHeight ? '24' : '23', '-pix_fmt', 'yuv420p', '-threads', '0']),
            '-c:a',
            canCopyAudio ? 'copy' : 'aac',
            ...(canCopyAudio ? [] : ['-ac', '2', '-b:a', '192k']),
            '-movflags',
            'frag_keyframe+empty_moov+default_base_moof',
            '-f',
            'mp4',
            'pipe:1',
          ];

          res.writeHead(200, {
            'Content-Type': 'video/mp4',
            'Cache-Control': 'no-cache',
          });

          const ff = spawn(getFfmpegPath(), ffmpegArgs, { stdio: ['ignore', 'pipe', 'ignore'] });
          ff.stdout.pipe(res);

          req.on('close', () => {
            ff.kill('SIGKILL');
          });
          return;
        }

        // 3.4. Stream TeraBox share file with Range + Redirect + M3U8 rewrite + Cookie/Referer headers
        if (pathname === '/terabox-stream' || pathname === '/terabox-proxy') {
          const tbUri = urlObj.searchParams.get('uri') || '';
          const resolved = await resolveTeraBoxStream(tbUri);
          if (!resolved) {
            res.writeHead(404);
            res.end('TeraBox stream not found or expired');
            return;
          }

          let targetUrl =
            pathname === '/terabox-proxy'
              ? urlObj.searchParams.get('url') || resolved.dlink
              : resolved.dlink;
          let upstream: Response | null = null;
          for (let hop = 0; hop < 6; hop += 1) {
            const headers: Record<string, string> = {
              'User-Agent': resolved.userAgent,
              Referer: resolved.referer,
            };
            if (resolved.cookieHeader && hop === 0) headers.Cookie = resolved.cookieHeader;
            if (req.headers.range && pathname === '/terabox-stream' && !resolved.isHls) {
              headers.Range = String(req.headers.range);
            }

            const r = await fetch(targetUrl, { headers, redirect: 'manual' });
            if (r.status >= 300 && r.status < 400) {
              const loc = r.headers.get('location');
              if (!loc) break;
              targetUrl = new URL(loc, targetUrl).toString();
              continue;
            }
            upstream = r;
            break;
          }

          if (!upstream || !upstream.ok || !upstream.body) {
            res.writeHead(upstream?.status || 502);
            res.end('Failed to fetch TeraBox upstream');
            return;
          }

          const cType = (upstream.headers.get('content-type') || '').toLowerCase();
          const looksLikeM3u8 =
            cType.includes('mpegurl') ||
            targetUrl.includes('.m3u8') ||
            (pathname === '/terabox-stream' && resolved.isHls);

          if (looksLikeM3u8) {
            const playlistText = await upstream.text();
            if (playlistText.trimStart().startsWith('#EXTM3U')) {
              const addr = server.address();
              const selfPort = addr && typeof addr === 'object' ? addr.port : 48921;
              const baseProxy = `http://127.0.0.1:${selfPort}/terabox-proxy?uri=${encodeURIComponent(tbUri)}&url=`;
              const rewritten = playlistText
                .split('\n')
                .map((line) => {
                  const trimmed = line.trim();
                  if (!trimmed) return line;
                  if (trimmed.startsWith('#')) {
                    return line.replace(/URI="([^"]+)"/g, (_m, u) => {
                      const abs = new URL(u, targetUrl).toString();
                      return `URI="${baseProxy}${encodeURIComponent(abs)}"`;
                    });
                  }
                  const abs = new URL(trimmed, targetUrl).toString();
                  return `${baseProxy}${encodeURIComponent(abs)}`;
                })
                .join('\n');
              res.writeHead(200, {
                'Content-Type': 'application/vnd.apple.mpegurl',
                'Cache-Control': 'no-cache',
              });
              res.end(rewritten);
              return;
            }
            // If upstream returned JSON error instead of M3U8, fail cleanly
            res.writeHead(502);
            res.end(playlistText.slice(0, 500));
            return;
          }

          const outHeaders: Record<string, string> = {
            'Content-Type': upstream.headers.get('content-type') || 'video/mp4',
            'Accept-Ranges': 'bytes',
          };
          const contentLen = upstream.headers.get('content-length');
          if (contentLen) outHeaders['Content-Length'] = contentLen;
          const contentRange = upstream.headers.get('content-range');
          if (contentRange) outHeaders['Content-Range'] = contentRange;
          res.writeHead(upstream.status, outHeaders);

          const reader = upstream.body.getReader();
          req.on('close', () => {
            reader.cancel().catch(() => {});
          });
          try {
            while (true) {
              const { done, value } = await reader.read();
              if (done) break;
              if (value && !res.destroyed) {
                res.write(Buffer.from(value));
              }
            }
          } finally {
            if (!res.destroyed) res.end();
          }
          return;
        }

        // 3.5. Stream Telegram MTProto file with HTTP 206 Range Requests: /tg-stream/:channel/:msgId
        const tgMatch = pathname.match(/^\/tg-stream\/([^/]+)\/(\d+)$/);
        if (tgMatch) {
          const channel = decodeURIComponent(tgMatch[1]);
          const msgId = parseInt(tgMatch[2], 10);
          const qualityParam = urlObj.searchParams.get('quality') || 'original';
          const targetHeight = qualityParam === '720' ? 720 : qualityParam === '480' ? 480 : null;
          const vcodecParam = (urlObj.searchParams.get('vcodec') || '').toLowerCase();
          const forceVideo = urlObj.searchParams.get('forceVideo') === '1';
          const canCopyVideo =
            !targetHeight &&
            !forceVideo &&
            (!vcodecParam || vcodecParam === 'h264' || vcodecParam === 'avc1');
          const startSec = parseFloat(urlObj.searchParams.get('start') || '0') || 0;
          const isTranscode = urlObj.searchParams.get('transcode') === '1' || targetHeight !== null || startSec > 0;

          if (isTranscode && urlObj.searchParams.get('raw') !== '1') {
            const addr = server.address();
            const selfPort = addr && typeof addr === 'object' ? addr.port : 48921;
            const rawUrl = `http://127.0.0.1:${selfPort}/tg-stream/${encodeURIComponent(channel)}/${msgId}?raw=1`;
            const ffmpegArgs = [
              '-fflags',
              '+genpts+discardcorrupt',
              '-analyzeduration',
              '2000000',
              '-probesize',
              '5000000',
              ...(startSec > 0 ? ['-ss', String(startSec)] : []),
              '-i',
              rawUrl,
              ...(targetHeight ? ['-vf', `scale=-2:${targetHeight}`] : []),
              '-c:v',
              canCopyVideo ? 'copy' : 'libx264',
              ...(!canCopyVideo
                ? ['-preset', 'ultrafast', '-tune', 'zerolatency', '-crf', targetHeight ? '24' : '23', '-pix_fmt', 'yuv420p', '-threads', '0']
                : []),
              '-c:a',
              'aac',
              '-ac',
              '2',
              '-b:a',
              '192k',
              '-movflags',
              'frag_keyframe+empty_moov+default_base_moof',
              '-f',
              'mp4',
              'pipe:1',
            ];
            res.writeHead(200, { 'Content-Type': 'video/mp4', 'Cache-Control': 'no-cache' });
            const ff = spawn(getFfmpegPath(), ffmpegArgs, { stdio: ['ignore', 'pipe', 'ignore'] });
            ff.stdout.pipe(res);
            req.on('close', () => ff.kill('SIGKILL'));
            return;
          }

          const desc = await getTelegramMediaDescriptor(channel, msgId);
          if (!desc) {
            res.writeHead(404);
            res.end('Telegram media not found');
            return;
          }

          const totalSize = desc.totalSize;
          const ext = path.extname(desc.fileName).toLowerCase();
          const contentType = MIME_TYPES[ext] || desc.mimeType || 'video/mp4';
          const range = req.headers.range;

          let start = 0;
          let end = totalSize - 1;
          let statusCode = 200;

          if (range) {
            const parts = range.replace(/bytes=/, '').split('-');
            start = parseInt(parts[0], 10) || 0;
            end = parts[1] ? Math.min(parseInt(parts[1], 10), totalSize - 1) : totalSize - 1;
            statusCode = 206;
          }

          const headers: Record<string, string | number> = {
            'Content-Type': contentType,
            'Accept-Ranges': 'bytes',
            'Content-Length': end - start + 1,
          };
          if (statusCode === 206) {
            headers['Content-Range'] = `bytes ${start}-${end}/${totalSize}`;
          }
          res.writeHead(statusCode, headers);

          let closed = false;
          req.on('close', () => {
            closed = true;
          });

          for await (const chunk of iterTelegramBytes(desc, start, end)) {
            if (closed || res.destroyed) break;
            if (!res.write(chunk)) {
              await new Promise<void>((r) => res.once('drain', r));
            }
          }
          if (!res.destroyed) res.end();
          return;
        }

        // 4. Proxy remote/Google Drive URLs: /proxy?url=...&start=0&vcodec=...&acodec=...
        if (pathname === '/proxy') {
          const rawUrl = urlObj.searchParams.get('url');
          if (!rawUrl) {
            res.writeHead(400);
            res.end('Missing url');
            return;
          }
          const targetUrl = resolveStreamUrl(rawUrl);
          const startSec = parseFloat(urlObj.searchParams.get('start') || '0') || 0;
          const vCodec = (urlObj.searchParams.get('vcodec') || '').toLowerCase();
          const aCodec = (urlObj.searchParams.get('acodec') || '').toLowerCase();
          const qualityParam = urlObj.searchParams.get('quality') || 'original';
          const targetHeight = qualityParam === '720' ? 720 : qualityParam === '480' ? 480 : null;

          // Quick probe headers to detect filename extension (e.g., .mkv on Google Drive)
          const headRes = await fetch(targetUrl, {
            headers: { Range: 'bytes=0-1' },
            redirect: 'follow',
          });
          const disp = headRes.headers.get('content-disposition') || '';
          const upstreamType = headRes.headers.get('content-type') || '';
          headRes.body?.cancel().catch(() => {});

          const isMkvOrLegacy =
            /\.mkv|\.avi|\.wmv|\.flv|\.ts/i.test(disp) ||
            /\.mkv|\.avi|\.wmv|\.flv|\.ts/i.test(targetUrl) ||
            upstreamType.includes('matroska');

          if (isMkvOrLegacy || startSec > 0 || targetHeight !== null) {
            const canCopyVideo =
              targetHeight === null && (!vCodec || BROWSER_NATIVE_VIDEO_CODECS.has(vCodec));
            const canCopyAudio = aCodec === 'aac' || aCodec === 'mp3';

            const ffmpegArgs = [
              '-fflags',
              '+genpts+discardcorrupt',
              '-analyzeduration',
              '2000000',
              '-probesize',
              '5000000',
              ...(startSec > 0 ? ['-ss', String(startSec)] : []),
              '-i',
              targetUrl,
              ...(targetHeight ? ['-vf', `scale=-2:${targetHeight}`] : []),
              '-c:v',
              canCopyVideo ? 'copy' : 'libx264',
              ...(canCopyVideo
                ? []
                : ['-preset', 'ultrafast', '-tune', 'zerolatency', '-crf', targetHeight ? '24' : '23', '-pix_fmt', 'yuv420p', '-threads', '0']),
              '-c:a',
              canCopyAudio ? 'copy' : 'aac',
              ...(canCopyAudio ? [] : ['-ac', '2', '-b:a', '192k']),
              '-movflags',
              'frag_keyframe+empty_moov+default_base_moof',
              '-f',
              'mp4',
              'pipe:1',
            ];

            res.writeHead(200, {
              'Content-Type': 'video/mp4',
              'Cache-Control': 'no-cache',
            });

            const ff = spawn(getFfmpegPath(), ffmpegArgs, { stdio: ['ignore', 'pipe', 'ignore'] });
            ff.stdout.pipe(res);

            req.on('close', () => {
              ff.kill('SIGKILL');
            });
            return;
          }

          // Direct HTTP Range proxy for MP4/WebM remote streams
          const headers: Record<string, string> = {};
          if (req.headers.range) {
            headers.Range = req.headers.range;
          }
          const upstream = await fetch(targetUrl, { headers, redirect: 'follow' });
          const contentType =
            upstream.headers.get('content-type') &&
            upstream.headers.get('content-type') !== 'application/octet-stream'
              ? upstream.headers.get('content-type')!
              : 'video/mp4';

          const outHeaders: Record<string, string> = {
            'Content-Type': contentType,
            'Accept-Ranges': 'bytes',
          };
          const contentLength = upstream.headers.get('content-length');
          if (contentLength) outHeaders['Content-Length'] = contentLength;
          const contentRange = upstream.headers.get('content-range');
          if (contentRange) outHeaders['Content-Range'] = contentRange;

          res.writeHead(upstream.status, outHeaders);
          if (upstream.body) {
            Readable.fromWeb(upstream.body as Parameters<typeof Readable.fromWeb>[0]).pipe(res);
          } else {
            res.end();
          }
          return;
        }

        // 5. Serve built React UI static files for LAN Web / TV / Phone browsers
        if (options?.distDir && fs.existsSync(options.distDir)) {
          const safeRel = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
          const candidate = path.join(options.distDir, safeRel);
          if (
            candidate.startsWith(path.resolve(options.distDir)) &&
            fs.existsSync(candidate) &&
            fs.statSync(candidate).isFile()
          ) {
            const ext = path.extname(candidate).toLowerCase();
            res.writeHead(200, { 'Content-Type': MIME_TYPES[ext] || 'application/octet-stream' });
            fs.createReadStream(candidate).pipe(res);
            return;
          }
          const indexHtml = path.join(options.distDir, 'index.html');
          if (fs.existsSync(indexHtml)) {
            res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
            fs.createReadStream(indexHtml).pipe(res);
            return;
          }
        }

        res.writeHead(404);
        res.end('Not found');
      } catch (err) {
        console.error('Media server error:', err);
        if (!res.headersSent) {
          res.writeHead(500);
          res.end('Internal server error');
        }
      }
    });

    const onListening = () => {
      const addr = server.address();
      if (addr && typeof addr === 'object') {
        activeServerPort = addr.port;
        resolve({
          port: addr.port,
          close: () => server.close(),
        });
      } else {
        reject(new Error('Failed to bind media server'));
      }
    };

    server.once('error', (err: NodeJS.ErrnoException) => {
      if (err.code === 'EADDRINUSE') {
        server.listen(0, '0.0.0.0', onListening);
      } else {
        reject(err);
      }
    });

    server.listen(48921, '0.0.0.0', onListening);
  });
}
