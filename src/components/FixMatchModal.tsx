import React, { useState } from 'react';
import { Camera, Check, Search, Wand2, X } from 'lucide-react';
import { api } from '../api';
import { MetadataCandidate } from '../types';

interface FixMatchModalProps {
  targetType: 'media' | 'series';
  targetId: number;
  initialTitle: string;
  kind: 'movie' | 'series' | 'anime';
  initialBackdrop?: string | null;
  initialPoster?: string | null;
  initialLogo?: string | null;
  onClose: () => void;
  onApplied: () => Promise<void>;
}

export const FixMatchModal: React.FC<FixMatchModalProps> = ({
  targetType,
  targetId,
  initialTitle,
  kind,
  initialBackdrop,
  initialPoster,
  initialLogo,
  onClose,
  onApplied,
}) => {
  const [query, setQuery] = useState(initialTitle);
  const [results, setResults] = useState<MetadataCandidate[]>([]);
  const [searching, setSearching] = useState(false);
  const [customMode, setCustomMode] = useState(false);

  const [customTitle, setCustomTitle] = useState(initialTitle);
  const [customBackdrop, setCustomBackdrop] = useState(initialBackdrop || '');
  const [customPoster, setCustomPoster] = useState(initialPoster || '');
  const [customLogo, setCustomLogo] = useState(initialLogo || '');
  const [snapSec, setSnapSec] = useState('50');
  const [capturingSnap, setCapturingSnap] = useState(false);
  const [snapError, setSnapError] = useState('');

  const handleSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!query.trim()) return;
    setSearching(true);
    try {
      const list = await api.searchFixMatch(query.trim(), kind);
      setResults(list);
    } finally {
      setSearching(false);
    }
  };

  const applyCandidate = async (c: MetadataCandidate) => {
    await api.applyFixMatch(targetType, targetId, {
      title: c.title,
      poster_url: c.poster_url,
      backdrop_url: c.backdrop_url,
      logo_url: c.logo_url,
      overview: c.overview,
      genres: c.genres,
      year: c.year,
      rating: c.rating,
    });
    await onApplied();
    onClose();
  };

  const applyCustom = async (e: React.FormEvent) => {
    e.preventDefault();
    await api.applyFixMatch(targetType, targetId, {
      title: customTitle.trim() || initialTitle,
      backdrop_url: customBackdrop.trim() || null,
      poster_url: customPoster.trim() || null,
      logo_url: customLogo.trim() || null,
    });
    await onApplied();
    onClose();
  };

  const handleCaptureSnapshot = async () => {
    setCapturingSnap(true);
    setSnapError('');
    try {
      const sec = Math.max(1, parseInt(snapSec, 10) || 50);
      await api.captureVideoSnapshot(targetType, targetId, sec);
      await onApplied();
      onClose();
    } catch (err: unknown) {
      setSnapError(err instanceof Error ? err.message : 'Failed to capture video snapshot.');
    } finally {
      setCapturingSnap(false);
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-panel" style={{ maxWidth: 680, padding: 24 }} onClick={(e) => e.stopPropagation()}>
        <button className="modal-close" onClick={onClose} aria-label="Close">
          <X size={18} />
        </button>

        <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 6 }}>
          <Wand2 size={20} color="#e50914" />
          <h2 style={{ fontSize: 21, fontWeight: 700 }}>Fix Match &amp; Custom Artwork</h2>
        </div>
        <p style={{ fontSize: 13, color: '#b3b3b3', marginBottom: 16 }}>
          Search for the correct title online or paste custom backdrop/logo URLs.
        </p>

        <div style={{ display: 'flex', gap: 8, marginBottom: 16, flexWrap: 'wrap', alignItems: 'center' }}>
          <button
            className={`season-tab ${!customMode ? 'active' : ''}`}
            onClick={() => setCustomMode(false)}
          >
            Search Online
          </button>
          <button
            className={`season-tab ${customMode ? 'active' : ''}`}
            onClick={() => setCustomMode(true)}
          >
            Custom Artwork URLs
          </button>
          <div style={{ marginLeft: 'auto', display: 'flex', alignItems: 'center', gap: 6 }}>
            <input
              className="form-input"
              type="number"
              min={1}
              value={snapSec}
              onChange={(e) => setSnapSec(e.target.value)}
              style={{ width: 64, padding: '6px 8px', fontSize: 12, textAlign: 'center' }}
              title="Timestamp in seconds"
            />
            <span style={{ fontSize: 12, color: '#9ca3af' }}>sec</span>
            <button
              type="button"
              className="icon-btn"
              disabled={capturingSnap}
              onClick={handleCaptureSnapshot}
              title="Capture a frame directly from the video (fixes black Telegram thumbnails)"
            >
              <Camera size={14} />
              <span>{capturingSnap ? 'Capturing...' : 'Use Video Snapshot'}</span>
            </button>
          </div>
        </div>
        {snapError && (
          <p style={{ color: '#f87171', fontSize: 12, marginBottom: 12 }}>{snapError}</p>
        )}

        {!customMode ? (
          <>
            <form onSubmit={handleSearch} style={{ display: 'flex', gap: 8, marginBottom: 16 }}>
              <input
                className="form-input"
                autoFocus
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Enter exact movie or show title..."
              />
              <button type="submit" className="icon-btn primary" disabled={searching}>
                <Search size={15} />
                <span>{searching ? 'Searching...' : 'Search'}</span>
              </button>
            </form>

            <div style={{ display: 'flex', flexDirection: 'column', gap: 10, maxHeight: 380, overflowY: 'auto' }}>
              {results.map((c) => (
                <div
                  key={c.id}
                  className="episode-row"
                  onClick={() => applyCandidate(c)}
                  style={{ padding: 10 }}
                >
                  <div className="episode-thumb" style={{ width: 120 }}>
                    {(c.backdrop_url || c.poster_url) && (
                      <img src={c.backdrop_url || c.poster_url || ''} alt={c.title} />
                    )}
                  </div>
                  <div className="episode-info">
                    <div className="episode-title">
                      {c.title} {c.year ? `(${c.year})` : ''}
                    </div>
                    <div className="episode-meta" style={{ marginBottom: 4 }}>
                      <span>{c.source.toUpperCase()}</span>
                      {c.genres && <span>• {c.genres}</span>}
                      {c.rating && <span>• ★ {c.rating}</span>}
                    </div>
                    {c.overview && (
                      <div style={{ fontSize: 12, color: '#999', display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>
                        {c.overview}
                      </div>
                    )}
                  </div>
                  <Check size={18} color="#46d369" />
                </div>
              ))}
            </div>
          </>
        ) : (
          <form onSubmit={applyCustom}>
            <div className="form-group">
              <label className="form-label">Display Title</label>
              <input
                className="form-input"
                value={customTitle}
                onChange={(e) => setCustomTitle(e.target.value)}
              />
            </div>
            <div className="form-group">
              <label className="form-label">16:9 Landscape Backdrop URL</label>
              <input
                className="form-input"
                type="url"
                placeholder="https://..."
                value={customBackdrop}
                onChange={(e) => setCustomBackdrop(e.target.value)}
              />
            </div>
            <div className="form-group">
              <label className="form-label">Title Logo URL (PNG)</label>
              <input
                className="form-input"
                type="url"
                placeholder="https://..."
                value={customLogo}
                onChange={(e) => setCustomLogo(e.target.value)}
              />
            </div>
            <div className="form-group">
              <label className="form-label">Poster URL (Fallback)</label>
              <input
                className="form-input"
                type="url"
                placeholder="https://..."
                value={customPoster}
                onChange={(e) => setCustomPoster(e.target.value)}
              />
            </div>
            <button
              type="submit"
              className="icon-btn primary"
              style={{ width: '100%', justifyContent: 'center', padding: '11px 16px' }}
            >
              <Check size={16} />
              <span>Save Artwork</span>
            </button>
          </form>
        )}
      </div>
    </div>
  );
};
