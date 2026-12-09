import { getSeriesById, getSettings } from './db';
import { MediaItem } from './types';

const scrobbledKeys = new Set<string>();

export async function scrobbleIfCompleted(media: MediaItem, completed: boolean): Promise<void> {
  if (!completed) return;
  const key = `${media.id}:${media.season_number ?? 0}:${media.episode_number ?? 0}`;
  if (scrobbledKeys.has(key)) return;
  scrobbledKeys.add(key);

  const settings = getSettings();
  const series = media.series_id ? getSeriesById(media.series_id) : null;
  const title = series?.title || media.title;

  // AniList scrobble
  if (settings.anilistToken && (media.category === 'anime' || series?.category === 'anime')) {
    try {
      const searchRes = await fetch('https://graphql.anilist.co', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${settings.anilistToken}`,
        },
        body: JSON.stringify({
          query: 'query ($search: String) { Media(search: $search, type: ANIME) { id } }',
          variables: { search: title },
        }),
      });
      const searchJson = (await searchRes.json()) as { data?: { Media?: { id?: number } } };
      const mediaId = searchJson?.data?.Media?.id;
      if (mediaId) {
        await fetch('https://graphql.anilist.co', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${settings.anilistToken}`,
          },
          body: JSON.stringify({
            query:
              'mutation ($mediaId: Int, $progress: Int) { SaveMediaListEntry(mediaId: $mediaId, progress: $progress) { id } }',
            variables: { mediaId, progress: media.episode_number ?? 1 },
          }),
        });
      }
    } catch {
      // Non-fatal
    }
  }

  // Trakt scrobble
  if (settings.traktClientId && settings.traktAccessToken) {
    try {
      const isEp = media.media_type === 'episode';
      const payload = isEp
        ? {
            show: { title, year: series?.year ?? media.year ?? undefined },
            episode: { season: media.season_number ?? 1, number: media.episode_number ?? 1 },
            progress: 100,
          }
        : {
            movie: { title, year: media.year ?? undefined },
            progress: 100,
          };

      await fetch('https://api.trakt.tv/scrobble/stop', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'trakt-api-version': '2',
          'trakt-api-key': settings.traktClientId,
          Authorization: `Bearer ${settings.traktAccessToken}`,
        },
        body: JSON.stringify(payload),
      });
    } catch {
      // Non-fatal
    }
  }
}
