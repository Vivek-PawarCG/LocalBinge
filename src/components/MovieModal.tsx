import React, { useEffect, useMemo, useState } from 'react';
import { ArrowLeft, BookmarkPlus, Check, Download, Play, Plus, RotateCcw, Wand2, X } from 'lucide-react';
import { api, getMediaOrigin, isElectron } from '../api';
import { MediaCategory, MediaItem, SeriesItem, formatTime } from '../types';
import { RichTitleDetails, fetchRichTitleDetails } from '../utils/cinemetaDetails';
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
  onChangeCategory?: (item: MediaItem, category: MediaCategory) => Promise<void>;
  onSelectMovie: (item: MediaItem) => void;
  onSelectSeries: (seriesId: number) => void;
  onRequestDownload: (item: MediaItem) => void;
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
  onChangeCategory,
  onSelectMovie,
  onSelectSeries,
  onRequestDownload,
}) => {
  const origin = getMediaOrigin(serverPort);
  const versions = movie.versions && movie.versions.length > 1 ? movie.versions : [movie];
  const [selectedVer, setSelectedVer] = useState<MediaItem>(versions[0]);
  const [richDetails, setRichDetails] = useState<RichTitleDetails | null>(null);

  useEffect(() => {
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prev;
    };
  }, []);

  useEffect(() => {
    setSelectedVer(versions[0]);
    setRichDetails(null);
    let cancelled = false;
    fetchRichTitleDetails('movie', movie.title, movie.year).then((d) => {
      if (!cancelled) setRichDetails(d);
    });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [movie.id]);

  const isOnline = Boolean(
    selectedVer.stream_url &&
      (selectedVer.stream_url.startsWith('tg://') || /^https?:\/\//i.test(selectedVer.stream_url))
  );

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

        <div className="series-hero" style={{ minHeight: 370 }}>
          {bgUrl && (
            <div
              className="series-hero-bg"
              style={{ backgroundImage: `url("${bgUrl}")`, filter: 'brightness(0.72)' }}
            />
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
            {(movie.poster_url || movie.backdrop_url) && (
              <img
                src={movie.poster_url || movie.backdrop_url || ''}
                alt={movie.title}
                style={{
                  width: 148,
                  height: 222,
                  objectFit: 'cover',
                  borderRadius: 10,
                  border: '1px solid rgba(255,255,255,0.16)',
                  boxShadow: '0 14px 36px rgba(0,0,0,0.75)',
                  flexShrink: 0,
                }}
              />
            )}

            <div style={{ flex: 1, minWidth: 260 }}>
              {movie.logo_url ? (
                <img
                  src={movie.logo_url}
                  alt={movie.title}
                  style={{
                    maxWidth: 280,
                    maxHeight: 84,
                    objectFit: 'contain',
                    marginBottom: 10,
                    display: 'block',
                    filter: 'drop-shadow(0 4px 16px rgba(0,0,0,0.85))',
                  }}
                />
              ) : (
                <h2 style={{ fontSize: 34, fontWeight: 800, marginBottom: 8, textShadow: '0 2px 12px rgba(0,0,0,0.9)' }}>
                  {movie.title}
                </h2>
              )}

              <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 10, fontSize: 13.5, color: '#d4d4d4', marginBottom: 12 }}>
                {richDetails?.rating && (
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontWeight: 600 }}>
                    <span style={{ color: '#f5c518' }}>★</span>
                    <span>{richDetails.rating}</span>
                  </span>
                )}
                {movie.year && <span style={{ color: '#46d369', fontWeight: 700 }}>{movie.year}</span>}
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
                {movie.duration > 0 && <span>{formatTime(movie.duration)}</span>}
                <span className="card-hd-pill">
                  {versions.length > 1 ? formatQualitySummary(versions) : 'HD'}
                </span>
              </div>

              {selectedVer.duration > 0 && selectedVer.position && selectedVer.position > 5 ? (
                <div style={{ maxWidth: 280, marginBottom: 14 }}>
                  <div style={{ height: 4, background: 'rgba(255,255,255,0.2)', borderRadius: 999, overflow: 'hidden', marginBottom: 5 }}>
                    <div
                      style={{
                        width: `${Math.min(100, Math.round((selectedVer.position / selectedVer.duration) * 100))}%`,
                        height: '100%',
                        background: '#e50914',
                      }}
                    />
                  </div>
                  <div style={{ fontSize: 12, color: '#b3b3b3', fontWeight: 600 }}>
                    {Math.max(1, Math.round((selectedVer.duration - selectedVer.position) / 60))}m left
                  </div>
                </div>
              ) : null}

              <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 10 }}>
                <button
                  className="btn-play"
                  style={{ borderRadius: 999, padding: '10px 22px' }}
                  onClick={() => {
                    onClose();
                    onPlay(selectedVer);
                  }}
                >
                  <Play size={17} fill="black" />
                  <span>{selectedVer.position && selectedVer.position > 5 ? 'Resume' : 'Play'}</span>
                </button>

                {selectedVer.position && selectedVer.position > 5 ? (
                  <button
                    className="icon-btn"
                    style={{ padding: '10px 14px', borderRadius: 999, background: 'rgba(255,255,255,0.1)' }}
                    onClick={() => {
                      onClose();
                      onPlay({ ...selectedVer, position: 0 });
                    }}
                    title="Start from beginning"
                  >
                    <RotateCcw size={15} />
                    <span>Start Over</span>
                  </button>
                ) : null}

                {versions.length > 1 && (
                  <select
                    className="form-input"
                    style={{ width: 'auto', padding: '9px 12px', fontSize: 13, borderRadius: 999, background: 'rgba(20,20,20,0.88)' }}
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
                  style={{ width: 38, height: 38, padding: 0, borderRadius: '50%', justifyContent: 'center' }}
                  onClick={() => onToggleMyList(movie)}
                  title={inMyList ? 'Remove from My List' : 'Add to My List'}
                  aria-label={inMyList ? 'Remove from My List' : 'Add to My List'}
                >
                  {inMyList ? <Check size={16} color="#46d369" /> : <Plus size={16} />}
                </button>

                {isElectron() && isOnline && selectedVer.id > 0 && (
                  <button
                    className="icon-btn"
                    style={{ width: 38, height: 38, padding: 0, borderRadius: '50%', justifyContent: 'center' }}
                    onClick={() => onRequestDownload(selectedVer)}
                    title="Download for Offline Viewing"
                    aria-label="Download for Offline Viewing"
                  >
                    <Download size={16} />
                  </button>
                )}

                {isElectron() && (
                  <button
                    className="icon-btn"
                    style={{ width: 38, height: 38, padding: 0, borderRadius: '50%', justifyContent: 'center' }}
                    onClick={async (e) => {
                      const btn = e.currentTarget;
                      await api.arrAddWishlist({
                        imdb_id: richDetails?.imdbId || null,
                        media_type: 'movie',
                        category: movie.category === 'anime' ? 'anime' : 'movie',
                        title: movie.title,
                        year: movie.year,
                        poster_url: movie.poster_url,
                      });
                      btn.style.borderColor = '#46d369';
                      btn.style.color = '#46d369';
                      btn.title = 'Monitored in Wishlist';
                    }}
                    title="Monitor in Wishlist"
                    aria-label="Monitor in Wishlist"
                  >
                    <BookmarkPlus size={16} />
                  </button>
                )}

                {movie.id > 0 && (
                  <button
                    className="icon-btn"
                    style={{ width: 38, height: 38, padding: 0, borderRadius: '50%', justifyContent: 'center' }}
                    onClick={() => {
                      onClose();
                      onFixMatch(movie);
                    }}
                    title="Fix Match / Custom Poster"
                    aria-label="Fix Match / Custom Poster"
                  >
                    <Wand2 size={16} />
                  </button>
                )}

                {movie.id > 0 && onChangeCategory && (
                  <select
                    className="form-select"
                    style={{ width: 'auto', padding: '8px 14px', fontSize: 13, borderRadius: 999 }}
                    value={movie.category}
                    onChange={(e) => void onChangeCategory(selectedVer, e.target.value as MediaCategory)}
                    title="Move to Category"
                  >
                    <option value="movie">Movie</option>
                    <option value="anime">Anime</option>
                    <option value="series">Series</option>
                    <option value="stream">Stream</option>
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
              gridTemplateColumns: 'minmax(0, 2fr) minmax(220px, 1fr)',
              gap: 32,
              marginBottom: 28,
            }}
          >
            <div>
              {(movie.overview || richDetails?.overview) && (
                <p style={{ fontSize: 15, color: '#e5e5e5', lineHeight: 1.65 }}>
                  {movie.overview || richDetails?.overview}
                </p>
              )}
            </div>

            <div style={{ fontSize: 13, color: '#b3b3b3', display: 'flex', flexDirection: 'column', gap: 8 }}>
              {(movie.genres || richDetails?.genres?.length) && (
                <div>
                  <span style={{ color: '#777' }}>Genres: </span>
                  <span style={{ color: '#e5e5e5' }}>
                    {movie.genres || richDetails?.genres?.join(', ')}
                  </span>
                </div>
              )}
              {richDetails?.director && (
                <div>
                  <span style={{ color: '#777' }}>Director: </span>
                  <span style={{ color: '#e5e5e5' }}>{richDetails.director}</span>
                </div>
              )}
              {richDetails?.rating && (
                <div>
                  <span style={{ color: '#777' }}>IMDb Rating: </span>
                  <span style={{ color: '#f5c518', fontWeight: 700 }}>★ {richDetails.rating}/10</span>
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

          {richDetails && richDetails.cast.length > 0 && (
            <div style={{ marginBottom: 32 }}>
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
