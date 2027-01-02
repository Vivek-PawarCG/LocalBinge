import fs from 'node:fs';
import path from 'node:path';
import initSqlJs, { Database as SqlJsDatabase } from 'sql.js';
import {
  AppSettings,
  LibraryFolder,
  MediaCategory,
  MediaItem,
  MediaType,
  MyListEntry,
  Profile,
  SeriesItem,
  SubtitleTrack,
  TelegramChannel,
  WatchStats,
} from './types';

let db: SqlJsDatabase | null = null;
let dbFilePath = '';

export function getDbFilePath(): string {
  return dbFilePath;
}

export function exportDatabaseBuffer(): Buffer | null {
  if (!db) return null;
  return Buffer.from(db.export());
}

export async function restoreDatabaseFromFile(srcPath: string): Promise<void> {
  const fileBuffer = fs.readFileSync(srcPath);
  const SQL = await initSqlJs();
  const candidate = new SQL.Database(fileBuffer);
  try {
    const check = candidate.exec(
      "SELECT name FROM sqlite_master WHERE type='table' AND name='media_items'"
    );
    if (!check.length || !check[0].values.length) {
      candidate.close();
      throw new Error('Selected file is not a valid LocalBinge library database.');
    }
    if (db) {
      try {
        db.close();
      } catch {
        // ignore
      }
    }
    db = candidate;
    if (dbFilePath) {
      fs.writeFileSync(dbFilePath, fileBuffer);
    }
  } catch (err) {
    try {
      candidate.close();
    } catch {
      // ignore
    }
    throw err;
  }
}

