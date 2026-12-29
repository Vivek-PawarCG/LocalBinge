import React, { useEffect, useMemo, useState } from 'react';
import { ArrowLeft, BookmarkPlus, CheckCircle2, Download, Play, Wand2, X } from 'lucide-react';
import { api, getMediaOrigin, isElectron } from '../api';
import { MediaCategory, MediaItem, SeriesItem, formatTime } from '../types';
import { RichTitleDetails, fetchRichTitleDetails } from '../utils/cinemetaDetails';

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
  const [richDetails, setRichDetails] = useState<RichTitleDetails | null>(null);

  useEffect(() => {
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prev;
    };
  }, []);

  useEffect(() => {
    setRichDetails(null);
    let cancelled = false;
    fetchRichTitleDetails('series', series.title, series.year).then((d) => {
      if (!cancelled) setRichDetails(d);
    });
    return () => {
      cancelled = true;
    };
  }, [series.id, series.title, series.year]);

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
      <div className="modal-panel" style={{ maxWidth: 940 }} onClick={(e) => e.stopPropagation()}>
        <button
          className="modal-close"
          style={{ left: 16, right: 'auto' }}
          onClick={onClose}
          aria-label="Back"
          title="Back"
        >
          <ArrowLeft size={18} />
        </button>
        <button className="modal-close" onClick={onClose} aria-label="Close">
          <X size={18} />
        </button>

        <div className="series-hero" style={{ minHeight: 350 }}>
          {heroBg && (
            <div className="series-hero-bg" style={{ backgroundImage: `url("${heroBg}")`, filter: 'brightness(0.72)' }} />
          )}
          <div
            className="series-hero-grad"
            style={{
              background:
                'linear-gradient(to right, rgba(20,20,20,0.96) 15%, rgba(20,20,20,0.55) 60%, rgba(20,20,20,0.85) 100%), linear-gradient(to top, #181818 5%, transparent 60%)',
            }}
          />
          <div
            className="series-hero-content"
            style={{
              maxWidth: '94%',
              display: 'flex',
              alignItems: 'flex-end',
              gap: 24,
              flexWrap: 'wrap',
            }}
          >
            {(series.poster_url || series.backdrop_url) && (
              <img
                src={series.poster_url || series.backdrop_url || ''}
                alt={series.title}
                style={{
                  width: 140,
                  height: 210,
                  objectFit: 'cover',
                  borderRadius: 10,
                  border: '1px solid rgba(255,255,255,0.16)',
                  boxShadow: '0 14px 36px rgba(0,0,0,0.75)',
                  flexShrink: 0,
                }}
              />
            )}

            <div style={{ flex: 1, minWidth: 260 }}>
              <h2 style={{ fontSize: 32, fontWeight: 800, marginBottom: 8 }}>{series.title}</h2>
              <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 10, fontSize: 13.5, color: '#d4d4d4', marginBottom: 16 }}>
                {(series.rating || richDetails?.rating) && (
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontWeight: 600 }}>
                    <span style={{ color: '#f5c518' }}>★</span>
                    <span>{series.rating || richDetails?.rating}</span>
                  </span>
                )}
                {series.year && <span>{series.year}</span>}
                {richDetails?.certification && (
                  <span
                    style={{
                      border: '1px solid rgba(255,255,255,0.45)',
                      borderRadius: 4,
                      padding: '1px 6px',
                      fontSize: 11,
                      fontWeight: 700,
                      letterSpacing: '0.04em',
                      color: '#e5e5e5',
                    }}
                  >
                    {richDetails.certification}
                  </span>
                )}
                <span>{episodes.length} Episodes</span>
              </div>
              <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
                {resumeTarget && (
                  <button
                    className="btn-play"
                    style={{ borderRadius: 999, padding: '10px 22px' }}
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
                  <button
                    className="btn-secondary"
                    style={{ width: 38, height: 38, padding: 0, borderRadius: '50%', justifyContent: 'center' }}
                    onClick={onFixMatch}
                    title="Fix Match / Custom Poster"
                    aria-label="Fix Match / Custom Poster"
                  >
                    <Wand2 size={16} />
                  </button>
                )}
                {isElectron() && (
                  <button
                    className="btn-secondary"
                    style={{ width: 38, height: 38, padding: 0, borderRadius: '50%', justifyContent: 'center' }}
                    onClick={async (e) => {
                      const btn = e.currentTarget;
                      await api.arrAddWishlist({
                        imdb_id: richDetails?.imdbId || null,
                        media_type: 'series',
                        category: series.category === 'anime' ? 'anime' : 'series',
                        title: series.title,
                        year: series.year,
                        poster_url: series.poster_url,
                      });
                      btn.style.borderColor = '#46d369';
                      btn.style.color = '#46d369';
                      btn.title = 'Monitored in Wishlist';
                    }}
                    title="Monitor new episodes in Wishlist"
                    aria-label="Monitor new episodes in Wishlist"
                  >
                    <BookmarkPlus size={16} />
                  </button>
                )}
                {onChangeCategory && (
                  <select
                    className="form-select"
                    style={{ width: 'auto', padding: '8px 14px', fontSize: 13, borderRadius: 999 }}
                    value={series.category}
                    onChange={(e) => void onChangeCategory(e.target.value as MediaCategory)}
                    title="Move to Category"
                  >
                    <option value="series">Series</option>
                    <option value="anime">Anime</option>
                    <option value="movie">Movie</option>
                    <option value="private">Private</option>
                  </select>
                )}
              </div>
            </div>
          </div>
        </div>

        <div className="series-body" style={{ padding: '24px 32px 36px' }}>
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'minmax(0, 2fr) minmax(200px, 1fr)',
              gap: 24,
              marginBottom: 24,
            }}
          >
            <div>
              {(series.overview || richDetails?.overview) && (
                <p style={{ fontSize: 14.5, color: '#e5e5e5', lineHeight: 1.65 }}>
                  {series.overview || richDetails?.overview}
                </p>
              )}
            </div>
            <div style={{ fontSize: 13, color: '#b3b3b3', display: 'flex', flexDirection: 'column', gap: 8 }}>
              {(series.genres || richDetails?.genres?.length) && (
                <div>
                  <span style={{ color: '#777' }}>Genres: </span>
                  <span style={{ color: '#e5e5e5' }}>
                    {series.genres || richDetails?.genres?.join(', ')}
                  </span>
                </div>
              )}
              {richDetails?.director && (
                <div>
                  <span style={{ color: '#777' }}>Creator / Director: </span>
                  <span style={{ color: '#e5e5e5' }}>{richDetails.director}</span>
                </div>
              )}
              {(series.rating || richDetails?.rating) && (
                <div>
                  <span style={{ color: '#777' }}>IMDb Rating: </span>
                  <span style={{ color: '#f5c518', fontWeight: 700 }}>
                    ★ {series.rating || richDetails?.rating}/10
                  </span>
                </div>
              )}
            </div>
          </div>

          {richDetails && richDetails.cast.length > 0 && (
            <div style={{ marginBottom: 28 }}>
              <h3 style={{ fontSize: 18, fontWeight: 700, marginBottom: 14 }}>Cast</h3>
              <div style={{ display: 'flex', gap: 16, overflowX: 'auto', paddingBottom: 8 }}>
                {richDetails.cast.map((c, idx) => (
                  <div
                    key={`${c.name}-${idx}`}
                    style={{ width: 92, flexShrink: 0, textAlign: 'center' }}
                  >
                    <div
                      style={{
                        width: 72,
                        height: 72,
                        borderRadius: '50%',
                        overflow: 'hidden',
                        margin: '0 auto 8px',
                        background: '#24242c',
                        border: '1px solid rgba(255,255,255,0.12)',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        fontWeight: 700,
                        fontSize: 18,
                        color: '#9ca3af',
                      }}
                    >
                      {c.photo ? (
                        <img
                          src={c.photo}
                          alt={c.name}
                          style={{ width: '100%', height: '100%', objectFit: 'cover' }}
                        />
                      ) : (
                        c.name.slice(0, 1).toUpperCase()
                      )}
                    </div>
                    <div style={{ fontSize: 12.5, fontWeight: 600, color: '#f4f4f5', lineHeight: 1.25 }}>
                      {c.name}
                    </div>
                    {c.character && (
                      <div style={{ fontSize: 11, color: '#9ca3af', marginTop: 2, lineHeight: 1.2 }}>
                        {c.character}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}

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
              const epMeta = richDetails?.episodes.find(
                (m) => m.season === (ep.season_number ?? 1) && m.episode === (ep.episode_number ?? 1)
              );
              const thumb =
                (ep.thumbnail_path && origin
                  ? `${origin}/thumb?path=${encodeURIComponent(ep.thumbnail_path)}`
                  : '') ||
                epMeta?.thumbnail ||
                series.backdrop_url ||
                series.poster_url ||
                '';
              const epTitle = epMeta?.name || ep.title;
              const epOverview = ep.overview || epMeta?.overview || '';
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
                  <div className="episode-thumb" style={{ position: 'relative' }}>
                    {thumb ? (
                      <img src={thumb} alt={ep.title} loading="lazy" />
                    ) : (
                      <div className="card-placeholder">
                        <Play size={20} />
                      </div>
                    )}
                    <div
                      style={{
                        position: 'absolute',
                        inset: 0,
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        background: 'rgba(0,0,0,0.28)',
                      }}
                    >
                      <div
                        style={{
                          width: 30,
                          height: 30,
                          borderRadius: '50%',
                          background: 'rgba(0,0,0,0.65)',
                          border: '1px solid rgba(255,255,255,0.45)',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                        }}
                      >
                        <Play size={13} fill="#fff" color="#fff" />
                      </div>
                    </div>
                    {pct > 0 && (
                      <div className="card-progress-track">
                        <div className="card-progress-fill" style={{ width: `${pct}%` }} />
                      </div>
                    )}
                  </div>
                  <div className="episode-info">
                    <div className="episode-title">{epTitle}</div>
                    {epOverview && (
                      <div
                        style={{
                          fontSize: 12.5,
                          color: '#a1a1aa',
                          lineHeight: 1.45,
                          margin: '3px 0 5px',
                          display: '-webkit-box',
                          WebkitLineClamp: 2,
                          WebkitBoxOrient: 'vertical',
                          overflow: 'hidden',
                        }}
                      >
                        {epOverview}
                      </div>
                    )}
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
