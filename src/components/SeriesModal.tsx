import React, { useMemo, useState } from 'react';
import { CheckCircle2, Play, Wand2, X } from 'lucide-react';
import { getMediaOrigin } from '../api';
import { MediaItem, SeriesItem, formatTime } from '../types';

interface SeriesModalProps {
  series: SeriesItem;
  episodes: MediaItem[];
  serverPort: number;
  onClose: () => void;
  onPlayEpisode: (episode: MediaItem, queue: MediaItem[]) => void;
  onFixMatch?: () => void;
}

export const SeriesModal: React.FC<SeriesModalProps> = ({
  series,
  episodes,
  serverPort,
  onClose,
  onPlayEpisode,
  onFixMatch,
}) => {
  const seasons = useMemo(() => {
    const set = new Set<number>();
    episodes.forEach((ep) => set.add(ep.season_number ?? 1));
    return Array.from(set).sort((a, b) => a - b);
  }, [episodes]);

  // Default to the season of the most recently watched episode, or first season
  const initialSeason = useMemo(() => {
    const inProgress = [...episodes]
      .filter((e) => e.last_watched_at)
      .sort((a, b) => (b.last_watched_at || '').localeCompare(a.last_watched_at || ''));
    if (inProgress.length > 0) {
      return inProgress[0].season_number ?? 1;
    }
    return seasons[0] ?? 1;
  }, [episodes, seasons]);

  const [selectedSeason, setSelectedSeason] = useState<number>(initialSeason);

  const seasonEpisodes = useMemo(
    () => episodes.filter((ep) => (ep.season_number ?? 1) === selectedSeason),
    [episodes, selectedSeason]
  );

  // Determine next/resume episode across the series
  const resumeTarget = useMemo(() => {
    const inProgress = [...episodes]
      .filter((e) => (e.position ?? 0) > 5 && !e.completed)
      .sort((a, b) => (b.last_watched_at || '').localeCompare(a.last_watched_at || ''));
    if (inProgress.length > 0) return inProgress[0];
    const firstUnwatched = episodes.find((e) => !e.completed);
    return firstUnwatched || episodes[0];
  }, [episodes]);

  const heroBg = series.backdrop_url || series.poster_url || '';

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-panel" onClick={(e) => e.stopPropagation()}>
        <button className="modal-close" onClick={onClose} aria-label="Close">
          <X size={18} />
        </button>

        <div className="series-hero">
          {heroBg && (
            <div className="series-hero-bg" style={{ backgroundImage: `url("${heroBg}")` }} />
          )}
          <div className="series-hero-grad" />
          <div className="series-hero-content">
            <h2 style={{ fontSize: 32, fontWeight: 800, marginBottom: 8 }}>{series.title}</h2>
            <div style={{ fontSize: 13, color: '#b3b3b3', marginBottom: 12 }}>
              {[
                series.year,
                series.genres,
                series.rating ? `★ ${series.rating}` : null,
                `${episodes.length} Episodes`,
              ]
                .filter(Boolean)
                .join('  •  ')}
            </div>
            {series.overview && (
              <p
                style={{
                  fontSize: 14,
                  color: '#dcdcdc',
                  lineHeight: 1.5,
                  marginBottom: 16,
                  maxHeight: 64,
                  overflow: 'hidden',
                }}
              >
                {series.overview}
              </p>
            )}
            <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
              {resumeTarget && (
                <button
                  className="btn-play"
                  onClick={() => onPlayEpisode(resumeTarget, episodes)}
                >
                  <Play size={16} fill="black" />
                  <span>
                    {(resumeTarget.position ?? 0) > 5 && !resumeTarget.completed
                      ? `Resume S${String(resumeTarget.season_number ?? 1).padStart(
                          2,
                          '0'
                        )}E${String(resumeTarget.episode_number ?? 1).padStart(2, '0')}`
                      : `Play S${String(resumeTarget.season_number ?? 1).padStart(2, '0')}E${String(
                          resumeTarget.episode_number ?? 1
                        ).padStart(2, '0')}`}
                  </span>
                </button>
              )}
              {onFixMatch && (
                <button className="btn-secondary" onClick={onFixMatch}>
                  <Wand2 size={16} />
                  <span>Fix Match</span>
                </button>
              )}
            </div>
          </div>
        </div>

        <div className="series-body">
          {seasons.length > 1 && (
            <div className="season-tabs">
              {seasons.map((s) => (
                <button
                  key={s}
                  className={`season-tab ${selectedSeason === s ? 'active' : ''}`}
                  onClick={() => setSelectedSeason(s)}
                >
                  Season {s}
                </button>
              ))}
            </div>
          )}

          <div className="episode-list">
            {seasonEpisodes.map((ep) => {
              const origin = getMediaOrigin(serverPort);
              const thumb =
                ep.thumbnail_path && origin
                  ? `${origin}/thumb?path=${encodeURIComponent(ep.thumbnail_path)}`
                  : '';
              const pct =
                ep.duration > 0 && ep.position
                  ? Math.min(100, Math.max(0, (ep.position / ep.duration) * 100))
                  : 0;

              return (
                <div
                  key={ep.id}
                  className="episode-row"
                  onClick={() => onPlayEpisode(ep, episodes)}
                >
                  <div
                    style={{
                      width: 28,
                      textAlign: 'center',
                      fontWeight: 700,
                      color: '#b3b3b3',
                      fontSize: 15,
                    }}
                  >
                    {ep.episode_number ?? '-'}
                  </div>
                  <div className="episode-thumb">
                    {thumb ? (
                      <img src={thumb} alt={ep.title} loading="lazy" />
                    ) : (
                      <div className="card-placeholder">
                        <Play size={20} />
                      </div>
                    )}
                    {pct > 0 && (
                      <div className="card-progress-track">
                        <div className="card-progress-fill" style={{ width: `${pct}%` }} />
                      </div>
                    )}
                  </div>
                  <div className="episode-info">
                    <div className="episode-title">{ep.title}</div>
                    <div className="episode-meta">
                      {ep.height ? (
                        <span className="card-hd-pill">{ep.height}p</span>
                      ) : null}
                      {ep.duration > 0 && <span>{formatTime(ep.duration)}</span>}
                      {ep.position && ep.position > 5 && !ep.completed ? (
                        <span style={{ color: '#ff6b72' }}>
                          Paused at {formatTime(ep.position)}
                        </span>
                      ) : null}
                      {ep.completed ? (
                        <span
                          style={{
                            color: '#46d369',
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: 4,
                          }}
                        >
                          <CheckCircle2 size={13} /> Watched
                        </span>
                      ) : null}
                    </div>
                  </div>
                  <Play size={18} color="#b3b3b3" />
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
};
