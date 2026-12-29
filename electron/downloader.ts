import fs from 'node:fs';
import path from 'node:path';
import { getMediaById, getMovies, getSettings, markMediaDownloaded } from './db';
import { getTelegramMediaDescriptor, iterTelegramBytes } from './telegram';
import { resolveTeraBoxStream } from './terabox';

export interface DownloadProgress {
  mediaId: number;
  title?: string;
  status: 'downloading' | 'paused' | 'done' | 'error' | 'stopped';
  percent: number;
  message?: string;
  localPath?: string;
}

interface DownloadTaskState {
  mediaId: number;
  title: string;
  status: 'downloading' | 'paused' | 'done' | 'error' | 'stopped';
  percent: number;
  message?: string;
  localPath?: string;
  paused: boolean;
  stopped: boolean;
  abortController: AbortController;
  resumeWaiters: Array<() => void>;
}

const downloadTasks = new Map<number, DownloadTaskState>();

async function waitIfDownloadPaused(task: DownloadTaskState): Promise<boolean> {
  while (task.paused && !task.stopped) {
    await new Promise<void>((resolve) => {
      task.resumeWaiters.push(resolve);
    });
  }
  return !task.stopped;
}

export function pauseDownload(mediaId: number): boolean {
  const task = downloadTasks.get(mediaId);
  if (!task || task.status !== 'downloading') return false;
  task.paused = true;
  task.status = 'paused';
  return true;
}

export function resumeDownload(mediaId: number): boolean {
  const task = downloadTasks.get(mediaId);
  if (!task || !task.paused) return false;
  task.paused = false;
  task.status = 'downloading';
  const waiters = task.resumeWaiters.splice(0);
  for (const w of waiters) w();
  return true;
}

export function stopDownload(mediaId: number): boolean {
  const task = downloadTasks.get(mediaId);
  if (!task) return false;
  task.stopped = true;
  task.paused = false;
  task.status = 'stopped';
  task.abortController.abort();
  const waiters = task.resumeWaiters.splice(0);
  for (const w of waiters) w();
  return true;
}

export function getDownloadsList(profileId = 1, userDataDir?: string): DownloadProgress[] {
  const list: DownloadProgress[] = [];
  const seenIds = new Set<number>();

  for (const t of downloadTasks.values()) {
    if (t.status === 'stopped') continue;
    seenIds.add(t.mediaId);
    list.push({
      mediaId: t.mediaId,
      title: t.title,
      status: t.status,
      percent: t.percent,
      message: t.message,
      localPath: t.localPath,
    });
  }

  const dlDir = userDataDir ? path.resolve(getEffectiveDownloadDir(userDataDir)).toLowerCase() : '';
  for (const m of getMovies(profileId)) {
    if (seenIds.has(m.id)) continue;
    const fp = (m.file_path || '').trim();
    const isUri = /^(tg|terabox|terabox-own|https?):\/\//i.test(fp);
    const isRealLocalDownload =
      Boolean(m.stream_url) &&
      Boolean(fp) &&
      !isUri &&
      path.isAbsolute(fp) &&
      (!dlDir || path.resolve(fp).toLowerCase().startsWith(dlDir)) &&
      fs.existsSync(fp);
    if (isRealLocalDownload) {
      list.push({
        mediaId: m.id,
        title: m.title,
        status: 'done',
        percent: 100,
        localPath: fp,
      });
    }
  }

  return list;
}

export function clearDownloads(userDataDir: string, profileId = 1): { cleared: number } {
  let cleared = 0;
  for (const [id, task] of Array.from(downloadTasks.entries())) {
    if (task.status === 'downloading' || task.status === 'paused') {
      stopDownload(id);
    }
    downloadTasks.delete(id);
    cleared += 1;
  }

  const dlDir = getEffectiveDownloadDir(userDataDir);
  if (fs.existsSync(dlDir)) {
    for (const file of fs.readdirSync(dlDir)) {
      const full = path.join(dlDir, file);
      try {
        if (fs.statSync(full).isFile()) {
          fs.unlinkSync(full);
          cleared += 1;
        }
      } catch {
        // ignore locked files
      }
    }
  }

  for (const m of getMovies(profileId)) {
    if (m.stream_url && m.file_path && !/^(tg|terabox|terabox-own|https?):\/\//i.test(m.file_path)) {
      markMediaDownloaded(m.id, m.stream_url);
    }
  }
  return { cleared };
}

