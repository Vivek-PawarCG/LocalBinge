import React, { useEffect, useState } from 'react';
import { Award, CheckCircle2, Clock, Film, Tv } from 'lucide-react';
import { api } from '../api';
import { MediaItem, Profile, WatchStats } from '../types';
import { MediaCard } from './MediaCard';

interface StatsViewProps {
  profile: Profile;
  serverPort: number;
  moviesCount: number;
  seriesCount: number;
  cloudLocked?: boolean;
  onUnlockCloud?: () => void;
  onPlayMedia: (item: MediaItem) => void;
}

export const StatsView: React.FC<StatsViewProps> = ({
  profile,
  serverPort,
  moviesCount,
  seriesCount,
  cloudLocked = false,
  onUnlockCloud,
  onPlayMedia,
}) => {
  const [stats, setStats] = useState<WatchStats | null>(null);

  useEffect(() => {
    api.getWatchStats(profile.id).then(setStats).catch(() => {});
  }, [profile.id]);

  if (!stats) {
    return (
      <div className="search-page" style={{ color: '#b3b3b3' }}>
        Loading stats...
      </div>
    );
  }

  const hours = (stats.totalSecondsWatched / 3600).toFixed(1);
  const maxGenreCount = stats.topGenres[0]?.count || 1;

  return (
    <div className="search-page">
      <div style={{ display: 'flex', alignItems: 'center', gap: 14, marginBottom: 24 }}>
        <div
          className="navbar-avatar"
          style={{ background: profile.avatar_color, width: 46, height: 46, fontSize: 20 }}
        >
          {profile.name.slice(0, 1).toUpperCase()}
        </div>
        <div>
          <h1 style={{ fontSize: 26, fontWeight: 800 }}>My LocalBinge — {profile.name}</h1>
          <p style={{ fontSize: 13, color: '#b3b3b3' }}>
            Your personal watch stats, favorite genres, and recent history
          </p>
        </div>
      </div>

      <div className="stats-grid">
        <div className="stat-card">
          <Film size={22} color="#46d369" />
          <div className="stat-value">{moviesCount}</div>
          <div className="stat-label">Movies Available</div>
        </div>
        <div className="stat-card">
          <Tv size={22} color="#46d369" />
          <div className="stat-value">{seriesCount}</div>
          <div className="stat-label">Series Available</div>
        </div>
        <div className="stat-card">
          <Clock size={22} color="#e50914" />
          <div className="stat-value">{hours}h</div>
          <div className="stat-label">Hours Watched</div>
        </div>
        <div className="stat-card">
          <Tv size={22} color="#e50914" />
          <div className="stat-value">{stats.episodesCompleted}</div>
          <div className="stat-label">Episodes Completed</div>
        </div>
        <div className="stat-card">
          <Film size={22} color="#e50914" />
          <div className="stat-value">{stats.moviesCompleted}</div>
          <div className="stat-label">Movies Completed</div>
        </div>
        <div className="stat-card">
          <Award size={22} color="#e50914" />
          <div className="stat-value">{stats.seriesCompleted}</div>
          <div className="stat-label">Series Finished</div>
        </div>
      </div>

      {stats.topGenres.length > 0 && (
        <div style={{ marginTop: 28, marginBottom: 32, maxWidth: 540 }}>
          <h2 style={{ fontSize: 17, fontWeight: 700, marginBottom: 12 }}>Top Genres</h2>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            {stats.topGenres.map((g) => (
              <div key={g.genre}>
                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13, marginBottom: 4 }}>
                  <span>{g.genre}</span>
                  <span style={{ color: '#b3b3b3' }}>{g.count}</span>
                </div>
                <div style={{ height: 6, background: '#262626', borderRadius: 999, overflow: 'hidden' }}>
                  <div
                    style={{
                      width: `${Math.round((g.count / maxGenreCount) * 100)}%`,
                      height: '100%',
                      background: '#e50914',
                      borderRadius: 999,
                    }}
                  />
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      <div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 14 }}>
          <CheckCircle2 size={18} color="#46d369" />
          <h2 style={{ fontSize: 18, fontWeight: 700 }}>Recently Watched</h2>
        </div>

        {stats.recentHistory.length === 0 ? (
          <p style={{ fontSize: 13, color: '#888' }}>
            Start watching a movie or episode to build your watch history.
          </p>
        ) : (
          <div className="media-grid" style={{ padding: 0 }}>
            {stats.recentHistory.map((item) => {
              const u = item.stream_url || item.file_path || '';
              const locked =
                cloudLocked && (u.startsWith('terabox-own://') || u.startsWith('terabox://'));
              return (
                <MediaCard
                  key={`hist-${item.id}`}
                  media={item}
                  landscape
                  locked={locked}
                  serverPort={serverPort}
                  onClick={() => (locked ? onUnlockCloud?.() : onPlayMedia(item))}
                  onRemoveContinue={async () => {
                    await api.removeFromContinueWatching(item.id, profile.id);
                    const updated = await api.getWatchStats(profile.id);
                    setStats(updated);
                  }}
                />
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};