export async function initDatabase(userDataDir: string): Promise<void> {
  fs.mkdirSync(userDataDir, { recursive: true });
  dbFilePath = path.join(userDataDir, 'bingeflix.db');

  const SQL = await initSqlJs();
  if (fs.existsSync(dbFilePath)) {
    const fileBuffer = fs.readFileSync(dbFilePath);
    db = new SQL.Database(fileBuffer);
  } else {
    db = new SQL.Database();
  }

  db.run(`
    PRAGMA foreign_keys = ON;

    CREATE TABLE IF NOT EXISTS folders (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      path TEXT NOT NULL UNIQUE,
      category TEXT NOT NULL DEFAULT 'auto',
      added_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS series (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      title TEXT NOT NULL,
      clean_title TEXT NOT NULL,
      category TEXT NOT NULL DEFAULT 'series',
      poster_url TEXT,
      backdrop_url TEXT,
      overview TEXT,
      genres TEXT,
      year INTEGER,
      rating REAL,
      total_episodes INTEGER,
      metadata_source TEXT,
      updated_at TEXT NOT NULL,
      UNIQUE(clean_title, category)
    );

    CREATE TABLE IF NOT EXISTS media_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      series_id INTEGER REFERENCES series(id) ON DELETE CASCADE,
      folder_id INTEGER REFERENCES folders(id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      file_path TEXT NOT NULL UNIQUE,
      stream_url TEXT,
      media_type TEXT NOT NULL,
      category TEXT NOT NULL,
      season_number INTEGER,
      episode_number INTEGER,
      duration REAL NOT NULL DEFAULT 0,
      video_codec TEXT,
      audio_codec TEXT,
      width INTEGER,
      height INTEGER,
      thumbnail_path TEXT,
      poster_url TEXT,
      overview TEXT,
      year INTEGER,
      subtitles_json TEXT NOT NULL DEFAULT '[]',
      added_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS watch_history (
      media_id INTEGER PRIMARY KEY REFERENCES media_items(id) ON DELETE CASCADE,
      position REAL NOT NULL DEFAULT 0,
      duration REAL NOT NULL DEFAULT 0,
      completed INTEGER NOT NULL DEFAULT 0,
      last_watched_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS profiles (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      avatar_color TEXT NOT NULL DEFAULT '#e50914',
      is_kids INTEGER NOT NULL DEFAULT 0,
      pin TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS my_list (
      profile_id INTEGER NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
      item_type TEXT NOT NULL,
      item_id INTEGER NOT NULL,
      added_at TEXT NOT NULL,
      PRIMARY KEY (profile_id, item_type, item_id)
    );

    CREATE TABLE IF NOT EXISTS telegram_channels (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      channel TEXT NOT NULL UNIQUE,
      title TEXT NOT NULL,
      category TEXT NOT NULL DEFAULT 'auto',
      added_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS wishlist_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      profile_id INTEGER NOT NULL DEFAULT 1 REFERENCES profiles(id) ON DELETE CASCADE,
      imdb_id TEXT,
      media_type TEXT NOT NULL DEFAULT 'movie',
      category TEXT NOT NULL DEFAULT 'movie',
      title TEXT NOT NULL,
      year INTEGER,
      poster_url TEXT,
      preferred_quality TEXT NOT NULL DEFAULT 'any',
      monitored INTEGER NOT NULL DEFAULT 1,
      status TEXT NOT NULL DEFAULT 'wanted',
      added_at TEXT NOT NULL,
      fulfilled_at TEXT
    );

    CREATE TABLE IF NOT EXISTS arr_candidates (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      profile_id INTEGER NOT NULL DEFAULT 1 REFERENCES profiles(id) ON DELETE CASCADE,
      wishlist_id INTEGER NOT NULL REFERENCES wishlist_items(id) ON DELETE CASCADE,
      channel TEXT NOT NULL,
      msg_id INTEGER NOT NULL,
      raw_name TEXT NOT NULL,
      parsed_quality INTEGER NOT NULL DEFAULT 0,
      season_number INTEGER,
      episode_number INTEGER,
      confidence INTEGER NOT NULL DEFAULT 0,
      decision TEXT NOT NULL DEFAULT 'pending_review',
      seen_at TEXT NOT NULL,
      UNIQUE(wishlist_id, channel, msg_id)
    );

    CREATE TABLE IF NOT EXISTS arr_activity (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      profile_id INTEGER NOT NULL DEFAULT 1 REFERENCES profiles(id) ON DELETE CASCADE,
      wishlist_id INTEGER,
      event TEXT NOT NULL,
      detail TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS telegram_channel_cursors (
      channel TEXT PRIMARY KEY,
      last_msg_id INTEGER NOT NULL DEFAULT 0,
      last_checked_at TEXT
    );

    CREATE TABLE IF NOT EXISTS telegram_forward_rules (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      source_channel TEXT NOT NULL,
      source_title TEXT NOT NULL,
      target_peer TEXT NOT NULL DEFAULT 'me',
      enabled INTEGER NOT NULL DEFAULT 1,
      last_msg_id INTEGER NOT NULL DEFAULT 0,
      forwarded_count INTEGER NOT NULL DEFAULT 0,
      last_forwarded_at TEXT,
      UNIQUE(source_channel, target_peer)
    );
  `);

  // Safe column migrations for existing databases
  const migrations = [
    'ALTER TABLE series ADD COLUMN logo_url TEXT',
    'ALTER TABLE media_items ADD COLUMN backdrop_url TEXT',
    'ALTER TABLE media_items ADD COLUMN logo_url TEXT',
    'ALTER TABLE media_items ADD COLUMN genres TEXT',
    "ALTER TABLE media_items ADD COLUMN audio_tracks_json TEXT NOT NULL DEFAULT '[]'",
    "ALTER TABLE media_items ADD COLUMN chapters_json TEXT NOT NULL DEFAULT '[]'",
  ];
  for (const sql of migrations) {
    try {
      db.run(sql);
    } catch {
      // Column already exists
    }
  }

  // Seed default profile if none exists
  const existingProfiles = queryAll<{ id: number }>('SELECT id FROM profiles LIMIT 1');
  if (existingProfiles.length === 0) {
    db.run(
      `INSERT INTO profiles (id, name, avatar_color, is_kids, pin, created_at) VALUES (1, 'Home', '#e50914', 0, NULL, ?)`,
      [new Date().toISOString()]
    );
  }

  // Migrate watch_history to include profile_id if it's still single-column PK
  const whCols = queryAll<{ name: string }>('PRAGMA table_info(watch_history)');
  if (!whCols.some((c) => c.name === 'profile_id')) {
    db.run(`
      CREATE TABLE watch_history_new (
        profile_id INTEGER NOT NULL DEFAULT 1 REFERENCES profiles(id) ON DELETE CASCADE,
        media_id INTEGER NOT NULL REFERENCES media_items(id) ON DELETE CASCADE,
        position REAL NOT NULL DEFAULT 0,
        duration REAL NOT NULL DEFAULT 0,
        completed INTEGER NOT NULL DEFAULT 0,
        last_watched_at TEXT NOT NULL,
        PRIMARY KEY (profile_id, media_id)
      );
      INSERT INTO watch_history_new (profile_id, media_id, position, duration, completed, last_watched_at)
      SELECT 1, media_id, position, duration, completed, last_watched_at FROM watch_history;
      DROP TABLE watch_history;
      ALTER TABLE watch_history_new RENAME TO watch_history;
    `);
  }

  // Migrate folders, series, media_items, telegram_channels to include profile_id
  const folderCols = queryAll<{ name: string }>('PRAGMA table_info(folders)');
  if (!folderCols.some((c) => c.name === 'profile_id')) {
    db.run(`
      CREATE TABLE folders_new (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        profile_id INTEGER NOT NULL DEFAULT 1,
        path TEXT NOT NULL,
        category TEXT NOT NULL DEFAULT 'auto',
        added_at TEXT NOT NULL,
        UNIQUE(profile_id, path)
      );
      INSERT INTO folders_new (id, profile_id, path, category, added_at)
      SELECT id, 1, path, category, added_at FROM folders;
      DROP TABLE folders;
      ALTER TABLE folders_new RENAME TO folders;
    `);
  }

  const seriesCols = queryAll<{ name: string }>('PRAGMA table_info(series)');
  if (!seriesCols.some((c) => c.name === 'profile_id')) {
    db.run(`
      CREATE TABLE series_new (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        profile_id INTEGER NOT NULL DEFAULT 1,
        title TEXT NOT NULL,
        clean_title TEXT NOT NULL,
        category TEXT NOT NULL,
        poster_url TEXT,
        backdrop_url TEXT,
        logo_url TEXT,
        overview TEXT,
        genres TEXT,
        year INTEGER,
        rating REAL,
        total_episodes INTEGER,
        metadata_source TEXT,
        updated_at TEXT NOT NULL,
        UNIQUE(profile_id, clean_title, category)
      );
      INSERT INTO series_new (
        id, profile_id, title, clean_title, category, poster_url, backdrop_url, logo_url,
        overview, genres, year, rating, total_episodes, metadata_source, updated_at
      )
      SELECT
        id, 1, title, clean_title, category, poster_url, backdrop_url, logo_url,
        overview, genres, year, rating, total_episodes, metadata_source, updated_at
      FROM series;
      DROP TABLE series;
      ALTER TABLE series_new RENAME TO series;
    `);
  }

  const mediaCols = queryAll<{ name: string }>('PRAGMA table_info(media_items)');
  if (!mediaCols.some((c) => c.name === 'profile_id')) {
    db.run(`
      CREATE TABLE media_items_new (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        profile_id INTEGER NOT NULL DEFAULT 1,
        series_id INTEGER REFERENCES series(id) ON DELETE CASCADE,
        folder_id INTEGER REFERENCES folders(id) ON DELETE CASCADE,
        title TEXT NOT NULL,
        file_path TEXT NOT NULL,
        stream_url TEXT,
        media_type TEXT NOT NULL,
        category TEXT NOT NULL,
        season_number INTEGER,
        episode_number INTEGER,
        duration REAL NOT NULL DEFAULT 0,
        video_codec TEXT,
        audio_codec TEXT,
        width INTEGER,
        height INTEGER,
        thumbnail_path TEXT,
        poster_url TEXT,
        backdrop_url TEXT,
        logo_url TEXT,
        overview TEXT,
        genres TEXT,
        year INTEGER,
        subtitles_json TEXT NOT NULL DEFAULT '[]',
        audio_tracks_json TEXT NOT NULL DEFAULT '[]',
        chapters_json TEXT NOT NULL DEFAULT '[]',
        added_at TEXT NOT NULL,
        UNIQUE(profile_id, file_path)
      );
      INSERT INTO media_items_new (
        id, profile_id, series_id, folder_id, title, file_path, stream_url, media_type, category,
        season_number, episode_number, duration, video_codec, audio_codec, width, height,
        thumbnail_path, poster_url, backdrop_url, logo_url, overview, genres, year,
        subtitles_json, audio_tracks_json, chapters_json, added_at
      )
      SELECT
        id, 1, series_id, folder_id, title, file_path, stream_url, media_type, category,
        season_number, episode_number, duration, video_codec, audio_codec, width, height,
        thumbnail_path, poster_url, backdrop_url, logo_url, overview, genres, year,
        subtitles_json, audio_tracks_json, chapters_json, added_at
      FROM media_items;
      DROP TABLE media_items;
      ALTER TABLE media_items_new RENAME TO media_items;
    `);
  }

  const tgChCols = queryAll<{ name: string }>('PRAGMA table_info(telegram_channels)');
  if (!tgChCols.some((c) => c.name === 'profile_id')) {
    db.run(`
      CREATE TABLE telegram_channels_new (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        profile_id INTEGER NOT NULL DEFAULT 1,
        channel TEXT NOT NULL,
        title TEXT NOT NULL,
        category TEXT NOT NULL DEFAULT 'auto',
        added_at TEXT NOT NULL,
        UNIQUE(profile_id, channel)
      );
      INSERT INTO telegram_channels_new (id, profile_id, channel, title, category, added_at)
      SELECT id, 1, channel, title, category, added_at FROM telegram_channels;
      DROP TABLE telegram_channels;
      ALTER TABLE telegram_channels_new RENAME TO telegram_channels;
    `);
  }

  saveDatabase();
}

export function saveDatabase(): void {
  if (!db || !dbFilePath) return;
  const data = db.export();
  fs.writeFileSync(dbFilePath, Buffer.from(data));
}

function getDb(): SqlJsDatabase {
  if (!db) throw new Error('Database not initialized');
  return db;
}

function queryAll<T>(sql: string, params: (string | number | null)[] = []): T[] {
  const stmt = getDb().prepare(sql);
  stmt.bind(params);
  const rows: T[] = [];
  while (stmt.step()) {
    rows.push(stmt.getAsObject() as T);
  }
  stmt.free();
  return rows;
}

function queryOne<T>(sql: string, params: (string | number | null)[] = []): T | null {
  const rows = queryAll<T>(sql, params);
  return rows[0] ?? null;
}