function sanitizeFileName(name: string): string {
  return name.replace(/[<>:"/\\|?*]+/g, '_').trim() || 'video.mp4';
}

export function getEffectiveDownloadDir(userDataDir: string, customDir?: string): string {
  const configured = (customDir || getSettings().downloadDir || '').trim();
  return configured || path.join(userDataDir, 'downloads');
}

export async function getDownloadInfo(
  mediaId: number,
  userDataDir: string
): Promise<{ fileName: string; sizeBytes: number; targetDir: string }> {
  const media = getMediaById(mediaId);
  if (!media) throw new Error('Media item not found');
  const targetDir = getEffectiveDownloadDir(userDataDir);
  const tgSrc = media.stream_url || media.file_path;
  const tgMatch = tgSrc.match(/^tg:\/\/([^/]+)\/(\d+)$/);

  if (tgMatch) {
    const channel = decodeURIComponent(tgMatch[1]);
    const msgId = parseInt(tgMatch[2], 10);
    const desc = await getTelegramMediaDescriptor(channel, msgId);
    return {
      fileName: desc?.fileName || `${sanitizeFileName(media.title)}.mp4`,
      sizeBytes: desc?.totalSize || 0,
      targetDir,
    };
  }

  const remoteUrl = media.stream_url;
  let sizeBytes = 0;
  let fileName = `${sanitizeFileName(media.title)}.mp4`;
  if (remoteUrl && /^https?:\/\//i.test(remoteUrl)) {
    try {
      const head = await fetch(remoteUrl, { method: 'HEAD' });
      sizeBytes = Number(head.headers.get('content-length') || '0') || 0;
      const ext = path.extname(new URL(remoteUrl).pathname);
      if (ext) fileName = `${sanitizeFileName(media.title)}${ext}`;
    } catch {
      // Ignore HEAD errors
    }
  }
  return { fileName, sizeBytes, targetDir };
}

export async function downloadMediaOffline(
  mediaId: number,
  userDataDir: string,
  onProgress?: (p: DownloadProgress) => void,
  customDir?: string
): Promise<{ localPath: string }> {
  const existing = downloadTasks.get(mediaId);
  if (existing && (existing.status === 'downloading' || existing.status === 'paused')) {
    throw new Error('Download already in progress');
  }
  const media = getMediaById(mediaId);
  if (!media) throw new Error('Media item not found');

  const downloadsDir = getEffectiveDownloadDir(userDataDir, customDir);
  fs.mkdirSync(downloadsDir, { recursive: true });

  const tgSrc = media.stream_url || media.file_path;
  const tgMatch = tgSrc.match(/^tg:\/\/([^/]+)\/(\d+)$/);

  const task: DownloadTaskState = {
    mediaId,
    title: media.title,
    status: 'downloading',
    percent: 0,
    paused: false,
    stopped: false,
    abortController: new AbortController(),
    resumeWaiters: [],
  };
  downloadTasks.set(mediaId, task);
  onProgress?.({ mediaId, title: media.title, status: 'downloading', percent: 0 });

  let destPathToClean: string | null = null;
  try {
    if (tgMatch) {
      const channel = decodeURIComponent(tgMatch[1]);
      const msgId = parseInt(tgMatch[2], 10);
      const desc = await getTelegramMediaDescriptor(channel, msgId);
      if (!desc) throw new Error('Could not locate Telegram file');

      const ext = path.extname(desc.fileName) || '.mp4';
      const safeBase = sanitizeFileName(media.title);
      const destPath = path.join(downloadsDir, `${safeBase}_${media.id}${ext}`);
      destPathToClean = destPath;
      const out = fs.createWriteStream(destPath);

      let written = 0;
      let lastPct = -1;
      try {
        for await (const chunk of iterTelegramBytes(desc, 0, Math.max(0, desc.totalSize - 1))) {
          if (!(await waitIfDownloadPaused(task))) {
            throw new Error('DOWNLOAD_STOPPED');
          }
          if (!out.write(chunk)) {
            await new Promise<void>((resolve) => out.once('drain', resolve));
          }
          written += chunk.length;
          const pct = desc.totalSize > 0 ? Math.min(99, Math.round((written / desc.totalSize) * 100)) : 0;
          task.percent = pct;
          if (pct !== lastPct) {
            lastPct = pct;
            onProgress?.({ mediaId, title: media.title, status: 'downloading', percent: pct });
          }
        }
      } finally {
        await new Promise<void>((resolve) => out.end(resolve));
      }

      task.status = 'done';
      task.percent = 100;
      task.localPath = destPath;
      markMediaDownloaded(media.id, destPath);
      onProgress?.({ mediaId, title: media.title, status: 'done', percent: 100, localPath: destPath });
      return { localPath: destPath };
    }

    let remoteUrl = media.stream_url;
    const fetchHeaders: Record<string, string> = {};
    if (remoteUrl && (remoteUrl.startsWith('terabox://') || remoteUrl.startsWith('terabox-own://'))) {
      const tb = await resolveTeraBoxStream(remoteUrl);
      if (!tb) throw new Error('Could not resolve TeraBox download URL');
      remoteUrl = tb.dlink;
      fetchHeaders['User-Agent'] = tb.userAgent;
      fetchHeaders.Referer = tb.referer;
      if (tb.cookieHeader) fetchHeaders.Cookie = tb.cookieHeader;
    }
    if (!remoteUrl || !/^https?:\/\//i.test(remoteUrl)) {
      throw new Error('Media is already local or has no downloadable URL');
    }

    const res = await fetch(remoteUrl, { headers: fetchHeaders, signal: task.abortController.signal });
    if (!res.ok || !res.body) {
      throw new Error(`HTTP ${res.status} downloading stream`);
    }

    const totalSize = Number(res.headers.get('content-length') || '0') || 0;
    const safeBase = sanitizeFileName(media.title);
    const urlExt = path.extname(new URL(remoteUrl).pathname) || '.mp4';
    const destPath = path.join(downloadsDir, `${safeBase}_${media.id}${urlExt}`);
    destPathToClean = destPath;
    const out = fs.createWriteStream(destPath);
    const reader = res.body.getReader();

    let written = 0;
    let lastPct = -1;
    try {
      while (true) {
        if (!(await waitIfDownloadPaused(task))) {
          throw new Error('DOWNLOAD_STOPPED');
        }
        const { done, value } = await reader.read();
        if (done) break;
        if (value) {
          const buf = Buffer.from(value);
          if (!out.write(buf)) {
            await new Promise<void>((resolve) => out.once('drain', resolve));
          }
          written += buf.length;
          const pct = totalSize > 0 ? Math.min(99, Math.round((written / totalSize) * 100)) : 0;
          task.percent = pct;
          if (pct !== lastPct) {
            lastPct = pct;
            onProgress?.({ mediaId, title: media.title, status: 'downloading', percent: pct });
          }
        }
      }
    } finally {
      await new Promise<void>((resolve) => out.end(resolve));
    }

    task.status = 'done';
    task.percent = 100;
    task.localPath = destPath;
    markMediaDownloaded(media.id, destPath);
    onProgress?.({ mediaId, title: media.title, status: 'done', percent: 100, localPath: destPath });
    return { localPath: destPath };
  } catch (err) {
    if (task.stopped || (err instanceof Error && err.message === 'DOWNLOAD_STOPPED')) {
      task.status = 'stopped';
      if (destPathToClean && fs.existsSync(destPathToClean)) {
        try {
          fs.unlinkSync(destPathToClean);
        } catch {
          // ignore cleanup error
        }
      }
      onProgress?.({ mediaId, title: media.title, status: 'stopped', percent: 0 });
      downloadTasks.delete(mediaId);
      throw new Error('Download stopped');
    }
    const message = err instanceof Error ? err.message : 'Download failed';
    task.status = 'error';
    task.message = message;
    onProgress?.({ mediaId, title: media.title, status: 'error', percent: task.percent, message });
    throw err;
  }
}
