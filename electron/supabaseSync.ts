import {
  getAllSeries,
  getMovies,
  getSeriesEpisodes,
  getStreams,
  getTelegramConfig,
  saveTelegramConfig,
  updateSeriesMetadata,
  upsertMediaItem,
  upsertSeries,
} from './db';

export interface DesktopCloudItem {
  title: string;
  media_type: 'movie' | 'episode' | 'stream';
  category: 'movie' | 'series' | 'anime' | 'stream';
  stream_url: string;
  poster_url?: string | null;
  backdrop_url?: string | null;
  overview?: string | null;
  genres?: string | null;
  year?: number | null;
  duration: number;
  position: number;
  series_title?: string | null;
  season_number?: number | null;
  episode_number?: number | null;
}

export interface DesktopCloudPayload {
  telegram?: {
    api_id?: string;
    api_hash?: string;
    session?: string;
    user?: string;
  };
  items: DesktopCloudItem[];
  updatedAt: string;
}

export async function pushDesktopToSupabase(
  supabaseUrl: string,
  anonKey: string,
  syncId: string,
  profileId = 1
): Promise<{ pushed: number }> {
  const base = supabaseUrl.trim().replace(/\/+$/, '');
  const key = anonKey.trim();
  const id = syncId.trim();
  if (!base || !key || !id) {
    throw new Error('Supabase URL, Anon Key, and Sync ID are required.');
  }

  const tg = getTelegramConfig();
  const items: DesktopCloudItem[] = [];

  for (const m of [...getMovies(profileId), ...getStreams(profileId)]) {
    const url = m.stream_url || '';
    if (!/^tg:\/\//i.test(url) && !/^https?:\/\//i.test(url)) continue;
    items.push({
      title: m.title,
      media_type: m.media_type === 'stream' ? 'stream' : 'movie',
      category: m.category,
      stream_url: url,
      poster_url: m.poster_url,
      backdrop_url: m.backdrop_url,
      overview: m.overview,
      genres: m.genres,
      year: m.year,
      duration: m.duration || 0,
      position: m.position || 0,
    });
  }

  for (const s of getAllSeries(profileId)) {
    const eps = getSeriesEpisodes(s.id, profileId);
    for (const ep of eps) {
      const url = ep.stream_url || '';
      if (!/^tg:\/\//i.test(url) && !/^https?:\/\//i.test(url)) continue;
      items.push({
        title: ep.title,
        media_type: 'episode',
        category: s.category === 'anime' ? 'anime' : 'series',
        stream_url: url,
        poster_url: s.poster_url || ep.poster_url,
        backdrop_url: s.backdrop_url || s.poster_url,
        overview: s.overview || ep.overview,
        genres: s.genres,
        year: s.year,
        duration: ep.duration || 0,
        position: ep.position || 0,
        series_title: s.title,
        season_number: ep.season_number || 1,
        episode_number: ep.episode_number || 1,
      });
    }
  }

  const payload: DesktopCloudPayload = {
    telegram: tg.session
      ? {
          api_id: tg.apiId ? String(tg.apiId) : undefined,
          api_hash: tg.apiHash || undefined,
          session: tg.session,
          user: 'Desktop User',
        }
      : undefined,
    items,
    updatedAt: new Date().toISOString(),
  };

  const res = await fetch(`${base}/rest/v1/localbinge_sync`, {
    method: 'POST',
    headers: {
      apikey: key,
      Authorization: `Bearer ${key}`,
      'Content-Type': 'application/json',
      Prefer: 'resolution=merge-duplicates',
    },
    body: JSON.stringify({ sync_id: id, payload, updated_at: new Date().toISOString() }),
  });

  if (!res.ok) {
    const text = await res.text();
    throw new Error(`Supabase push failed (${res.status}): ${text}`);
  }

  return { pushed: items.length };
}

export async function pullDesktopFromSupabase(
  supabaseUrl: string,
  anonKey: string,
  syncId: string
): Promise<{ imported: number }> {
  const base = supabaseUrl.trim().replace(/\/+$/, '');
  const key = anonKey.trim();
  const id = syncId.trim();
  if (!base || !key || !id) {
    throw new Error('Supabase URL, Anon Key, and Sync ID are required.');
  }

  const res = await fetch(
    `${base}/rest/v1/localbinge_sync?sync_id=eq.${encodeURIComponent(id)}&select=payload`,
    {
      headers: {
        apikey: key,
        Authorization: `Bearer ${key}`,
      },
    }
  );
  if (!res.ok) {
    throw new Error(`Supabase pull failed (${res.status})`);
  }
  const rows = (await res.json()) as Array<{ payload?: DesktopCloudPayload }>;
  const payload = rows[0]?.payload;
  if (!payload) throw new Error('No cloud backup found for this Sync ID.');

  if (payload.telegram?.api_id && payload.telegram?.api_hash && payload.telegram?.session) {
    saveTelegramConfig({
      apiId: parseInt(payload.telegram.api_id, 10),
      apiHash: payload.telegram.api_hash,
      session: payload.telegram.session,
    });
  }

  let imported = 0;
  for (const item of payload.items || []) {
    let seriesId: number | null = null;
    if (item.media_type === 'episode' && item.series_title) {
      const s = upsertSeries({
        title: item.series_title,
        cleanTitle: item.series_title,
        category: item.category === 'anime' ? 'anime' : 'series',
      });
      updateSeriesMetadata(s.id, {
        poster_url: item.poster_url || null,
        backdrop_url: item.backdrop_url || null,
        overview: item.overview || null,
        genres: item.genres || null,
        year: item.year || null,
      });
      seriesId = s.id;
    }
    upsertMediaItem({
      series_id: seriesId,
      folder_id: null,
      title: item.title,
      file_path: item.stream_url,
      stream_url: item.stream_url,
      media_type: item.media_type,
      category: item.category,
      season_number: item.season_number ?? null,
      episode_number: item.episode_number ?? null,
      duration: item.duration || 0,
      video_codec: 'h264',
      audio_codec: 'aac',
      width: null,
      height: null,
      thumbnail_path: null,
      poster_url: item.poster_url ?? null,
      backdrop_url: item.backdrop_url ?? null,
      overview: item.overview ?? null,
      genres: item.genres ?? null,
      year: item.year ?? null,
      subtitles_json: '[]',
    });
    imported += 1;
  }

  return { imported };
}