function execute(sql: string, params: (string | number | null)[] = []): number {
  getDb().run(sql, params);
  const res = queryOne<{ id: number }>('SELECT last_insert_rowid() as id');
  return res?.id ?? 0;
}

// --- Folders ---
export function getFolders(profileId = 1): LibraryFolder[] {
  return queryAll<LibraryFolder>('SELECT * FROM folders WHERE profile_id = ? ORDER BY added_at DESC', [profileId]);
}

export function addFolder(folderPath: string, category: string, profileId = 1): LibraryFolder {
  const now = new Date().toISOString();
  const existing = queryOne<LibraryFolder>('SELECT * FROM folders WHERE profile_id = ? AND path = ?', [
    profileId,
    folderPath,
  ]);
  if (existing) {
    execute('UPDATE folders SET category = ? WHERE id = ?', [category, existing.id]);
    saveDatabase();
    return { ...existing, category: category as LibraryFolder['category'] };
  }
  const id = execute('INSERT INTO folders (profile_id, path, category, added_at) VALUES (?, ?, ?, ?)', [
    profileId,
    folderPath,
    category,
    now,
  ]);
  saveDatabase();
  return { id, path: folderPath, category: category as LibraryFolder['category'], added_at: now };
}

export function removeFolder(folderId: number): void {
  execute('DELETE FROM folders WHERE id = ?', [folderId]);
  // Clean up orphan series with no episodes left
  execute('DELETE FROM series WHERE id NOT IN (SELECT DISTINCT series_id FROM media_items WHERE series_id IS NOT NULL)');
  saveDatabase();
}

// --- Series ---
export function upsertSeries(params: {
  title: string;
  cleanTitle: string;
  category: 'series' | 'anime' | 'private';
  profileId?: number;
}): SeriesItem {
  const pid = params.profileId ?? 1;
  const existing = queryOne<SeriesItem>(
    'SELECT * FROM series WHERE profile_id = ? AND clean_title = ? AND category = ?',
    [pid, params.cleanTitle, params.category]
  );
  if (existing) return existing;

  const now = new Date().toISOString();
  const id = execute(
    `INSERT INTO series (profile_id, title, clean_title, category, updated_at) VALUES (?, ?, ?, ?, ?)`,
    [pid, params.title, params.cleanTitle, params.category, now]
  );
  saveDatabase();
  return queryOne<SeriesItem>('SELECT * FROM series WHERE id = ?', [id])!;
}

export function updateSeriesMetadata(
  seriesId: number,
  meta: {
    title?: string;
    category?: 'series' | 'anime';
    poster_url?: string | null;
    backdrop_url?: string | null;
    logo_url?: string | null;
    overview?: string | null;
    genres?: string | null;
    year?: number | null;
    rating?: number | null;
    total_episodes?: number | null;
    metadata_source?: string | null;
  }
): void {
  const now = new Date().toISOString();
  execute(
    `UPDATE series SET
      title = COALESCE(?, title),
      category = COALESCE(?, category),
      poster_url = COALESCE(?, poster_url),
      backdrop_url = COALESCE(?, backdrop_url),
      logo_url = COALESCE(?, logo_url),
      overview = COALESCE(?, overview),
      genres = COALESCE(?, genres),
      year = COALESCE(?, year),
      rating = COALESCE(?, rating),
      total_episodes = COALESCE(?, total_episodes),
      metadata_source = COALESCE(?, metadata_source),
      updated_at = ?
    WHERE id = ?`,
    [
      meta.title ?? null,
      meta.category ?? null,
      meta.poster_url ?? null,
      meta.backdrop_url ?? null,
      meta.logo_url ?? null,
      meta.overview ?? null,
      meta.genres ?? null,
      meta.year ?? null,
      meta.rating ?? null,
      meta.total_episodes ?? null,
      meta.metadata_source ?? null,
      now,
      seriesId,
    ]
  );
  if (meta.category) {
    execute('UPDATE media_items SET category = ? WHERE series_id = ?', [meta.category, seriesId]);
  }
  saveDatabase();
}

export function getAllSeries(profileId = 1): SeriesItem[] {
  return queryAll<SeriesItem>(
    `
    SELECT s.*,
      COUNT(m.id) as episode_count,
      SUM(CASE WHEN wh.completed = 1 THEN 1 ELSE 0 END) as watched_count
    FROM series s
    LEFT JOIN media_items m ON m.series_id = s.id AND m.profile_id = ?
    LEFT JOIN watch_history wh ON wh.media_id = m.id AND wh.profile_id = ?
    WHERE s.profile_id = ?
    GROUP BY s.id
    HAVING episode_count > 0
    ORDER BY s.title ASC
    `,
    [profileId, profileId, profileId]
  );
}

export function getSeriesById(seriesId: number): SeriesItem | null {
  return queryOne<SeriesItem>('SELECT * FROM series WHERE id = ?', [seriesId]);
}

export function getSeriesEpisodes(seriesId: number, profileId = 1): MediaItem[] {
  return queryAll<MediaItem>(
    `
    SELECT m.*,
      COALESCE(wh.position, 0) as position,
      COALESCE(wh.completed, 0) as completed,
      wh.last_watched_at
    FROM media_items m
    LEFT JOIN watch_history wh ON wh.media_id = m.id AND wh.profile_id = ?
    WHERE m.series_id = ?
    ORDER BY COALESCE(m.season_number, 1) ASC, COALESCE(m.episode_number, 0) ASC, m.title ASC
    `,
    [profileId, seriesId]
  );
}

// --- Media Items ---
export function getAllProfileMedia(profileId = 1): MediaItem[] {
  return queryAll<MediaItem>('SELECT * FROM media_items WHERE profile_id = ?', [profileId]);
}

export function getMediaByFilePath(filePath: string, profileId = 1): MediaItem | null {
  return queryOne<MediaItem>('SELECT * FROM media_items WHERE profile_id = ? AND file_path = ?', [
    profileId,
    filePath,
  ]);
}

export function getMediaById(id: number, profileId = 1): MediaItem | null {
  return queryOne<MediaItem>(
    `
    SELECT m.*,
      COALESCE(wh.position, 0) as position,
      COALESCE(wh.completed, 0) as completed,
      wh.last_watched_at,
      s.title as series_title,
      s.poster_url as series_poster,
      s.backdrop_url as series_backdrop,
      s.logo_url as series_logo
    FROM media_items m
    LEFT JOIN watch_history wh ON wh.media_id = m.id AND wh.profile_id = ?
    LEFT JOIN series s ON s.id = m.series_id
    WHERE m.id = ?
    `,
    [profileId, id]
  );
}

