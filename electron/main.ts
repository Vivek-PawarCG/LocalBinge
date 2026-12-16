import { app, BrowserWindow, dialog, ipcMain, Menu, nativeImage, Tray } from 'electron';
import { autoUpdater } from 'electron-updater';
import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import {
  addFolder,
  addSubtitleToMedia,
  clearLibraryMedia,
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
  getTelegramChannels,
  getWatchStats,
  initDatabase,
  removeFolder,
  removeTelegramChannel,
  removeWatchHistory,
  saveSettings,
  toggleMyList,
  updateMovieMetadata,
  updateSeriesMetadata,
  updateWatchProgress,
  upsertMediaItem,
} from './db';
import { downloadMediaOffline, DownloadProgress, getDownloadInfo } from './downloader';
import { getFfmpegPath, getFfprobePath } from './ffmpegPath';
import {
  enrichLibraryMetadata,
  fetchMovieMetadata,
  searchMetadataCandidates,
  searchOnlineSubtitles,
} from './metadata';
import { refreshFolderWatchers, scanAllFolders } from './scanner';
import { scrobbleIfCompleted } from './scrobble';
import {
  isScanPaused,
  isScanStopped,
  pauseScan,
  resetScanControl,
  resumeScan,
  stopScan,
} from './scanControl';
import { getLanIps, getMediaServerPort, resolveStreamUrl, startMediaServer } from './server';
import { isTeraBoxUrl, resolveTeraBoxShare } from './terabox';
import {
  commitEphemeralMedia,
  getTelegramStatus,
  listJoinedTelegramDialogs,
  logoutTelegram,
  scanAllTelegramChannels,
  scanTelegramChannel,
  searchAndFetchTelegramChannels,
  sendTelegramCode,
  signInTelegram,
} from './telegram';
import { AppSettings, FolderCategory, MediaCategory, ScanProgress, UpdateStatus } from './types';

import { pullDesktopFromSupabase, pushDesktopToSupabase } from './supabaseSync';

const execFileAsync = promisify(execFile);

let mainWindow: BrowserWindow | null = null;
let tray: Tray | null = null;
let isQuitting = false;
let mediaServerPort = 0;
let closeMediaServer: (() => void) | null = null;

const gotSingleInstanceLock = app.requestSingleInstanceLock();
if (!gotSingleInstanceLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.show();
      mainWindow.focus();
    } else if (app.isReady()) {
      createWindow();
    }
  });
}

let lastScanProgress: ScanProgress | null = null;

function sendScanProgress(progress: ScanProgress) {
  const enriched: ScanProgress = {
    ...progress,
    paused: progress.paused ?? isScanPaused(),
  };
  if (enriched.status === 'done') {
    lastScanProgress = null;
  } else {
    lastScanProgress = enriched;
  }
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('scan-progress', enriched);
  }
}

function sendUpdateStatus(status: UpdateStatus) {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('update-status', status);
  }
}

async function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1400,
    height: 900,
    minWidth: 1000,
    minHeight: 680,
    backgroundColor: '#141414',
    title: 'LocalBinge',
    icon: path.join(__dirname, '../assets/logo.png'),
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  const devUrl = process.env.VITE_DEV_SERVER_URL;
  if (devUrl) {
    await mainWindow.loadURL(devUrl);
  } else {
    await mainWindow.loadFile(path.join(__dirname, '../dist/index.html'));
  }

  mainWindow.on('close', (event) => {
    if (!isQuitting && getSettings().minimizeToTray && tray) {
      event.preventDefault();
      mainWindow?.hide();
    }
  });
}

function setupTray(onRescan: () => Promise<void>) {
  const iconPath = path.join(__dirname, '../assets/logo.png');
  const icon = fs.existsSync(iconPath)
    ? nativeImage.createFromPath(iconPath).resize({ width: 16, height: 16 })
    : nativeImage.createEmpty();
  tray = new Tray(icon);
  tray.setToolTip('LocalBinge — Local Media Server Running');
  const contextMenu = Menu.buildFromTemplate([
    {
      label: 'Open LocalBinge',
      click: () => {
        if (mainWindow) {
          mainWindow.show();
          mainWindow.focus();
        } else {
          createWindow();
        }
      },
    },
    {
      label: 'Rescan Library',
      click: () => {
        onRescan();
      },
    },
    { type: 'separator' },
    {
      label: 'Quit LocalBinge',
      click: () => {
        isQuitting = true;
        app.quit();
      },
    },
  ]);
  tray.setContextMenu(contextMenu);
  tray.on('double-click', () => {
    if (mainWindow) {
      mainWindow.show();
      mainWindow.focus();
    }
  });
}

