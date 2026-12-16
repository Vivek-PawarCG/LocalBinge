import { useEffect, useState } from 'react';
import * as FileSystem from 'expo-file-system/legacy';
import { MobileMediaItem } from './types';
import { saveMobileOfflineUri } from './storage';

export interface ActiveDownload {
  id: number;
  title: string;
  poster_url?: string | null;
  pct: number;
  downloadedBytes: number;
  totalBytes: number;
  status: 'downloading' | 'paused' | 'error';
  error?: string;
}

interface DownloadEntry {
  state: ActiveDownload;
  media: MobileMediaItem;
  resumable?: FileSystem.DownloadResumable;
  abortController?: AbortController;
  onComplete?: (id: number, localUri: string) => void;
}

const entries = new Map<number, DownloadEntry>();
const listeners = new Set<() => void>();

function notify() {
  for (const fn of listeners) fn();
}

export function getActiveDownloadsSnapshot(): ActiveDownload[] {
  return Array.from(entries.values()).map((e) => ({ ...e.state }));
}

export function useActiveDownloads(): ActiveDownload[] {
  const [list, setList] = useState<ActiveDownload[]>(() => getActiveDownloadsSnapshot());
  useEffect(() => {
    const update = () => setList(getActiveDownloadsSnapshot());
    listeners.add(update);
    update();
    return () => {
      listeners.delete(update);
    };
  }, []);
  return list;
}

export function startMobileDownload(
  media: MobileMediaItem,
  onComplete?: (id: number, localUri: string) => void
): void {
  if (entries.has(media.id)) return;
  const isTg = media.stream_url?.startsWith('tg://');
  if (!media.stream_url || (!isTg && !/^https?:\/\//i.test(media.stream_url))) {
    entries.set(media.id, {
      media,
      state: {
        id: media.id,
        title: media.title,
        poster_url: media.poster_url,
        pct: 0,
        downloadedBytes: 0,
        totalBytes: 0,
        status: 'error',
        error: 'Only Telegram, HTTP/LAN, TeraBox, or Drive links can be downloaded.',
      },
    });
    notify();
    return;
  }

  const safeName = media.title.replace(/[^a-z0-9._-]+/gi, '_');
  const dest = `${FileSystem.documentDirectory}${safeName}_${media.id}.mp4`;

  const entry: DownloadEntry = {
    media,
    onComplete,
    state: {
      id: media.id,
      title: media.title,
      poster_url: media.poster_url,
      pct: 0,
      downloadedBytes: 0,
      totalBytes: 0,
      status: 'downloading',
    },
  };
  entries.set(media.id, entry);
  notify();

  if (isTg) {
    const controller = new AbortController();
    entry.abortController = controller;
    (async () => {
      try {
        const { downloadMobileTelegramVideo } = await import('./telegram');
        const localUri = await downloadMobileTelegramVideo(
          media.stream_url,
          dest,
          (pct, done, total) => {
            const cur = entries.get(media.id);
            if (!cur) return;
            cur.state = {
              ...cur.state,
              pct,
              downloadedBytes: done,
              totalBytes: total,
              status: 'downloading',
            };
            notify();
          },
          controller.signal
        );
        await saveMobileOfflineUri(media.id, localUri);
        entries.delete(media.id);
        notify();
        onComplete?.(media.id, localUri);
      } catch (err) {
        const cur = entries.get(media.id);
        if (!cur) return;
        const msg = err instanceof Error ? err.message : 'Download failed';
        if (msg === 'CANCELLED') {
          entries.delete(media.id);
        } else {
          cur.state = { ...cur.state, status: 'error', error: msg };
        }
        notify();
      }
    })();
    return;
  }

  const resumable = FileSystem.createDownloadResumable(
    media.stream_url,
    dest,
    {},
    (prog) => {
      const cur = entries.get(media.id);
      if (!cur) return;
      const pct =
        prog.totalBytesExpectedToWrite > 0
          ? Math.round((prog.totalBytesWritten / prog.totalBytesExpectedToWrite) * 100)
          : cur.state.pct;
      cur.state = {
        ...cur.state,
        pct,
        downloadedBytes: prog.totalBytesWritten,
        totalBytes: prog.totalBytesExpectedToWrite,
        status: 'downloading',
      };
      notify();
    }
  );
  entry.resumable = resumable;

  (async () => {
    try {
      const res = await resumable.downloadAsync();
      if (res?.uri) {
        await saveMobileOfflineUri(media.id, res.uri);
        entries.delete(media.id);
        notify();
        onComplete?.(media.id, res.uri);
      }
    } catch (err) {
      const cur = entries.get(media.id);
      if (!cur || cur.state.status === 'paused') return;
      cur.state = {
        ...cur.state,
        status: 'error',
        error: err instanceof Error ? err.message : 'Download failed',
      };
      notify();
    }
  })();
}

export async function pauseMobileDownload(id: number): Promise<void> {
  const entry = entries.get(id);
  if (!entry) return;
  if (entry.resumable) {
    entry.state = { ...entry.state, status: 'paused' };
    notify();
    try {
      await entry.resumable.pauseAsync();
    } catch {
      // ignore
    }
  } else if (entry.abortController) {
    // Telegram downloads cannot mid-stream pause via DownloadResumable; cancel cleanly
    await cancelMobileDownload(id);
  }
}

export async function resumeMobileDownload(id: number): Promise<void> {
  const entry = entries.get(id);
  if (!entry || !entry.resumable) return;
  entry.state = { ...entry.state, status: 'downloading', error: undefined };
  notify();
  try {
    const res = await entry.resumable.resumeAsync();
    if (res?.uri) {
      await saveMobileOfflineUri(id, res.uri);
      entries.delete(id);
      notify();
      entry.onComplete?.(id, res.uri);
    }
  } catch (err) {
    const cur = entries.get(id);
    if (!cur || cur.state.status === 'paused') return;
    cur.state = {
      ...cur.state,
      status: 'error',
      error: err instanceof Error ? err.message : 'Resume failed',
    };
    notify();
  }
}

export async function cancelMobileDownload(id: number): Promise<void> {
  const entry = entries.get(id);
  if (!entry) return;
  entries.delete(id);
  notify();
  if (entry.abortController) {
    entry.abortController.abort();
  }
  if (entry.resumable) {
    try {
      await entry.resumable.cancelAsync();
    } catch {
      // ignore
    }
  }
}
