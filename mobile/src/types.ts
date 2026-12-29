export type MobileTab = 'home' | 'collections' | 'search' | 'mylocalbinge';
export type HomePill = 'all' | 'series' | 'movies' | 'anime' | 'mylist';

export interface MobileMediaItem {
  id: number;
  profile_id?: string;
  title: string;
  media_type: 'movie' | 'episode' | 'stream';
  category: 'movie' | 'series' | 'anime' | 'stream' | 'private';
  stream_url: string;
  stream_headers?: Record<string, string>;
  is_hls?: boolean;
  offline_uri?: string | null;
  poster_url?: string | null;
  backdrop_url?: string | null;
  overview?: string | null;
  genres?: string | null;
  year?: number | null;
  duration: number;
  position: number;
  in_my_list: number;
  series_title?: string | null;
  season_number?: number | null;
  episode_number?: number | null;
  added_at?: string;
}

export interface MobileGroupedItem {
  key: string;
  isSeries: boolean;
  title: string;
  category: MobileMediaItem['category'];
  poster_url?: string | null;
  backdrop_url?: string | null;
  overview?: string | null;
  genres?: string | null;
  year?: number | null;
  in_my_list: number;
  position: number;
  duration: number;
  offline_uri?: string | null;
  primaryItem: MobileMediaItem;
  episodes: MobileMediaItem[];
  versions: MobileMediaItem[];
}
