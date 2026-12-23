import React, { useMemo, useState } from 'react';
import {
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Film,
  Loader2,
  Search,
  Sparkles,
  Tv,
  Wand2,
  X,
} from 'lucide-react';
import { api } from '../api';
import { MediaItem, SeriesItem } from '../types';

const PAGE_SIZE = 30;

interface MissingEntry {
  key: string;
  targetType: 'media' | 'series';
  id: number;
  title: string;
  kind: 'movie' | 'series' | 'anime';
  year: number | null;
  movie?: MediaItem;
  series?: SeriesItem;
}

type ItemStatus = 'idle' | 'fetching' | 'matched' | 'not-found';

interface MissingPostersModalProps {
  missingMovies: MediaItem[];
  missingSeries: SeriesItem[];
  onClose: () => void;
  onFixMovie: (movie: MediaItem) => void;
  onFixSeries: (series: SeriesItem) => void;
  onLibraryChanged?: () => Promise<void>;
}

export const MissingPostersModal: React.FC<MissingPostersModalProps> = ({
  missingMovies,
  missingSeries,
  onClose,
  onFixMovie,
  onFixSeries,
  onLibraryChanged,
}) => {
  const [filterTab, setFilterTab] = useState<'all' | 'series' | 'movies'>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [page, setPage] = useState(1);
  const [statusMap, setStatusMap] = useState<Record<string, ItemStatus>>({});
  const [matchedThumb, setMatchedThumb] = useState<Record<string, string>>({});
  const [batchRunning, setBatchRunning] = useState(false);

  const allEntries = useMemo<MissingEntry[]>(() => {
    const list: MissingEntry[] = [];
    for (const s of missingSeries) {
      list.push({
        key: `ms-${s.id}`,
        targetType: 'series',
        id: s.id,
        title: s.title,
        kind: s.category === 'anime' ? 'anime' : 'series',
        year: s.year,
        series: s,
      });
    }
    for (const m of missingMovies) {
      list.push({
        key: `mm-${m.id}`,
        targetType: 'media',
        id: m.id,
        title: m.title,
        kind: m.category === 'anime' ? 'anime' : 'movie',
        year: m.year,
        movie: m,
      });
    }
    return list;
  }, [missingSeries, missingMovies]);

  const filteredEntries = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return allEntries.filter((e) => {
      if (filterTab === 'series' && e.targetType !== 'series') return false;
      if (filterTab === 'movies' && e.targetType !== 'media') return false;
      if (q && !e.title.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [allEntries, filterTab, searchQuery]);

  const totalPages = Math.max(1, Math.ceil(filteredEntries.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const pageEntries = useMemo(() => {
    const start = (safePage - 1) * PAGE_SIZE;
    return filteredEntries.slice(start, start + PAGE_SIZE);
  }, [filteredEntries, safePage]);

  const quickFetchOne = async (entry: MissingEntry, refreshAfter = true): Promise<boolean> => {
    setStatusMap((prev) => ({ ...prev, [entry.key]: 'fetching' }));
    try {
      const candidates = await api.searchFixMatch(entry.title, entry.kind, 'all');
      const best =
        candidates.find((c) => c.poster_url || c.backdrop_url) || candidates[0] || null;
      if (!best || (!best.poster_url && !best.backdrop_url)) {
        setStatusMap((prev) => ({ ...prev, [entry.key]: 'not-found' }));
        return false;
      }
      await api.applyFixMatch(entry.targetType, entry.id, {
        title: best.title || entry.title,
        poster_url: best.poster_url,
        backdrop_url: best.backdrop_url,
        logo_url: best.logo_url,
        overview: best.overview,
        genres: best.genres,
        year: best.year,
        rating: best.rating,
        metadata_source: best.source,
      });
      const thumb = best.backdrop_url || best.poster_url || '';
      if (thumb) setMatchedThumb((prev) => ({ ...prev, [entry.key]: thumb }));
      setStatusMap((prev) => ({ ...prev, [entry.key]: 'matched' }));
      if (refreshAfter && onLibraryChanged) {
        await onLibraryChanged();
      }
      return true;
    } catch {
      setStatusMap((prev) => ({ ...prev, [entry.key]: 'not-found' }));
      return false;
    }
  };

  const handleQuickFetchPage = async () => {
    if (batchRunning || pageEntries.length === 0) return;
    setBatchRunning(true);
    let anyMatched = false;
    try {
      for (const entry of pageEntries) {
        const st = statusMap[entry.key];
        if (st === 'matched') continue;
        const ok = await quickFetchOne(entry, false);
        if (ok) anyMatched = true;
      }
      if (anyMatched && onLibraryChanged) {
        await onLibraryChanged();
      }
    } finally {
      setBatchRunning(false);
    }
  };

  const total = allEntries.length;

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div
        className="modal-panel"
        style={{
          maxWidth: 820,
          padding: '26px 28px',
          display: 'flex',
          flexDirection: 'column',
          maxHeight: '86vh',
          gap: 16,
        }}
        onClick={(e) => e.stopPropagation()}
      >
        <button
          className="modal-close"
          style={{ top: 18, right: 18 }}
          onClick={onClose}
          aria-label="Close"
        >
          <X size={18} />
        </button>

        <div style={{ paddingRight: 44 }}>
          <h2 style={{ fontSize: 22, fontWeight: 800, margin: '0 0 6px' }}>
            Missing Posters{' '}
            <span style={{ fontSize: 15, fontWeight: 600, color: '#9ca3af' }}>({total})</span>
          </h2>
          <p style={{ fontSize: 13, color: '#9ca3af', margin: 0, lineHeight: 1.5 }}>
            Try <strong>Quick Fetch</strong> across all providers before opening manual{' '}
            <strong>Fix Match</strong>.
          </p>
        </div>

        <div
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 12,
            paddingBottom: 14,
            borderBottom: '1px solid rgba(255,255,255,0.08)',
          }}
        >
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
            {(
              [
                { id: 'all', label: `All (${total})` },
                { id: 'series', label: `Series (${missingSeries.length})` },
                { id: 'movies', label: `Movies (${missingMovies.length})` },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                className={`icon-btn ${filterTab === tab.id ? 'primary' : ''}`}
                style={{ padding: '6px 12px', fontSize: 12.5 }}
                onClick={() => {
                  setFilterTab(tab.id);
                  setPage(1);
                }}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
            <div style={{ position: 'relative', width: 220 }}>
              <Search
                size={14}
                color="#71717a"
                style={{ position: 'absolute', left: 11, top: '50%', transform: 'translateY(-50%)' }}
              />
              <input
                className="form-input"
                style={{ padding: '7px 12px 7px 32px', fontSize: 12.5 }}
                placeholder="Filter missing titles..."
                value={searchQuery}
                onChange={(e) => {
                  setSearchQuery(e.target.value);
                  setPage(1);
                }}
              />
            </div>

            {pageEntries.length > 0 && (
              <button
                type="button"
                className="icon-btn primary"
                style={{ padding: '7px 13px', fontSize: 12.5, whiteSpace: 'nowrap' }}
                onClick={() => void handleQuickFetchPage()}
                disabled={batchRunning}
              >
                {batchRunning ? <Loader2 size={14} className="spin" /> : <Sparkles size={14} />}
                <span>{batchRunning ? 'Fetching page...' : `Quick Fetch Page (${pageEntries.length})`}</span>
              </button>
            )}
          </div>
        </div>

        {total === 0 ? (
          <div style={{ textAlign: 'center', padding: '44px 16px', color: '#46d369', fontWeight: 600 }}>
            All movies and series already have posters!
          </div>
        ) : filteredEntries.length === 0 ? (
          <div style={{ textAlign: 'center', padding: '36px 16px', color: '#9ca3af', fontSize: 13 }}>
            No missing-poster items match &ldquo;{searchQuery}&rdquo;.
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8, overflowY: 'auto', flex: 1, paddingRight: 4 }}>
            {pageEntries.map((entry) => {
              const st = statusMap[entry.key] || 'idle';
              const thumb = matchedThumb[entry.key];
              return (
                <div
                  key={entry.key}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 12,
                    padding: '9px 12px',
                    borderRadius: 10,
                    background:
                      st === 'matched'
                        ? 'rgba(70,211,105,0.08)'
                        : 'rgba(255,255,255,0.04)',
                    border:
                      st === 'matched'
                        ? '1px solid rgba(70,211,105,0.3)'
                        : '1px solid rgba(255,255,255,0.08)',
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0, flex: 1 }}>
                    {thumb ? (
                      <img
                        src={thumb}
                        alt=""
                        style={{
                          width: 44,
                          height: 26,
                          borderRadius: 4,
                          objectFit: 'cover',
                          flexShrink: 0,
                        }}
                      />
                    ) : entry.targetType === 'series' ? (
                      <Tv size={16} color="#9ca3af" style={{ flexShrink: 0 }} />
                    ) : (
                      <Film size={16} color="#9ca3af" style={{ flexShrink: 0 }} />
                    )}

                    <div style={{ minWidth: 0 }}>
                      <div
                        style={{
                          fontSize: 13.5,
                          fontWeight: 600,
                          whiteSpace: 'nowrap',
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                        }}
                        title={entry.title}
                      >
                        {entry.title}
                      </div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 2 }}>
                        <span
                          style={{
                            fontSize: 10,
                            fontWeight: 700,
                            textTransform: 'uppercase',
                            color: '#9ca3af',
                            background: 'rgba(255,255,255,0.06)',
                            padding: '1px 6px',
                            borderRadius: 4,
                          }}
                        >
                          {entry.kind}
                        </span>
                        {entry.year && (
                          <span style={{ fontSize: 11, color: '#71717a' }}>{entry.year}</span>
                        )}
                        {st === 'not-found' && (
                          <span style={{ fontSize: 11, color: '#fca5a5' }}>
                            No auto-match — try Fix Match
                          </span>
                        )}
                        {st === 'matched' && (
                          <span style={{ fontSize: 11, color: '#46d369', display: 'inline-flex', alignItems: 'center', gap: 3 }}>
                            <CheckCircle2 size={12} /> Poster updated
                          </span>
                        )}
                      </div>
                    </div>
                  </div>

                  <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
                    <button
                      type="button"
                      className="icon-btn"
                      style={{ padding: '6px 10px', fontSize: 12 }}
                      disabled={st === 'fetching' || batchRunning}
                      onClick={() => void quickFetchOne(entry)}
                      title="Try auto-fetching poster from Cinemeta, IMDb, AniList, TVMaze, iTunes"
                    >
                      {st === 'fetching' ? (
                        <Loader2 size={13} className="spin" />
                      ) : (
                        <Sparkles size={13} color={st === 'matched' ? '#46d369' : '#38bdf8'} />
                      )}
                      <span>{st === 'fetching' ? 'Fetching...' : st === 'matched' ? 'Re-fetch' : 'Quick Fetch'}</span>
                    </button>

                    <button
                      type="button"
                      className="icon-btn"
                      style={{ padding: '6px 10px', fontSize: 12 }}
                      onClick={() => {
                        if (entry.movie) onFixMovie(entry.movie);
                        else if (entry.series) onFixSeries(entry.series);
                      }}
                    >
                      <Wand2 size={13} />
                      <span>Fix Match</span>
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {filteredEntries.length > PAGE_SIZE && (
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 10,
              marginTop: 12,
              paddingTop: 10,
              borderTop: '1px solid rgba(255,255,255,0.08)',
              fontSize: 12,
              color: '#9ca3af',
            }}
          >
            <span>
              Showing {(safePage - 1) * PAGE_SIZE + 1}–
              {Math.min(safePage * PAGE_SIZE, filteredEntries.length)} of {filteredEntries.length}
            </span>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <button
                type="button"
                className="icon-btn"
                style={{ padding: '5px 9px' }}
                disabled={safePage <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
              >
                <ChevronLeft size={14} />
                <span>Prev</span>
              </button>
              <span style={{ color: '#e5e5e5', fontWeight: 600 }}>
                {safePage} / {totalPages}
              </span>
              <button
                type="button"
                className="icon-btn"
                style={{ padding: '5px 9px' }}
                disabled={safePage >= totalPages}
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              >
                <span>Next</span>
                <ChevronRight size={14} />
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
