import { getAllMobileMedia, getSetting, setSetting, upsertMobileMedia } from './storage';
import { MobileMediaItem } from './types';

export interface CloudSyncPayload {
  telegram?: {
    api_id?: string;
    api_hash?: string;
    session?: string;
    user?: string;
  };
  items: Array<Omit<MobileMediaItem, 'id' | 'offline_uri'>>;
  updatedAt: string;
}

export async function pushToSupabase(
  supabaseUrl: string,
  anonKey: string,
  syncId: string,
  profileId: string
): Promise<number> {
  const base = supabaseUrl.trim().replace(/\/+$/, '');
  const key = anonKey.trim();
  const id = syncId.trim();
  if (!base || !key || !id) throw new Error('Supabase URL, Anon Key, and Sync ID are required.');

  const [apiId, apiHash, tgSess, tgUser, items] = await Promise.all([
    getSetting('tg_api_id'),
    getSetting('tg_api_hash'),
    getSetting('tg_session'),
    getSetting('tg_user'),
    getAllMobileMedia(profileId),
  ]);

  const cloudItems = items
    .filter((i) => i.stream_url && (/^tg:\/\//i.test(i.stream_url) || /^https?:\/\//i.test(i.stream_url)))
    .map(({ id: _id, offline_uri: _off, ...rest }) => rest);

  const payload: CloudSyncPayload = {
    telegram: tgSess ? { api_id: apiId, api_hash: apiHash, session: tgSess, user: tgUser } : undefined,
    items: cloudItems,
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
  return cloudItems.length;
}

export async function pullFromSupabase(
  supabaseUrl: string,
  anonKey: string,
  syncId: string,
  profileId: string
): Promise<{ imported: number; telegramRestored: boolean }> {
  const base = supabaseUrl.trim().replace(/\/+$/, '');
  const key = anonKey.trim();
  const id = syncId.trim();
  if (!base || !key || !id) throw new Error('Supabase URL, Anon Key, and Sync ID are required.');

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
    const text = await res.text();
    throw new Error(`Supabase pull failed (${res.status}): ${text}`);
  }

  const rows = (await res.json()) as Array<{ payload?: CloudSyncPayload }>;
  const payload = rows[0]?.payload;
  if (!payload) throw new Error('No cloud backup found for this Sync ID.');

  let telegramRestored = false;
  if (payload.telegram?.session && payload.telegram?.api_id && payload.telegram?.api_hash) {
    await Promise.all([
      setSetting('tg_api_id', String(payload.telegram.api_id)),
      setSetting('tg_api_hash', String(payload.telegram.api_hash)),
      setSetting('tg_session', String(payload.telegram.session)),
      setSetting('tg_user', String(payload.telegram.user || 'Telegram User')),
    ]);
    telegramRestored = true;
  }

  let imported = 0;
  for (const item of payload.items || []) {
    if (!item?.stream_url) continue;
    await upsertMobileMedia(
      {
        ...item,
        title: item.title || 'Untitled',
        media_type: item.media_type || 'movie',
        category: item.category || 'movie',
      },
      profileId
    );
    imported += 1;
  }

  return { imported, telegramRestored };
}