export function upsertMediaItem(item: {
  profile_id?: number;
  series_id: number | null;
  folder_id: number | null;
  title: string;
  file_path: string;
  stream_url?: string | null;
  media_type: MediaType;
  category: MediaCategory;
  season_number: number | null;
  episode_number: number | null;
  duration: number;
  video_codec: string | null;
  audio_codec: string | null;
  width: number | null;
  height: number | null;
  thumbnail_path: string | null;
  poster_url?: string | null;
  backdrop_url?: string | null;
  logo_url?: string | null;
  overview?: string | null;
  genres?: string | null;
  year?: number | null;
  subtitles_json: string;
  audio_tracks_json?: string;
  chapters_json?: string;
}): MediaItem {
  const pid = item.profile_id ?? 1;
  const existing = getMediaByFilePath(item.file_path, pid);
  const now = new Date().toISOString();

  if (existing) {
    execute(
      `UPDATE media_items SET
        series_id = ?, folder_id = ?, title = ?, stream_url = ?,
        media_type = ?, category = ?, season_number = ?, episode_number = ?,
        duration = ?, video_codec = ?, audio_codec = ?, width = ?, height = ?,
        thumbnail_path = COALESCE(?, thumbnail_path),
        poster_url = COALESCE(?, poster_url),
        backdrop_url = COALESCE(?, backdrop_url),
        logo_url = COALESCE(?, logo_url),
        overview = COALESCE(?, overview),
        genres = COALESCE(?, genres),
        year = COALESCE(?, year),
        subtitles_json = ?,
        audio_tracks_json = ?,
        chapters_json = ?
      WHERE id = ?`,
      [
        item.series_id,
        item.folder_id,
        item.title,
        item.stream_url ?? null,
        item.media_type,
        item.category,
        item.season_number,
        item.episode_number,
        item.duration,
        item.video_codec,
        item.audio_codec,
        item.width,
        item.height,
        item.thumbnail_path,
        item.poster_url ?? null,
        item.backdrop_url ?? null,
        item.logo_url ?? null,
        item.overview ?? null,
        item.genres ?? null,
        item.year ?? null,
        item.subtitles_json,
        item.audio_tracks_json ?? '[]',
        item.chapters_json ?? '[]',
        existing.id,
      ]
    );
    saveDatabase();
    return getMediaById(existing.id)!;
  }

  const id = execute(
    `INSERT INTO media_items (
      profile_id, series_id, folder_id, title, file_path, stream_url, media_type, category,
      season_number, episode_number, duration, video_codec, audio_codec,
      width, height, thumbnail_path, poster_url, backdrop_url, logo_url, overview, genres, year, subtitles_json, audio_tracks_json, chapters_json, added_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      pid,
      item.series_id,
      item.folder_id,
      item.title,
      item.file_path,
      item.stream_url ?? null,
      item.media_type,
      item.category,
      item.season_number,
      item.episode_number,
      item.duration,
      item.video_codec,
      item.audio_codec,
      item.width,
      item.height,
      item.thumbnail_path,
      item.poster_url ?? null,
      item.backdrop_url ?? null,
      item.logo_url ?? null,
      item.overview ?? null,
      item.genres ?? null,
      item.year ?? null,
      item.subtitles_json,
      item.audio_tracks_json ?? '[]',
      item.chapters_json ?? '[]',
      now,
    ]
  );
  saveDatabase();
  return getMediaById(id)!;
}

export function updateMovieMetadata(
  mediaId: number,
  meta: {
    title?: string;
    poster_url?: string | null;
    backdrop_url?: string | null;
    logo_url?: string | null;
    thumbnail_path?: string | null;
    overview?: string | null;
    genres?: string | null;
    year?: number | null;
  }
): void {
  execute(
    `UPDATE media_items SET
      title = COALESCE(?, title),
      poster_url = COALESCE(?, poster_url),
      backdrop_url = COALESCE(?, backdrop_url),
      logo_url = COALESCE(?, logo_url),
      thumbnail_path = COALESCE(?, thumbnail_path),
      overview = COALESCE(?, overview),
      genres = COALESCE(?, genres),
      year = COALESCE(?, year)
    WHERE id = ?`,
    [
      meta.title ?? null,
      meta.poster_url ?? null,
      meta.backdrop_url ?? null,
      meta.logo_url ?? null,
      meta.thumbnail_path ?? null,
      meta.overview ?? null,
      meta.genres ?? null,
      meta.year ?? null,
      mediaId,
    ]
  );
  saveDatabase();
}

export function getMovies(profileId = 1): MediaItem[] {
  const rows = queryAll<MediaItem>(
    `
    SELECT m.*,
      COALESCE(wh.position, 0) as position,
      COALESCE(wh.completed, 0) as completed,
      wh.last_watched_at
    FROM media_items m
    LEFT JOIN watch_history wh ON wh.media_id = m.id AND wh.profile_id = ?
    WHERE m.profile_id = ? AND m.media_type = 'movie'
    ORDER BY COALESCE(m.height, 0) DESC, m.added_at DESC, m.title ASC
    `,
    [profileId, profileId]
  );

  // Deduplicate movies with the same normalized title (keep highest resolution / watched copy)
  const seen = new Map<string, MediaItem>();
  for (const row of rows) {
    const key = row.title.toLowerCase().replace(/[^a-z0-9]/g, '');
    if (!key || !seen.has(key)) {
      if (key) seen.set(key, row);
    } else {
      const prev = seen.get(key)!;
      const prevScore = (prev.position || 0) > 5 ? 100000 : prev.height || 0;
      const curScore = (row.position || 0) > 5 ? 100000 : row.height || 0;
      if (curScore > prevScore) {
        seen.set(key, row);
      }
    }
  }
  return Array.from(seen.values());
}

export function getStreams(profileId = 1): MediaItem[] {
  return queryAll<MediaItem>(
    `
    SELECT m.*,
      COALESCE(wh.position, 0) as position,
      COALESCE(wh.completed, 0) as completed,
      wh.last_watched_at
    FROM media_items m
    LEFT JOIN watch_history wh ON wh.media_id = m.id AND wh.profile_id = ?
    WHERE m.profile_id = ? AND m.media_type = 'stream'
    ORDER BY m.added_at DESC
    `,
    [profileId, profileId]
  );
}

export function deleteMediaItem(id: number): void {
  execute('DELETE FROM media_items WHERE id = ?', [id]);
  saveDatabase();
}

export function deleteSeries(seriesId: number): void {
  execute('DELETE FROM series WHERE id = ?', [seriesId]);
  saveDatabase();
}

export function cleanSingleEpisodeSeries(profileId?: number): {
  removedSeries: number;
  removedEpisodes: number;
} {
  const rows = queryAll<{ id: number; ep_count: number }>(
    profileId !== undefined
      ? `SELECT s.id, COUNT(m.id) AS ep_count
         FROM series s
         LEFT JOIN media_items m ON m.series_id = s.id
         WHERE s.profile_id = ?
         GROUP BY s.id
         HAVING ep_count <= 1`
      : `SELECT s.id, COUNT(m.id) AS ep_count
         FROM series s
         LEFT JOIN media_items m ON m.series_id = s.id
         GROUP BY s.id
         HAVING ep_count <= 1`,
    profileId !== undefined ? [profileId] : []
  );
  if (rows.length === 0) return { removedSeries: 0, removedEpisodes: 0 };

  let removedEpisodes = 0;
  for (const r of rows) {
    removedEpisodes += r.ep_count || 0;
    execute('DELETE FROM media_items WHERE series_id = ?', [r.id]);
    execute('DELETE FROM series WHERE id = ?', [r.id]);
  }
  saveDatabase();
  return { removedSeries: rows.length, removedEpisodes };
}

export function clearLibraryMedia(profileId?: number): void {
  if (profileId !== undefined) {
    execute('DELETE FROM media_items WHERE profile_id = ?', [profileId]);
    execute('DELETE FROM series WHERE profile_id = ?', [profileId]);
  } else {
    execute('DELETE FROM media_items');
    execute('DELETE FROM series');
  }
  saveDatabase();
}

export function addSubtitleToMedia(mediaId: number, track: SubtitleTrack): SubtitleTrack[] {
  const media = getMediaById(mediaId);
  if (!media) return [];
  let current: SubtitleTrack[] = [];
  try {
    current = JSON.parse(media.subtitles_json || '[]');
  } catch {
    current = [];
  }
  const filtered = current.filter((t) => t.id !== track.id);
  const updated = [...filtered, track];
  execute('UPDATE media_items SET subtitles_json = ? WHERE id = ?', [
    JSON.stringify(updated),
    mediaId,
  ]);
  saveDatabase();
  return updated;
}

export function removeMissingFilesForFolder(folderId: number, existingPaths: Set<string>): void {
  const rows = queryAll<{ id: number; file_path: string }>(
    'SELECT id, file_path FROM media_items WHERE folder_id = ?',
    [folderId]
  );
  for (const row of rows) {
    if (!existingPaths.has(row.file_path)) {
      execute('DELETE FROM media_items WHERE id = ?', [row.id]);
    }
  }
  execute('DELETE FROM series WHERE id NOT IN (SELECT DISTINCT series_id FROM media_items WHERE series_id IS NOT NULL)');
  saveDatabase();
}

// --- Watch History ---
export function updateWatchProgress(
  mediaId: number,
  position: number,
  duration: number,
  profileId = 1
): void {
  const now = new Date().toISOString();
  const safeDuration = duration > 0 ? duration : 0;
  const completed = safeDuration > 0 && position / safeDuration >= 0.92 ? 1 : 0;

  execute(
    `INSERT INTO watch_history (profile_id, media_id, position, duration, completed, last_watched_at)
     VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(profile_id, media_id) DO UPDATE SET
       position = excluded.position,
       duration = CASE WHEN excluded.duration > 0 THEN excluded.duration ELSE watch_history.duration END,
       completed = excluded.completed,
       last_watched_at = excluded.last_watched_at`,
    [profileId, mediaId, position, safeDuration, completed, now]
  );
  saveDatabase();
}

export function removeWatchHistory(mediaId: number, profileId = 1): void {
  execute('DELETE FROM watch_history WHERE profile_id = ? AND media_id = ?', [profileId, mediaId]);
  saveDatabase();
}

export function getContinueWatching(profileId = 1, limit = 20): MediaItem[] {
  return queryAll<MediaItem>(
    `
    SELECT m.*,
      wh.position,
      wh.completed,
      wh.last_watched_at,
      s.title as series_title,
      s.poster_url as series_poster,
      s.backdrop_url as series_backdrop,
      s.logo_url as series_logo
    FROM watch_history wh
    JOIN media_items m ON m.id = wh.media_id
    LEFT JOIN series s ON s.id = m.series_id
    WHERE wh.profile_id = ? AND wh.position > 5 AND wh.completed = 0
      AND m.category != 'private' AND (s.category IS NULL OR s.category != 'private')
    ORDER BY wh.last_watched_at DESC
    LIMIT ?
    `,
    [profileId, limit]
  );
}

// --- Profiles ---
export function getProfiles(): Profile[] {
  return queryAll<Profile>('SELECT * FROM profiles ORDER BY id ASC');
}

export function createProfile(
  name: string,
  avatarColor: string,
  isKids: boolean,
  pin: string | null
): Profile {
  const now = new Date().toISOString();
  const id = execute(
    'INSERT INTO profiles (name, avatar_color, is_kids, pin, created_at) VALUES (?, ?, ?, ?, ?)',
    [name.trim() || 'User', avatarColor || '#e50914', isKids ? 1 : 0, pin || null, now]
  );
  saveDatabase();
  return queryOne<Profile>('SELECT * FROM profiles WHERE id = ?', [id])!;
}

export function updateProfile(
  profileId: number,
  updates: {
    name?: string;
    avatar_color?: string;
    is_kids?: boolean;
    pin?: string | null;
  }
): Profile | null {
  const existing = queryOne<Profile>('SELECT * FROM profiles WHERE id = ?', [profileId]);
  if (!existing) return null;
  const nextName = updates.name !== undefined ? updates.name.trim() || existing.name : existing.name;
  const nextColor = updates.avatar_color !== undefined ? updates.avatar_color : existing.avatar_color;
  const nextKids = updates.is_kids !== undefined ? (updates.is_kids ? 1 : 0) : existing.is_kids;
  const nextPin = updates.pin !== undefined ? (updates.pin || null) : existing.pin;
  execute(
    'UPDATE profiles SET name = ?, avatar_color = ?, is_kids = ?, pin = ? WHERE id = ?',
    [nextName, nextColor, nextKids, nextPin, profileId]
  );
  saveDatabase();
  return queryOne<Profile>('SELECT * FROM profiles WHERE id = ?', [profileId])!;
}

export function deleteProfile(profileId: number): boolean {
  const all = getProfiles();
  if (all.length <= 1) return false;
  execute('DELETE FROM profiles WHERE id = ?', [profileId]);
  saveDatabase();
  return true;
}

// --- My List ---
export function getMyList(profileId = 1): MyListEntry[] {
  return queryAll<MyListEntry>(
    'SELECT * FROM my_list WHERE profile_id = ? ORDER BY added_at DESC',
    [profileId]
  );
}

export function toggleMyList(
  profileId: number,
  itemType: 'media' | 'series',
  itemId: number
): boolean {
  const existing = queryOne<MyListEntry>(
    'SELECT * FROM my_list WHERE profile_id = ? AND item_type = ? AND item_id = ?',
    [profileId, itemType, itemId]
  );
  if (existing) {
    execute('DELETE FROM my_list WHERE profile_id = ? AND item_type = ? AND item_id = ?', [
      profileId,
      itemType,
      itemId,
    ]);
    saveDatabase();
    return false;
  }
  execute(
    'INSERT INTO my_list (profile_id, item_type, item_id, added_at) VALUES (?, ?, ?, ?)',
    [profileId, itemType, itemId, new Date().toISOString()]
  );
  saveDatabase();
  return true;
}

// --- Watch Stats ---
export function getWatchStats(profileId = 1): WatchStats {
  const timeRow = queryOne<{ total_sec: number }>(
    `SELECT COALESCE(SUM(
      CASE WHEN completed = 1 AND duration > 0 THEN duration ELSE position END
    ), 0) as total_sec
    FROM watch_history
    WHERE profile_id = ?`,
    [profileId]
  );

  const counts = queryAll<{ media_type: string; cnt: number }>(
    `SELECT m.media_type, COUNT(*) as cnt
     FROM watch_history wh
     JOIN media_items m ON m.id = wh.media_id
     WHERE wh.profile_id = ? AND wh.completed = 1 AND m.category != 'private'
     GROUP BY m.media_type`,
    [profileId]
  );
  const moviesCompleted = counts.find((c) => c.media_type === 'movie')?.cnt ?? 0;
  const episodesCompleted = counts.find((c) => c.media_type === 'episode')?.cnt ?? 0;

  const allSeries = getAllSeries(profileId).filter((s) => s.category !== 'private');
  const seriesCompleted = allSeries.filter(
    (s) => (s.episode_count ?? 0) > 0 && (s.watched_count ?? 0) >= (s.episode_count ?? 0)
  ).length;

  const rawRecentHistory = queryAll<MediaItem>(
    `
    SELECT m.*,
      wh.position,
      wh.completed,
      wh.last_watched_at,
      s.title as series_title,
      s.poster_url as series_poster,
      s.backdrop_url as series_backdrop,
      s.logo_url as series_logo,
      s.genres as series_genres
    FROM watch_history wh
    JOIN media_items m ON m.id = wh.media_id
    LEFT JOIN series s ON s.id = m.series_id
    WHERE wh.profile_id = ? AND wh.position > 5
      AND m.category != 'private' AND (s.category IS NULL OR s.category != 'private')
    ORDER BY wh.last_watched_at DESC
    LIMIT 100
    `,
    [profileId]
  );

  // Show only the most recently watched episode per series so one binge doesn't flood Recently Watched
  const seenSeries = new Set<number>();
  const recentHistory: MediaItem[] = [];
  for (const item of rawRecentHistory) {
    if (item.series_id != null) {
      if (seenSeries.has(item.series_id)) continue;
      seenSeries.add(item.series_id);
    }
    recentHistory.push(item);
    if (recentHistory.length >= 18) break;
  }

  const genreCounts = new Map<string, number>();
  for (const item of recentHistory as Array<MediaItem & { series_genres?: string | null }>) {
    const gStr = item.genres || item.series_genres || '';
    for (const raw of gStr.split(',')) {
      const g = raw.trim();
      if (!g) continue;
      genreCounts.set(g, (genreCounts.get(g) ?? 0) + 1);
    }
  }
  const topGenres = Array.from(genreCounts.entries())
    .map(([genre, count]) => ({ genre, count }))
    .sort((a, b) => b.count - a.count)
    .slice(0, 5);

  return {
    totalSecondsWatched: Math.round(timeRow?.total_sec ?? 0),
    moviesCompleted,
    episodesCompleted,
    seriesCompleted,
    topGenres,
    recentHistory,
  };
}

// --- Telegram Config & Channels ---
export function getTelegramConfig(): { apiId: number; apiHash: string; session: string } {
  const rows = queryAll<{ key: string; value: string }>(
    "SELECT key, value FROM settings WHERE key IN ('tgApiId', 'tgApiHash', 'tgSession')"
  );
  const map = new Map(rows.map((r) => [r.key, r.value]));
  return {
    apiId: parseInt(map.get('tgApiId') ?? '0', 10) || 0,
    apiHash: map.get('tgApiHash') ?? '',
    session: map.get('tgSession') ?? '',
  };
}

export function saveTelegramConfig(partial: {
  apiId?: number;
  apiHash?: string;
  session?: string;
}): void {
  const entries: Array<[string, string]> = [];
  if (partial.apiId !== undefined) entries.push(['tgApiId', String(partial.apiId)]);
  if (partial.apiHash !== undefined) entries.push(['tgApiHash', partial.apiHash]);
  if (partial.session !== undefined) entries.push(['tgSession', partial.session]);
  for (const [key, val] of entries) {
    execute(
      `INSERT INTO settings (key, value) VALUES (?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
      [key, val]
    );
  }
  saveDatabase();
}

