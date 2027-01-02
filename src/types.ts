export type FolderCategory = 'auto' | 'movie' | 'series' | 'anime';
export type MediaCategory = 'movie' | 'series' | 'anime' | 'stream' | 'private';
export type MediaType = 'movie' | 'episode' | 'stream';

export interface LibraryFolder {
  id: number;
  path: string;
  category: FolderCategory;
  added_at: string;
}

export interface AudioTrack {
  index: number;
  label: string;
  language: string;
  codec: string;
  channels?: number;
}

export interface Profile {
  id: number;
  name: string;
  avatar_color: string;
  is_kids: number;
  pin: string | null;
  created_at: string;
}

export interface MyListEntry {
  profile_id: number;
  item_type: 'media' | 'series';
  item_id: number;
  added_at: string;
}

export interface ChapterMarker {
  title: string;
  start: number;
  end: number;
}

export interface SubtitleTrack {
  id: string;
  label: string;
  language: string;
  source: 'external' | 'embedded';
  filePath?: string;
  streamIndex?: number;
  codec?: string;
}

export interface MetadataCandidate {
  id: string;
  title: string;
  year: number | null;
  poster_url: string | null;
  backdrop_url: string | null;
  logo_url: string | null;
  overview: string | null;
  genres: string | null;
  rating: number | null;
  source: string;
}

export interface OnlineSubtitle {
  id: string;
  url: string;
  lang: string;
  fileName: string;
}

export interface SeriesItem {
  id: number;
  title: string;
  clean_title: string;
  category: 'series' | 'anime' | 'private';
  poster_url: string | null;
  backdrop_url: string | null;
  logo_url?: string | null;
  overview: string | null;
  genres: string | null;
  year: number | null;
  rating: number | null;
  total_episodes: number | null;
  metadata_source: string | null;
  updated_at: string;
  episode_count?: number;
  watched_count?: number;
}

export interface MediaItem {
  id: number;
  series_id: number | null;
  folder_id: number | null;
  title: string;
  file_path: string;
  stream_url: string | null;
  media_type: MediaType;
  category: MediaCategory;
  season_number: number | null;
  episode_number: number | null;
  duration: number;
  video_codec: string | null;
  audio_codec: string | null;
  width: number | null;
  height: number | null;
  thumbnail_path: string | null;
  poster_url: string | null;
  backdrop_url?: string | null;
  logo_url?: string | null;
  overview: string | null;
  genres?: string | null;
  year: number | null;
  subtitles_json: string;
  audio_tracks_json?: string;
  chapters_json?: string;
  added_at: string;
  position?: number;
  completed?: number;
  last_watched_at?: string | null;
  series_title?: string | null;
  series_poster?: string | null;
  series_backdrop?: string | null;
  series_logo?: string | null;
  versions?: MediaItem[];
}

export interface AppSettings {
  tmdbApiKey: string;
  onlineMetadata: boolean;
  autoPlayNext: boolean;
  minimizeToTray: boolean;
  defaultSubtitleLang: string;
  ephemeralSearch?: boolean;
  tgSeriesQuality?: '720' | '1080' | 'any';
  tgInclude4kMovies?: boolean;
  anilistToken?: string;
  traktClientId?: string;
  traktAccessToken?: string;
  downloadDir?: string;
  myCloudPins?: Record<string, string>;
  privatePins?: Record<string, string>;
  telegramPins?: Record<string, string>;
}

export interface ScanProgress {
  status: 'scanning' | 'probing' | 'metadata' | 'done' | 'error';
  total: number;
  processed: number;
  currentFile?: string;
  message?: string;
  paused?: boolean;
}

export interface WatchStats {
  totalSecondsWatched: number;
  moviesCompleted: number;
  episodesCompleted: number;
  seriesCompleted: number;
  topGenres: Array<{ genre: string; count: number }>;
  recentHistory: MediaItem[];
}

export interface UpdateStatus {
  status: 'checking' | 'available' | 'not-available' | 'downloading' | 'downloaded' | 'error';
  version?: string;
  percent?: number;
  message?: string;
}

export interface TelegramChannel {
  id: number;
  channel: string;
  title: string;
  category: FolderCategory;
  added_at: string;
}

export interface TelegramStatus {
  hasCredentials: boolean;
  authorized: boolean;
  user?: string;
}

export interface TelegramDialogItem {
  id: string;
  title: string;
  username?: string;
}

