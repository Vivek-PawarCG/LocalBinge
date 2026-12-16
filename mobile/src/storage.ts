import * as SQLite from 'expo-sqlite';
import { MobileMediaItem } from './types';

let db: SQLite.SQLiteDatabase | null = null;

export async function initMobileDb(): Promise<void> {
  db = await SQLite.openDatabaseAsync('localbinge_mobile.db');
  await db.execAsync(`
    CREATE TABLE IF NOT EXISTS media_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      title TEXT NOT NULL,
      media_type TEXT NOT NULL,
      category TEXT NOT NULL,
      stream_url TEXT NOT NULL UNIQUE,
      offline_uri TEXT,
      poster_url TEXT,
      backdrop_url TEXT,
      overview TEXT,
      genres TEXT,
      year INTEGER,
      duration REAL DEFAULT 0,
      position REAL DEFAULT 0,
      in_my_list INTEGER DEFAULT 0,
      series_title TEXT,
      season_number INTEGER,
      episode_number INTEGER
    );
    CREATE TABLE IF NOT EXISTS kv_store (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );
  `);
}

function getDb(): SQLite.SQLiteDatabase {
  if (!db) throw new Error('Mobile DB not initialized');
  return db;
}

export async function getAllMobileMedia(): Promise<MobileMediaItem[]> {
  return getDb().getAllAsync<MobileMediaItem>('SELECT * FROM media_items ORDER BY id DESC');
}

export async function upsertMobileMedia(
  item: Omit<MobileMediaItem, 'id' | 'position' | 'in_my_list'>
): Promise<MobileMediaItem> {
  const database = getDb();
  await database.runAsync(
    `INSERT INTO media_items (
      title, media_type, category, stream_url, offline_uri,
      poster_url, backdrop_url, overview, genres, year,
      duration, series_title, season_number, episode_number
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(stream_url) DO UPDATE SET
      title = excluded.title,
      poster_url = COALESCE(excluded.poster_url, media_items.poster_url),
      backdrop_url = COALESCE(excluded.backdrop_url, media_items.backdrop_url),
      overview = COALESCE(excluded.overview, media_items.overview),
      genres = COALESCE(excluded.genres, media_items.genres),
      year = COALESCE(excluded.year, media_items.year)`,
    [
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
      item.series_title ?? null,
      item.season_number ?? null,
      item.episode_number ?? null,
    ]
  );
  const row = await database.getFirstAsync<MobileMediaItem>(
    'SELECT * FROM media_items WHERE stream_url = ?',
    [item.stream_url]
  );
  if (!row) throw new Error('Failed to read inserted media');
  return row;
}

export async function toggleMobileMyList(id: number, next: boolean): Promise<void> {
  await getDb().runAsync('UPDATE media_items SET in_my_list = ? WHERE id = ?', [next ? 1 : 0, id]);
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

export async function deleteMobileMedia(id: number): Promise<void> {
  await getDb().runAsync('DELETE FROM media_items WHERE id = ?', [id]);
}

export async function clearAllMobileMedia(): Promise<void> {
  await getDb().runAsync('DELETE FROM media_items');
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