export function getTelegramChannels(profileId = 1): TelegramChannel[] {
  return queryAll<TelegramChannel>(
    'SELECT * FROM telegram_channels WHERE profile_id = ? ORDER BY added_at DESC',
    [profileId]
  );
}

export function addTelegramChannel(
  channel: string,
  title: string,
  category: string,
  profileId = 1
): TelegramChannel {
  const now = new Date().toISOString();
  const existing = queryOne<TelegramChannel>(
    'SELECT * FROM telegram_channels WHERE profile_id = ? AND channel = ?',
    [profileId, channel]
  );
  if (existing) {
    execute('UPDATE telegram_channels SET title = ?, category = ? WHERE id = ?', [
      title,
      category,
      existing.id,
    ]);
    saveDatabase();
    return { ...existing, title, category: category as TelegramChannel['category'] };
  }
  const id = execute(
    'INSERT INTO telegram_channels (profile_id, channel, title, category, added_at) VALUES (?, ?, ?, ?, ?)',
    [profileId, channel, title, category, now]
  );
  saveDatabase();
  return {
    id,
    channel,
    title,
    category: category as TelegramChannel['category'],
    added_at: now,
  };
}

export function removeTelegramChannel(id: number, channel: string, profileId = 1): void {
  execute('DELETE FROM telegram_channels WHERE id = ? AND profile_id = ?', [id, profileId]);
  // Remove media items belonging to this telegram channel (file_path starts with tg://<channel>/)
  execute('DELETE FROM media_items WHERE profile_id = ? AND file_path LIKE ?', [
    profileId,
    `tg://${channel}/%`,
  ]);
  execute(
    'DELETE FROM series WHERE profile_id = ? AND id NOT IN (SELECT DISTINCT series_id FROM media_items WHERE series_id IS NOT NULL)',
    [profileId]
  );
  saveDatabase();
}

