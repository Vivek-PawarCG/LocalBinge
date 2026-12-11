import React, { useEffect, useMemo, useState } from 'react';
import { Check, Download, Play, Plus, Wand2, X } from 'lucide-react';
import { api, getMediaOrigin, isElectron } from '../api';
import { MediaItem, SeriesItem, formatTime } from '../types';
import { formatQualitySummary } from '../utils/movieGrouping';

interface MovieModalProps {
  movie: MediaItem;
  allMovies: MediaItem[];
  allSeries: SeriesItem[];
  serverPort: number;
  inMyList: boolean;
  onClose: () => void;
  onPlay: (item: MediaItem) => void;
  onToggleMyList: (item: MediaItem) => void;
  onFixMatch: (item: MediaItem) => void;
  onSelectMovie: (item: MediaItem) => void;
  onSelectSeries: (seriesId: number) => void;
  onDownloaded: () => void;
}

function getBaseFranchiseName(title: string): string {
  return title
    .toLowerCase()
    .replace(/\b(?:part|pt|vol|chapter|episode)?\s*(?:[ivx]+|\d+)\b/g, '')
    .replace(/[:\-–].*$/, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

export const MovieModal: React.FC<MovieModalProps> = ({
  movie,
  allMovies,
  allSeries,
  serverPort,
  inMyList,
  onClose,
  onPlay,
  onToggleMyList,
  onFixMatch,
  onSelectMovie,
  onSelectSeries,
  onDownloaded,
}) => {
  const origin = getMediaOrigin(serverPort);
  const versions = movie.versions && movie.versions.length > 1 ? movie.versions : [movie];
  const [selectedVer, setSelectedVer] = useState<MediaItem>(versions[0]);
  const [downloadPct, setDownloadPct] = useState<number | null>(null);
  const [downloadErr, setDownloadErr] = useState<string | null>(null);

  useEffect(() => {
    setSelectedVer(versions[0]);
    setDownloadPct(null);
    setDownloadErr(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [movie.id]);

  useEffect(() => {
    return api.onDownloadProgress((p) => {
      if (p.mediaId !== selectedVer.id) return;
      if (p.status === 'downloading') setDownloadPct(p.percent);
      else if (p.status === 'done') {
        setDownloadPct(100);
        onDownloaded();
      } else if (p.status === 'error') {
        setDownloadPct(null);
        setDownloadErr(p.message || 'Download failed');
      }
    });
  }, [selectedVer.id, onDownloaded]);

  const isOnline = Boolean(
    selectedVer.stream_url &&
      (selectedVer.stream_url.startsWith('tg://') || /^https?:\/\//i.test(selectedVer.stream_url))
  );

  const handleDownload = async () => {
    setDownloadErr(null);
    setDownloadPct(0);
    try {
      await api.downloadMedia(selectedVer.id);
    } catch (err) {
      setDownloadPct(null);
      setDownloadErr(err instanceof Error ? err.message : 'Download failed');
    }
  };

  const bgUrl =
    movie.backdrop_url ||
    movie.poster_url ||
    (movie.thumbnail_path && origin ? `${origin}/thumb?path=${encodeURIComponent(movie.thumbnail_path)}` : '');

  // Suggest sequels/prequels first, then movies/series sharing genres
  const suggestions = useMemo(() => {
    const base = getBaseFranchiseName(movie.title);
    const movieGenres = new Set(
      (movie.genres || '')
        .split(',')
        .map((g) => g.trim().toLowerCase())
        .filter(Boolean)
    );

    const scored: Array<
      | { score: number; kind: 'movie'; item: MediaItem }
      | { score: number; kind: 'series'; item: SeriesItem }
    > = [];

    for (const m of allMovies) {
      if (m.id === movie.id) continue;
      let score = 0;
      const mBase = getBaseFranchiseName(m.title);
      if (base.length >= 3 && (mBase === base || mBase.includes(base) || base.includes(mBase))) {
        score += 100;
      }
      const gList = (m.genres || '').split(',').map((g) => g.trim().toLowerCase());
      for (const g of gList) {
        if (g && movieGenres.has(g)) score += 10;
      }
      if (m.backdrop_url || m.poster_url) score += 2;
      if (score > 2) scored.push({ score, kind: 'movie', item: m });
    }

    for (const s of allSeries) {
      let score = 0;
      const sBase = getBaseFranchiseName(s.title);
      if (base.length >= 3 && (sBase === base || sBase.includes(base) || base.includes(sBase))) {
        score += 90;
      }
      const gList = (s.genres || '').split(',').map((g) => g.trim().toLowerCase());
      for (const g of gList) {
        if (g && movieGenres.has(g)) score += 8;
      }
      if (score >= 16) scored.push({ score, kind: 'series', item: s });
    }

    return scored.sort((a, b) => b.score - a.score).slice(0, 9);
  }, [movie, allMovies, allSeries]);

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-panel" style={{ maxWidth: 860 }} onClick={(e) => e.stopPropagation()}>
        <button className="modal-close" onClick={onClose} aria-label="Close">
          <X size={18} />
        </button>

        <div className="series-hero" style={{ height: 360 }}>
          {bgUrl && (
            <div
              className="series-hero-bg"
              style={{ backgroundImage: `url("${bgUrl}")`, filter: 'brightness(0.78)' }}
            />
          )}
          <div className="series-hero-grad" />

          <div className="series-hero-content" style={{ maxWidth: '92%' }}>
            {movie.logo_url ? (
              <img
                src={movie.logo_url}
                alt={movie.title}
                style={{
                  maxWidth: 300,
                  maxHeight: 92,
                  objectFit: 'contain',
                  marginBottom: 14,
                  display: 'block',
                  filter: 'drop-shadow(0 4px 16px rgba(0,0,0,0.85))',
                }}
              />
            ) : (
              <h2 style={{ fontSize: 34, fontWeight: 800, marginBottom: 12, textShadow: '0 2px 12px rgba(0,0,0,0.9)' }}>
                {movie.title}
              </h2>
            )}

            <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 10 }}>
              <button
                className="btn-play"
                onClick={() => {
                  onClose();
                  onPlay(selectedVer);
                }}
              >
                <Play size={18} fill="black" />
                <span>Play{selectedVer.position && selectedVer.position > 5 ? ' (Resume)' : ''}</span>
              </button>

              {versions.length > 1 && (
                <select
                  className="form-input"
                  style={{ width: 'auto', padding: '9px 12px', fontSize: 13, background: 'rgba(20,20,20,0.88)' }}
                  value={selectedVer.id}
                  onChange={(e) => {
                    const found = versions.find((v) => v.id === Number(e.target.value));
                    if (found) setSelectedVer(found);
                  }}
                >
                  {versions.map((v) => {
                    const h = v.height ?? 0;
                    const label = h >= 2000 ? '4K (2160p)' : h >= 1000 ? '1080p' : h >= 700 ? '720p' : h >= 400 ? '480p' : 'HD';
                    return (
                      <option key={v.id} value={v.id}>
                        {label}
                      </option>
                    );
                  })}
                </select>
              )}

              <button
                className="icon-btn"
                style={{ padding: '10px 14px', borderRadius: 999 }}
                onClick={() => onToggleMyList(movie)}
                title={inMyList ? 'Remove from My List' : 'Add to My List'}
              >
                {inMyList ? <Check size={16} color="#46d369" /> : <Plus size={16} />}
                <span>{inMyList ? 'In My List' : 'My List'}</span>
              </button>

              {isElectron() && isOnline && selectedVer.id > 0 && (
                <button
                  className="icon-btn"
                  style={{ padding: '10px 14px', borderRadius: 999 }}
                  disabled={downloadPct !== null && downloadPct < 100}
                  onClick={handleDownload}
                  title="Download for Offline Viewing"
                >
                  <Download size={15} color={downloadPct === 100 ? '#46d369' : undefined} />
                  <span>
                    {downloadPct === 100
                      ? 'Downloaded'
                      : downloadPct !== null
                      ? `Downloading ${downloadPct}%`
                      : 'Download'}
                  </span>
                </button>
              )}

              {movie.id > 0 && (
                <button
                  className="icon-btn"
                  style={{ padding: '10px 12px', borderRadius: 999 }}
                  onClick={() => {
                    onClose();
                    onFixMatch(movie);
                  }}
                  title="Fix Match / Custom Poster"
                >
                  <Wand2 size={15} />
                </button>
              )}
            </div>

            {downloadErr && (
              <div style={{ fontSize: 12, color: '#ff6b72', marginTop: 8 }}>{downloadErr}</div>
            )}
          </div>
        </div>

        <div className="series-body">
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'minmax(0, 2fr) minmax(180px, 1fr)',
              gap: 24,
              marginBottom: 24,
            }}
          >
            <div>
              <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 10, fontSize: 13.5, color: '#d4d4d4', marginBottom: 10 }}>
                {movie.year && <span style={{ color: '#46d369', fontWeight: 700 }}>{movie.year}</span>}
                {movie.duration > 0 && <span>{formatTime(movie.duration)}</span>}
                <span className="card-hd-pill">
                  {versions.length > 1 ? formatQualitySummary(versions) : 'HD'}
                </span>
              </div>
              {movie.overview && (
                <p style={{ fontSize: 14, color: '#e5e5e5', lineHeight: 1.6 }}>
                  {movie.overview}
                </p>
              )}
            </div>

            <div style={{ fontSize: 13, color: '#b3b3b3', display: 'flex', flexDirection: 'column', gap: 8 }}>
              {movie.genres && (
                <div>
                  <span style={{ color: '#777' }}>Genres: </span>
                  <span style={{ color: '#e5e5e5' }}>{movie.genres}</span>
                </div>
              )}
              <div>
                <span style={{ color: '#777' }}>Source: </span>
                <span style={{ color: '#e5e5e5' }}>
                  {isOnline ? 'Telegram / Online' : 'Local Offline'}
                </span>
              </div>
              {selectedVer.video_codec && (
                <div>
                  <span style={{ color: '#777' }}>Codec: </span>
                  <span style={{ color: '#e5e5e5', textTransform: 'uppercase' }}>
                    {selectedVer.video_codec}
                    {selectedVer.audio_codec ? ` • ${selectedVer.audio_codec}` : ''}
                  </span>
                </div>
              )}
            </div>
          </div>

          {suggestions.length > 0 && (
            <div>
              <h3 style={{ fontSize: 17, fontWeight: 700, marginBottom: 12 }}>More Like This</h3>
              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: 'repeat(auto-fill, minmax(210px, 1fr))',
                  gap: 12,
                }}
              >
                {suggestions.map((s) => {
                  const img = s.item.backdrop_url || s.item.poster_url;
                  const title = s.item.title;
                  const sub =
                    s.kind === 'movie'
                      ? [s.item.year, s.item.duration ? formatTime(s.item.duration) : null].filter(Boolean).join(' • ')
                      : [s.item.year, s.item.episode_count ? `${s.item.episode_count} Eps` : 'Series'].filter(Boolean).join(' • ');
                  return (
                    <div
                      key={`${s.kind}-${s.item.id}`}
                      onClick={() => {
                        if (s.kind === 'movie') onSelectMovie(s.item);
                        else {
                          onClose();
                          onSelectSeries(s.item.id);
                        }
                      }}
                      style={{
                        background: '#222',
                        borderRadius: 8,
                        overflow: 'hidden',
                        cursor: 'pointer',
                        border: '1px solid rgba(255,255,255,0.08)',
                      }}
                    >
                      <div style={{ height: 118, background: '#111' }}>
                        {img && (
                          <img
                            src={img}
                            alt={title}
                            style={{ width: '100%', height: '100%', objectFit: 'cover' }}
                          />
                        )}
                      </div>
                      <div style={{ padding: '10px 12px' }}>
                        <div style={{ fontSize: 13.5, fontWeight: 700, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                          {title}
                        </div>
                        <div style={{ fontSize: 11.5, color: '#9e9e9e', marginTop: 3 }}>{sub}</div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
