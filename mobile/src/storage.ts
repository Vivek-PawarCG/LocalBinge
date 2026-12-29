import * as SQLite from 'expo-sqlite';
import * as FileSystem from 'expo-file-system/legacy';
import { MobileMediaItem } from './types';

let db: SQLite.SQLiteDatabase | null = null;

export async function initMobileDb(): Promise<void> {
  if (db) return;
  db = await SQLite.openDatabaseAsync('localbinge_mobile.db');
  await db.execAsync(`
    PRAGMA journal_mode = WAL;
    CREATE TABLE IF NOT EXISTS media_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      profile_id TEXT NOT NULL DEFAULT '1',
      title TEXT NOT NULL,
      media_type TEXT NOT NULL,
      category TEXT NOT NULL,
      stream_url TEXT NOT NULL,
      offline_uri TEXT,
      poster_url TEXT,
      backdrop_url TEXT,
      overview TEXT,
      genres TEXT,
      year INTEGER,
      duration REAL NOT NULL DEFAULT 0,
      position REAL NOT NULL DEFAULT 0,
      in_my_list INTEGER NOT NULL DEFAULT 0,
      series_title TEXT,
      season_number INTEGER,
      episode_number INTEGER,
      added_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS kv_store (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );
  `);

  // Ensure every expected column exists on older installs before any migration/upsert
  const requiredCols: Array<[string, string]> = [
    ['profile_id', "TEXT NOT NULL DEFAULT '1'"],
    ['offline_uri', 'TEXT'],
    ['poster_url', 'TEXT'],
    ['backdrop_url', 'TEXT'],
    ['overview', 'TEXT'],
    ['genres', 'TEXT'],
    ['year', 'INTEGER'],
    ['duration', 'REAL NOT NULL DEFAULT 0'],
    ['position', 'REAL NOT NULL DEFAULT 0'],
    ['in_my_list', 'INTEGER NOT NULL DEFAULT 0'],
    ['series_title', 'TEXT'],
    ['season_number', 'INTEGER'],
    ['episode_number', 'INTEGER'],
    ['added_at', "TEXT NOT NULL DEFAULT ''"],
  ];

  const colsBefore = await db.getAllAsync<{ name: string }>('PRAGMA table_info(media_items)');
  const hadProfileId = colsBefore.some((c) => c.name === 'profile_id');
  const existingColNames = new Set(colsBefore.map((c) => c.name));

  for (const [colName, colDef] of requiredCols) {
    if (!existingColNames.has(colName)) {
      try {
        await db.execAsync(`ALTER TABLE media_items ADD COLUMN ${colName} ${colDef};`);
      } catch {
        // ignore if column already exists
      }
    }
  }

  // Rebuild table if upgrading from old schema that lacked profile_id (to replace UNIQUE(stream_url) with UNIQUE(profile_id, stream_url))
  if (!hadProfileId) {
    try {
      await db.execAsync('DROP TABLE IF EXISTS media_items_v2;');
      await db.execAsync(`
        CREATE TABLE media_items_v2 (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          profile_id TEXT NOT NULL DEFAULT '1',
          title TEXT NOT NULL,
          media_type TEXT NOT NULL,
          category TEXT NOT NULL,
          stream_url TEXT NOT NULL,
          offline_uri TEXT,
          poster_url TEXT,
          backdrop_url TEXT,
          overview TEXT,
          genres TEXT,
          year INTEGER,
          duration REAL NOT NULL DEFAULT 0,
          position REAL NOT NULL DEFAULT 0,
          in_my_list INTEGER NOT NULL DEFAULT 0,
          series_title TEXT,
          season_number INTEGER,
          episode_number INTEGER,
          added_at TEXT NOT NULL,
          UNIQUE(profile_id, stream_url)
        );
      `);
      await db.execAsync(`
        INSERT INTO media_items_v2 (
          id, profile_id, title, media_type, category, stream_url, offline_uri,
          poster_url, backdrop_url, overview, genres, year, duration, position,
          in_my_list, series_title, season_number, episode_number, added_at
        )
        SELECT
          id, COALESCE(profile_id, '1'), title, media_type, category, stream_url, offline_uri,
          poster_url, backdrop_url, overview, genres, year, duration, position,
          in_my_list, series_title, season_number, episode_number, COALESCE(added_at, '')
        FROM media_items;
      `);
      await db.execAsync('DROP TABLE media_items;');
      await db.execAsync('ALTER TABLE media_items_v2 RENAME TO media_items;');
    } catch {
      // Fallback: ensure composite unique index exists
    }
  }

  await db.execAsync(
    'CREATE UNIQUE INDEX IF NOT EXISTS idx_media_profile_url ON media_items(profile_id, stream_url);'
  );
}

function getDb(): SQLite.SQLiteDatabase {
  if (!db) throw new Error('Mobile DB not initialized');
  return db;
}

export async function getAllMobileMedia(profileId = '1'): Promise<MobileMediaItem[]> {
  return getDb().getAllAsync<MobileMediaItem>(
    'SELECT * FROM media_items WHERE profile_id = ? ORDER BY id DESC',
    [profileId]
  );
}

