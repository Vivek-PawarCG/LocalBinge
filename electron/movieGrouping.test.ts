import { describe, expect, it } from 'vitest';
import { cleanName } from './scanner';
import { groupMoviesByTitle } from '../src/utils/movieGrouping';
import type { MediaItem } from '../src/types';

function mkMovie(partial: Partial<MediaItem> & { id: number; title: string }): MediaItem {
  return {
    series_id: null,
    folder_id: null,
    file_path: `/movies/${partial.id}.mkv`,
    stream_url: null,
    media_type: 'movie',
    category: 'movie',
    season_number: null,
    episode_number: null,
    duration: 7200,
    video_codec: 'h264',
    audio_codec: 'aac',
    width: null,
    height: null,
    thumbnail_path: null,
    poster_url: null,
    backdrop_url: null,
    logo_url: null,
    overview: null,
    genres: null,
    year: null,
    subtitles_json: '[]',
    added_at: '2026-01-01T00:00:00Z',
    ...partial,
  };
}

describe('Phase 4 duplicate movie grouping & cleanName', () => {
  it('cleans underscore-joined @channel Telegram filenames without wiping title', () => {
    expect(
      cleanName('@Movie_Time_GURU_Peddi_2026_720p_#HEVC_HDCAM_South_Movies')
    ).toBe('Peddi');
    expect(
      cleanName('[@Movie_Time_GURU] Avengers Doomsday (2026) 480p V')
    ).toContain('Avengers Doomsday');
  });

  it('merges 4 raw @Movie_Time_GURU_Peddi_2026_* copies into 1 card', () => {
    const movies = [
      mkMovie({ id: 1, title: '@Movie_Time_GURU_Peddi_2026_480p_HDCAM_South_Movies', height: 480 }),
      mkMovie({ id: 2, title: '@Movie_Time_GURU_Peddi_2026_720p_#HEVC_HDCAM_South_Movies', height: 720 }),
      mkMovie({ id: 3, title: '@Movie_Time_GURU_Peddi_2026_720p_HDCAM_South_Movies', height: 720 }),
      mkMovie({ id: 4, title: '@Movie_Time_GURU_Peddi_2026_1080p_HDCAM_South_Movies', height: 1080 }),
    ];
    const grouped = groupMoviesByTitle(movies);
    expect(grouped).toHaveLength(1);
    expect(grouped[0].id).toBe(4); // prefers 1080p primary
    expect(grouped[0].versions).toHaveLength(3); // 1080p, 720p, 480p deduplicated
  });

  it('merges cards with missing year or matching remote poster/logo URL', () => {
    const movies = [
      mkMovie({
        id: 10,
        title: 'Scene',
        year: 2026,
        logo_url: 'https://images.metahub.space/logo/medium/tt123456/img',
      }),
      mkMovie({
        id: 11,
        title: 'SCENE',
        year: null,
        logo_url: 'https://images.metahub.space/logo/medium/tt123456/img',
      }),
      mkMovie({
        id: 12,
        title: 'Scene 2026 Hindi',
        year: 2026,
        poster_url: 'https://images.metahub.space/poster/small/tt123456/img',
        logo_url: 'https://images.metahub.space/logo/medium/tt123456/img',
      }),
      mkMovie({
        id: 20,
        title: 'Sense and Sensibility',
        year: 1995,
        poster_url: 'https://images.metahub.space/poster/small/tt0114388/img',
      }),
      mkMovie({
        id: 21,
        title: 'Sense and Sensibility (1995)',
        year: null,
        poster_url: 'https://images.metahub.space/poster/small/tt0114388/img',
      }),
    ];
    const grouped = groupMoviesByTitle(movies);
    expect(grouped).toHaveLength(2);
  });
});
