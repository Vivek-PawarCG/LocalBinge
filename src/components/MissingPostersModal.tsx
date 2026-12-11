import React from 'react';
import { Film, Tv, Wand2, X } from 'lucide-react';
import { MediaItem, SeriesItem } from '../types';

interface MissingPostersModalProps {
  missingMovies: MediaItem[];
  missingSeries: SeriesItem[];
  onClose: () => void;
  onFixMovie: (movie: MediaItem) => void;
  onFixSeries: (series: SeriesItem) => void;
}

export const MissingPostersModal: React.FC<MissingPostersModalProps> = ({
  missingMovies,
  missingSeries,
  onClose,
  onFixMovie,
  onFixSeries,
}) => {
  const total = missingMovies.length + missingSeries.length;

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-panel" style={{ maxWidth: 680 }} onClick={(e) => e.stopPropagation()}>
        <button className="modal-close" onClick={onClose} aria-label="Close">
          <X size={18} />
        </button>

        <h2 style={{ fontSize: 22, fontWeight: 700, marginBottom: 4 }}>
          Missing Posters ({total})
        </h2>
        <p style={{ fontSize: 13, color: '#b3b3b3', marginBottom: 16 }}>
          Click Fix Match on any item below to search or paste a custom poster.
        </p>

        {total === 0 ? (
          <div style={{ textAlign: 'center', padding: '40px 16px', color: '#46d369', fontWeight: 600 }}>
            All movies and series already have posters!
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8, maxHeight: 420, overflowY: 'auto' }}>
            {missingSeries.map((s) => (
              <div
                key={`ms-${s.id}`}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 12,
                  padding: '10px 12px',
                  borderRadius: 8,
                  background: 'rgba(255,255,255,0.04)',
                  border: '1px solid rgba(255,255,255,0.08)',
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
                  <Tv size={16} color="#b3b3b3" />
                  <span style={{ fontSize: 13.5, fontWeight: 600, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                    {s.title}
                  </span>
                </div>
                <button
                  className="icon-btn"
                  style={{ flexShrink: 0, padding: '6px 12px', fontSize: 12 }}
                  onClick={() => onFixSeries(s)}
                >
                  <Wand2 size={13} />
                  <span>Fix Match</span>
                </button>
              </div>
            ))}

            {missingMovies.map((m) => (
              <div
                key={`mm-${m.id}`}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 12,
                  padding: '10px 12px',
                  borderRadius: 8,
                  background: 'rgba(255,255,255,0.04)',
                  border: '1px solid rgba(255,255,255,0.08)',
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
                  <Film size={16} color="#b3b3b3" />
                  <span style={{ fontSize: 13.5, fontWeight: 600, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                    {m.title}
                  </span>
                </div>
                <button
                  className="icon-btn"
                  style={{ flexShrink: 0, padding: '6px 12px', fontSize: 12 }}
                  onClick={() => onFixMovie(m)}
                >
                  <Wand2 size={13} />
                  <span>Fix Match</span>
                </button>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
