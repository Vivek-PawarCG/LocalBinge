import React, { useState } from 'react';
import { Check, Search, Wand2, X } from 'lucide-react';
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
  const [searchedOnce, setSearchedOnce] = useState(false);
  const [searchError, setSearchError] = useState('');
  const [provider, setProvider] = useState<'all' | 'cinemeta' | 'imdb' | 'anilist' | 'tvmaze' | 'itunes'>('all');
  const [customMode, setCustomMode] = useState(false);

  const [customTitle, setCustomTitle] = useState(initialTitle);
  const [customBackdrop, setCustomBackdrop] = useState(initialBackdrop || '');
  const [customPoster, setCustomPoster] = useState(initialPoster || '');
  const [customLogo, setCustomLogo] = useState(initialLogo || '');

  const runSearch = async (targetProvider = provider) => {
    if (!query.trim()) return;
    setSearching(true);
    setSearchError('');
    try {
      const list = await api.searchFixMatch(query.trim(), kind, targetProvider);
      setResults(list);
      setSearchedOnce(true);
    } catch (err: unknown) {
      setSearchError(err instanceof Error ? err.message : 'Search failed.');
      setResults([]);
    } finally {
      setSearching(false);
    }
  };

  const handleSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    await runSearch(provider);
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

        <div style={{ display: 'flex', gap: 8, marginBottom: 16 }}>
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
        </div>

        {!customMode ? (
          <>
            <form onSubmit={handleSearch} style={{ display: 'flex', gap: 8, marginBottom: 10 }}>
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

            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 12 }}>
              {(
                [
                  { id: 'all', label: 'All' },
                  { id: 'cinemeta', label: 'Cinemeta' },
                  { id: 'imdb', label: 'IMDb' },
                  { id: 'anilist', label: 'AniList' },
                  { id: 'tvmaze', label: 'TVMaze' },
                  { id: 'itunes', label: 'iTunes' },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  className={`icon-btn ${provider === tab.id ? 'primary' : ''}`}
                  style={{ padding: '4px 10px', fontSize: 12 }}
                  onClick={() => {
                    setProvider(tab.id);
                    if (query.trim()) {
                      void runSearch(tab.id);
                    }
                  }}
                >
                  <span>{tab.label}</span>
                </button>
              ))}
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: 10, maxHeight: 380, overflowY: 'auto' }}>
              {searchError && (
                <div style={{ color: '#f87171', fontSize: 13, padding: '8px 4px' }}>{searchError}</div>
              )}
              {!searching && searchedOnce && !searchError && results.length === 0 && (
                <div style={{ color: '#9ca3af', fontSize: 13, padding: '12px 4px' }}>
                  No matches from <strong>{provider.toUpperCase()}</strong>. Try switching provider tabs above or use Custom Artwork URLs.
                </div>
              )}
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