app.whenReady().then(async () => {
  const userDataDir = app.getPath('userData');
  await initDatabase(userDataDir);

  let isScanning = false;
  const runMetadataEnrichmentInBackground = (doneMessage = 'Scan complete', forceAll = false) => {
    void enrichLibraryMetadata(sendScanProgress, forceAll)
      .catch(() => {})
      .finally(() => {
        sendScanProgress({ status: 'done', total: 1, processed: 1, message: doneMessage });
      });
  };

  let activeProfileId = 1;

  const runFullScan = async () => {
    if (isScanning) return;
    isScanning = true;
    resetScanControl();
    try {
      await scanAllFolders(userDataDir, sendScanProgress, activeProfileId);
      if (!isScanStopped()) {
        await scanAllTelegramChannels(sendScanProgress, activeProfileId);
      }
      if (isScanStopped()) {
        sendScanProgress({ status: 'done', total: 1, processed: 1, message: 'Scan stopped', paused: false });
        return;
      }
      // Notify UI that media items are ready immediately, then enrich posters in background
      sendScanProgress({ status: 'metadata', total: 1, processed: 0, message: 'Media ready — fetching posters...' });
      runMetadataEnrichmentInBackground('Scan complete');
    } finally {
      isScanning = false;
    }
  };

  const server = await startMediaServer({
    distDir: path.join(__dirname, '../dist'),
    userDataDir,
    onRescan: runFullScan,
  });
  mediaServerPort = server.port;
  closeMediaServer = server.close;

  setupTray(runFullScan);
  refreshFolderWatchers(() => {
    runFullScan();
  });

  ipcMain.handle('get-server-port', () => mediaServerPort);

  ipcMain.handle('get-lan-info', () => ({
    port: mediaServerPort,
    urls: getLanIps().map((ip) => `http://${ip}:${mediaServerPort}`),
  }));

  ipcMain.handle(
    'supabase-push',
    async (_event, url: string, anonKey: string, syncId: string, profileId = 1) =>
      pushDesktopToSupabase(url, anonKey, syncId, profileId)
  );
  ipcMain.handle(
    'supabase-pull',
    async (_event, url: string, anonKey: string, syncId: string) =>
      pullDesktopFromSupabase(url, anonKey, syncId)
  );

  ipcMain.handle('get-library', (_event, profileId = 1) => {
    activeProfileId = profileId;
    return {
      continueWatching: getContinueWatching(profileId, 20),
      series: getAllSeries(profileId),
      movies: getMovies(profileId),
      streams: getStreams(profileId),
      myList: getMyList(profileId),
      profiles: getProfiles(),
      folders: getFolders(profileId),
      settings: getSettings(),
    };
  });

  ipcMain.handle('get-profiles', () => getProfiles());
  ipcMain.handle(
    'create-profile',
    (_event, name: string, avatarColor: string, isKids: boolean, pin: string | null) =>
      createProfile(name, avatarColor, isKids, pin)
  );
  ipcMain.handle('delete-profile', (_event, profileId: number) => deleteProfile(profileId));

  ipcMain.handle(
    'toggle-my-list',
    (_event, profileId: number, itemType: 'media' | 'series', itemId: number) =>
      toggleMyList(profileId, itemType, itemId)
  );

  ipcMain.handle('pick-folder', async () => {
    if (!mainWindow) return null;
    const result = await dialog.showOpenDialog(mainWindow, {
      properties: ['openDirectory'],
      title: 'Select Media Folder',
    });
    if (result.canceled || result.filePaths.length === 0) return null;
    return result.filePaths[0];
  });

  ipcMain.handle('add-folder-and-scan', async (_event, folderPath: string, category: FolderCategory) => {
    addFolder(folderPath, category, activeProfileId);
    refreshFolderWatchers(() => runFullScan());
    await runFullScan();
    return true;
  });

  ipcMain.handle('remove-folder', (_event, folderId: number) => {
    removeFolder(folderId);
    refreshFolderWatchers(() => runFullScan());
    return true;
  });

  ipcMain.handle('rescan-library', async () => {
    await runFullScan();
    return true;
  });

  ipcMain.handle('clear-and-rescan', async () => {
    clearLibraryMedia(activeProfileId);
    await runFullScan();
    return true;
  });

  ipcMain.handle('get-series-details', (_event, seriesId: number, profileId = 1) => ({
    series: getSeriesById(seriesId),
    episodes: getSeriesEpisodes(seriesId, profileId),
  }));

  ipcMain.handle('get-media-by-id', (_event, mediaId: number, profileId = 1) =>
    getMediaById(mediaId, profileId)
  );

  ipcMain.handle(
    'update-progress',
    (_event, mediaId: number, position: number, duration: number, profileId = 1) => {
      updateWatchProgress(mediaId, position, duration, profileId);
      const completed = duration > 0 && position / duration >= 0.85;
      if (completed) {
        const item = getMediaById(mediaId, profileId);
        if (item) void scrobbleIfCompleted(item, true);
      }
      return true;
    }
  );

  ipcMain.handle(
    'capture-video-snapshot',
    async (_event, targetType: 'media' | 'series', targetId: number, seekSec = 50) => {
      const item =
        targetType === 'series'
          ? getSeriesEpisodes(targetId, activeProfileId)[0] || null
          : getMediaById(targetId, activeProfileId);
      if (!item) throw new Error('Media item not found.');

      const rawRef = item.stream_url || item.file_path;
      let sourceUrl = item.file_path;
      const tgMatch = rawRef.match(/^tg:\/\/([^/]+)\/(\d+)$/i);
      if (tgMatch) {
        sourceUrl = `http://127.0.0.1:${getMediaServerPort()}/tg-stream/${encodeURIComponent(tgMatch[1])}/${tgMatch[2]}?raw=1`;
      } else if (/^https?:\/\//i.test(rawRef)) {
        sourceUrl = resolveStreamUrl(rawRef);
      }

      const safeSeek = Math.max(1, Math.floor(Number(seekSec) || 50));
      const actualSeek =
        item.duration > 0 && item.duration <= safeSeek
          ? Math.max(2, Math.floor(item.duration * 0.25))
          : safeSeek;

      const thumbsDir = path.join(app.getPath('userData'), 'thumbnails');
      fs.mkdirSync(thumbsDir, { recursive: true });
      const hash = crypto.createHash('md5').update(`${rawRef}:${Date.now()}`).digest('hex');
      const outPath = path.join(thumbsDir, `${hash}_snap_${actualSeek}.jpg`);

      await execFileAsync(
        getFfmpegPath(),
        ['-y', '-ss', String(actualSeek), '-i', sourceUrl, '-vframes', '1', '-vf', 'scale=1280:-1', '-q:v', '3', outPath],
        { timeout: 30000 }
      );
      if (!fs.existsSync(outPath)) {
        throw new Error('FFmpeg did not produce a snapshot frame.');
      }

      if (targetType === 'series') {
        const thumbUrl = `http://127.0.0.1:${getMediaServerPort()}/thumb?path=${encodeURIComponent(outPath)}`;
        updateSeriesMetadata(targetId, { poster_url: thumbUrl, backdrop_url: thumbUrl, metadata_source: 'snapshot' });
      } else {
        updateMovieMetadata(targetId, { thumbnail_path: outPath, poster_url: null, backdrop_url: null });
      }
      return { ok: true, thumbnailPath: outPath };
    }
  );

  ipcMain.handle('remove-from-continue-watching', (_event, mediaId: number, profileId = 1) => {
    removeWatchHistory(mediaId, profileId);
    return true;
  });

  ipcMain.handle('add-stream-url', async (_event, title: string, url: string, category: MediaCategory) => {
    let cleanUrl = url.trim();
    let autoTitle = title.trim();
    if (isTeraBoxUrl(cleanUrl)) {
      const tb = await resolveTeraBoxShare(cleanUrl);
      if (tb) {
        cleanUrl = tb.streamUrl;
        if (!autoTitle) autoTitle = tb.title;
      }
    }
    const resolved = resolveStreamUrl(cleanUrl);
    let duration = 0;
    let videoCodec: string | null = null;
    let audioCodec: string | null = null;

    try {
      const { stdout } = await execFileAsync(
        getFfprobePath(),
        ['-v', 'quiet', '-print_format', 'json', '-show_format', '-show_streams', resolved],
        { timeout: 15000, maxBuffer: 1024 * 1024 * 2 }
      );
      const data = JSON.parse(stdout);
      duration = parseFloat(data?.format?.duration ?? '0') || 0;
      const streams: Array<Record<string, unknown>> = Array.isArray(data?.streams) ? data.streams : [];
      const v = streams.find((s) => s.codec_type === 'video');
      const a = streams.find((s) => s.codec_type === 'audio');
      videoCodec = v ? String(v.codec_name ?? '') : null;
      audioCodec = a ? String(a.codec_name ?? '') : null;
    } catch {
      // Remote URL might not support ffprobe; proceed with defaults
    }

    const finalTitle = autoTitle || 'Untitled Stream';
    const meta =
      finalTitle !== 'Untitled Stream' ? await fetchMovieMetadata(finalTitle, null) : null;

    return upsertMediaItem({
      profile_id: activeProfileId,
      series_id: null,
      folder_id: null,
      title: meta?.title || finalTitle,
      file_path: `stream://${cleanUrl}`,
      stream_url: cleanUrl,
      media_type: 'stream',
      category: category || 'stream',
      season_number: null,
      episode_number: null,
      duration,
      video_codec: videoCodec,
      audio_codec: audioCodec,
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
  });

  ipcMain.handle('delete-media', (_event, mediaId: number) => {
    deleteMediaItem(mediaId);
    return true;
  });

  ipcMain.handle('delete-series', (_event, seriesId: number) => {
    deleteSeries(seriesId);
    return true;
  });

  ipcMain.handle('save-settings', (_event, partial: Partial<AppSettings>) => {
    return saveSettings(partial);
  });

  ipcMain.handle(
    'search-fix-match',
    (_event, query: string, kind: 'movie' | 'series' | 'anime') =>
      searchMetadataCandidates(query, kind)
  );

  ipcMain.handle(
    'apply-fix-match',
    (_event, targetType: 'media' | 'series', targetId: number, meta: Record<string, unknown>) => {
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
      return true;
    }
  );

  ipcMain.handle(
    'capture-video-snapshot',
    async (_event, targetType: 'media' | 'series', targetId: number, seekSec = 50) => {
      const item =
        targetType === 'series'
          ? getSeriesEpisodes(targetId, activeProfileId)[0] || null
          : getMediaById(targetId, activeProfileId);
      if (!item) throw new Error('Media item not found.');

      const rawRef = item.stream_url || item.file_path;
      let sourceUrl = item.file_path;
      const tgMatch = rawRef.match(/^tg:\/\/([^/]+)\/(\d+)$/i);
      if (tgMatch) {
        sourceUrl = `http://127.0.0.1:${getMediaServerPort()}/tg-stream/${encodeURIComponent(tgMatch[1])}/${tgMatch[2]}?raw=1`;
      } else if (/^https?:\/\//i.test(rawRef)) {
        sourceUrl = resolveStreamUrl(rawRef);
      }

      const safeSeek = Math.max(1, Math.floor(Number(seekSec) || 50));
      const actualSeek =
        item.duration > 0 && item.duration <= safeSeek
          ? Math.max(2, Math.floor(item.duration * 0.25))
          : safeSeek;

      const thumbsDir = path.join(app.getPath('userData'), 'thumbnails');
      fs.mkdirSync(thumbsDir, { recursive: true });
      const hash = crypto.createHash('md5').update(`${rawRef}:${Date.now()}`).digest('hex');
      const outPath = path.join(thumbsDir, `${hash}_snap_${actualSeek}.jpg`);

      await execFileAsync(
        getFfmpegPath(),
        ['-y', '-ss', String(actualSeek), '-i', sourceUrl, '-vframes', '1', '-vf', 'scale=1280:-1', '-q:v', '3', outPath],
        { timeout: 30000 }
      );
      if (!fs.existsSync(outPath)) {
        throw new Error('FFmpeg did not produce a snapshot frame.');
      }

      if (targetType === 'series') {
        const thumbUrl = `http://127.0.0.1:${getMediaServerPort()}/thumb?path=${encodeURIComponent(outPath)}`;
        updateSeriesMetadata(targetId, { poster_url: thumbUrl, backdrop_url: thumbUrl, metadata_source: 'snapshot' });
      } else {
        updateMovieMetadata(targetId, { thumbnail_path: outPath, poster_url: null, backdrop_url: null });
      }
      return { ok: true, thumbnailPath: outPath };
    }
  );

  ipcMain.handle(
    'search-online-subtitles',
    (_event, query: string, season?: number | null, episode?: number | null) =>
      searchOnlineSubtitles(query, season, episode)
  );

  ipcMain.handle(
    'attach-online-subtitle',
    async (_event, mediaId: number, url: string, lang: string, label: string) => {
      const subsDir = path.join(userDataDir, 'subtitles');
      fs.mkdirSync(subsDir, { recursive: true });
      const r = await fetch(url);
      if (!r.ok) throw new Error('Failed to download subtitle');
      const text = await r.text();
      const filePath = path.join(subsDir, `media_${mediaId}_${Date.now()}.srt`);
      fs.writeFileSync(filePath, text, 'utf-8');
      return addSubtitleToMedia(mediaId, {
        id: `dl-${Date.now()}`,
        label,
        language: lang,
        source: 'external',
        filePath,
        codec: 'srt',
      });
    }
  );

  ipcMain.handle('get-watch-stats', (_event, profileId = 1) => getWatchStats(profileId));

  // --- Telegram IPC ---
  ipcMain.handle('tg-status', () => getTelegramStatus());
  ipcMain.handle('tg-send-code', (_event, apiId: number, apiHash: string, phone: string) =>
    sendTelegramCode(apiId, apiHash, phone)
  );
  ipcMain.handle('tg-sign-in', (_event, code: string, password?: string) =>
    signInTelegram(code, password)
  );
  ipcMain.handle('tg-logout', () => logoutTelegram());
  ipcMain.handle('tg-get-channels', () => getTelegramChannels(activeProfileId));
  ipcMain.handle('tg-list-dialogs', () => listJoinedTelegramDialogs());
  ipcMain.handle('pause-scan', () => {
    pauseScan();
    if (lastScanProgress) {
      sendScanProgress({ ...lastScanProgress, paused: true, message: 'Scan paused' });
    }
    return true;
  });

  ipcMain.handle('resume-scan', () => {
    resumeScan();
    if (lastScanProgress) {
      sendScanProgress({ ...lastScanProgress, paused: false, message: 'Resuming scan...' });
    }
    return true;
  });

  ipcMain.handle('stop-scan', () => {
    stopScan();
    sendScanProgress({ status: 'done', total: 1, processed: 1, message: 'Scan stopped', paused: false });
    return true;
  });

  ipcMain.handle('fetch-all-posters', () => {
    resetScanControl();
    sendScanProgress({
      status: 'metadata',
      total: 0,
      processed: 0,
      message: 'Updating posters & info for all media...',
      paused: false,
    });
    runMetadataEnrichmentInBackground('Posters updated', true);
    return true;
  });

  ipcMain.handle('tg-add-channel', async (_event, channel: string, category: FolderCategory) => {
    resetScanControl();
    const res = await scanTelegramChannel(channel, category, sendScanProgress, activeProfileId);
    if (isScanStopped()) {
      sendScanProgress({ status: 'done', total: 1, processed: 1, message: 'Scan stopped', paused: false });
      return res;
    }
    sendScanProgress({ status: 'metadata', total: 1, processed: 0, message: `Added ${res.added} videos — fetching posters...` });
    runMetadataEnrichmentInBackground(`Added ${res.added} videos from ${res.title}`);
    return res;
  });
  ipcMain.handle('tg-remove-channel', (_event, id: number, channel: string) => {
    removeTelegramChannel(id, channel, activeProfileId);
    return true;
  });
  ipcMain.handle('tg-search-channels', (_event, query: string) =>
    searchAndFetchTelegramChannels(query, activeProfileId)
  );
  ipcMain.handle('commit-ephemeral-media', (_event, item: import('./types').MediaItem) =>
    commitEphemeralMedia(item, activeProfileId)
  );
  ipcMain.handle('get-download-info', (_event, mediaId: number) =>
    getDownloadInfo(mediaId, userDataDir)
  );
  ipcMain.handle('download-media', (_event, mediaId: number, customDir?: string) =>
    downloadMediaOffline(
      mediaId,
      userDataDir,
      (p: DownloadProgress) => {
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send('download-progress', p);
        }
      },
      customDir
    )
  );

  ipcMain.handle('get-app-version', () => app.getVersion());

  ipcMain.handle('check-for-updates', async () => {
    if (!app.isPackaged) {
      const devStatus: UpdateStatus = {
        status: 'not-available',
        version: app.getVersion(),
        message: 'Running in development mode. Install a packaged release to check GitHub updates.',
      };
      sendUpdateStatus(devStatus);
      return devStatus;
    }
    try {
      sendUpdateStatus({ status: 'checking', version: app.getVersion(), message: 'Checking for updates...' });
      const res = await autoUpdater.checkForUpdates();
      const latestVer = res?.updateInfo?.version;
      if (latestVer && latestVer !== app.getVersion()) {
        const status: UpdateStatus = { status: 'available', version: latestVer };
        sendUpdateStatus(status);
        return status;
      }
      const upToDate: UpdateStatus = {
        status: 'not-available',
        version: app.getVersion(),
        message: `You're up to date (v${app.getVersion()}).`,
      };
      sendUpdateStatus(upToDate);
      return upToDate;
    } catch (err) {
      const errStatus: UpdateStatus = {
        status: 'error',
        message: err instanceof Error ? err.message : 'Failed to check for updates.',
      };
      sendUpdateStatus(errStatus);
      return errStatus;
    }
  });

  ipcMain.handle('download-update', async () => {
    if (!app.isPackaged) return false;
    sendUpdateStatus({ status: 'downloading', percent: 0, message: 'Starting download...' });
    await autoUpdater.downloadUpdate();
    return true;
  });

  ipcMain.handle('install-update', () => {
    isQuitting = true;
    autoUpdater.quitAndInstall();
  });

  await createWindow();

  if (app.isPackaged) {
    autoUpdater.autoDownload = false;
    autoUpdater.on('checking-for-update', () => {
      sendUpdateStatus({ status: 'checking', version: app.getVersion(), message: 'Checking for updates...' });
    });
    autoUpdater.on('update-available', (info) => {
      sendUpdateStatus({ status: 'available', version: info.version });
    });
    autoUpdater.on('update-not-available', () => {
      sendUpdateStatus({
        status: 'not-available',
        version: app.getVersion(),
        message: `You're up to date (v${app.getVersion()}).`,
      });
    });
    autoUpdater.on('download-progress', (progress) => {
      sendUpdateStatus({
        status: 'downloading',
        percent: Math.round(progress.percent || 0),
        message: `Downloading update (${Math.round(progress.percent || 0)}%)...`,
      });
    });
    autoUpdater.on('update-downloaded', (info) => {
      sendUpdateStatus({ status: 'downloaded', version: info.version });
    });
    autoUpdater.on('error', (err) => {
      sendUpdateStatus({
        status: 'error',
        message: err?.message || 'Update check failed.',
      });
    });
    autoUpdater.checkForUpdates().catch(() => {});
  }

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow();
    }
  });
});

app.on('before-quit', () => {
  isQuitting = true;
});

app.on('window-all-closed', () => {
  if (isQuitting) {
    closeMediaServer?.();
    if (process.platform !== 'darwin') {
      app.quit();
    }
  }
});
