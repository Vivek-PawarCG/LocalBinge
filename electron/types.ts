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
  // Joined fields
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
