import {
  AppSettings,
  FolderCategory,
  LibraryData,
  MediaCategory,
  MediaItem,
  MetadataCandidate,
  OnlineSubtitle,
  Profile,
  ScanProgress,
  SeriesItem,
  SubtitleTrack,
  TelegramChannel,
  TelegramBrowseResult,
  TelegramDialogItem,
  TelegramStatus,
  UpdateStatus,
  WatchStats,
} from './types';

export const isElectron = () => Boolean(window.bingeflix);

export function getMediaOrigin(serverPort: number): string {
  if (window.bingeflix) {
    return serverPort ? `http://127.0.0.1:${serverPort}` : '';
  }
  return window.location.origin;
}

async function apiFetch<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      ...(init?.headers || {}),
    },
  });
  if (!res.ok) throw new Error(`API error ${res.status}`);
  return res.json() as Promise<T>;
}

export const api = {
  getServerPort: async (): Promise<number> => {
    if (window.bingeflix) return window.bingeflix.getServerPort();
    return Number(window.location.port) || 48921;
  },

  getLanInfo: async (): Promise<{ port: number; urls: string[] }> => {
    if (window.bingeflix) return window.bingeflix.getLanInfo();
    return { port: Number(window.location.port) || 48921, urls: [window.location.origin] };
  },

  getLibrary: async (profileId: number): Promise<LibraryData> => {
    if (window.bingeflix) return window.bingeflix.getLibrary(profileId);
    return apiFetch<LibraryData>(`/api/library?profileId=${profileId}`);
  },

  getProfiles: async (): Promise<Profile[]> => {
    if (window.bingeflix) return window.bingeflix.getProfiles();
    return apiFetch<Profile[]>('/api/profiles');
  },

  createProfile: async (
    name: string,
    avatarColor: string,
    isKids: boolean,
    pin: string | null
  ): Promise<Profile> => {
    if (window.bingeflix) return window.bingeflix.createProfile(name, avatarColor, isKids, pin);
    return apiFetch<Profile>('/api/profiles', {
      method: 'POST',
      body: JSON.stringify({ name, avatarColor, isKids, pin }),
    });
  },

  updateProfile: async (
    profileId: number,
    updates: { name?: string; avatar_color?: string; is_kids?: boolean; pin?: string | null }
  ): Promise<Profile | null> => {
    if (window.bingeflix) return window.bingeflix.updateProfile(profileId, updates);
    return null;
  },

  deleteProfile: async (profileId: number): Promise<boolean> => {
    if (window.bingeflix) return window.bingeflix.deleteProfile(profileId);
    const res = await apiFetch<{ ok: boolean }>(`/api/profiles/${profileId}`, { method: 'DELETE' });
    return res.ok;
  },

  toggleMyList: async (
    profileId: number,
    itemType: 'media' | 'series',
    itemId: number
  ): Promise<boolean> => {
    if (window.bingeflix) return window.bingeflix.toggleMyList(profileId, itemType, itemId);
    const res = await apiFetch<{ added: boolean }>('/api/my-list/toggle', {
      method: 'POST',
      body: JSON.stringify({ profileId, itemType, itemId }),
    });
    return res.added;
  },

  pickFolder: async (): Promise<string | null> => {
    if (window.bingeflix) return window.bingeflix.pickFolder();
    return null;
  },

  addFolderAndScan: async (folderPath: string, category: FolderCategory): Promise<boolean> => {
    if (window.bingeflix) return window.bingeflix.addFolderAndScan(folderPath, category);
    return false;
  },

  removeFolder: async (folderId: number): Promise<boolean> => {
    if (window.bingeflix) return window.bingeflix.removeFolder(folderId);
    return false;
  },

  rescanLibrary: async (): Promise<boolean> => {
    if (window.bingeflix) return window.bingeflix.rescanLibrary();
    await apiFetch('/api/rescan', { method: 'POST' });
    return true;
  },

  rescanFolders: async (): Promise<boolean> => {
    if (window.bingeflix) return window.bingeflix.rescanFolders();
    return false;
  },

  syncTelegramChannels: async (): Promise<boolean> => {
    if (window.bingeflix) return window.bingeflix.syncTelegramChannels();
    return false;
  },

  scanSingleFolder: async (folderId: number): Promise<boolean> => {
    if (window.bingeflix) return window.bingeflix.scanSingleFolder(folderId);
    return false;
  },

  clearAndRescan: async (): Promise<boolean> => {
    if (window.bingeflix) return window.bingeflix.clearAndRescan();
    return false;
  },

  pauseScan: async (): Promise<boolean> => {
    if (window.bingeflix) return window.bingeflix.pauseScan();
    return false;
  },

  resumeScan: async (): Promise<boolean> => {
    if (window.bingeflix) return window.bingeflix.resumeScan();
    return false;
  },

  stopScan: async (): Promise<boolean> => {
    if (window.bingeflix) return window.bingeflix.stopScan();
    return false;
  },

  fetchAllPosters: async (): Promise<boolean> => {
    if (window.bingeflix) return window.bingeflix.fetchAllPosters();
    return false;
  },

  getSeriesDetails: async (
    seriesId: number,
    profileId: number
  ): Promise<{ series: SeriesItem | null; episodes: MediaItem[] }> => {
    if (window.bingeflix) return window.bingeflix.getSeriesDetails(seriesId, profileId);
    return apiFetch(`/api/series/${seriesId}?profileId=${profileId}`);
  },

  getMediaById: async (mediaId: number, profileId: number): Promise<MediaItem | null> => {
    if (window.bingeflix) return window.bingeflix.getMediaById(mediaId, profileId);
    return apiFetch(`/api/media/${mediaId}?profileId=${profileId}`);
  },

  updateProgress: async (
    mediaId: number,
    position: number,
    duration: number,
    profileId: number
  ): Promise<boolean> => {
    if (window.bingeflix) {
      return window.bingeflix.updateProgress(mediaId, position, duration, profileId);
    }
    await apiFetch('/api/progress', {
      method: 'POST',
      body: JSON.stringify({ mediaId, position, duration, profileId }),
    });
    return true;
  },

  removeFromContinueWatching: async (mediaId: number, profileId: number): Promise<boolean> => {
    if (window.bingeflix) {
      return window.bingeflix.removeFromContinueWatching(mediaId, profileId);
    }
    await apiFetch('/api/continue/remove', {
      method: 'POST',
      body: JSON.stringify({ mediaId, profileId }),
    });
    return true;
  },

  addStreamUrl: async (
    title: string,
    url: string,
    category: MediaCategory
  ): Promise<MediaItem> => {
    if (window.bingeflix) return window.bingeflix.addStreamUrl(title, url, category);
    return apiFetch<MediaItem>('/api/stream-url', {
      method: 'POST',
      body: JSON.stringify({ title, url, category }),
    });
  },

  deleteMedia: async (mediaId: number): Promise<boolean> => {
    if (window.bingeflix) return window.bingeflix.deleteMedia(mediaId);
    await apiFetch('/api/media/delete', { method: 'POST', body: JSON.stringify({ mediaId }) });
    return true;
  },

  deleteSeries: async (seriesId: number): Promise<boolean> => {
    if (window.bingeflix) return window.bingeflix.deleteSeries(seriesId);
    await apiFetch('/api/series/delete', { method: 'POST', body: JSON.stringify({ seriesId }) });
    return true;
  },

  bulkUpdateCategory: async (
    items: Array<{ type: 'media' | 'series'; id: number }>,
    category: MediaCategory
  ): Promise<number> => {
    if (window.bingeflix) return window.bingeflix.bulkUpdateCategory(items, category);
    return 0;
  },

  bulkDeleteItems: async (
    items: Array<{ type: 'media' | 'series'; id: number }>
  ): Promise<number> => {
    if (window.bingeflix) return window.bingeflix.bulkDeleteItems(items);
    return 0;
  },

  saveSettings: async (partial: Partial<AppSettings>): Promise<AppSettings> => {
    if (window.bingeflix) return window.bingeflix.saveSettings(partial);
    return apiFetch<AppSettings>('/api/settings', {
      method: 'POST',
      body: JSON.stringify(partial),
    });
  },

  onScanProgress: (callback: (progress: ScanProgress) => void) => {
    if (window.bingeflix) return window.bingeflix.onScanProgress(callback);
    return () => {};
  },

  searchFixMatch: async (
    query: string,
    kind: 'movie' | 'series' | 'anime',
    provider: 'all' | 'cinemeta' | 'imdb' | 'anilist' | 'tvmaze' | 'itunes' = 'all'
  ): Promise<MetadataCandidate[]> => {
    if (window.bingeflix) return window.bingeflix.searchFixMatch(query, kind, provider);
    return apiFetch<MetadataCandidate[]>('/api/fix-match/search', {
      method: 'POST',
      body: JSON.stringify({ query, kind, provider }),
    });
  },

  applyFixMatch: async (
    targetType: 'media' | 'series',
    targetId: number,
    meta: Record<string, unknown>
  ): Promise<boolean> => {
    if (window.bingeflix) return window.bingeflix.applyFixMatch(targetType, targetId, meta);
    await apiFetch('/api/fix-match/apply', {
      method: 'POST',
      body: JSON.stringify({ targetType, targetId, meta }),
    });
    return true;
  },

  searchOnlineSubtitles: async (
    query: string,
    season?: number | null,
    episode?: number | null
  ): Promise<OnlineSubtitle[]> => {
    if (window.bingeflix) return window.bingeflix.searchOnlineSubtitles(query, season, episode);
    return apiFetch<OnlineSubtitle[]>('/api/subtitles/search', {
      method: 'POST',
      body: JSON.stringify({ query, season, episode }),
    });
  },

  attachOnlineSubtitle: async (
    mediaId: number,
    url: string,
    lang: string,
    label: string
  ): Promise<SubtitleTrack[]> => {
    if (window.bingeflix) return window.bingeflix.attachOnlineSubtitle(mediaId, url, lang, label);
    return apiFetch<SubtitleTrack[]>('/api/subtitles/attach', {
      method: 'POST',
      body: JSON.stringify({ mediaId, url, lang, label }),
    });
  },

  getWatchStats: async (profileId: number): Promise<WatchStats> => {
    if (window.bingeflix) return window.bingeflix.getWatchStats(profileId);
    return apiFetch<WatchStats>(`/api/stats?profileId=${profileId}`);
  },

  getAppVersion: async (): Promise<string> => {
    if (window.bingeflix) return window.bingeflix.getAppVersion();
    return 'web';
  },
  clearDownloads: async (): Promise<{ cleared: number }> => {
    if (window.bingeflix) return window.bingeflix.clearDownloads();
    return { cleared: 0 };
  },
  getStorageStats: async () => {
    if (window.bingeflix) return window.bingeflix.getStorageStats();
    return { dbBytes: 0, thumbnailsBytes: 0, thumbnailCount: 0, downloadsBytes: 0, tempBytes: 0, downloadsDir: '' };
  },
  cleanUnusedThumbnails: async () => {
    if (window.bingeflix) return window.bingeflix.cleanUnusedThumbnails();
    return { removed: 0, freedBytes: 0 };
  },
  cleanTempCache: async () => {
    if (window.bingeflix) return window.bingeflix.cleanTempCache();
    return { removed: 0, freedBytes: 0 };
  },
  backupLibrary: async () => {
    if (window.bingeflix) return window.bingeflix.backupLibrary();
    return { ok: false };
  },
  restoreLibrary: async () => {
    if (window.bingeflix) return window.bingeflix.restoreLibrary();
    return { ok: false };
  },
  cleanSingleEpisodeSeries: async (profileId?: number) => {
    if (window.bingeflix) return window.bingeflix.cleanSingleEpisodeSeries(profileId);
    return { removedSeries: 0, removedEpisodes: 0 };
  },
  arrOverview: async (profileId = 1) => {
    if (window.bingeflix) return window.bingeflix.arrOverview(profileId);
    return { wishlist: [], reviewQueue: [], activity: [], cursors: [] };
  },
  arrAddWishlist: async (input: Parameters<NonNullable<Window['bingeflix']>['arrAddWishlist']>[0]) => {
    if (window.bingeflix) return window.bingeflix.arrAddWishlist(input);
    throw new Error('Wishlist is only available on desktop.');
  },
  arrRemoveWishlist: async (id: number) => {
    if (window.bingeflix) return window.bingeflix.arrRemoveWishlist(id);
    return false;
  },
  arrSetMonitored: async (id: number, monitored: boolean) => {
    if (window.bingeflix) return window.bingeflix.arrSetMonitored(id, monitored);
    return false;
  },
  arrCheckNow: async (profileId?: number) => {
    if (window.bingeflix) return window.bingeflix.arrCheckNow(profileId);
    return { checkedChannels: 0, newMessagesScanned: 0, autoMatched: 0, queuedForReview: 0 };
  },
  arrReviewCandidate: async (candidateId: number, accept: boolean) => {
    if (window.bingeflix) return window.bingeflix.arrReviewCandidate(candidateId, accept);
    return false;
  },

  checkForUpdates: async (): Promise<UpdateStatus> => {
    if (window.bingeflix) return window.bingeflix.checkForUpdates();
    return { status: 'not-available', message: 'Updates are only available in the desktop app.' };
  },

  downloadUpdate: async (): Promise<boolean> => {
    if (window.bingeflix) return window.bingeflix.downloadUpdate();
    return false;
  },

  installUpdate: async (): Promise<void> => {
    if (window.bingeflix) return window.bingeflix.installUpdate();
  },

  onUpdateStatus: (callback: (status: UpdateStatus) => void) => {
    if (window.bingeflix) return window.bingeflix.onUpdateStatus(callback);
    return () => {};
  },

  tgStatus: async (): Promise<TelegramStatus> => {
    if (window.bingeflix) return window.bingeflix.tgStatus();
    return { hasCredentials: false, authorized: false };
  },
  tgSendCode: async (apiId: number, apiHash: string, phone: string) => {
    if (window.bingeflix) return window.bingeflix.tgSendCode(apiId, apiHash, phone);
    return { ok: false, error: 'Desktop app only' };
  },
  tgSignIn: async (code: string, password?: string) => {
    if (window.bingeflix) return window.bingeflix.tgSignIn(code, password);
    return { ok: false, error: 'Desktop app only' };
  },
  tgLogout: async () => {
    if (window.bingeflix) return window.bingeflix.tgLogout();
  },
  tgGetChannels: async (): Promise<TelegramChannel[]> => {
    if (window.bingeflix) return window.bingeflix.tgGetChannels();
    return [];
  },
  tgListDialogs: async (): Promise<TelegramDialogItem[]> => {
    if (window.bingeflix) return window.bingeflix.tgListDialogs();
    return [];
  },
  tgAddChannel: async (channel: string, category: FolderCategory) => {
    if (window.bingeflix) return window.bingeflix.tgAddChannel(channel, category);
    return { added: 0, title: '' };
  },
  tgRemoveChannel: async (id: number, channel: string) => {
    if (window.bingeflix) return window.bingeflix.tgRemoveChannel(id, channel);
    return false;
  },
  tgSearchChannels: async (query: string): Promise<{
    added: number;
    matched: number;
    ephemeralMovies?: import('./types').MediaItem[];
    ephemeralSeries?: Array<{ series: import('./types').SeriesItem; episodes: import('./types').MediaItem[] }>;
  }> => {
    if (window.bingeflix) return window.bingeflix.tgSearchChannels(query);
    return { added: 0, matched: 0 };
  },
  tgBrowseChannel: async (
    channel: string,
    options?: { query?: string; offsetId?: number; limit?: number; category?: FolderCategory }
  ): Promise<TelegramBrowseResult> => {
    if (window.bingeflix) return window.bingeflix.tgBrowseChannel(channel, options);
    return { channel, title: channel, items: [], nextOffsetId: null, hasMore: false };
  },
  tgFetchThumbs: async (channel: string, msgIds: number[]): Promise<Record<number, string>> => {
    if (window.bingeflix) return window.bingeflix.tgFetchThumbs(channel, msgIds);
    return {};
  },
  tgResolveTeraBox: async (rawUrl: string) => {
    if (window.bingeflix) return window.bingeflix.tgResolveTeraBox(rawUrl);
    return null;
  },
  tgImportMessages: async (
    channel: string,
    msgIds: number[],
    category?: FolderCategory | MediaCategory
  ): Promise<{ added: number; title: string }> => {
    if (window.bingeflix) return window.bingeflix.tgImportMessages(channel, msgIds, category);
    return { added: 0, title: channel };
  },
  tgForwardRules: async () => {
    if (window.bingeflix) return window.bingeflix.tgForwardRules();
    return [];
  },
  tgAddForwardRule: async (sourceChannel: string, sourceTitle: string, targetPeer: string) => {
    if (window.bingeflix) return window.bingeflix.tgAddForwardRule(sourceChannel, sourceTitle, targetPeer);
    throw new Error('Desktop only');
  },
  tgToggleForwardRule: async (id: number, enabled: boolean) => {
    if (window.bingeflix) return window.bingeflix.tgToggleForwardRule(id, enabled);
    return false;
  },
  tgDeleteForwardRule: async (id: number) => {
    if (window.bingeflix) return window.bingeflix.tgDeleteForwardRule(id);
    return false;
  },
  tgForwardMessages: async (sourceChannel: string, msgIds: number[], targetPeer: string) => {
    if (window.bingeflix) return window.bingeflix.tgForwardMessages(sourceChannel, msgIds, targetPeer);
    return { forwarded: 0 };
  },
  tgForwardHistory: async (sourceChannel: string, targetPeer: string, limit?: number) => {
    if (window.bingeflix) return window.bingeflix.tgForwardHistory(sourceChannel, targetPeer, limit);
    return { forwarded: 0 };
  },
  tgRunAutoForward: async () => {
    if (window.bingeflix) return window.bingeflix.tgRunAutoForward();
    return { rulesChecked: 0, forwarded: 0 };
  },
  commitEphemeralMedia: async (item: import('./types').MediaItem) => {
    if (window.bingeflix) return window.bingeflix.commitEphemeralMedia(item);
    return item;
  },
  getDownloadInfo: async (
    mediaId: number
  ): Promise<{ fileName: string; sizeBytes: number; targetDir: string }> => {
    if (window.bingeflix) return window.bingeflix.getDownloadInfo(mediaId);
    throw new Error('Offline download is only supported in the desktop app');
  },
  downloadMedia: async (mediaId: number, customDir?: string): Promise<{ localPath: string }> => {
    if (window.bingeflix) return window.bingeflix.downloadMedia(mediaId, customDir);
    throw new Error('Offline download is only supported in the desktop app');
  },
  onDownloadProgress: (
    callback: (p: { mediaId: number; status: string; percent: number; message?: string }) => void
  ) => {
    if (window.bingeflix) return window.bingeflix.onDownloadProgress(callback);
    return () => {};
  },
};
