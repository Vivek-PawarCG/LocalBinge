import React, { useCallback, useEffect, useState } from 'react';
import {
  BookmarkPlus,
  Check,
  Clock,
  Pause,
  Play,
  RefreshCw,
  Search,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { api } from '../api';
import { ArrCheckResult, ArrOverview } from '../types';

interface WishlistViewProps {
  profileId: number;
  onLibraryChanged: () => void | Promise<void>;
}

interface SearchCandidate {
  imdbId: string;
  title: string;
  year: number | null;
  mediaType: 'movie' | 'series';
  poster: string | null;
}

export const WishlistView: React.FC<WishlistViewProps> = ({ profileId, onLibraryChanged }) => {
  const [overview, setOverview] = useState<ArrOverview>({
    wishlist: [],
    reviewQueue: [],
    activity: [],
    cursors: [],
  });
  const [subTab, setSubTab] = useState<'wanted' | 'review' | 'activity'>('wanted');
  const [loading, setLoading] = useState(true);
  const [checking, setChecking] = useState(false);
  const [checkNote, setCheckNote] = useState<string>('');

  const [query, setQuery] = useState('');
  const [searching, setSearching] = useState(false);
  const [results, setResults] = useState<SearchCandidate[]>([]);
  const [preferredQuality, setPreferredQuality] = useState<'any' | '1080p' | '720p' | '2160p'>('any');
  const [targetCategory, setTargetCategory] = useState<'auto' | 'anime'>('auto');

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      const data = await api.arrOverview(profileId);
      setOverview(data);
    } finally {
      setLoading(false);
    }
  }, [profileId]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const handleSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    const q = query.trim();
    if (!q) return;
    setSearching(true);
    setResults([]);
    try {
      const [movieRes, seriesRes] = await Promise.all([
        fetch(`https://v3-cinemeta.strem.io/catalog/movie/top/search=${encodeURIComponent(q)}.json`, {
          signal: AbortSignal.timeout(5000),
        })
          .then((r) => (r.ok ? r.json() : { metas: [] }))
          .catch(() => ({ metas: [] })),
        fetch(`https://v3-cinemeta.strem.io/catalog/series/top/search=${encodeURIComponent(q)}.json`, {
          signal: AbortSignal.timeout(5000),
        })
          .then((r) => (r.ok ? r.json() : { metas: [] }))
          .catch(() => ({ metas: [] })),
      ]);

      const toCandidate = (
        m: { id?: string; name?: string; releaseInfo?: string; poster?: string },
        mediaType: 'movie' | 'series'
      ): SearchCandidate | null => {
        if (!m.id || !m.name) return null;
        const yrMatch = String(m.releaseInfo || '').match(/\d{4}/);
        return {
          imdbId: m.id,
          title: m.name,
          year: yrMatch ? parseInt(yrMatch[0], 10) : null,
          mediaType,
          poster: m.poster || null,
        };
      };

      const merged = [
        ...(movieRes.metas || []).slice(0, 5).map((m: never) => toCandidate(m, 'movie')),
        ...(seriesRes.metas || []).slice(0, 5).map((m: never) => toCandidate(m, 'series')),
      ].filter((x): x is SearchCandidate => x !== null);
      setResults(merged);
    } finally {
      setSearching(false);
    }
  };

  const handleAddCandidate = async (cand: SearchCandidate) => {
    await api.arrAddWishlist({
      profile_id: profileId,
      imdb_id: cand.imdbId,
      media_type: cand.mediaType,
      category:
        targetCategory === 'anime'
          ? 'anime'
          : cand.mediaType === 'series'
            ? 'series'
            : 'movie',
      title: cand.title,
      year: cand.year,
      poster_url: cand.poster,
      preferred_quality: preferredQuality,
    });
    setResults([]);
    setQuery('');
    await refresh();
  };

  const handleCheckNow = async () => {
    setChecking(true);
    setCheckNote('');
    try {
      const res: ArrCheckResult = await api.arrCheckNow(profileId);
      if (res.skippedReason) {
        setCheckNote(res.skippedReason);
      } else {
        setCheckNote(
          `Checked ${res.checkedChannels} channel${res.checkedChannels === 1 ? '' : 's'} (${res.newMessagesScanned} new msg${res.newMessagesScanned === 1 ? '' : 's'}): ${res.autoMatched} added, ${res.queuedForReview} for review.`
        );
      }
      if (res.autoMatched > 0) {
        await onLibraryChanged();
      }
      await refresh();
    } finally {
      setChecking(false);
    }
  };

  return (
    <div style={{ padding: '92px 48px 64px', maxWidth: 1200, margin: '0 auto' }}>
      <div
        style={{
          display: 'flex',
          alignItems: 'flex-start',
          justifyContent: 'space-between',
          gap: 16,
          flexWrap: 'wrap',
          marginBottom: 24,
        }}
      >
        <div>
          <h1 style={{ fontSize: 28, fontWeight: 800, marginBottom: 6, display: 'flex', alignItems: 'center', gap: 10 }}>
            <Sparkles size={24} color="#e50914" />
            <span>Wishlist &amp; Auto-Fetch</span>
          </h1>
          <p style={{ fontSize: 13.5, color: '#a1a1aa' }}>
            Add titles you want — LocalBinge incrementally checks new Telegram channel messages and adds matching streams automatically.
          </p>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <button
            type="button"
            className="btn-play"
            style={{ borderRadius: 999, padding: '9px 18px', fontSize: 13 }}
            disabled={checking}
            onClick={handleCheckNow}
          >
            <RefreshCw size={14} className={checking ? 'spin' : ''} />
            <span>{checking ? 'Checking New Messages...' : 'Check New Messages Now'}</span>
          </button>
        </div>
      </div>

      {checkNote && (
        <div
          style={{
            marginBottom: 18,
            padding: '10px 14px',
            borderRadius: 8,
            background: 'rgba(255,255,255,0.06)',
            border: '1px solid rgba(255,255,255,0.12)',
            fontSize: 13,
            color: '#e5e5e5',
          }}
        >
          {checkNote}
        </div>
      )}

      {/* Search & Add Box */}
      <form
        onSubmit={handleSearch}
        style={{
          display: 'flex',
          gap: 10,
          flexWrap: 'wrap',
          alignItems: 'center',
          padding: 16,
          borderRadius: 12,
          background: 'rgba(255,255,255,0.04)',
          border: '1px solid rgba(255,255,255,0.09)',
          marginBottom: 22,
        }}
      >
        <div style={{ flex: 1, minWidth: 240, position: 'relative' }}>
          <Search
            size={15}
            color="#888"
            style={{ position: 'absolute', left: 12, top: '50%', transform: 'translateY(-50%)' }}
          />
          <input
            className="form-input"
            style={{ paddingLeft: 36 }}
            placeholder="Search movie or series to monitor (e.g. Severance, Dune)..."
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>
        <select
          className="form-select"
          style={{ width: 'auto' }}
          value={preferredQuality}
          onChange={(e) => setPreferredQuality(e.target.value as 'any' | '1080p' | '720p' | '2160p')}
          title="Preferred quality"
        >
          <option value="any">Quality: Any</option>
          <option value="1080p">Quality: 1080p</option>
          <option value="720p">Quality: 720p</option>
          <option value="2160p">Quality: 4K (2160p)</option>
        </select>
        <select
          className="form-select"
          style={{ width: 'auto' }}
          value={targetCategory}
          onChange={(e) => setTargetCategory(e.target.value as 'auto' | 'anime')}
          title="Target category"
        >
          <option value="auto">Category: Auto (Movie/Series)</option>
          <option value="anime">Category: Anime</option>
        </select>
        <button type="submit" className="icon-btn primary" disabled={searching}>
          <Search size={14} />
          <span>{searching ? 'Searching...' : 'Search'}</span>
        </button>
      </form>

      {results.length > 0 && (
        <div
          style={{
            marginBottom: 24,
            padding: 16,
            borderRadius: 12,
            background: 'rgba(20,20,26,0.9)',
            border: '1px solid rgba(255,255,255,0.1)',
          }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
            <span style={{ fontSize: 13, fontWeight: 700, color: '#d4d4d8' }}>
              Select a title to monitor:
            </span>
            <button type="button" className="icon-btn" onClick={() => setResults([])}>
              <X size={14} />
            </button>
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(220px, 1fr))', gap: 12 }}>
            {results.map((cand) => (
              <div
                key={`${cand.mediaType}-${cand.imdbId}`}
                style={{
                  display: 'flex',
                  gap: 10,
                  padding: 10,
                  borderRadius: 8,
                  background: 'rgba(255,255,255,0.04)',
                  border: '1px solid rgba(255,255,255,0.08)',
                  alignItems: 'center',
                }}
              >
                {cand.poster ? (
                  <img
                    src={cand.poster}
                    alt={cand.title}
                    style={{ width: 44, height: 66, objectFit: 'cover', borderRadius: 5, flexShrink: 0 }}
                  />
                ) : (
                  <div style={{ width: 44, height: 66, borderRadius: 5, background: '#222', flexShrink: 0 }} />
                )}
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontSize: 13, fontWeight: 700, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                    {cand.title}
                  </div>
                  <div style={{ fontSize: 11.5, color: '#9ca3af', marginBottom: 6 }}>
                    {cand.mediaType === 'series' ? 'Series' : 'Movie'} {cand.year ? `• ${cand.year}` : ''}
                  </div>
                  <button
                    type="button"
                    className="icon-btn primary"
                    style={{ padding: '4px 10px', fontSize: 11.5 }}
                    onClick={() => void handleAddCandidate(cand)}
                  >
                    <BookmarkPlus size={12} />
                    <span>Monitor</span>
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Sub-tabs */}
      <div style={{ display: 'flex', gap: 8, marginBottom: 18 }}>
        <button
          type="button"
          className={`icon-btn ${subTab === 'wanted' ? 'primary' : ''}`}
          onClick={() => setSubTab('wanted')}
        >
          <span>Wanted ({overview.wishlist.length})</span>
        </button>
        <button
          type="button"
          className={`icon-btn ${subTab === 'review' ? 'primary' : ''}`}
          onClick={() => setSubTab('review')}
        >
          <span>Review Queue ({overview.reviewQueue.length})</span>
        </button>
        <button
          type="button"
          className={`icon-btn ${subTab === 'activity' ? 'primary' : ''}`}
          onClick={() => setSubTab('activity')}
        >
          <span>Activity ({overview.activity.length})</span>
        </button>
      </div>

      {loading ? (
        <div style={{ padding: 40, textAlign: 'center', color: '#888' }}>Loading Wishlist...</div>
      ) : subTab === 'wanted' ? (
        overview.wishlist.length === 0 ? (
          <div style={{ padding: 48, textAlign: 'center', color: '#888', border: '1px dashed rgba(255,255,255,0.12)', borderRadius: 12 }}>
            Add a title above or click <strong>Monitor</strong> inside any movie or series modal.
          </div>
        ) : (
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(260px, 1fr))', gap: 14 }}>
            {overview.wishlist.map((item) => (
              <div
                key={item.id}
                style={{
                  display: 'flex',
                  gap: 12,
                  padding: 12,
                  borderRadius: 10,
                  background: 'rgba(255,255,255,0.04)',
                  border: '1px solid rgba(255,255,255,0.08)',
                }}
              >
                {item.poster_url ? (
                  <img
                    src={item.poster_url}
                    alt={item.title}
                    style={{ width: 64, height: 96, objectFit: 'cover', borderRadius: 6, flexShrink: 0 }}
                  />
                ) : (
                  <div style={{ width: 64, height: 96, borderRadius: 6, background: '#202028', flexShrink: 0 }} />
                )}
                <div style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', justifyContent: 'space-between' }}>
                  <div>
                    <div style={{ fontSize: 14, fontWeight: 700, marginBottom: 4 }}>{item.title}</div>
                    <div style={{ fontSize: 12, color: '#9ca3af', marginBottom: 6 }}>
                      {item.category} {item.year ? `• ${item.year}` : ''} • {item.preferred_quality}
                    </div>
                    <span
                      style={{
                        display: 'inline-block',
                        fontSize: 11,
                        fontWeight: 700,
                        padding: '2px 8px',
                        borderRadius: 999,
                        background:
                          item.status === 'fulfilled'
                            ? 'rgba(70,211,105,0.18)'
                            : item.status === 'paused'
                              ? 'rgba(161,161,170,0.18)'
                              : 'rgba(229,9,20,0.2)',
                        color:
                          item.status === 'fulfilled'
                            ? '#46d369'
                            : item.status === 'paused'
                              ? '#a1a1aa'
                              : '#ff6b72',
                      }}
                    >
                      {item.status === 'fulfilled' ? 'In Library' : item.status === 'paused' ? 'Paused' : 'Wanted'}
                    </span>
                  </div>
                  <div style={{ display: 'flex', gap: 6, marginTop: 10 }}>
                    <button
                      type="button"
                      className="icon-btn"
                      style={{ padding: '4px 9px', fontSize: 11.5 }}
                      onClick={async () => {
                        await api.arrSetMonitored(item.id, !item.monitored);
                        await refresh();
                      }}
                    >
                      {item.monitored ? <Pause size={12} /> : <Play size={12} />}
                      <span>{item.monitored ? 'Pause' : 'Resume'}</span>
                    </button>
                    <button
                      type="button"
                      className="icon-btn"
                      style={{ padding: '4px 9px', fontSize: 11.5 }}
                      onClick={async () => {
                        await api.arrRemoveWishlist(item.id);
                        await refresh();
                      }}
                    >
                      <Trash2 size={12} color="#ff6b72" />
                    </button>
                  </div>
                </div>
              </div>
            ))}
          </div>
        )
      ) : subTab === 'review' ? (
        overview.reviewQueue.length === 0 ? (
          <div style={{ padding: 48, textAlign: 'center', color: '#888', border: '1px dashed rgba(255,255,255,0.12)', borderRadius: 12 }}>
            No ambiguous matches waiting for review.
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            {overview.reviewQueue.map((c) => (
              <div
                key={c.id}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 12,
                  padding: '12px 16px',
                  borderRadius: 10,
                  background: 'rgba(255,255,255,0.04)',
                  border: '1px solid rgba(255,255,255,0.08)',
                }}
              >
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontSize: 13.5, fontWeight: 700, marginBottom: 3 }}>{c.raw_name}</div>
                  <div style={{ fontSize: 12, color: '#9ca3af' }}>
                    For: <strong>{c.wishlist_title || `#${c.wishlist_id}`}</strong> • @{c.channel} •{' '}
                    {c.parsed_quality ? `${c.parsed_quality}p` : 'HD'} • {c.confidence}% match
                  </div>
                </div>
                <div style={{ display: 'flex', gap: 8, flexShrink: 0 }}>
                  <button
                    type="button"
                    className="icon-btn primary"
                    onClick={async () => {
                      await api.arrReviewCandidate(c.id, true);
                      await onLibraryChanged();
                      await refresh();
                    }}
                  >
                    <Check size={14} />
                    <span>Accept Stream</span>
                  </button>
                  <button
                    type="button"
                    className="icon-btn"
                    onClick={async () => {
                      await api.arrReviewCandidate(c.id, false);
                      await refresh();
                    }}
                  >
                    <X size={14} />
                    <span>Reject</span>
                  </button>
                </div>
              </div>
            ))}
          </div>
        )
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          {overview.cursors.length > 0 && (
            <div style={{ padding: 14, borderRadius: 10, background: 'rgba(255,255,255,0.03)', border: '1px solid rgba(255,255,255,0.08)' }}>
              <div style={{ fontSize: 12.5, fontWeight: 700, marginBottom: 8, color: '#d4d4d8' }}>
                Incremental Channel Checkpoints (only newer messages are scanned):
              </div>
              <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
                {overview.cursors.map((cur) => (
                  <span
                    key={cur.channel}
                    style={{
                      fontSize: 11.5,
                      padding: '4px 10px',
                      borderRadius: 999,
                      background: 'rgba(255,255,255,0.06)',
                      color: '#cbd5e1',
                    }}
                  >
                    @{cur.channel} • msg #{cur.last_msg_id}
                  </span>
                ))}
              </div>
            </div>
          )}
          {overview.activity.length === 0 ? (
            <div style={{ padding: 48, textAlign: 'center', color: '#888' }}>No activity yet.</div>
          ) : (
            overview.activity.map((act) => (
              <div
                key={act.id}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 10,
                  padding: '10px 14px',
                  borderRadius: 8,
                  background: 'rgba(255,255,255,0.03)',
                  fontSize: 13,
                }}
              >
                <Clock size={14} color="#9ca3af" />
                <span style={{ flex: 1, color: '#e5e5e5' }}>{act.detail}</span>
                <span style={{ fontSize: 11.5, color: '#71717a' }}>
                  {new Date(act.created_at).toLocaleString()}
                </span>
              </div>
            ))
          )}
        </div>
      )}
    </div>
  );
};
