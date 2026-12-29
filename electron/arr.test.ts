import { describe, expect, it } from 'vitest';
import { scoreCandidateMatch } from './arr';

describe('scoreCandidateMatch', () => {
  it('auto-accepts exact movie title + matching year + preferred quality', () => {
    const res = scoreCandidateMatch(
      {
        title: 'Inception',
        year: 2010,
        media_type: 'movie',
        preferred_quality: '1080p',
      },
      'Inception.2010.1080p.BluRay.x265.mkv'
    );
    expect(res.confidence).toBeGreaterThanOrEqual(85);
    expect(res.quality).toBe(1080);
    expect(res.mediaType).toBe('movie');
  });

  it('penalizes year mismatch so wrong remakes do not auto-accept', () => {
    const res = scoreCandidateMatch(
      {
        title: 'Dune',
        year: 2021,
        media_type: 'movie',
        preferred_quality: 'any',
      },
      'Dune.1984.1080p.BluRay.mkv'
    );
    expect(res.confidence).toBeLessThan(85);
  });

  it('auto-accepts matching series episode and extracts season/episode', () => {
    const res = scoreCandidateMatch(
      {
        title: 'Severance',
        year: 2022,
        media_type: 'series',
        preferred_quality: '720p',
      },
      'Severance.S02E03.720p.WEB-DL.DDP5.1.mkv'
    );
    expect(res.confidence).toBeGreaterThanOrEqual(85);
    expect(res.mediaType).toBe('episode');
    expect(res.seasonNumber).toBe(2);
    expect(res.episodeNumber).toBe(3);
  });
});