export interface TelegramBrowseEntry {
  msgId: number;
  fileName: string;
  title: string;
  mediaType: MediaType;
  category: MediaCategory;
  seasonNumber: number | null;
  episodeNumber: number | null;
  year: number | null;
  quality: number;
  duration: number;
  size: number;
  width: number | null;
  height: number | null;
  videoCodec: string;
  audioCodec: string;
  date: number;
  streamUrl: string;
  thumbnailUrl: string | null;
  sourceType?: 'telegram' | 'terabox';
  teraboxUrl?: string | null;
}

export interface TelegramBrowseResult {
  channel: string;
  title: string;
  items: TelegramBrowseEntry[];
  nextOffsetId: number | null;
  hasMore: boolean;
}

export interface LibraryData {
  continueWatching: MediaItem[];
  series: SeriesItem[];
  movies: MediaItem[];
  streams: MediaItem[];
  myList: MyListEntry[];
  profiles: Profile[];
  folders: LibraryFolder[];
  settings: AppSettings;
}

declare global {
  interface Window {
    bingeflix?: {
      getServerPort: () => Promise<number>;
      getLanInfo: () => Promise<{ port: number; urls: string[] }>;
      getLibrary: (profileId?: number) => Promise<LibraryData>;
      getProfiles: () => Promise<Profile[]>;
      createProfile: (
        name: string,
        avatarColor: string,
        isKids: boolean,
        pin: string | null
      ) => Promise<Profile>;
      updateProfile: (
        profileId: number,
        updates: { name?: string; avatar_color?: string; is_kids?: boolean; pin?: string | null }
      ) => Promise<Profile | null>;
      deleteProfile: (profileId: number) => Promise<boolean>;
      toggleMyList: (
        profileId: number,
        itemType: 'media' | 'series',
        itemId: number
      ) => Promise<boolean>;
      pickFolder: () => Promise<string | null>;
      addFolderAndScan: (folderPath: string, category: FolderCategory) => Promise<boolean>;
      removeFolder: (folderId: number) => Promise<boolean>;
      rescanLibrary: () => Promise<boolean>;
      rescanFolders: () => Promise<boolean>;
      syncTelegramChannels: () => Promise<boolean>;
      scanSingleFolder: (folderId: number) => Promise<boolean>;
      clearAndRescan: () => Promise<boolean>;
      pauseScan: () => Promise<boolean>;
      resumeScan: () => Promise<boolean>;
      stopScan: () => Promise<boolean>;
      fetchAllPosters: () => Promise<boolean>;
      getSeriesDetails: (
        seriesId: number,
        profileId?: number
      ) => Promise<{ series: SeriesItem | null; episodes: MediaItem[] }>;
      getMediaById: (mediaId: number, profileId?: number) => Promise<MediaItem | null>;
      updateProgress: (
        mediaId: number,
        position: number,
        duration: number,
        profileId?: number
      ) => Promise<boolean>;
      removeFromContinueWatching: (mediaId: number, profileId?: number) => Promise<boolean>;
      addStreamUrl: (title: string, url: string, category: MediaCategory) => Promise<MediaItem>;
      deleteMedia: (mediaId: number) => Promise<boolean>;
      deleteSeries: (seriesId: number) => Promise<boolean>;
      bulkUpdateCategory: (
        items: Array<{ type: 'media' | 'series'; id: number }>,
        category: MediaCategory
      ) => Promise<number>;
      bulkDeleteItems: (
        items: Array<{ type: 'media' | 'series'; id: number }>
      ) => Promise<number>;
      saveSettings: (partial: Partial<AppSettings>) => Promise<AppSettings>;
      searchFixMatch: (
        query: string,
        kind: 'movie' | 'series' | 'anime',
        provider?: 'all' | 'cinemeta' | 'imdb' | 'anilist' | 'tvmaze' | 'itunes'
      ) => Promise<MetadataCandidate[]>;
      applyFixMatch: (
        targetType: 'media' | 'series',
        targetId: number,
        meta: Record<string, unknown>
      ) => Promise<boolean>;
      searchOnlineSubtitles: (
        query: string,
        season?: number | null,
        episode?: number | null
      ) => Promise<OnlineSubtitle[]>;
      attachOnlineSubtitle: (
        mediaId: number,
        url: string,
        lang: string,
        label: string
      ) => Promise<SubtitleTrack[]>;
      onScanProgress: (callback: (progress: ScanProgress) => void) => () => void;
      getWatchStats: (profileId?: number) => Promise<WatchStats>;
      getAppVersion: () => Promise<string>;
      getStorageStats: () => Promise<{
        dbBytes: number;
        thumbnailsBytes: number;
        thumbnailCount: number;
        downloadsBytes: number;
        tempBytes?: number;
        downloadsDir: string;
      }>;
      cleanUnusedThumbnails: () => Promise<{ removed: number; freedBytes: number }>;
      cleanTempCache: () => Promise<{ removed: number; freedBytes: number }>;
      backupLibrary: () => Promise<{ ok: boolean; canceled?: boolean; path?: string }>;
      restoreLibrary: () => Promise<{ ok: boolean; canceled?: boolean; path?: string }>;
      cleanSingleEpisodeSeries: (profileId?: number) => Promise<{ removedSeries: number; removedEpisodes: number }>;
      arrOverview: (profileId?: number) => Promise<ArrOverview>;
      arrAddWishlist: (input: {
        profile_id?: number;
        imdb_id?: string | null;
        media_type: 'movie' | 'series';
        category?: 'movie' | 'series' | 'anime';
        title: string;
        year?: number | null;
        poster_url?: string | null;
        preferred_quality?: 'any' | '2160p' | '1080p' | '720p';
      }) => Promise<WishlistItem>;
      arrRemoveWishlist: (id: number) => Promise<boolean>;
      arrSetMonitored: (id: number, monitored: boolean) => Promise<boolean>;
      arrCheckNow: (profileId?: number) => Promise<ArrCheckResult>;
      arrReviewCandidate: (candidateId: number, accept: boolean) => Promise<boolean>;
      checkForUpdates: () => Promise<UpdateStatus>;
      downloadUpdate: () => Promise<boolean>;
      installUpdate: () => Promise<void>;
      onUpdateStatus: (callback: (status: UpdateStatus) => void) => () => void;
      tgStatus: () => Promise<TelegramStatus>;
      tgSendCode: (
        apiId: number,
        apiHash: string,
        phone: string
      ) => Promise<{ ok: boolean; error?: string }>;
      tgSignIn: (
        code: string,
        password?: string
      ) => Promise<{ ok: boolean; needsPassword?: boolean; error?: string }>;
      tgLogout: () => Promise<void>;
      tgGetChannels: () => Promise<TelegramChannel[]>;
      tgListDialogs: () => Promise<TelegramDialogItem[]>;
      tgAddChannel: (
        channel: string,
        category: FolderCategory
      ) => Promise<{ added: number; title: string }>;
      tgRemoveChannel: (id: number, channel: string) => Promise<boolean>;
      tgSearchChannels: (query: string) => Promise<{
        added: number;
        matched: number;
        ephemeralMovies?: MediaItem[];
        ephemeralSeries?: Array<{ series: SeriesItem; episodes: MediaItem[] }>;
      }>;
      tgBrowseChannel: (
        channel: string,
        options?: { query?: string; offsetId?: number; limit?: number; category?: FolderCategory }
      ) => Promise<TelegramBrowseResult>;
      tgFetchThumbs: (channel: string, msgIds: number[]) => Promise<Record<number, string>>;
      tgResolveTeraBox: (rawUrl: string) => Promise<{
        tbUri: string;
        fileName: string;
        thumbnailUrl: string | null;
      } | null>;
      tgImportMessages: (
        channel: string,
        msgIds: number[],
        category?: FolderCategory | MediaCategory
      ) => Promise<{ added: number; title: string }>;
      tgForwardRules: () => Promise<TelegramForwardRule[]>;
      tgAddForwardRule: (
        sourceChannel: string,
        sourceTitle: string,
        targetPeer: string
      ) => Promise<TelegramForwardRule>;
      tgToggleForwardRule: (id: number, enabled: boolean) => Promise<boolean>;
      tgDeleteForwardRule: (id: number) => Promise<boolean>;
      tgForwardMessages: (
        sourceChannel: string,
        msgIds: number[],
        targetPeer: string
      ) => Promise<{ forwarded: number; error?: string }>;
      tgForwardHistory: (
        sourceChannel: string,
        targetPeer: string,
        limit?: number
      ) => Promise<{ forwarded: number; error?: string }>;
      tgRunAutoForward: () => Promise<{ rulesChecked: number; forwarded: number }>;
      tbStatus: () => Promise<{
        connected: boolean;
        user?: string;
        quotaUsed?: number;
        quotaTotal?: number;
      }>;
      tbLogin: () => Promise<{
        connected: boolean;
        user?: string;
        quotaUsed?: number;
        quotaTotal?: number;
      }>;
      tbSetCookie: (ndus: string) => Promise<{
        connected: boolean;
        user?: string;
        quotaUsed?: number;
        quotaTotal?: number;
      }>;
      tbLogout: () => Promise<void>;
      tbListFolder: (dir?: string) => Promise<
        Array<{
          fsId: string;
          path: string;
          name: string;
          isDir: boolean;
          size: number;
          thumbnailUrl: string | null;
        }>
      >;
      tbSearchFiles: (query: string) => Promise<MediaItem[]>;
      tbImportFolder: (dir: string, category?: FolderCategory) => Promise<{ added: number }>;
      tbAddFile: (
        entry: {
          fsId: string;
          path: string;
          name: string;
          isDir: boolean;
          size: number;
          thumbnailUrl: string | null;
        },
        category?: FolderCategory
      ) => Promise<{ added: number }>;
      commitEphemeralMedia: (item: MediaItem) => Promise<MediaItem>;
      downloadMedia: (mediaId: number, customDir?: string) => Promise<{ localPath: string }>;
      getDownloadInfo: (
        mediaId: number
      ) => Promise<{ fileName: string; sizeBytes: number; targetDir: string }>;
      getDownloads: () => Promise<
        Array<{
          mediaId: number;
          title?: string;
          status: 'downloading' | 'paused' | 'done' | 'error' | 'stopped';
          percent: number;
          message?: string;
          localPath?: string;
        }>
      >;
      clearDownloads: () => Promise<{ cleared: number }>;
      pauseDownload: (mediaId: number) => Promise<boolean>;
      resumeDownload: (mediaId: number) => Promise<boolean>;
      stopDownload: (mediaId: number) => Promise<boolean>;
      onDownloadProgress: (
        callback: (p: {
          mediaId: number;
          title?: string;
          status: string;
          percent: number;
          message?: string;
          localPath?: string;
        }) => void
      ) => () => void;
    };
  }
}

