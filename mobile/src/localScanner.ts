import * as FileSystem from 'expo-file-system/legacy';
import { fetchMobileMetadata } from './resolvers';
import { upsertMobileMedia } from './storage';
import { parseMobileFilename } from './utils';

const VIDEO_EXTS = ['.mp4', '.mkv', '.avi', '.mov', '.webm', '.m4v'];

function extractFileNameFromSafUri(uri: string): string {
  try {
    const decoded = decodeURIComponent(uri);
    const tail = decoded.split('/').pop() || decoded.split(':').pop() || 'video.mp4';
    return tail;
  } catch {
    return 'video.mp4';
  }
}

export async function scanLocalPhoneFolder(
  profileId: string,
  onProgress?: (msg: string) => void
): Promise<number> {
  const perm = await FileSystem.StorageAccessFramework.requestDirectoryPermissionsAsync();
  if (!perm.granted || !perm.directoryUri) {
    return 0;
  }

  onProgress?.('Reading local phone folder...');
  const videoUris: Array<{ uri: string; fileName: string }> = [];
  const queue: string[] = [perm.directoryUri];

  while (queue.length > 0 && videoUris.length < 500) {
    const dirUri = queue.shift()!;
    let entries: string[] = [];
    try {
      entries = await FileSystem.StorageAccessFramework.readDirectoryAsync(dirUri);
    } catch {
      continue;
    }

    for (const entryUri of entries) {
      const fileName = extractFileNameFromSafUri(entryUri);
      const lower = fileName.toLowerCase();
      if (VIDEO_EXTS.some((ext) => lower.endsWith(ext))) {
        videoUris.push({ uri: entryUri, fileName });
      } else if (!lower.includes('.')) {
        // Likely a subfolder
        queue.push(entryUri);
      }
    }
  }

  if (videoUris.length === 0) {
    onProgress?.('No video files found in selected folder.');
    return 0;
  }

  const metaCache = new Map<string, Awaited<ReturnType<typeof fetchMobileMetadata>>>();
  let added = 0;

  for (let i = 0; i < videoUris.length; i++) {
    const { uri, fileName } = videoUris[i];
    const parsed = parseMobileFilename(fileName, 'auto');
    const query = parsed.seriesTitle || parsed.title;
    const kind = parsed.mediaType === 'episode' ? 'series' : 'movie';
    const cacheKey = `${kind}:${query.toLowerCase()}`;

    onProgress?.(`Importing ${i + 1} / ${videoUris.length}: ${parsed.title}...`);

    if (!metaCache.has(cacheKey)) {
      metaCache.set(cacheKey, await fetchMobileMetadata(query, kind));
    }
    const meta = metaCache.get(cacheKey) || null;

    await upsertMobileMedia(
      {
        title: parsed.title,
        media_type: parsed.mediaType,
        category: parsed.category,
        stream_url: uri,
        offline_uri: uri,
        poster_url: meta?.poster_url || null,
        backdrop_url: meta?.backdrop_url || null,
        overview: meta?.overview || null,
        genres: meta?.genres || null,
        year: meta?.year || parsed.year,
        duration: 0,
        series_title: parsed.seriesTitle,
        season_number: parsed.seasonNumber,
        episode_number: parsed.episodeNumber,
      },
      profileId
    );
    added += 1;
  }

  return added;
}
