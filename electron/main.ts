import { app, BrowserWindow, dialog, ipcMain, Menu, nativeImage, Tray } from 'electron';
import { autoUpdater } from 'electron-updater';
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import {
  addFolder,
  addSubtitleToMedia,
  addWishlistItem,
  bulkDeleteItems,
  bulkUpdateCategory,
  cleanSingleEpisodeSeries,
  clearLibraryMedia,
  createProfile,
  deleteMediaItem,
  deleteProfile,
  deleteSeries,
  deleteTelegramForwardRule,
  exportDatabaseBuffer,
  getAllSeries,
  getAllProfileMedia,
  getContinueWatching,
  getDbFilePath,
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
  listTelegramForwardRules,
  removeFolder,
  removeTelegramChannel,
  removeWatchHistory,
  removeWishlistItem,
  restoreDatabaseFromFile,
  saveSettings,
  setWishlistMonitored,
  toggleMyList,
  toggleTelegramForwardRule,
  updateMovieMetadata,
  updateProfile,
  updateSeriesMetadata,
  updateWatchProgress,
  upsertMediaItem,
  upsertSeries,
  upsertTelegramForwardRule,
} from './db';
import {
  checkTelegramForWishlist,
  getArrOverview,
  reviewArrCandidate,
  startArrScheduler,
  stopArrScheduler,
} from './arr';
import {
  clearDownloads,
  downloadMediaOffline,
  DownloadProgress,
  getDownloadInfo,
  getDownloadsList,
  pauseDownload,
  resumeDownload,
  stopDownload,
} from './downloader';
import { getFfprobePath } from './ffmpegPath';
import {
  enrichLibraryMetadata,
  fetchMovieMetadata,
  searchMetadataCandidates,
  searchOnlineSubtitles,
} from './metadata';
import { parseMediaPath, refreshFolderWatchers, scanAllFolders } from './scanner';
import { scrobbleIfCompleted } from './scrobble';
import {
  isScanPaused,
  isScanStopped,
  pauseScan,
  resetScanControl,
  resumeScan,
  stopScan,
} from './scanControl';
import { getLanIps, resolveStreamUrl, startMediaServer } from './server';
import { extractGoogleDriveFolderId, listGoogleDriveFolderVideos } from './gdrive';
import {
  buildOwnTeraBoxUri,
  getTeraBoxStatus,
  isTeraBoxUrl,
  listTeraBoxFolder,
  logoutTeraBox,
  openTeraBoxLoginWindow,
  resolveTeraBoxShare,
  setActiveTeraBoxProfile,
  searchTeraBoxFiles,
  setTeraBoxNdusCookie,
  TeraBoxEntry,
} from './terabox';
import {
  browseTelegramChannel,
  commitEphemeralMedia,
  fetchTelegramThumbs,
  forwardChannelHistory,
  forwardTelegramMessages,
  getTelegramStatus,
  importTelegramMessages,
  listJoinedTelegramDialogs,
  logoutTelegram,
  resolveTelegramTeraBoxUrl,
  runTelegramAutoForwarder,
  scanAllTelegramChannels,
  scanTelegramChannel,
  searchAndFetchTelegramChannels,
  sendTelegramCode,
  signInTelegram,
} from './telegram';
import { AppSettings, FolderCategory, MediaCategory, ScanProgress, UpdateStatus } from './types';

const execFileAsync = promisify(execFile);

