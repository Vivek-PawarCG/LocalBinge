import { describe, expect, it } from 'vitest';
import {
  cleanMobileTitle,
  detectMobileQuality,
  groupMobileLibrary,
  isCombinedOrSplit,
  parseMobileFilename,
  verifyProfilePin,
} from '../mobile/src/utils';
import {
  isDiskwalaUrl,
  isTeraBoxUrl,
  resolveMobileStreamUrl,
} from '../mobile/src/resolvers';

describe('mobile filename cleaning & parsing', () => {
  it('strips @channel prefixes and release tags', () => {
    expect(cleanMobileTitle('@MC_4U - - Heart Beat.mkv')).toBe('Heart Beat');
    expect(cleanMobileTitle('@MC 4U -Aarya.mkv')).toBe('Aarya');
    expect(cleanMobileTitle('Join @MoviesHub | Panchayat.mp4')).toBe('Panchayat');
    expect(cleanMobileTitle('Inception (2010) 1080p BluRay x265.mkv')).toBe('Inception');
  });

  it('parses episodes, anime, and movies accurately', () => {
    const ep = parseMobileFilename('@MC_4U - - Mirzapur S02E05 720p.mkv');
    expect(ep.mediaType).toBe('episode');
    expect(ep.seriesTitle).toBe('Mirzapur');
    expect(ep.seasonNumber).toBe(2);
    expect(ep.episodeNumber).toBe(5);
    expect(ep.category).toBe('series');

    const anime = parseMobileFilename('Solo Leveling S01E01 Crunchyroll Dubbed 720p.mkv');
    expect(anime.category).toBe('anime');

    const movie = parseMobileFilename('Interstellar (2014) 1080p.mp4');
    expect(movie.mediaType).toBe('movie');
    expect(movie.year).toBe(2014);
  });

  it('filters combined packs and split movie parts', () => {
    expect(isCombinedOrSplit('WandaVision S01E01-04 720p.mkv')).toBe(true);
    expect(isCombinedOrSplit('Show S01 COMPLETE.mkv')).toBe(true);
    expect(isCombinedOrSplit('Movie part001.mp4')).toBe(true);
    expect(isCombinedOrSplit('Show S01E03 720p.mkv')).toBe(false);
  });
});

describe('mobile profile PIN verification', () => {
  it('allows unlocked profiles and validates 4-digit PINs', () => {
    expect(verifyProfilePin({ id: '1', name: 'Kids', color: '#2563eb' }, '')).toBe(true);
    expect(verifyProfilePin({ id: '2', name: 'Vivek', color: '#E50914', pin: '1234' }, '1234')).toBe(true);
    expect(verifyProfilePin({ id: '2', name: 'Vivek', color: '#E50914', pin: '1234' }, '0000')).toBe(false);
  });
});

describe('mobile stream URL detection & resolution', () => {
  it('detects TeraBox and Diskwala hosts', () => {
    expect(isTeraBoxUrl('https://terabox.com/s/1abc')).toBe(true);
    expect(isTeraBoxUrl('https://1024tera.com/s/1abc')).toBe(true);
    expect(isTeraBoxUrl('https://example.com/video.mp4')).toBe(false);

    expect(isDiskwalaUrl('https://www.diskwala.com/app/6b1fcf98d1b63d653e00191b')).toBe(true);
    expect(isDiskwalaUrl('https://diskwala.com/file/abc')).toBe(true);
    expect(isDiskwalaUrl('https://youtube.com/watch?v=123')).toBe(false);
  });

  it('resolves Google Drive and direct MP4 URLs', async () => {
    const drive = await resolveMobileStreamUrl(
      'https://drive.google.com/file/d/1AbCDefGhIjk/view?usp=sharing',
      'My Movie'
    );
    expect(drive.streamUrl).toBe('https://drive.google.com/uc?export=download&id=1AbCDefGhIjk');
    expect(drive.title).toBe('My Movie');

    const direct = await resolveMobileStreamUrl('https://cdn.example.com/movie.mp4', 'Direct Film');
    expect(direct.streamUrl).toBe('https://cdn.example.com/movie.mp4');
  });
});

describe('mobile library grouping', () => {
  it('groups episodes into 1 Series card and multi-quality movies into 1 Movie card', () => {
    const grouped = groupMobileLibrary([
      {
        id: 1,
        title: 'The Good Doctor S01E02',
        media_type: 'episode',
        category: 'series',
        stream_url: 'tg://ch/2',
        series_title: 'The Good Doctor',
        season_number: 1,
        episode_number: 2,
        duration: 2400,
        position: 0,
        in_my_list: 0,
      },
      {
        id: 2,
        title: 'The Good Doctor S01E01',
        media_type: 'episode',
        category: 'series',
        stream_url: 'tg://ch/1',
        series_title: 'The Good Doctor',
        season_number: 1,
        episode_number: 1,
        duration: 2400,
        position: 120,
        in_my_list: 1,
      },
      {
        id: 3,
        title: 'Inception 720p.mkv',
        media_type: 'movie',
        category: 'movie',
        stream_url: 'tg://ch/3',
        year: 2010,
        duration: 7200,
        position: 0,
        in_my_list: 0,
      },
      {
        id: 4,
        title: 'Inception 1080p.mkv',
        media_type: 'movie',
        category: 'movie',
        stream_url: 'tg://ch/4',
        year: 2010,
        duration: 7200,
        position: 0,
        in_my_list: 0,
      },
    ]);

    expect(grouped).toHaveLength(2);
    const series = grouped.find((g) => g.isSeries)!;
    expect(series.title).toBe('The Good Doctor');
    expect(series.episodes).toHaveLength(2);
    expect(series.episodes[0].episode_number).toBe(1);
    expect(series.in_my_list).toBe(1);

    const movie = grouped.find((g) => !g.isSeries)!;
    expect(movie.title).toBe('Inception');
    expect(movie.versions).toHaveLength(2);
    expect(detectMobileQuality(movie.primaryItem.title)).toBe(1080);
  });
});
