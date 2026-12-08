import { app, BrowserWindow, dialog, ipcMain } from 'electron';
import { execFile } from 'node:child_process';
import path from 'node:path';
import { promisify } from 'node:util';
import {
  addFolder,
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
  initDatabase,
  removeFolder,
  removeWatchHistory,
  saveSettings,
  toggleMyList,
  updateWatchProgress,
  upsertMediaItem,
} from './db';
import { enrichLibraryMetadata, fetchMovieMetadata } from './metadata';
import { scanAllFolders } from './scanner';
import { getLanIps, resolveStreamUrl, startMediaServer } from './server';
import { AppSettings, FolderCategory, MediaCategory, ScanProgress } from './types';

const execFileAsync = promisify(execFile);

let mainWindow: BrowserWindow | null = null;
let mediaServerPort = 0;
let closeMediaServer: (() => void) | null = null;

function sendScanProgress(progress: ScanProgress) {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('scan-progress', progress);
  }
}

async function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1400,
    height: 900,
    minWidth: 1000,
    minHeight: 680,
    backgroundColor: '#141414',
    title: 'BingeFlix',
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
}

app.whenReady().then(async () => {
  const userDataDir = app.getPath('userData');
  await initDatabase(userDataDir);

  const server = await startMediaServer({
    distDir: path.join(__dirname, '../dist'),
    onRescan: async () => {
      await scanAllFolders(userDataDir, sendScanProgress);
      await enrichLibraryMetadata(sendScanProgress);
      sendScanProgress({ status: 'done', total: 1, processed: 1, message: 'Scan complete' });
    },
  });
  mediaServerPort = server.port;
  closeMediaServer = server.close;

  ipcMain.handle('get-server-port', () => mediaServerPort);

  ipcMain.handle('get-lan-info', () => ({
    port: mediaServerPort,
    urls: getLanIps().map((ip) => `http://${ip}:${mediaServerPort}`),
  }));

  ipcMain.handle('get-library', (_event, profileId = 1) => ({
    continueWatching: getContinueWatching(profileId, 20),
    series: getAllSeries(profileId),
    movies: getMovies(profileId),
    streams: getStreams(profileId),
    myList: getMyList(profileId),
    profiles: getProfiles(),
    folders: getFolders(),
    settings: getSettings(),
  }));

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
    addFolder(folderPath, category);
    await scanAllFolders(userDataDir, sendScanProgress);
    await enrichLibraryMetadata(sendScanProgress);
    sendScanProgress({ status: 'done', total: 1, processed: 1, message: 'Library updated' });
    return true;
  });

  ipcMain.handle('remove-folder', (_event, folderId: number) => {
    removeFolder(folderId);
    return true;
  });

  ipcMain.handle('rescan-library', async () => {
    await scanAllFolders(userDataDir, sendScanProgress);
    await enrichLibraryMetadata(sendScanProgress);
    sendScanProgress({ status: 'done', total: 1, processed: 1, message: 'Scan complete' });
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
      return true;
    }
  );

  ipcMain.handle('remove-from-continue-watching', (_event, mediaId: number, profileId = 1) => {
    removeWatchHistory(mediaId, profileId);
    return true;
  });

  ipcMain.handle('add-stream-url', async (_event, title: string, url: string, category: MediaCategory) => {
    const cleanUrl = url.trim();
    const resolved = resolveStreamUrl(cleanUrl);
    let duration = 0;
    let videoCodec: string | null = null;
    let audioCodec: string | null = null;

    try {
      const { stdout } = await execFileAsync(
        'ffprobe',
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

    const finalTitle = title.trim() || 'Untitled Stream';
    const meta =
      finalTitle !== 'Untitled Stream' ? await fetchMovieMetadata(finalTitle, null) : null;

    return upsertMediaItem({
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

  await createWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow();
    }
  });
});

app.on('window-all-closed', () => {
  closeMediaServer?.();
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