export interface TelegramForwardRule {
  id: number;
  source_channel: string;
  source_title: string;
  target_peer: string;
  enabled: number;
  last_msg_id: number;
  forwarded_count: number;
  last_forwarded_at: string | null;
}

export interface WishlistItem {
  id: number;
  profile_id: number;
  imdb_id: string | null;
  media_type: 'movie' | 'series';
  category: 'movie' | 'series' | 'anime';
  title: string;
  year: number | null;
  poster_url: string | null;
  preferred_quality: 'any' | '2160p' | '1080p' | '720p';
  monitored: number;
  status: 'wanted' | 'fulfilled' | 'paused';
  added_at: string;
  fulfilled_at: string | null;
}

export interface ArrCandidate {
  id: number;
  profile_id: number;
  wishlist_id: number;
  wishlist_title?: string;
  channel: string;
  msg_id: number;
  raw_name: string;
  parsed_quality: number;
  season_number: number | null;
  episode_number: number | null;
  confidence: number;
  decision: 'accepted' | 'rejected' | 'pending_review';
  seen_at: string;
}

export interface ArrActivity {
  id: number;
  profile_id: number;
  wishlist_id: number | null;
  event: string;
  detail: string;
  created_at: string;
}

export interface ArrCheckResult {
  checkedChannels: number;
  newMessagesScanned: number;
  autoMatched: number;
  queuedForReview: number;
  skippedReason?: string;
}

export interface ArrOverview {
  wishlist: WishlistItem[];
  reviewQueue: ArrCandidate[];
  activity: ArrActivity[];
  cursors: Array<{ channel: string; last_msg_id: number; last_checked_at: string | null }>;
}

export function formatTime(seconds: number): string {
  if (!seconds || !Number.isFinite(seconds) || seconds < 0) return '0:00';
  const hrs = Math.floor(seconds / 3600);
  const mins = Math.floor((seconds % 3600) / 60);
  const secs = Math.floor(seconds % 60);
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${mins}:${String(secs).padStart(2, '0')}`;
}