export async function upsertMobileMedia(
  item: Omit<MobileMediaItem, 'id' | 'position' | 'in_my_list'> & {
    position?: number;
    in_my_list?: number;
  },
  profileId = '1'
): Promise<MobileMediaItem> {
  const database = getDb();
  const now = new Date().toISOString();
  await database.runAsync(
    `INSERT INTO media_items (
      profile_id, title, media_type, category, stream_url, offline_uri, poster_url, backdrop_url,
      overview, genres, year, duration, position, in_my_list, series_title, season_number, episode_number, added_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(profile_id, stream_url) DO UPDATE SET
      title = excluded.title,
      category = excluded.category,
      offline_uri = COALESCE(excluded.offline_uri, media_items.offline_uri),
      poster_url = COALESCE(excluded.poster_url, media_items.poster_url),
      backdrop_url = COALESCE(excluded.backdrop_url, media_items.backdrop_url),
      overview = COALESCE(excluded.overview, media_items.overview),
      genres = COALESCE(excluded.genres, media_items.genres),
      year = COALESCE(excluded.year, media_items.year),
      duration = CASE WHEN excluded.duration > 0 THEN excluded.duration ELSE media_items.duration END,
      series_title = COALESCE(excluded.series_title, media_items.series_title),
      season_number = COALESCE(excluded.season_number, media_items.season_number),
      episode_number = COALESCE(excluded.episode_number, media_items.episode_number)`,
    [
      profileId,
      item.title,
      item.media_type,
      item.category,
      item.stream_url,
      item.offline_uri ?? null,
      item.poster_url ?? null,
      item.backdrop_url ?? null,
      item.overview ?? null,
      item.genres ?? null,
      item.year ?? null,
      item.duration || 0,
      item.position || 0,
      item.in_my_list || 0,
      item.series_title ?? null,
      item.season_number ?? null,
      item.episode_number ?? null,
      now,
    ]
  );
  const row = await database.getFirstAsync<MobileMediaItem>(
    'SELECT * FROM media_items WHERE profile_id = ? AND stream_url = ?',
    [profileId, item.stream_url]
  );
  if (!row) throw new Error('Failed to read inserted media');
  return row;
}

export async function updateMobileGroupMetadata(
  ids: number[],
  meta: {
    title?: string;
    series_title?: string | null;
    poster_url?: string | null;
    backdrop_url?: string | null;
    overview?: string | null;
    genres?: string | null;
    year?: number | null;
  }
): Promise<void> {
  if (ids.length === 0) return;
  const placeholders = ids.map(() => '?').join(',');
  await getDb().runAsync(
    `UPDATE media_items SET
      title = COALESCE(?, title),
      series_title = COALESCE(?, series_title),
      poster_url = COALESCE(?, poster_url),
      backdrop_url = COALESCE(?, backdrop_url),
      overview = COALESCE(?, overview),
      genres = COALESCE(?, genres),
      year = COALESCE(?, year)
    WHERE id IN (${placeholders})`,
    [
      meta.title ?? null,
      meta.series_title ?? null,
      meta.poster_url ?? null,
      meta.backdrop_url ?? null,
      meta.overview ?? null,
      meta.genres ?? null,
      meta.year ?? null,
      ...ids,
    ]
  );
}

export async function toggleMobileMyList(ids: number[], next: boolean): Promise<void> {
  if (ids.length === 0) return;
  const placeholders = ids.map(() => '?').join(',');
  await getDb().runAsync(
    `UPDATE media_items SET in_my_list = ? WHERE id IN (${placeholders})`,
    [next ? 1 : 0, ...ids]
  );
}

export async function saveMobileProgress(id: number, position: number, duration: number): Promise<void> {
  await getDb().runAsync('UPDATE media_items SET position = ?, duration = ? WHERE id = ?', [
    position,
    duration,
    id,
  ]);
}

export async function saveMobileOfflineUri(id: number, localUri: string): Promise<void> {
  await getDb().runAsync('UPDATE media_items SET offline_uri = ? WHERE id = ?', [localUri, id]);
}

async function deleteLocalFileIfOwned(uri?: string | null) {
  if (!uri || !FileSystem.documentDirectory) return;
  if (!uri.startsWith(FileSystem.documentDirectory)) return;
  try {
    await FileSystem.deleteAsync(uri, { idempotent: true });
  } catch {
    // ignore cleanup error
  }
}

export async function deleteMobileMediaIds(ids: number[]): Promise<void> {
  if (ids.length === 0) return;
  const placeholders = ids.map(() => '?').join(',');
  const rows = await getDb().getAllAsync<{ offline_uri: string | null }>(
    `SELECT offline_uri FROM media_items WHERE id IN (${placeholders})`,
    ids
  );
  for (const r of rows) {
    await deleteLocalFileIfOwned(r.offline_uri);
  }
  await getDb().runAsync(`DELETE FROM media_items WHERE id IN (${placeholders})`, ids);
}

export async function deleteMobileMedia(id: number): Promise<void> {
  await deleteMobileMediaIds([id]);
}

export async function updateMobileCategory(
  ids: number[],
  category: MobileMediaItem['category']
): Promise<void> {
  if (ids.length === 0) return;
  const placeholders = ids.map(() => '?').join(',');
  await getDb().runAsync(
    `UPDATE media_items SET category = ? WHERE id IN (${placeholders})`,
    [category, ...ids]
  );
}

export async function clearAllMobileMedia(profileId = '1'): Promise<void> {
  const rows = await getDb().getAllAsync<{ offline_uri: string | null }>(
    'SELECT offline_uri FROM media_items WHERE profile_id = ?',
    [profileId]
  );
  for (const r of rows) {
    await deleteLocalFileIfOwned(r.offline_uri);
  }
  await getDb().runAsync('DELETE FROM media_items WHERE profile_id = ?', [profileId]);
}

export async function getSetting(key: string): Promise<string> {
  const row = await getDb().getFirstAsync<{ value: string }>('SELECT value FROM kv_store WHERE key = ?', [key]);
  return row?.value ?? '';
}

export async function setSetting(key: string, value: string): Promise<void> {
  await getDb().runAsync(
    'INSERT INTO kv_store (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
    [key, value]
  );
}
