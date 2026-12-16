import { describe, expect, it } from 'vitest';
import { cleanName, parseMediaPath } from './scanner';
import { detectQualityBucket, isCombinedSeriesFile, isSplitMoviePart } from './telegram';

describe('cleanName', () => {
  it('strips unclosed brackets and release/audio junk', () => {
    expect(cleanName('Yaanai DS4K [ TVDL')).toBe('Yaanai');
    expect(cleanName('Cult DS4K')).toBe('Cult');
    expect(cleanName('Jailer 2 DS4K [Hind')).toBe('Jailer 2');
    expect(cleanName('Van Wilder UNRATED [')).toBe('Van Wilder');
    expect(cleanName('Opus [ DDP 5 1 +')).toBe('Opus');
    expect(cleanName('The Furious A K A Huo zhe yan')).toBe('The Furious');
    expect(cleanName('Dhindora ( ) 1080')).toBe('Dhindora');
    expect(cleanName('Voltron Exclusive Trailer')).toBe('Voltron');
    expect(cleanName('Pyaasa 128Kbps')).toBe('Pyaasa');
    expect(cleanName('Clayface HDTC')).toBe('Clayface');
    expect(cleanName('Good Will Hunting VCDRip 25Fps MPEG')).toBe('Good Will Hunting');
    expect(cleanName('Ringing Bell 480i NTSC DVD MPEG')).toBe('Ringing Bell');
    expect(cleanName('APDBug Laapataa Ladies')).toBe('Laapataa Ladies');
    expect(cleanName('Parasakthi UnCensored Version')).toBe('Parasakthi');
  });

  it('strips leading Telegram @channel tags and dashes', () => {
    expect(cleanName('@MC_4U - - Heart Beat')).toBe('Heart Beat');
    expect(cleanName('@MC 4U - - Kaala Paani')).toBe('Kaala Paani');
    expect(cleanName('@MC 4U -Aarya')).toBe('Aarya');
    expect(cleanName('@MC_4U -Muthu Alias Kaattaan')).toBe('Muthu Alias Kaattaan');
    expect(cleanName('Join @MoviesHub_Official | Panchayat')).toBe('Panchayat');
  });

  it('preserves numeric movie titles like 1941 and 1917', () => {
    expect(cleanName('1941 (1979) 1080p BluRay x265 HEVC [Hindi NF HE-AAC 2.0')).toBe('1941');
    expect(cleanName('1917 (2019) 1080p BluRay')).toBe('1917');
  });
});

describe('parseMediaPath', () => {
  it('parses episodes with underscore or dot separators', () => {
    const a = parseMediaPath('IMDb/WandaVision_S01E03_Now_in_Color_6CH.mkv', 'IMDb', 'auto');
    expect(a.mediaType).toBe('episode');
    expect(a.seriesTitle).toBe('WandaVision');
    expect(a.seasonNumber).toBe(1);
    expect(a.episodeNumber).toBe(3);

    const b = parseMediaPath('IMDb/WandaVision_S01E09_DDP.mkv', 'IMDb', 'auto');
    expect(b.mediaType).toBe('episode');
    expect(b.seriesTitle).toBe('WandaVision');
    expect(b.episodeNumber).toBe(9);
  });

  it('detects season packs as series episodes', () => {
    const pack = parseMediaPath('IMDb/WandaVision S01 01 05 COMPLETE 6CH.mkv', 'IMDb', 'auto');
    expect(pack.mediaType).toBe('episode');
    expect(pack.seriesTitle).toBe('WandaVision');
    expect(pack.seasonNumber).toBe(1);
  });
});

describe('telegram filters', () => {
  it('identifies combined/season-pack series files', () => {
    expect(isCombinedSeriesFile('WandaVision S01 01 05 COMPLETE 6CH.mkv')).toBe(true);
    expect(isCombinedSeriesFile('Pride & Prejudice (2026) S01 COMBINED 720p.mkv')).toBe(true);
    expect(isCombinedSeriesFile('WandaVision S01E01-03 720p.mkv')).toBe(true);
    expect(isCombinedSeriesFile('WandaVision S01E03 720p.mkv')).toBe(false);
  });

  it('identifies split movie part files', () => {
    expect(isSplitMoviePart('Agneepath part001.mkv')).toBe(true);
    expect(isSplitMoviePart('Devdas part002.mp4')).toBe(true);
    expect(isSplitMoviePart('Housefull 2 part 1.mkv')).toBe(true);
    expect(isSplitMoviePart('Agneepath.mkv')).toBe(false);
  });

  it('detects quality buckets from filename or height', () => {
    expect(detectQualityBucket('Movie.2024.1080p.WEB-DL.mkv', null)).toBe(1080);
    expect(detectQualityBucket('Show.S01E01.720p.x265.mkv', null)).toBe(720);
    expect(detectQualityBucket('Movie.2024.2160p.4K.mkv', null)).toBe(2160);
    expect(detectQualityBucket('video.mp4', 720)).toBe(720);
  });
});
