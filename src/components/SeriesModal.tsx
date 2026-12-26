import React, { useEffect, useMemo, useState } from 'react';
import { CheckCircle2, Download, Play, Wand2, X } from 'lucide-react';
import { api, getMediaOrigin, isElectron } from '../api';
import { MediaCategory, MediaItem, SeriesItem, formatTime } from '../types';

interface SeriesModalProps {
  series: SeriesItem;
  episodes: MediaItem[];
  serverPort: number;
  onClose: () => void;
  onPlayEpisode: (episode: MediaItem, queue: MediaItem[]) => void;
  onFixMatch?: () => void;
  onChangeCategory?: (category: MediaCategory) => Promise<void>;
  onRequestDownload?: (item: MediaItem) => void;
}

export const SeriesModal: React.FC<SeriesModalProps> = ({
  series,
  episodes,
  serverPort,
  onClose,
  onPlayEpisode,
  onFixMatch,
  onChangeCategory,
  onRequestDownload,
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
  const [downloadMap, setDownloadMap] = useState<Record<number, number>>({});

  useEffect(() => {
    return api.onDownloadProgress((p) => {
      if (p.status === 'downloading') {
        setDownloadMap((prev) => ({ ...prev, [p.mediaId]: p.percent }));
      } else if (p.status === 'done') {
        setDownloadMap((prev) => ({ ...prev, [p.mediaId]: 100 }));
      } else if (p.status === 'error') {
        setDownloadMap((prev) => {
          const next = { ...prev };
          delete next[p.mediaId];
          return next;
        });
      }
    });
  }, []);

  const handleDownloadEpisode = async (e: React.MouseEvent, ep: MediaItem) => {
    e.stopPropagation();
    if (onRequestDownload) {
      onRequestDownload(ep);
      return;
    }
    setDownloadMap((prev) => ({ ...prev, [ep.id]: 0 }));
    try {
      await api.downloadMedia(ep.id);
    } catch {
      setDownloadMap((prev) => {
        const next = { ...prev };
        delete next[ep.id];
        return next;
      });
    }
  };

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
              {onChangeCategory && (
                <select
                  className="form-select"
                  style={{ width: 'auto', padding: '8px 12px', fontSize: 13 }}
                  value={series.category}
                  onChange={(e) => void onChangeCategory(e.target.value as MediaCategory)}
                  title="Move to Category"
                >
                  <option value="series">Category: Series</option>
                  <option value="anime">Category: Anime</option>
                  <option value="movie">Category: Movie</option>
                  <option value="private">Category: Private</option>
                </select>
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
                  {isElectron() &&
                    ep.id > 0 &&
                    ep.stream_url &&
                    (ep.stream_url.startsWith('tg://') || /^https?:\/\//i.test(ep.stream_url)) && (
                      <button
                        type="button"
                        className="icon-btn"
                        style={{ padding: '6px 10px', fontSize: 11.5, flexShrink: 0 }}
                        disabled={downloadMap[ep.id] !== undefined}
                        onClick={(e) => handleDownloadEpisode(e, ep)}
                        title="Download Episode for Offline Viewing"
                      >
                        <Download
                          size={13}
                          color={downloadMap[ep.id] === 100 ? '#46d369' : undefined}
                        />
                        <span>
                          {downloadMap[ep.id] === 100
                            ? 'Saved'
                            : downloadMap[ep.id] !== undefined
                            ? `${downloadMap[ep.id]}%`
                            : 'Download'}
                        </span>
                      </button>
                    )}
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