// --- Settings ---
export function markMediaDownloaded(mediaId: number, localPath: string): void {
  execute('UPDATE media_items SET file_path = ?, stream_url = NULL WHERE id = ?', [localPath, mediaId]);
  saveDatabase();
}

function parsePinMap(raw?: string): Record<string, string> {
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as Record<string, string>;
    }
  } catch {
    // ignore malformed JSON
  }
  return {};
}

export function getSettings(): AppSettings {
  const rows = queryAll<{ key: string; value: string }>('SELECT key, value FROM settings');
  const map = new Map(rows.map((r) => [r.key, r.value]));
  const rawSeriesQ = map.get('tgSeriesQuality');
  const tgSeriesQuality: '720' | '1080' | 'any' =
    rawSeriesQ === '1080' || rawSeriesQ === 'any' ? rawSeriesQ : '720';
  const myCloudPins = parsePinMap(map.get('myCloudPins'));
  const privatePins = parsePinMap(map.get('privatePins'));
  const telegramPins = parsePinMap(map.get('telegramPins'));
  return {
    tmdbApiKey: map.get('tmdbApiKey') ?? '',
    onlineMetadata: map.get('onlineMetadata') !== 'false',
    autoPlayNext: map.get('autoPlayNext') !== 'false',
    minimizeToTray: map.get('minimizeToTray') !== 'false',
    defaultSubtitleLang: map.get('defaultSubtitleLang') ?? 'en',
    ephemeralSearch: map.get('ephemeralSearch') !== 'false',
    tgSeriesQuality,
    tgInclude4kMovies: map.get('tgInclude4kMovies') !== 'false',
    anilistToken: map.get('anilistToken') ?? '',
    traktClientId: map.get('traktClientId') ?? '',
    traktAccessToken: map.get('traktAccessToken') ?? '',
    downloadDir: map.get('downloadDir') ?? '',
    myCloudPins,
    privatePins,
    telegramPins,
  };
}

