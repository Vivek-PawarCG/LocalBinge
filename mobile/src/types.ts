export type MobileTab = 'home' | 'collections' | 'search' | 'mylocalbinge';
export type HomePill = 'all' | 'series' | 'movies' | 'anime';

export interface MobileMediaItem {
  id: number;
  title: string;
  media_type: 'movie' | 'episode' | 'stream';
  category: 'movie' | 'series' | 'anime' | 'stream';
  stream_url: string;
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
}
