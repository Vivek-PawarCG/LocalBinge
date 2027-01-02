import { contextBridge, ipcRenderer } from 'electron';
import { AppSettings, FolderCategory, MediaCategory, ScanProgress, UpdateStatus } from './types';

contextBridge.exposeInMainWorld('bingeflix', {
  getServerPort: (): Promise<number> => ipcRenderer.invoke('get-server-port'),
  getLanInfo: (): Promise<{ port: number; urls: string[] }> => ipcRenderer.invoke('get-lan-info'),
  getLibrary: (profileId = 1) => ipcRenderer.invoke('get-library', profileId),
  getProfiles: () => ipcRenderer.invoke('get-profiles'),
  createProfile: (name: string, avatarColor: string, isKids: boolean, pin: string | null) =>
    ipcRenderer.invoke('create-profile', name, avatarColor, isKids, pin),
  updateProfile: (
    profileId: number,
    updates: { name?: string; avatar_color?: string; is_kids?: boolean; pin?: string | null }
  ) => ipcRenderer.invoke('update-profile', profileId, updates),
  deleteProfile: (profileId: number) => ipcRenderer.invoke('delete-profile', profileId),
  toggleMyList: (profileId: number, itemType: 'media' | 'series', itemId: number) =>
    ipcRenderer.invoke('toggle-my-list', profileId, itemType, itemId),
  pickFolder: (): Promise<string | null> => ipcRenderer.invoke('pick-folder'),
  addFolderAndScan: (folderPath: string, category: FolderCategory) =>
    ipcRenderer.invoke('add-folder-and-scan', folderPath, category),
  removeFolder: (folderId: number) => ipcRenderer.invoke('remove-folder', folderId),
  rescanLibrary: () => ipcRenderer.invoke('rescan-library'),
  rescanFolders: () => ipcRenderer.invoke('rescan-folders'),
  syncTelegramChannels: () => ipcRenderer.invoke('sync-telegram-channels'),
  scanSingleFolder: (folderId: number) => ipcRenderer.invoke('scan-single-folder', folderId),
  clearAndRescan: () => ipcRenderer.invoke('clear-and-rescan'),
  pauseScan: () => ipcRenderer.invoke('pause-scan'),
  resumeScan: () => ipcRenderer.invoke('resume-scan'),
  stopScan: () => ipcRenderer.invoke('stop-scan'),
  fetchAllPosters: () => ipcRenderer.invoke('fetch-all-posters'),
  getSeriesDetails: (seriesId: number, profileId = 1) =>
    ipcRenderer.invoke('get-series-details', seriesId, profileId),
  getMediaById: (mediaId: number, profileId = 1) =>
    ipcRenderer.invoke('get-media-by-id', mediaId, profileId),
  updateProgress: (mediaId: number, position: number, duration: number, profileId = 1) =>
    ipcRenderer.invoke('update-progress', mediaId, position, duration, profileId),
  removeFromContinueWatching: (mediaId: number, profileId = 1) =>
    ipcRenderer.invoke('remove-from-continue-watching', mediaId, profileId),
  addStreamUrl: (title: string, url: string, category: MediaCategory) =>
    ipcRenderer.invoke('add-stream-url', title, url, category),
  deleteMedia: (mediaId: number) => ipcRenderer.invoke('delete-media', mediaId),
  deleteSeries: (seriesId: number) => ipcRenderer.invoke('delete-series', seriesId),
  bulkUpdateCategory: (
    items: Array<{ type: 'media' | 'series'; id: number }>,
    category: MediaCategory
  ) => ipcRenderer.invoke('bulk-update-category', items, category),
  bulkDeleteItems: (items: Array<{ type: 'media' | 'series'; id: number }>) =>
    ipcRenderer.invoke('bulk-delete-items', items),
  saveSettings: (partial: Partial<AppSettings>) => ipcRenderer.invoke('save-settings', partial),
  searchFixMatch: (
    query: string,
    kind: 'movie' | 'series' | 'anime',
    provider?: 'all' | 'cinemeta' | 'imdb' | 'anilist' | 'tvmaze' | 'itunes'
  ) => ipcRenderer.invoke('search-fix-match', query, kind, provider || 'all'),
  applyFixMatch: (targetType: 'media' | 'series', targetId: number, meta: Record<string, unknown>) =>
    ipcRenderer.invoke('apply-fix-match', targetType, targetId, meta),
  searchOnlineSubtitles: (query: string, season?: number | null, episode?: number | null) =>
    ipcRenderer.invoke('search-online-subtitles', query, season, episode),
  attachOnlineSubtitle: (mediaId: number, url: string, lang: string, label: string) =>
    ipcRenderer.invoke('attach-online-subtitle', mediaId, url, lang, label),
  onScanProgress: (callback: (progress: ScanProgress) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, progress: ScanProgress) => callback(progress);
    ipcRenderer.on('scan-progress', listener);
    return () => ipcRenderer.removeListener('scan-progress', listener);
  },
  getWatchStats: (profileId = 1) => ipcRenderer.invoke('get-watch-stats', profileId),
  getAppVersion: () => ipcRenderer.invoke('get-app-version'),
  getStorageStats: () => ipcRenderer.invoke('get-storage-stats'),
  cleanUnusedThumbnails: () => ipcRenderer.invoke('clean-unused-thumbnails'),
  cleanSingleEpisodeSeries: (profileId?: number) =>
    ipcRenderer.invoke('clean-single-episode-series', profileId),
  arrOverview: (profileId = 1) => ipcRenderer.invoke('arr-overview', profileId),
  arrAddWishlist: (input: Record<string, unknown>) => ipcRenderer.invoke('arr-add-wishlist', input),
  arrRemoveWishlist: (id: number) => ipcRenderer.invoke('arr-remove-wishlist', id),
  arrSetMonitored: (id: number, monitored: boolean) =>
    ipcRenderer.invoke('arr-set-monitored', id, monitored),
  arrCheckNow: (profileId?: number) => ipcRenderer.invoke('arr-check-now', profileId),
  arrReviewCandidate: (candidateId: number, accept: boolean) =>
    ipcRenderer.invoke('arr-review-candidate', candidateId, accept),
  checkForUpdates: () => ipcRenderer.invoke('check-for-updates'),
  downloadUpdate: () => ipcRenderer.invoke('download-update'),
  installUpdate: () => ipcRenderer.invoke('install-update'),
  onUpdateStatus: (callback: (status: UpdateStatus) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, status: UpdateStatus) => callback(status);
    ipcRenderer.on('update-status', listener);
    return () => ipcRenderer.removeListener('update-status', listener);
  },
  tgStatus: () => ipcRenderer.invoke('tg-status'),
  tgSendCode: (apiId: number, apiHash: string, phone: string) =>
    ipcRenderer.invoke('tg-send-code', apiId, apiHash, phone),
  tgSignIn: (code: string, password?: string) => ipcRenderer.invoke('tg-sign-in', code, password),
  tgLogout: () => ipcRenderer.invoke('tg-logout'),
  tgGetChannels: () => ipcRenderer.invoke('tg-get-channels'),
  tgListDialogs: () => ipcRenderer.invoke('tg-list-dialogs'),
  tgAddChannel: (channel: string, category: FolderCategory) =>
    ipcRenderer.invoke('tg-add-channel', channel, category),
  tgRemoveChannel: (id: number, channel: string) =>
    ipcRenderer.invoke('tg-remove-channel', id, channel),
  tgSearchChannels: (query: string) => ipcRenderer.invoke('tg-search-channels', query),
  tgBrowseChannel: (
    channel: string,
    options?: { query?: string; offsetId?: number; limit?: number; category?: FolderCategory }
  ) => ipcRenderer.invoke('tg-browse-channel', channel, options),
  tgFetchThumbs: (channel: string, msgIds: number[]) =>
    ipcRenderer.invoke('tg-fetch-thumbs', channel, msgIds),
  tgResolveTeraBox: (rawUrl: string) =>
    ipcRenderer.invoke('tg-resolve-terabox', rawUrl),
  tgImportMessages: (channel: string, msgIds: number[], category?: FolderCategory | MediaCategory) =>
    ipcRenderer.invoke('tg-import-messages', channel, msgIds, category),
  tgForwardRules: () => ipcRenderer.invoke('tg-forward-rules'),
  tgAddForwardRule: (sourceChannel: string, sourceTitle: string, targetPeer: string) =>
    ipcRenderer.invoke('tg-add-forward-rule', sourceChannel, sourceTitle, targetPeer),
  tgToggleForwardRule: (id: number, enabled: boolean) =>
    ipcRenderer.invoke('tg-toggle-forward-rule', id, enabled),
  tgDeleteForwardRule: (id: number) => ipcRenderer.invoke('tg-delete-forward-rule', id),
  tgForwardMessages: (sourceChannel: string, msgIds: number[], targetPeer: string) =>
    ipcRenderer.invoke('tg-forward-messages', sourceChannel, msgIds, targetPeer),
  tgForwardHistory: (sourceChannel: string, targetPeer: string, limit?: number) =>
    ipcRenderer.invoke('tg-forward-history', sourceChannel, targetPeer, limit),
  tgRunAutoForward: () => ipcRenderer.invoke('tg-run-auto-forward'),
  tbStatus: () => ipcRenderer.invoke('tb-status'),
  tbLogin: () => ipcRenderer.invoke('tb-login'),
  tbSetCookie: (ndus: string) => ipcRenderer.invoke('tb-set-cookie', ndus),
  tbLogout: () => ipcRenderer.invoke('tb-logout'),
  tbListFolder: (dir?: string) => ipcRenderer.invoke('tb-list-folder', dir),
  tbSearchFiles: (query: string) => ipcRenderer.invoke('tb-search-files', query),
  tbImportFolder: (dir: string, category?: FolderCategory) =>
    ipcRenderer.invoke('tb-import-folder', dir, category),
  tbAddFile: (entry: unknown, category?: FolderCategory) =>
    ipcRenderer.invoke('tb-add-file', entry, category),
  commitEphemeralMedia: (item: unknown) => ipcRenderer.invoke('commit-ephemeral-media', item),
  getDownloadInfo: (mediaId: number) => ipcRenderer.invoke('get-download-info', mediaId),
  getDownloads: () => ipcRenderer.invoke('get-downloads'),
  clearDownloads: () => ipcRenderer.invoke('clear-downloads'),
  cleanTempCache: () => ipcRenderer.invoke('clean-temp-cache'),
  backupLibrary: () => ipcRenderer.invoke('backup-library'),
  restoreLibrary: () => ipcRenderer.invoke('restore-library'),
  pauseDownload: (mediaId: number) => ipcRenderer.invoke('pause-download', mediaId),
  resumeDownload: (mediaId: number) => ipcRenderer.invoke('resume-download', mediaId),
  stopDownload: (mediaId: number) => ipcRenderer.invoke('stop-download', mediaId),
  downloadMedia: (mediaId: number, customDir?: string) =>
    ipcRenderer.invoke('download-media', mediaId, customDir),
  onDownloadProgress: (callback: (p: { mediaId: number; status: string; percent: number; message?: string }) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, p: { mediaId: number; status: string; percent: number; message?: string }) => callback(p);
    ipcRenderer.on('download-progress', listener);
    return () => ipcRenderer.removeListener('download-progress', listener);
  },
});