export function saveSettings(partial: Partial<AppSettings>): AppSettings {
  for (const [key, val] of Object.entries(partial)) {
    if (val !== undefined) {
      const serialized =
        typeof val === 'object' && val !== null ? JSON.stringify(val) : String(val);
      execute(
        `INSERT INTO settings (key, value) VALUES (?, ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
        [key, serialized]
      );
    }
  }
  saveDatabase();
  return getSettings();
}

export function bulkUpdateCategory(
  items: Array<{ type: 'media' | 'series'; id: number }>,
  targetCategory: MediaCategory
): number {
  let updated = 0;
  for (const entry of items) {
    if (entry.type === 'series') {
      const s = queryOne<SeriesItem>('SELECT * FROM series WHERE id = ?', [entry.id]);
      if (!s) continue;
      if (targetCategory === 'movie' || targetCategory === 'stream') {
        execute(
          'UPDATE media_items SET series_id = NULL, media_type = ?, category = ?, season_number = NULL, episode_number = NULL WHERE series_id = ?',
          [targetCategory === 'stream' ? 'stream' : 'movie', targetCategory, entry.id]
        );
        execute('DELETE FROM my_list WHERE item_type = ? AND item_id = ?', ['series', entry.id]);
        execute('DELETE FROM series WHERE id = ?', [entry.id]);
      } else {
        // Avoid UNIQUE(clean_title, category) failure if a series with the same clean_title already exists in targetCategory
        const existingTarget = queryOne<SeriesItem>(
          'SELECT * FROM series WHERE clean_title = ? AND category = ? AND id != ?',
          [s.clean_title, targetCategory, entry.id]
        );
        if (existingTarget) {
          execute('UPDATE media_items SET series_id = ?, category = ? WHERE series_id = ?', [
            existingTarget.id,
            targetCategory,
            entry.id,
          ]);
          execute('DELETE FROM my_list WHERE item_type = ? AND item_id = ?', ['series', entry.id]);
          execute('DELETE FROM series WHERE id = ?', [entry.id]);
        } else {
          execute('UPDATE series SET category = ? WHERE id = ?', [targetCategory, entry.id]);
          execute('UPDATE media_items SET category = ? WHERE series_id = ?', [targetCategory, entry.id]);
          if (targetCategory === 'private') {
            execute('DELETE FROM my_list WHERE item_type = ? AND item_id = ?', ['series', entry.id]);
          }
        }
      }
      updated += 1;
    } else {
      const m = queryOne<MediaItem>('SELECT * FROM media_items WHERE id = ?', [entry.id]);
      if (!m) continue;
      if (targetCategory === 'series') {
        const seriesObj = upsertSeries({
          profileId: (m as unknown as { profile_id?: number }).profile_id || 1,
          title: m.title,
          cleanTitle: m.title.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim(),
          category: 'series',
        });
        updateSeriesMetadata(seriesObj.id, {
          poster_url: m.poster_url,
          backdrop_url: m.backdrop_url,
          logo_url: m.logo_url,
          overview: m.overview,
          genres: m.genres,
          year: m.year,
        });
        execute(
          'UPDATE media_items SET series_id = ?, media_type = ?, category = ?, season_number = COALESCE(season_number, 1), episode_number = COALESCE(episode_number, 1) WHERE id = ?',
          [seriesObj.id, 'episode', 'series', entry.id]
        );
      } else if (targetCategory === 'anime') {
        execute('UPDATE media_items SET category = ? WHERE id = ?', ['anime', entry.id]);
      } else if (targetCategory === 'stream') {
        execute(
          'UPDATE media_items SET series_id = NULL, media_type = ?, category = ? WHERE id = ?',
          ['stream', 'stream', entry.id]
        );
      } else if (targetCategory === 'private') {
        execute(
          'UPDATE media_items SET series_id = NULL, category = ? WHERE id = ?',
          ['private', entry.id]
        );
        execute('DELETE FROM my_list WHERE item_type = ? AND item_id = ?', ['media', entry.id]);
      } else {
        execute(
          'UPDATE media_items SET series_id = NULL, media_type = ?, category = ? WHERE id = ?',
          ['movie', 'movie', entry.id]
        );
      }
      updated += 1;
    }
  }
  saveDatabase();
  return updated;
}

export function bulkDeleteItems(
  items: Array<{ type: 'media' | 'series'; id: number }>
): number {
  let deleted = 0;
  for (const entry of items) {
    if (entry.type === 'series') {
      deleteSeries(entry.id);
      deleted += 1;
    } else {
      deleteMediaItem(entry.id);
      deleted += 1;
    }
  }
  return deleted;
}

// ── Wishlist / *arr-lite helpers ───────────────────────────────────────────

export interface WishlistItemRow {
  id: number;
  profile_id: number;
  imdb_id: string | null;
  media_type: 'movie' | 'series';
  category: 'movie' | 'series' | 'anime';
  title: string;
  year: number | null;
  poster_url: string | null;
  preferred_quality: 'any' | '2160p' | '1080p' | '720p';
  monitored: number;
  status: 'wanted' | 'fulfilled' | 'paused';
  added_at: string;
  fulfilled_at: string | null;
}

export interface ArrCandidateRow {
  id: number;
  profile_id: number;
  wishlist_id: number;
  wishlist_title?: string;
  channel: string;
  msg_id: number;
  raw_name: string;
  parsed_quality: number;
  season_number: number | null;
  episode_number: number | null;
  confidence: number;
  decision: 'accepted' | 'rejected' | 'pending_review';
  seen_at: string;
}

export interface ArrActivityRow {
  id: number;
  profile_id: number;
  wishlist_id: number | null;
  event: string;
  detail: string;
  created_at: string;
}

export function listWishlistItems(profileId = 1): WishlistItemRow[] {
  return queryAll<WishlistItemRow>(
    'SELECT * FROM wishlist_items WHERE profile_id = ? ORDER BY added_at DESC',
    [profileId]
  );
}

export function listMonitoredWishlistItems(profileId?: number): WishlistItemRow[] {
  if (profileId !== undefined) {
    return queryAll<WishlistItemRow>(
      "SELECT * FROM wishlist_items WHERE profile_id = ? AND monitored = 1 AND status != 'paused'",
      [profileId]
    );
  }
  return queryAll<WishlistItemRow>(
    "SELECT * FROM wishlist_items WHERE monitored = 1 AND status != 'paused'"
  );
}

export function addWishlistItem(input: {
  profile_id?: number;
  imdb_id?: string | null;
  media_type: 'movie' | 'series';
  category?: 'movie' | 'series' | 'anime';
  title: string;
  year?: number | null;
  poster_url?: string | null;
  preferred_quality?: 'any' | '2160p' | '1080p' | '720p';
}): WishlistItemRow {
  const profileId = input.profile_id ?? 1;
  const existing = input.imdb_id
    ? queryOne<WishlistItemRow>(
        'SELECT * FROM wishlist_items WHERE profile_id = ? AND imdb_id = ?',
        [profileId, input.imdb_id]
      )
    : queryOne<WishlistItemRow>(
        'SELECT * FROM wishlist_items WHERE profile_id = ? AND LOWER(title) = LOWER(?)',
        [profileId, input.title.trim()]
      );
  if (existing) return existing;

  const now = new Date().toISOString();
  const insertedId = execute(
    `INSERT INTO wishlist_items (
       profile_id, imdb_id, media_type, category, title, year, poster_url,
       preferred_quality, monitored, status, added_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, 'wanted', ?)`,
    [
      profileId,
      input.imdb_id ?? null,
      input.media_type,
      input.category ?? (input.media_type === 'series' ? 'series' : 'movie'),
      input.title.trim(),
      input.year ?? null,
      input.poster_url ?? null,
      input.preferred_quality ?? 'any',
      now,
    ]
  );
  const created = queryOne<WishlistItemRow>('SELECT * FROM wishlist_items WHERE id = ?', [
    insertedId,
  ])!;
  logArrActivity(profileId, created.id, 'added', `Added "${created.title}" to Wishlist`);
  saveDatabase();
  return created;
}

export function removeWishlistItem(id: number): void {
  execute('DELETE FROM wishlist_items WHERE id = ?', [id]);
  saveDatabase();
}

export function setWishlistMonitored(id: number, monitored: boolean): void {
  execute(
    "UPDATE wishlist_items SET monitored = ?, status = CASE WHEN ? = 0 THEN 'paused' WHEN fulfilled_at IS NOT NULL AND media_type = 'movie' THEN 'fulfilled' ELSE 'wanted' END WHERE id = ?",
    [monitored ? 1 : 0, monitored ? 1 : 0, id]
  );
  saveDatabase();
}

export function markWishlistFulfilled(id: number): void {
  const now = new Date().toISOString();
  execute("UPDATE wishlist_items SET status = 'fulfilled', fulfilled_at = ? WHERE id = ?", [now, id]);
}

export function upsertArrCandidate(input: {
  profile_id: number;
  wishlist_id: number;
  channel: string;
  msg_id: number;
  raw_name: string;
  parsed_quality: number;
  season_number: number | null;
  episode_number: number | null;
  confidence: number;
  decision: 'accepted' | 'rejected' | 'pending_review';
}): ArrCandidateRow | null {
  const now = new Date().toISOString();
  execute(
    `INSERT OR IGNORE INTO arr_candidates (
       profile_id, wishlist_id, channel, msg_id, raw_name, parsed_quality,
       season_number, episode_number, confidence, decision, seen_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      input.profile_id,
      input.wishlist_id,
      input.channel,
      input.msg_id,
      input.raw_name,
      input.parsed_quality,
      input.season_number,
      input.episode_number,
      input.confidence,
      input.decision,
      now,
    ]
  );
  return queryOne<ArrCandidateRow>(
    'SELECT * FROM arr_candidates WHERE wishlist_id = ? AND channel = ? AND msg_id = ?',
    [input.wishlist_id, input.channel, input.msg_id]
  );
}

export function listArrCandidates(
  profileId = 1,
  decision: 'pending_review' | 'accepted' | 'rejected' | 'all' = 'pending_review'
): ArrCandidateRow[] {
  if (decision === 'all') {
    return queryAll<ArrCandidateRow>(
      `SELECT c.*, w.title AS wishlist_title
       FROM arr_candidates c
       LEFT JOIN wishlist_items w ON w.id = c.wishlist_id
       WHERE c.profile_id = ?
       ORDER BY c.seen_at DESC LIMIT 100`,
      [profileId]
    );
  }
  return queryAll<ArrCandidateRow>(
    `SELECT c.*, w.title AS wishlist_title
     FROM arr_candidates c
     LEFT JOIN wishlist_items w ON w.id = c.wishlist_id
     WHERE c.profile_id = ? AND c.decision = ?
     ORDER BY c.seen_at DESC LIMIT 100`,
    [profileId, decision]
  );
}

export function getArrCandidateById(id: number): ArrCandidateRow | null {
  return queryOne<ArrCandidateRow>('SELECT * FROM arr_candidates WHERE id = ?', [id]);
}

export function updateArrCandidateDecision(
  id: number,
  decision: 'accepted' | 'rejected' | 'pending_review'
): void {
  execute('UPDATE arr_candidates SET decision = ? WHERE id = ?', [decision, id]);
  saveDatabase();
}

export function logArrActivity(
  profileId: number,
  wishlistId: number | null,
  event: string,
  detail: string
): void {
  execute(
    'INSERT INTO arr_activity (profile_id, wishlist_id, event, detail, created_at) VALUES (?, ?, ?, ?, ?)',
    [profileId, wishlistId, event, detail, new Date().toISOString()]
  );
}

export function listArrActivity(profileId = 1, limit = 60): ArrActivityRow[] {
  return queryAll<ArrActivityRow>(
    'SELECT * FROM arr_activity WHERE profile_id = ? ORDER BY id DESC LIMIT ?',
    [profileId, limit]
  );
}

export function getTelegramChannelCursor(channel: string): number {
  const row = queryOne<{ last_msg_id: number }>(
    'SELECT last_msg_id FROM telegram_channel_cursors WHERE channel = ?',
    [channel]
  );
  return row?.last_msg_id ?? 0;
}

export function setTelegramChannelCursor(channel: string, lastMsgId: number): void {
  execute(
    `INSERT INTO telegram_channel_cursors (channel, last_msg_id, last_checked_at)
     VALUES (?, ?, ?)
     ON CONFLICT(channel) DO UPDATE SET
       last_msg_id = MAX(telegram_channel_cursors.last_msg_id, excluded.last_msg_id),
       last_checked_at = excluded.last_checked_at`,
    [channel, lastMsgId, new Date().toISOString()]
  );
}

export function listTelegramChannelCursors(): Array<{
  channel: string;
  last_msg_id: number;
  last_checked_at: string | null;
}> {
  return queryAll(
    'SELECT channel, last_msg_id, last_checked_at FROM telegram_channel_cursors ORDER BY last_checked_at DESC'
  );
}

export interface TelegramForwardRuleRow {
  id: number;
  source_channel: string;
  source_title: string;
  target_peer: string;
  enabled: number;
  last_msg_id: number;
  forwarded_count: number;
  last_forwarded_at: string | null;
}

export function listTelegramForwardRules(): TelegramForwardRuleRow[] {
  return queryAll<TelegramForwardRuleRow>(
    'SELECT * FROM telegram_forward_rules ORDER BY id DESC'
  );
}

export function upsertTelegramForwardRule(
  sourceChannel: string,
  sourceTitle: string,
  targetPeer: string
): TelegramForwardRuleRow {
  const cleanTarget = targetPeer.trim() || 'me';
  execute(
    `INSERT INTO telegram_forward_rules (source_channel, source_title, target_peer, enabled)
     VALUES (?, ?, ?, 1)
     ON CONFLICT(source_channel, target_peer) DO UPDATE SET
       source_title = excluded.source_title,
       enabled = 1`,
    [sourceChannel, sourceTitle, cleanTarget]
  );
  saveDatabase();
  return queryOne<TelegramForwardRuleRow>(
    'SELECT * FROM telegram_forward_rules WHERE source_channel = ? AND target_peer = ?',
    [sourceChannel, cleanTarget]
  )!;
}

export function toggleTelegramForwardRule(id: number, enabled: boolean): void {
  execute('UPDATE telegram_forward_rules SET enabled = ? WHERE id = ?', [enabled ? 1 : 0, id]);
  saveDatabase();
}

export function deleteTelegramForwardRule(id: number): void {
  execute('DELETE FROM telegram_forward_rules WHERE id = ?', [id]);
  saveDatabase();
}

export function updateTelegramForwardRuleProgress(
  id: number,
  lastMsgId: number,
  addedCount: number
): void {
  execute(
    `UPDATE telegram_forward_rules
     SET last_msg_id = MAX(last_msg_id, ?),
         forwarded_count = forwarded_count + ?,
         last_forwarded_at = CASE WHEN ? > 0 THEN ? ELSE last_forwarded_at END
     WHERE id = ?`,
    [lastMsgId, addedCount, addedCount, new Date().toISOString(), id]
  );
  saveDatabase();
}