let mainWindow: BrowserWindow | null = null;
let tray: Tray | null = null;
let isQuitting = false;
let mediaServerPort = 0;
let closeMediaServer: (() => void) | null = null;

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
    void enrichLibraryMetadata(sendScanProgress, forceAll, activeProfileId)
      .catch(() => {})
      .finally(() => {
        sendScanProgress({ status: 'done', total: 1, processed: 1, message: doneMessage });
      });
  };

  let activeProfileId = 1;

  const runScan = async (mode: 'full' | 'folders' | 'telegram', onlyFolderId?: number) => {
    if (isScanning) return;
    isScanning = true;
    resetScanControl();
    try {
      if (mode === 'full' || mode === 'folders') {
        await scanAllFolders(userDataDir, sendScanProgress, activeProfileId, onlyFolderId);
      }
      if ((mode === 'full' || mode === 'telegram') && !isScanStopped()) {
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

  const runFolderScan = (onlyFolderId?: number) => runScan('folders', onlyFolderId);
  const runTelegramScan = () => runScan('telegram');
  const runFullScan = () => runScan('full');

  const server = await startMediaServer({
    distDir: path.join(__dirname, '../dist'),
    userDataDir,
    onRescan: runFullScan,
  });
  mediaServerPort = server.port;
  closeMediaServer = server.close;

  setupTray(runFullScan);
  refreshFolderWatchers(() => {
    runFolderScan();
  });

  ipcMain.handle('get-server-port', () => mediaServerPort);

  ipcMain.handle('get-lan-info', () => ({
    port: mediaServerPort,
    urls: getLanIps().map((ip) => `http://${ip}:${mediaServerPort}`),
  }));

  ipcMain.handle('get-library', (_event, profileId = 1) => {
    activeProfileId = profileId;
    setActiveTeraBoxProfile(profileId);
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
  ipcMain.handle(
    'update-profile',
    (
      _event,
      profileId: number,
      updates: { name?: string; avatar_color?: string; is_kids?: boolean; pin?: string | null }
    ) => updateProfile(profileId, updates)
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
    refreshFolderWatchers(() => runFolderScan());
    await runFolderScan();
    return true;
  });

  ipcMain.handle('remove-folder', (_event, folderId: number) => {
    removeFolder(folderId);
    refreshFolderWatchers(() => runFolderScan());
    return true;
  });

  ipcMain.handle('rescan-library', async () => {
    await runFullScan();
    return true;
  });

  ipcMain.handle('rescan-folders', async () => {
    await runFolderScan();
    return true;
  });

  ipcMain.handle('sync-telegram-channels', async () => {
    await runTelegramScan();
    return true;
  });

  ipcMain.handle('scan-single-folder', async (_event, folderId: number) => {
    await runFolderScan(folderId);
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

  ipcMain.handle('remove-from-continue-watching', (_event, mediaId: number, profileId = 1) => {
    removeWatchHistory(mediaId, profileId);
    return true;
  });

  ipcMain.handle(
    'bulk-update-category',
    (
      _event,
      items: Array<{ type: 'media' | 'series'; id: number }>,
      category: MediaCategory
    ) => bulkUpdateCategory(items, category)
  );

  ipcMain.handle(
    'bulk-delete-items',
    (_event, items: Array<{ type: 'media' | 'series'; id: number }>) => bulkDeleteItems(items)
  );

  ipcMain.handle('add-stream-url', async (_event, title: string, url: string, category: MediaCategory) => {
    const cleanUrl = url.trim();
    const autoTitle = title.trim();
    if (extractGoogleDriveFolderId(cleanUrl)) {
      const driveFiles = await listGoogleDriveFolderVideos(cleanUrl);
      let firstUpserted: ReturnType<typeof upsertMediaItem> | null = null;
      const seenEpisodeKeys = new Set<string>();
      for (const df of driveFiles) {
        const parsed = parseMediaPath(
          df.name,
          '',
          category === 'anime' ? 'anime' : category === 'series' ? 'series' : 'auto'
        );
        let seriesId: number | null = null;
        if (parsed.mediaType === 'episode' && parsed.seriesTitle && parsed.cleanSeriesTitle) {
          const epKey = `${parsed.cleanSeriesTitle}::S${parsed.seasonNumber ?? 1}E${parsed.episodeNumber ?? 1}`;
          if (seenEpisodeKeys.has(epKey)) continue;
          seenEpisodeKeys.add(epKey);
          const series = upsertSeries({
            title: autoTitle && autoTitle !== 'Untitled Stream' ? autoTitle : parsed.seriesTitle,
            cleanTitle: parsed.cleanSeriesTitle,
            category: category === 'anime' || parsed.category === 'anime' ? 'anime' : 'series',
            profileId: activeProfileId,
          });
          seriesId = series.id;
        }
        const row = upsertMediaItem({
          profile_id: activeProfileId,
          series_id: seriesId,
          folder_id: null,
          title: parsed.episodeTitle,
          file_path: df.fileUrl,
          stream_url: df.fileUrl,
          media_type: parsed.mediaType,
          category: category === 'stream' ? parsed.category : category,
          season_number: parsed.seasonNumber,
          episode_number: parsed.episodeNumber,
          duration: 0,
          video_codec: 'h264',
          audio_codec: 'aac',
          width: null,
          height: null,
          thumbnail_path: null,
          year: parsed.year,
          subtitles_json: '[]',
        });
        if (!firstUpserted) firstUpserted = row;
      }
      void enrichLibraryMetadata(sendScanProgress, false, activeProfileId);
      if (firstUpserted) return firstUpserted;
    }
    if (isTeraBoxUrl(cleanUrl)) {
      const tbItems = await resolveTeraBoxShare(cleanUrl);
      let firstUpserted: ReturnType<typeof upsertMediaItem> | null = null;
      for (const tb of tbItems) {
        const displayTitle =
          tbItems.length === 1 && autoTitle
            ? autoTitle
            : tb.fileName.replace(/\.[^.]+$/, '').replace(/[._]+/g, ' ').trim() || 'TeraBox Video';
        const row = upsertMediaItem({
          profile_id: activeProfileId,
          series_id: null,
          folder_id: null,
          title: displayTitle,
          file_path: tb.tbUri,
          stream_url: tb.tbUri,
          media_type: 'stream',
          category,
          season_number: null,
          episode_number: null,
          duration: 0,
          video_codec: 'h264',
          audio_codec: 'aac',
          width: null,
          height: null,
          thumbnail_path: null,
          poster_url: tb.thumbnailUrl,
          backdrop_url: tb.thumbnailUrl,
          year: null,
          subtitles_json: '[]',
        });
        if (!firstUpserted) firstUpserted = row;
      }
      if (firstUpserted) return firstUpserted;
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
    (
      _event,
      query: string,
      kind: 'movie' | 'series' | 'anime',
      provider?: 'all' | 'cinemeta' | 'imdb' | 'anilist' | 'tvmaze' | 'itunes'
    ) => searchMetadataCandidates(query, kind, provider || 'all')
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

  // --- TeraBox My Cloud IPC ---
  ipcMain.handle('tb-status', () => getTeraBoxStatus());
  ipcMain.handle('tb-login', () => openTeraBoxLoginWindow());
  ipcMain.handle('tb-set-cookie', (_event, ndus: string) => setTeraBoxNdusCookie(ndus));
  ipcMain.handle('tb-logout', () => logoutTeraBox());
  ipcMain.handle('tb-list-folder', (_event, dir = '/') => listTeraBoxFolder(dir));
  ipcMain.handle('tb-search-files', async (_event, query: string) => {
    const entries = await searchTeraBoxFiles(query);
    return entries.map((e, idx) => {
      const parsed = parseMediaPath(e.name, '', 'auto');
      const tbUri = buildOwnTeraBoxUri(e.fsId, e.path);
      return {
        id: -(900000 + idx + 1),
        profile_id: activeProfileId,
        series_id: null,
        folder_id: null,
        title: parsed.episodeTitle,
        file_path: tbUri,
        stream_url: tbUri,
        media_type: parsed.mediaType,
        category: parsed.category,
        season_number: parsed.seasonNumber,
        episode_number: parsed.episodeNumber,
        duration: 0,
        video_codec: 'h264',
        audio_codec: 'aac',
        width: null,
        height: null,
        thumbnail_path: null,
        poster_url: e.thumbnailUrl,
        backdrop_url: e.thumbnailUrl,
        logo_url: null,
        overview: null,
        genres: null,
        year: parsed.year,
        subtitles_json: '[]',
        audio_tracks_json: '[]',
        chapters_json: '[]',
        added_at: new Date().toISOString(),
        position: 0,
        completed: 0,
      };
    });
  });

  const importTeraBoxEntries = async (
    entries: TeraBoxEntry[],
    category: FolderCategory
  ): Promise<number> => {
    let added = 0;
    const seenEp = new Set<string>();
    for (const e of entries) {
      if (e.isDir) continue;
      const parsed = parseMediaPath(e.name, '', category);
      let seriesId: number | null = null;
      if (parsed.mediaType === 'episode' && parsed.seriesTitle && parsed.cleanSeriesTitle) {
        const epKey = `${parsed.cleanSeriesTitle}::S${parsed.seasonNumber ?? 1}E${parsed.episodeNumber ?? 1}`;
        if (seenEp.has(epKey)) continue;
        seenEp.add(epKey);
        const series = upsertSeries({
          title: parsed.seriesTitle,
          cleanTitle: parsed.cleanSeriesTitle,
          category: parsed.category === 'anime' ? 'anime' : 'series',
          profileId: activeProfileId,
        });
        seriesId = series.id;
      }
      const tbUri = buildOwnTeraBoxUri(e.fsId, e.path);
      upsertMediaItem({
        profile_id: activeProfileId,
        series_id: seriesId,
        folder_id: null,
        title: parsed.episodeTitle,
        file_path: tbUri,
        stream_url: tbUri,
        media_type: parsed.mediaType,
        category: category === 'auto' ? parsed.category : (category as MediaCategory),
        season_number: parsed.seasonNumber,
        episode_number: parsed.episodeNumber,
        duration: 0,
        video_codec: 'h264',
        audio_codec: 'aac',
        width: null,
        height: null,
        thumbnail_path: null,
        poster_url: e.thumbnailUrl,
        backdrop_url: e.thumbnailUrl,
        year: parsed.year,
        subtitles_json: '[]',
      });
      added += 1;
    }
    if (added > 0) {
      void enrichLibraryMetadata(sendScanProgress, false, activeProfileId);
    }
    return added;
  };

  ipcMain.handle(
    'tb-import-folder',
    async (_event, dir: string, category: FolderCategory = 'auto') => {
      const top = await listTeraBoxFolder(dir);
      const files: TeraBoxEntry[] = top.filter((e) => !e.isDir);
      const subDirs = top.filter((e) => e.isDir).slice(0, 25);
      for (const sub of subDirs) {
        try {
          const subEntries = await listTeraBoxFolder(sub.path);
          for (const se of subEntries) {
            if (!se.isDir) files.push(se);
          }
        } catch {
          // skip unreadable subfolder
        }
      }
      const added = await importTeraBoxEntries(files, category);
      return { added };
    }
  );

  ipcMain.handle(
    'tb-add-file',
    async (_event, entry: TeraBoxEntry, category: FolderCategory = 'auto') => {
      const added = await importTeraBoxEntries([entry], category);
      return { added };
    }
  );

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
  ipcMain.handle(
    'tg-browse-channel',
    (
      _event,
      channel: string,
      options?: { query?: string; offsetId?: number; limit?: number; category?: FolderCategory }
    ) => browseTelegramChannel(channel, options)
  );
  ipcMain.handle('tg-fetch-thumbs', (_event, channel: string, msgIds: number[]) =>
    fetchTelegramThumbs(channel, msgIds)
  );
  ipcMain.handle('tg-resolve-terabox', (_event, rawUrl: string) =>
    resolveTelegramTeraBoxUrl(rawUrl)
  );
  ipcMain.handle(
    'tg-import-messages',
    (_event, channel: string, msgIds: number[], category?: FolderCategory | MediaCategory) =>
      importTelegramMessages(channel, msgIds, category ?? 'auto', activeProfileId)
  );
  ipcMain.handle('tg-forward-rules', () => listTelegramForwardRules());
  ipcMain.handle(
    'tg-add-forward-rule',
    (_event, sourceChannel: string, sourceTitle: string, targetPeer: string) =>
      upsertTelegramForwardRule(sourceChannel, sourceTitle, targetPeer)
  );
  ipcMain.handle('tg-toggle-forward-rule', (_event, id: number, enabled: boolean) => {
    toggleTelegramForwardRule(id, enabled);
    return true;
  });
  ipcMain.handle('tg-delete-forward-rule', (_event, id: number) => {
    deleteTelegramForwardRule(id);
    return true;
  });
  ipcMain.handle(
    'tg-forward-messages',
    (_event, sourceChannel: string, msgIds: number[], targetPeer: string) =>
      forwardTelegramMessages(sourceChannel, msgIds, targetPeer)
  );
  ipcMain.handle(
    'tg-forward-history',
    (_event, sourceChannel: string, targetPeer: string, limit?: number) =>
      forwardChannelHistory(sourceChannel, targetPeer, limit)
  );
  ipcMain.handle('tg-run-auto-forward', () => runTelegramAutoForwarder());
  ipcMain.handle('commit-ephemeral-media', (_event, item: import('./types').MediaItem) =>
    commitEphemeralMedia(item, activeProfileId)
  );
  ipcMain.handle('get-download-info', (_event, mediaId: number) =>
    getDownloadInfo(mediaId, userDataDir)
  );
  ipcMain.handle('get-downloads', () => getDownloadsList(activeProfileId, userDataDir));
  ipcMain.handle('clear-downloads', () => clearDownloads(userDataDir, activeProfileId));
  ipcMain.handle('pause-download', (_event, mediaId: number) => pauseDownload(mediaId));
  ipcMain.handle('resume-download', (_event, mediaId: number) => resumeDownload(mediaId));
  ipcMain.handle('stop-download', (_event, mediaId: number) => stopDownload(mediaId));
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

  const collectTempEntries = () => {
    const targets: Array<{ fullPath: string; size: number; mtimeMs: number; isDir: boolean }> = [];
    const scanDir = (dir: string, prefixFilter: boolean) => {
      if (!fs.existsSync(dir)) return;
      try {
        for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
          if (prefixFilter && !/^(localbinge-|bingeflix-)/i.test(entry.name)) continue;
          const fullPath = path.join(dir, entry.name);
          try {
            const st = fs.statSync(fullPath);
            targets.push({ fullPath, size: st.size, mtimeMs: st.mtimeMs, isDir: entry.isDirectory() });
          } catch {
            // ignore
          }
        }
      } catch {
        // ignore
      }
    };
    scanDir(os.tmpdir(), true);
    scanDir(path.join(userDataDir, 'temp'), false);
    return targets;
  };

  const cleanupTempCache = (forceAll: boolean) => {
    const now = Date.now();
    let removed = 0;
    let freedBytes = 0;
    for (const item of collectTempEntries()) {
      if (!forceAll && now - item.mtimeMs < 30_000) continue;
      try {
        fs.rmSync(item.fullPath, { recursive: true, force: true });
        removed += 1;
        freedBytes += item.size;
      } catch {
        // ignore locked files
      }
    }
    return { removed, freedBytes };
  };

  ipcMain.handle('get-storage-stats', () => {
    const dirSize = (dirPath: string): number => {
      if (!fs.existsSync(dirPath)) return 0;
      let total = 0;
      try {
        for (const entry of fs.readdirSync(dirPath, { withFileTypes: true })) {
          const full = path.join(dirPath, entry.name);
          if (entry.isDirectory()) total += dirSize(full);
          else if (entry.isFile()) total += fs.statSync(full).size;
        }
      } catch {
        // ignore unreadable entries
      }
      return total;
    };
    const dbPath = getDbFilePath() || path.join(userDataDir, 'bingeflix.db');
    const dbBytes = fs.existsSync(dbPath) ? fs.statSync(dbPath).size : 0;
    const thumbsDir = path.join(userDataDir, 'thumbnails');
    const thumbnailsBytes = dirSize(thumbsDir);
    const thumbnailCount = fs.existsSync(thumbsDir)
      ? fs.readdirSync(thumbsDir).filter((f) => !f.startsWith('.')).length
      : 0;
    const downloadsDir = getSettings().downloadDir || path.join(app.getPath('downloads'), 'LocalBinge');
    const downloadsBytes = dirSize(downloadsDir);
    const tempBytes = collectTempEntries().reduce((acc, it) => acc + it.size, 0);
    return { dbBytes, thumbnailsBytes, thumbnailCount, downloadsBytes, tempBytes, downloadsDir };
  });

  ipcMain.handle('clean-temp-cache', () => cleanupTempCache(false));

  ipcMain.handle('backup-library', async () => {
    if (!mainWindow) return { ok: false, canceled: true };
    const dateStr = new Date().toISOString().slice(0, 10);
    const res = await dialog.showSaveDialog(mainWindow, {
      title: 'Backup LocalBinge Library',
      defaultPath: path.join(app.getPath('documents'), `localbinge-backup-${dateStr}.db`),
      filters: [{ name: 'SQLite Database', extensions: ['db'] }],
    });
    if (res.canceled || !res.filePath) return { ok: false, canceled: true };
    const buf = exportDatabaseBuffer();
    if (!buf) throw new Error('Database not initialized.');
    fs.writeFileSync(res.filePath, buf);
    return { ok: true, path: res.filePath };
  });

  ipcMain.handle('restore-library', async () => {
    if (!mainWindow) return { ok: false, canceled: true };
    const res = await dialog.showOpenDialog(mainWindow, {
      title: 'Restore LocalBinge Library Backup',
      properties: ['openFile'],
      filters: [{ name: 'SQLite Database', extensions: ['db'] }],
    });
    if (res.canceled || res.filePaths.length === 0) return { ok: false, canceled: true };
    await restoreDatabaseFromFile(res.filePaths[0]);
    mainWindow.webContents.send('library-updated');
    return { ok: true, path: res.filePaths[0] };
  });

  ipcMain.handle('clean-single-episode-series', (_event, profileId?: number) => {
    return cleanSingleEpisodeSeries(profileId);
  });

  ipcMain.handle('arr-overview', (_event, profileId = 1) => getArrOverview(profileId));
  ipcMain.handle(
    'arr-add-wishlist',
    (
      _event,
      input: {
        profile_id?: number;
        imdb_id?: string | null;
        media_type: 'movie' | 'series';
        category?: 'movie' | 'series' | 'anime';
        title: string;
        year?: number | null;
        poster_url?: string | null;
        preferred_quality?: 'any' | '2160p' | '1080p' | '720p';
      }
    ) => addWishlistItem(input)
  );
  ipcMain.handle('arr-remove-wishlist', (_event, id: number) => {
    removeWishlistItem(id);
    return true;
  });
  ipcMain.handle('arr-set-monitored', (_event, id: number, monitored: boolean) => {
    setWishlistMonitored(id, monitored);
    return true;
  });
  ipcMain.handle('arr-check-now', (_event, profileId?: number) =>
    checkTelegramForWishlist(profileId, () => {
      mainWindow?.webContents.send('library-updated');
    })
  );
  ipcMain.handle('arr-review-candidate', (_event, candidateId: number, accept: boolean) =>
    reviewArrCandidate(candidateId, accept, () => {
      mainWindow?.webContents.send('library-updated');
    })
  );

  ipcMain.handle('clean-unused-thumbnails', () => {
    const thumbsDir = path.join(userDataDir, 'thumbnails');
    if (!fs.existsSync(thumbsDir)) return { removed: 0, freedBytes: 0 };
    const referenced = new Set<string>();
    for (const p of getProfiles()) {
      for (const m of getAllProfileMedia(p.id)) {
        if (m.thumbnail_path) referenced.add(path.basename(m.thumbnail_path));
      }
      for (const s of getAllSeries(p.id)) {
        for (const u of [s.poster_url, s.backdrop_url]) {
          if (u && u.includes('/thumb?path=')) {
            const decoded = decodeURIComponent(u.split('/thumb?path=')[1] || '');
            if (decoded) referenced.add(path.basename(decoded));
          }
        }
      }
    }
    let removed = 0;
    let freedBytes = 0;
    for (const file of fs.readdirSync(thumbsDir)) {
      if (referenced.has(file)) continue;
      const full = path.join(thumbsDir, file);
      try {
        const st = fs.statSync(full);
        if (st.isFile()) {
          fs.unlinkSync(full);
          removed += 1;
          freedBytes += st.size;
        }
      } catch {
        // ignore locked files
      }
    }
    return { removed, freedBytes };
  });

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

  startArrScheduler(() => {
    mainWindow?.webContents.send('library-updated');
  });
});

app.on('before-quit', () => {
  isQuitting = true;
  stopArrScheduler();
  try {
    const tmpDir = os.tmpdir();
    for (const entry of fs.readdirSync(tmpDir, { withFileTypes: true })) {
      if (/^(localbinge-|bingeflix-)/i.test(entry.name)) {
        fs.rmSync(path.join(tmpDir, entry.name), { recursive: true, force: true });
      }
    }
    const appTemp = path.join(app.getPath('userData'), 'temp');
    if (fs.existsSync(appTemp)) {
      fs.rmSync(appTemp, { recursive: true, force: true });
    }
  } catch {
    // ignore
  }
});

app.on('window-all-closed', () => {
  if (isQuitting) {
    closeMediaServer?.();
    if (process.platform !== 'darwin') {
      app.quit();
    }
  }
});
