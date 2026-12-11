import fs from 'node:fs';
import path from 'node:path';
import { getMediaById, getSettings, markMediaDownloaded } from './db';
import { getTelegramMediaDescriptor, iterTelegramBytes } from './telegram';

export interface DownloadProgress {
  mediaId: number;
  status: 'downloading' | 'done' | 'error';
  percent: number;
  message?: string;
  localPath?: string;
}

const activeDownloads = new Set<number>();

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
  if (activeDownloads.has(mediaId)) {
    throw new Error('Download already in progress');
  }
  const media = getMediaById(mediaId);
  if (!media) throw new Error('Media item not found');

  const downloadsDir = getEffectiveDownloadDir(userDataDir, customDir);
  fs.mkdirSync(downloadsDir, { recursive: true });

  const tgSrc = media.stream_url || media.file_path;
  const tgMatch = tgSrc.match(/^tg:\/\/([^/]+)\/(\d+)$/);

  activeDownloads.add(mediaId);
  try {
    if (tgMatch) {
      const channel = decodeURIComponent(tgMatch[1]);
      const msgId = parseInt(tgMatch[2], 10);
      const desc = await getTelegramMediaDescriptor(channel, msgId);
      if (!desc) throw new Error('Could not locate Telegram file');

      const ext = path.extname(desc.fileName) || '.mp4';
      const safeBase = sanitizeFileName(media.title);
      const destPath = path.join(downloadsDir, `${safeBase}_${media.id}${ext}`);
      const out = fs.createWriteStream(destPath);

      let written = 0;
      let lastPct = -1;
      try {
        for await (const chunk of iterTelegramBytes(desc, 0, Math.max(0, desc.totalSize - 1))) {
          if (!out.write(chunk)) {
            await new Promise<void>((resolve) => out.once('drain', resolve));
          }
          written += chunk.length;
          const pct = desc.totalSize > 0 ? Math.min(99, Math.round((written / desc.totalSize) * 100)) : 0;
          if (pct !== lastPct) {
            lastPct = pct;
            onProgress?.({ mediaId, status: 'downloading', percent: pct });
          }
        }
      } finally {
        await new Promise<void>((resolve) => out.end(resolve));
      }

      markMediaDownloaded(media.id, destPath);
      onProgress?.({ mediaId, status: 'done', percent: 100, localPath: destPath });
      return { localPath: destPath };
    }

    const remoteUrl = media.stream_url;
    if (!remoteUrl || !/^https?:\/\//i.test(remoteUrl)) {
      throw new Error('Media is already local or has no downloadable URL');
    }

    const res = await fetch(remoteUrl);
    if (!res.ok || !res.body) {
      throw new Error(`HTTP ${res.status} downloading stream`);
    }

    const totalSize = Number(res.headers.get('content-length') || '0') || 0;
    const safeBase = sanitizeFileName(media.title);
    const urlExt = path.extname(new URL(remoteUrl).pathname) || '.mp4';
    const destPath = path.join(downloadsDir, `${safeBase}_${media.id}${urlExt}`);
    const out = fs.createWriteStream(destPath);
    const reader = res.body.getReader();

    let written = 0;
    let lastPct = -1;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value) {
          const buf = Buffer.from(value);
          if (!out.write(buf)) {
            await new Promise<void>((resolve) => out.once('drain', resolve));
          }
          written += buf.length;
          const pct = totalSize > 0 ? Math.min(99, Math.round((written / totalSize) * 100)) : 0;
          if (pct !== lastPct) {
            lastPct = pct;
            onProgress?.({ mediaId, status: 'downloading', percent: pct });
          }
        }
      }
    } finally {
      await new Promise<void>((resolve) => out.end(resolve));
    }

    markMediaDownloaded(media.id, destPath);
    onProgress?.({ mediaId, status: 'done', percent: 100, localPath: destPath });
    return { localPath: destPath };
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Download failed';
    onProgress?.({ mediaId, status: 'error', percent: 0, message });
    throw err;
  } finally {
    activeDownloads.delete(mediaId);
  }
}
