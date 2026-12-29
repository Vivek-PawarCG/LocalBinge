import React, { useEffect, useState } from 'react';
import { Check, ChevronDown, Film, Lock, Play, Plus, Trash2, Tv, Wand2, X } from 'lucide-react';
import { getMediaOrigin } from '../api';
import { MediaItem, SeriesItem, formatTime } from '../types';
import { formatQualitySummary } from '../utils/movieGrouping';

interface MediaCardProps {
  media?: MediaItem;
  series?: SeriesItem;
  landscape?: boolean;
  locked?: boolean;
  selectable?: boolean;
  selected?: boolean;
  serverPort: number;
  inMyList?: boolean;
  onClick: () => void;
  onPlayDirect?: () => void;
  onOpenEpisodes?: () => void;
  onToggleMyList?: () => void;
  onFixMatch?: () => void;
  onRemoveContinue?: () => void;
  onDelete?: () => void;
}

export const MediaCard: React.FC<MediaCardProps> = ({
  media,
  series,
  landscape = false,
  locked = false,
  selectable = false,
  selected = false,
  serverPort,
  inMyList = false,
  onClick,
  onPlayDirect,
  onOpenEpisodes,
  onToggleMyList,
  onFixMatch,
  onRemoveContinue,
  onDelete,
}) => {
  const [logoFailed, setLogoFailed] = useState(false);
  const [imgIdx, setImgIdx] = useState(0);
  const origin = getMediaOrigin(serverPort);

  let title = '';
  const imageCandidates: string[] = [];
  let logoUrl = '';
  let progressPct = 0;
  let typeLabel = '';
  let detailLabel = '';
  let subline = '';
  let isHd = false;

  if (media) {
    const isEp = media.media_type === 'episode';
    title = isEp ? media.series_title || media.title : media.title;
    logoUrl = ((isEp ? media.series_logo : media.logo_url) || '').trim();
    typeLabel = isEp ? 'Episode' : media.media_type === 'stream' ? 'Stream' : 'Film';
    isHd = (media.height ?? 0) >= 720 || !media.height;

    if (isEp && media.season_number != null && media.episode_number != null) {
      const epCode = `S${String(media.season_number).padStart(2, '0')}E${String(
        media.episode_number
      ).padStart(2, '0')}`;
      detailLabel =
        media.position && media.position > 5 && media.duration > 0
          ? `${epCode} • ${formatTime(Math.max(0, media.duration - media.position))} left`
          : `${epCode} • ${media.title}`;
    } else if (media.position && media.position > 5 && media.duration > 0) {
      detailLabel = `${formatTime(Math.max(0, media.duration - media.position))} left`;
    } else {
      detailLabel = [media.year, media.duration ? formatTime(media.duration) : null]
        .filter(Boolean)
        .join(' • ');
    }

    subline = media.overview || media.title;

    if (media.duration > 0 && media.position && media.position > 0) {
      progressPct = Math.min(100, Math.max(2, (media.position / media.duration) * 100));
    }

    if (landscape) {
      if (media.series_backdrop) imageCandidates.push(media.series_backdrop);
      if (media.backdrop_url) imageCandidates.push(media.backdrop_url);
      if (media.thumbnail_path && origin) {
        imageCandidates.push(`${origin}/thumb?path=${encodeURIComponent(media.thumbnail_path)}`);
      }
      if (media.series_poster) imageCandidates.push(media.series_poster);
      if (media.poster_url) imageCandidates.push(media.poster_url);
    } else {
      if (media.series_poster) imageCandidates.push(media.series_poster);
      if (media.poster_url) imageCandidates.push(media.poster_url);
      if (media.series_backdrop) imageCandidates.push(media.series_backdrop);
      if (media.backdrop_url) imageCandidates.push(media.backdrop_url);
      if (media.thumbnail_path && origin) {
        imageCandidates.push(`${origin}/thumb?path=${encodeURIComponent(media.thumbnail_path)}`);
      }
    }
  } else if (series) {
    title = series.title;
    logoUrl = (series.logo_url || '').trim();
    const epCount = series.episode_count || 0;
    typeLabel = series.category === 'anime' ? 'Anime' : 'Series';
    detailLabel = [series.year, `${epCount} Episode${epCount === 1 ? '' : 's'}`]
      .filter(Boolean)
      .join(' • ');
    subline = series.genres
      ? series.genres.split(',').map((g) => g.trim()).slice(0, 3).join(' • ')
      : series.overview || '';
    if (landscape) {
      if (series.backdrop_url) imageCandidates.push(series.backdrop_url);
      if (series.poster_url) imageCandidates.push(series.poster_url);
    } else {
      if (series.poster_url) imageCandidates.push(series.poster_url);
      if (series.backdrop_url) imageCandidates.push(series.backdrop_url);
    }
    isHd = true;
  }

  const dedupedCandidates = imageCandidates.filter((u, idx) => u && imageCandidates.indexOf(u) === idx);
  const imageUrl = dedupedCandidates[imgIdx] || '';

  useEffect(() => {
    setImgIdx(0);
    setLogoFailed(false);
  }, [media?.id, media?.backdrop_url, media?.poster_url, series?.id, series?.backdrop_url, series?.poster_url]);

  if (locked) {
    return (
      <div
        className="media-card"
        tabIndex={0}
        onClick={onClick}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            onClick();
          }
        }}
        title="My Cloud is locked. Click to unlock."
      >
        <div className="card-thumb" style={{ background: '#111', position: 'relative', overflow: 'hidden' }}>
          {imageUrl && (
            <img
              className="card-bg-img"
              src={imageUrl}
              alt=""
              loading="lazy"
              referrerPolicy="no-referrer"
              style={{
                filter: 'blur(26px) brightness(0.28)',
                transform: 'scale(1.2)',
                pointerEvents: 'none',
              }}
              onError={() => setImgIdx((prev) => prev + 1)}
            />
          )}
          <div
            style={{
              position: 'absolute',
              inset: 0,
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 6,
              background: 'rgba(0,0,0,0.35)',
            }}
          >
            <div
              style={{
                width: 42,
                height: 42,
                borderRadius: '50%',
                background: 'rgba(255,255,255,0.1)',
                border: '1px solid rgba(255,255,255,0.18)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <Lock size={19} color="#f4f4f5" />
            </div>
            <span
              style={{
                fontSize: 11,
                fontWeight: 700,
                letterSpacing: 0.4,
                color: '#d4d4d8',
              }}
            >
              Cloud Locked
            </span>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div
      className={`media-card ${!landscape ? 'portrait' : ''}`}
      tabIndex={0}
      style={
        selectable
          ? {
              outline: selected ? '2px solid #e50914' : '1px solid rgba(255,255,255,0.14)',
              outlineOffset: selected ? 2 : 0,
              borderRadius: 6,
            }
          : undefined
      }
      onClick={onClick}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onClick();
        }
      }}
    >
      <div className="card-thumb">
        {selectable && (
          <div
            style={{
              position: 'absolute',
              top: 8,
              left: 8,
              zIndex: 6,
              width: 22,
              height: 22,
              borderRadius: 6,
              background: selected ? '#e50914' : 'rgba(0,0,0,0.72)',
              border: selected ? '2px solid #fff' : '2px solid rgba(255,255,255,0.65)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              boxShadow: '0 2px 6px rgba(0,0,0,0.5)',
            }}
          >
            {selected && <Check size={13} color="#fff" strokeWidth={3} />}
          </div>
        )}
        {imageUrl ? (
          <img
            className="card-bg-img"
            src={imageUrl}
            alt={title}
            loading="lazy"
            onError={() => setImgIdx((prev) => prev + 1)}
          />
        ) : (
          <div className="card-placeholder">
            {series ? <Tv size={28} /> : <Film size={28} />}
            <span style={{ fontSize: 12, fontWeight: 700 }}>{title}</span>
          </div>
        )}

        {onRemoveContinue && (
          <button
            className="card-remove-btn"
            title="Remove from Continue Watching"
            aria-label="Remove from Continue Watching"
            onClick={(e) => {
              e.stopPropagation();
              onRemoveContinue();
            }}
          >
            <X size={13} />
          </button>
        )}

        <div className="card-logo-overlay">
          {logoUrl && !logoFailed ? (
            <img
              className="card-logo-img"
              src={logoUrl}
              alt={title}
              loading="lazy"
              onError={() => setLogoFailed(true)}
            />
          ) : (
            <div className="card-title-fallback" title={title}>
              {title}
            </div>
          )}
        </div>

        {progressPct > 0 && (
          <div className="card-progress-track">
            <div className="card-progress-fill" style={{ width: `${progressPct}%` }} />
          </div>
        )}
      </div>

      {/* Netflix-style expandable drawer below the 16:9 image */}
      {!selectable && (
      <div className="card-hover-drawer">
        <div className="card-hover-actions">
          <button
            className="card-action-btn play"
            title="Play"
            aria-label="Play"
            onClick={(e) => {
              e.stopPropagation();
              if (onPlayDirect) onPlayDirect();
              else onClick();
            }}
          >
            <Play size={13} fill="black" style={{ marginLeft: 1 }} />
          </button>

          {onToggleMyList && (
            <button
              className="card-action-btn"
              title={inMyList ? 'Remove from My List' : 'Add to My List'}
              aria-label={inMyList ? 'Remove from My List' : 'Add to My List'}
              onClick={(e) => {
                e.stopPropagation();
                onToggleMyList();
              }}
            >
              {inMyList ? <Check size={13} color="#46d369" /> : <Plus size={13} />}
            </button>
          )}

          {onFixMatch && (
            <button
              className="card-action-btn"
              title="Fix Match / Custom Artwork"
              aria-label="Fix Match / Custom Artwork"
              onClick={(e) => {
                e.stopPropagation();
                onFixMatch();
              }}
            >
              <Wand2 size={13} />
            </button>
          )}

          {onDelete && (
            <button
              className="card-action-btn"
              title="Remove from BingeFlix"
              aria-label="Remove from BingeFlix"
              onClick={(e) => {
                e.stopPropagation();
                onDelete();
              }}
            >
              <Trash2 size={13} color="#ff6b72" />
            </button>
          )}

          <button
            className="card-action-btn"
            style={{ marginLeft: 'auto' }}
            title="Details"
            aria-label="Details"
            onClick={(e) => {
              e.stopPropagation();
              if (onOpenEpisodes) onOpenEpisodes();
              else onClick();
            }}
          >
            <ChevronDown size={14} />
          </button>
        </div>

        <div className="card-hover-meta">
          {typeLabel && <span style={{ color: '#e5e5e5', fontWeight: 700 }}>{typeLabel}</span>}
          {detailLabel && <span>• {detailLabel}</span>}
          {media?.versions && media.versions.length > 1 ? (
            <span className="card-hd-pill">{formatQualitySummary(media.versions)}</span>
          ) : (
            isHd && <span className="card-hd-pill">HD</span>
          )}
        </div>

        {subline && (
          <div className="card-hover-genres" title={subline}>
            {subline}
          </div>
        )}
      </div>
      )}
    </div>
  );
};
