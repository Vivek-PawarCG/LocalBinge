import React, { useEffect, useMemo, useState } from 'react';
import { Check, ChevronLeft, ChevronRight, Info, Play, Plus } from 'lucide-react';
import { getMediaOrigin } from '../api';
import { MediaItem, MyListEntry, SeriesItem, formatTime } from '../types';

interface HeroBannerProps {
  continueWatching: MediaItem[];
  series: SeriesItem[];
  movies: MediaItem[];
  myList: MyListEntry[];
  serverPort: number;
  onPlayMedia: (item: MediaItem) => void;
  onPlaySeries: (seriesId: number) => void;
  onOpenSeries: (seriesId: number) => void;
  onToggleMyList: (itemType: 'media' | 'series', itemId: number) => void;
}

type HeroSlide =
  | { kind: 'continue'; item: MediaItem }
  | { kind: 'series'; item: SeriesItem }
  | { kind: 'movie'; item: MediaItem };

function shuffleArray<T>(arr: T[]): T[] {
  const copy = [...arr];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

// Keep hero selection constant per app launch (survives tab switches and background poster refreshes)
let sessionHeroKeys: Array<{ kind: 'series' | 'movie'; id: number }> | null = null;
let sessionContinueId: number | null = null;

export const HeroBanner: React.FC<HeroBannerProps> = ({
  continueWatching,
  series,
  movies,
  myList,
  serverPort,
  onPlayMedia,
  onPlaySeries,
  onOpenSeries,
  onToggleMyList,
}) => {
  const origin = getMediaOrigin(serverPort);
  const slides = useMemo<HeroSlide[]>(() => {
    const seriesById = new Map(series.map((s) => [s.id, s]));
    const moviesById = new Map(movies.map((m) => [m.id, m]));

    if (series.length === 0 && movies.length === 0 && continueWatching.length === 0) {
      sessionHeroKeys = null;
      sessionContinueId = null;
      return [];
    }

    const hasSeriesArtwork = (s: SeriesItem) => Boolean(s.backdrop_url || s.poster_url);
    const hasMediaArtwork = (m: MediaItem) =>
      Boolean(m.backdrop_url || m.poster_url || m.series_backdrop || m.series_poster || m.thumbnail_path);

    if (!sessionHeroKeys || sessionHeroKeys.length === 0) {
      const artPool: Array<{ kind: 'series' | 'movie'; id: number }> = [
        ...series.filter(hasSeriesArtwork).map((s) => ({ kind: 'series' as const, id: s.id })),
        ...movies.filter(hasMediaArtwork).map((m) => ({ kind: 'movie' as const, id: m.id })),
      ];
      const pool =
        artPool.length > 0
          ? artPool
          : [
              ...series.map((s) => ({ kind: 'series' as const, id: s.id })),
              ...movies.map((m) => ({ kind: 'movie' as const, id: m.id })),
            ];
      if (pool.length > 0) {
        sessionHeroKeys = shuffleArray(pool).slice(0, 6);
      }
    }

    if (sessionContinueId === null && continueWatching.length > 0) {
      const firstWithArt = continueWatching.find(hasMediaArtwork) || continueWatching[0];
      if (firstWithArt) {
        sessionContinueId = firstWithArt.id;
      }
    }

    const resolved: HeroSlide[] = [];
    if (sessionContinueId !== null) {
      const cw = continueWatching.find((c) => c.id === sessionContinueId);
      if (cw) resolved.push({ kind: 'continue', item: cw });
    }

    for (const key of sessionHeroKeys || []) {
      if (key.kind === 'series') {
        const s = seriesById.get(key.id);
        if (s) resolved.push({ kind: 'series', item: s });
      } else {
        const m = moviesById.get(key.id);
        if (m) resolved.push({ kind: 'movie', item: m });
      }
    }

    return resolved.slice(0, 7);
  }, [continueWatching, series, movies]);

  const [activeIndex, setActiveIndex] = useState(0);
  const [paused, setPaused] = useState(false);
  const [logoFailed, setLogoFailed] = useState(false);
  const [bgIdx, setBgIdx] = useState(0);

  useEffect(() => {
    setLogoFailed(false);
    setBgIdx(0);
  }, [activeIndex, slides.length]);

  useEffect(() => {
    if (activeIndex >= slides.length) {
      setActiveIndex(0);
    }
  }, [slides.length, activeIndex]);

  useEffect(() => {
    if (slides.length <= 1 || paused) return;
    const timer = window.setInterval(() => {
      setActiveIndex((prev) => (prev + 1) % slides.length);
    }, 8000);
    return () => window.clearInterval(timer);
  }, [slides.length, paused]);

  if (slides.length === 0) {
    return null;
  }

  const current = slides[activeIndex] || slides[0];

  let badge = 'Featured';
  let title = '';
  let logoUrl = '';
  let meta = '';
  let overview = '';
  const bgCandidates: string[] = [];
  let playLabel = 'Play';
  let onPlay = () => {};
  let onInfo: (() => void) | null = null;

  if (current.kind === 'continue') {
    const c = current.item;
    const isEp = c.media_type === 'episode';
    badge = 'Continue Watching';
    title = isEp ? c.series_title || c.title : c.title;
    logoUrl = (isEp ? c.series_logo : c.logo_url) || '';
    const epTag =
      isEp && c.season_number != null && c.episode_number != null
        ? `S${String(c.season_number).padStart(2, '0')}E${String(c.episode_number).padStart(
            2,
            '0'
          )} • ${c.title}`
        : '';
    const remaining =
      c.duration > 0 && c.position
        ? `${formatTime(Math.max(0, c.duration - c.position))} left`
        : `At ${formatTime(c.position || 0)}`;
    meta = [epTag, remaining].filter(Boolean).join('  •  ');
    overview =
      c.overview ||
      (isEp
        ? `Resume right where you left off.`
        : 'Resume your movie right where you left off.');
    if (c.series_backdrop) bgCandidates.push(c.series_backdrop);
    if (c.backdrop_url) bgCandidates.push(c.backdrop_url);
    if (c.thumbnail_path && origin) {
      bgCandidates.push(`${origin}/thumb?path=${encodeURIComponent(c.thumbnail_path)}`);
    }
    if (c.series_poster) bgCandidates.push(c.series_poster);
    if (c.poster_url) bgCandidates.push(c.poster_url);
    playLabel = 'Resume';
    onPlay = () => onPlayMedia(c);
    if (c.series_id) {
      onInfo = () => onOpenSeries(c.series_id!);
    }
  } else if (current.kind === 'series') {
    const s = current.item;
    badge = s.category === 'anime' ? 'Featured Anime' : 'Featured Series';
    title = s.title;
    logoUrl = s.logo_url || '';
    meta = [
      s.year,
      s.genres,
      s.rating ? `★ ${s.rating}` : null,
      s.episode_count ? `${s.episode_count} Episodes` : null,
    ]
      .filter(Boolean)
      .join('  •  ');
    overview = s.overview || 'Watch episodes from your local collection.';
    if (s.backdrop_url) bgCandidates.push(s.backdrop_url);
    if (s.poster_url) bgCandidates.push(s.poster_url);
    playLabel = 'Play';
    onPlay = () => onPlaySeries(s.id);
    onInfo = () => onOpenSeries(s.id);
  } else {
    const m = current.item;
    badge = 'Featured Movie';
    title = m.title;
    logoUrl = m.logo_url || '';
    meta = [m.year, m.duration ? formatTime(m.duration) : null].filter(Boolean).join('  •  ');
    overview = m.overview || 'Ready to stream from your local library.';
    if (m.backdrop_url) bgCandidates.push(m.backdrop_url);
    if (m.thumbnail_path && origin) {
      bgCandidates.push(`${origin}/thumb?path=${encodeURIComponent(m.thumbnail_path)}`);
    }
    if (m.poster_url) bgCandidates.push(m.poster_url);
    playLabel = 'Play';
    onPlay = () => onPlayMedia(m);
  }

  const listTarget: { type: 'media' | 'series'; id: number } =
    current.kind === 'series'
      ? { type: 'series', id: current.item.id }
      : current.kind === 'continue' && current.item.series_id
      ? { type: 'series', id: current.item.series_id }
      : { type: 'media', id: current.item.id };

  const isInList = myList.some(
    (entry) => entry.item_type === listTarget.type && entry.item_id === listTarget.id
  );

  const dedupedBgs = bgCandidates.filter((u, idx) => u && bgCandidates.indexOf(u) === idx);
  const bgUrl = dedupedBgs[bgIdx] || '';

  return (
    <section
      className="hero"
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
    >
      {bgUrl && (
        <img
          className="hero-bg"
          src={bgUrl}
          alt={title}
          style={{ width: '100%', height: '100%', objectFit: 'cover' }}
          onError={() => setBgIdx((prev) => prev + 1)}
        />
      )}
      <div className="hero-gradient" />

      {slides.length > 1 && (
        <>
          <button
            className="hero-arrow left"
            onClick={() => setActiveIndex((prev) => (prev - 1 + slides.length) % slides.length)}
            aria-label="Previous featured"
          >
            <ChevronLeft size={26} />
          </button>
          <button
            className="hero-arrow right"
            onClick={() => setActiveIndex((prev) => (prev + 1) % slides.length)}
            aria-label="Next featured"
          >
            <ChevronRight size={26} />
          </button>
        </>
      )}

      <div className="hero-content">
        <div className="hero-badge">{badge}</div>
        {logoUrl && !logoFailed ? (
          <img
            src={logoUrl}
            alt={title}
            style={{
              maxWidth: 360,
              maxHeight: 130,
              objectFit: 'contain',
              marginBottom: 14,
              display: 'block',
              filter: 'drop-shadow(0 4px 16px rgba(0,0,0,0.8))',
            }}
            onError={() => setLogoFailed(true)}
          />
        ) : (
          <h1 className="hero-title">{title}</h1>
        )}
        {meta && <div className="hero-meta">{meta}</div>}
        {overview && <p className="hero-overview">{overview}</p>}
        <div className="hero-actions">
          <button className="btn-play" onClick={onPlay}>
            <Play size={18} fill="black" />
            <span>{playLabel}</span>
          </button>
          {onInfo && (
            <button className="btn-secondary" onClick={onInfo}>
              <Info size={18} />
              <span>Episodes &amp; Info</span>
            </button>
          )}
          <button
            className="btn-secondary"
            onClick={() => onToggleMyList(listTarget.type, listTarget.id)}
          >
            {isInList ? <Check size={18} /> : <Plus size={18} />}
            <span>{isInList ? 'In My List' : 'My List'}</span>
          </button>
        </div>
      </div>

      {slides.length > 1 && (
        <div className="hero-dots">
          {slides.map((_, idx) => (
            <button
              key={idx}
              className={`hero-dot ${idx === activeIndex ? 'active' : ''}`}
              onClick={() => setActiveIndex(idx)}
              aria-label={`Slide ${idx + 1}`}
            />
          ))}
        </div>
      )}
    </section>
  );
};
