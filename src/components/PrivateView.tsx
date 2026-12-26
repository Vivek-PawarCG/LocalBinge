import React, { useState } from 'react';
import {
  CheckSquare,
  KeyRound,
  Lock,
  ShieldCheck,
  Trash2,
  X,
} from 'lucide-react';
import { MediaCategory, MediaItem, SeriesItem } from '../types';
import { MediaCard } from './MediaCard';

interface PrivateViewProps {
  profileName: string;
  privatePin: string;
  isUnlocked: boolean;
  serverPort: number;
  privateSeries: SeriesItem[];
  privateMovies: MediaItem[];
  privateStreams: MediaItem[];
  onUnlock: () => void;
  onLock: () => void;
  onSavePin: (nextPin: string) => Promise<void>;
  onOpenSeries: (seriesId: number) => void;
  onPlaySeries: (seriesId: number) => void;
  onOpenMovie: (movie: MediaItem) => void;
  onPlayMedia: (item: MediaItem) => void;
  onBulkMove: (items: Array<{ type: 'media' | 'series'; id: number }>, targetCategory: MediaCategory) => Promise<void>;
  onBulkDelete: (items: Array<{ type: 'media' | 'series'; id: number }>) => void;
  onDeleteMedia: (id: number, title: string) => void;
  onDeleteSeries: (id: number, title: string) => void;
}

export const PrivateView: React.FC<PrivateViewProps> = ({
  profileName,
  privatePin,
  isUnlocked,
  serverPort,
  privateSeries,
  privateMovies,
  privateStreams,
  onUnlock,
  onLock,
  onSavePin,
  onOpenSeries,
  onPlaySeries,
  onOpenMovie,
  onPlayMedia,
  onBulkMove,
  onBulkDelete,
  onDeleteMedia,
  onDeleteSeries,
}) => {
  const [pinInput, setPinInput] = useState('');
  const [confirmPinInput, setConfirmPinInput] = useState('');
  const [pinError, setPinError] = useState('');
  const [showChangePin, setShowChangePin] = useState(false);
  const [newPinInput, setNewPinInput] = useState('');
  const [savingPin, setSavingPin] = useState(false);

  const [selectMode, setSelectMode] = useState(false);
  const [selectedItems, setSelectedItems] = useState<Array<{ type: 'media' | 'series'; id: number }>>([]);
  const [moveTarget, setMoveTarget] = useState<MediaCategory>('movie');

  const isSelected = (type: 'media' | 'series', id: number) =>
    selectedItems.some((i) => i.type === type && i.id === id);

  const toggleSelect = (type: 'media' | 'series', id: number) => {
    setSelectedItems((prev) =>
      prev.some((i) => i.type === type && i.id === id)
        ? prev.filter((i) => !(i.type === type && i.id === id))
        : [...prev, { type, id }]
    );
  };

  // First-time 6-digit password setup
  if (!privatePin) {
    return (
      <div style={{ padding: '100px 4vw 60px', maxWidth: 460, margin: '0 auto' }}>
        <div
          style={{
            background: '#16161d',
            border: '1px solid rgba(255,255,255,0.1)',
            borderRadius: 16,
            padding: 28,
            textAlign: 'center',
          }}
        >
          <div
            style={{
              width: 52,
              height: 52,
              borderRadius: '50%',
              background: 'rgba(229,9,20,0.15)',
              color: '#e50914',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              margin: '0 auto 14px',
            }}
          >
            <ShieldCheck size={24} />
          </div>
          <h2 style={{ margin: '0 0 6px', fontSize: 21, fontWeight: 800 }}>
            Set Private Vault Password
          </h2>
          <p style={{ margin: '0 0 18px', fontSize: 13, color: '#9ca3af', lineHeight: 1.5 }}>
            Create a 6-digit password for <strong style={{ color: '#fff' }}>{profileName}</strong>.
            Items in Private are hidden from Home, Search, Continue Watching, and all other tabs.
          </p>

          <form
            onSubmit={async (e) => {
              e.preventDefault();
              setPinError('');
              if (!/^\d{6}$/.test(pinInput)) {
                setPinError('Password must be exactly 6 digits.');
                return;
              }
              if (pinInput !== confirmPinInput) {
                setPinError('Passwords do not match.');
                return;
              }
              setSavingPin(true);
              try {
                await onSavePin(pinInput);
                setPinInput('');
                setConfirmPinInput('');
              } finally {
                setSavingPin(false);
              }
            }}
            style={{ display: 'flex', flexDirection: 'column', gap: 10 }}
          >
            <input
              type="password"
              inputMode="numeric"
              maxLength={6}
              className="form-input"
              style={{ textAlign: 'center', letterSpacing: 6, fontSize: 18 }}
              placeholder="6-digit password"
              value={pinInput}
              onChange={(e) => {
                setPinInput(e.target.value.replace(/\D/g, '').slice(0, 6));
                if (pinError) setPinError('');
              }}
              autoFocus
            />
            <input
              type="password"
              inputMode="numeric"
              maxLength={6}
              className="form-input"
              style={{ textAlign: 'center', letterSpacing: 6, fontSize: 18 }}
              placeholder="Confirm 6-digit password"
              value={confirmPinInput}
              onChange={(e) => {
                setConfirmPinInput(e.target.value.replace(/\D/g, '').slice(0, 6));
                if (pinError) setPinError('');
              }}
            />
            {pinError && <p style={{ margin: 0, fontSize: 12.5, color: '#f87171' }}>{pinError}</p>}
            <button type="submit" className="btn-primary" disabled={savingPin} style={{ justifyContent: 'center', marginTop: 4 }}>
              <Lock size={15} />
              <span>{savingPin ? 'Saving...' : 'Save 6-Digit Password & Open'}</span>
            </button>
          </form>
        </div>
      </div>
    );
  }

  // Locked gate (requires 6-digit password every time tab is opened)
  if (!isUnlocked) {
    return (
      <div style={{ padding: '110px 4vw 60px', maxWidth: 420, margin: '0 auto' }}>
        <div
          style={{
            background: '#16161d',
            border: '1px solid rgba(255,255,255,0.1)',
            borderRadius: 16,
            padding: 28,
            textAlign: 'center',
          }}
        >
          <div
            style={{
              width: 52,
              height: 52,
              borderRadius: '50%',
              background: 'rgba(229,9,20,0.15)',
              color: '#e50914',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              margin: '0 auto 14px',
            }}
          >
            <Lock size={24} />
          </div>
          <h2 style={{ margin: '0 0 6px', fontSize: 21, fontWeight: 800 }}>Private Vault Locked</h2>
          <p style={{ margin: '0 0 18px', fontSize: 13, color: '#9ca3af' }}>
            Enter your 6-digit password for <strong style={{ color: '#fff' }}>{profileName}</strong> to unlock.
          </p>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (pinInput === privatePin) {
                setPinInput('');
                setPinError('');
                onUnlock();
              } else {
                setPinError('Incorrect 6-digit password.');
              }
            }}
            style={{ display: 'flex', flexDirection: 'column', gap: 10 }}
          >
            <input
              type="password"
              inputMode="numeric"
              maxLength={6}
              className="form-input"
              style={{ textAlign: 'center', letterSpacing: 8, fontSize: 20 }}
              placeholder="••••••"
              value={pinInput}
              onChange={(e) => {
                setPinInput(e.target.value.replace(/\D/g, '').slice(0, 6));
                if (pinError) setPinError('');
              }}
              autoFocus
            />
            {pinError && <p style={{ margin: 0, fontSize: 12.5, color: '#f87171' }}>{pinError}</p>}
            <button type="submit" className="btn-primary" style={{ justifyContent: 'center', marginTop: 4 }}>
              <KeyRound size={15} />
              <span>Unlock Private</span>
            </button>
          </form>
        </div>
      </div>
    );
  }

  const totalCount = privateSeries.length + privateMovies.length + privateStreams.length;

  return (
    <div style={{ padding: '86px 48px 60px' }}>
      <div
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 12,
          marginBottom: 18,
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
          <h1 style={{ margin: 0, fontSize: 24, fontWeight: 800, display: 'flex', alignItems: 'center', gap: 8 }}>
            <Lock size={20} color="#e50914" />
            <span>Private ({totalCount})</span>
          </h1>

          {totalCount > 0 && (
            <button
              type="button"
              className={`icon-btn ${selectMode ? 'primary' : ''}`}
              onClick={() => {
                setSelectMode((v) => !v);
                setSelectedItems([]);
              }}
            >
              <CheckSquare size={14} />
              <span>{selectMode ? 'Done Selecting' : 'Select Multiple'}</span>
            </button>
          )}

          {selectMode && (
            <>
              <button
                type="button"
                className="icon-btn"
                onClick={() => {
                  const all: Array<{ type: 'media' | 'series'; id: number }> = [];
                  privateSeries.forEach((s) => all.push({ type: 'series', id: s.id }));
                  privateMovies.forEach((m) => {
                    const vids = m.versions?.length ? m.versions.map((v) => v.id) : [m.id];
                    vids.forEach((vid) => all.push({ type: 'media', id: vid }));
                  });
                  privateStreams.forEach((st) => all.push({ type: 'media', id: st.id }));
                  setSelectedItems(all);
                }}
              >
                <span>Select All</span>
              </button>
              {selectedItems.length > 0 && (
                <button type="button" className="icon-btn" onClick={() => setSelectedItems([])}>
                  <X size={14} />
                  <span>Clear ({selectedItems.length})</span>
                </button>
              )}
            </>
          )}
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          {selectMode && selectedItems.length > 0 && (
            <>
              <select
                className="form-select"
                style={{ width: 'auto', padding: '6px 10px', fontSize: 13 }}
                value={moveTarget}
                onChange={(e) => setMoveTarget(e.target.value as MediaCategory)}
              >
                <option value="movie">Move to Movies</option>
                <option value="series">Move to Series</option>
                <option value="anime">Move to Anime</option>
                <option value="stream">Move to Stream URLs</option>
              </select>
              <button
                type="button"
                className="icon-btn primary"
                onClick={async () => {
                  await onBulkMove(selectedItems, moveTarget);
                  setSelectedItems([]);
                  setSelectMode(false);
                }}
              >
                <span>Move</span>
              </button>
              <button
                type="button"
                className="icon-btn"
                style={{ color: '#ff6b72', borderColor: 'rgba(255,107,114,0.35)' }}
                onClick={() => onBulkDelete(selectedItems)}
              >
                <Trash2 size={14} />
                <span>Delete</span>
              </button>
            </>
          )}

          <button
            type="button"
            className="btn-secondary"
            style={{ padding: '7px 12px', fontSize: 12.5 }}
            onClick={() => {
              setShowChangePin((v) => !v);
              setPinError('');
              setNewPinInput('');
            }}
          >
            <KeyRound size={14} />
            <span>Change Password</span>
          </button>

          <button
            type="button"
            className="btn-secondary"
            style={{ padding: '7px 12px', fontSize: 12.5 }}
            onClick={onLock}
          >
            <Lock size={14} />
            <span>Lock Now</span>
          </button>
        </div>
      </div>

      {showChangePin && (
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            if (!/^\d{6}$/.test(newPinInput)) {
              setPinError('New password must be exactly 6 digits.');
              return;
            }
            setSavingPin(true);
            try {
              await onSavePin(newPinInput);
              setNewPinInput('');
              setPinError('');
              setShowChangePin(false);
            } finally {
              setSavingPin(false);
            }
          }}
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 10,
            padding: 12,
            borderRadius: 10,
            background: '#16161d',
            border: '1px solid rgba(255,255,255,0.1)',
            marginBottom: 18,
            flexWrap: 'wrap',
          }}
        >
          <input
            type="password"
            inputMode="numeric"
            maxLength={6}
            className="form-input"
            style={{ width: 200, letterSpacing: 4 }}
            placeholder="New 6-digit password"
            value={newPinInput}
            onChange={(e) => {
              setNewPinInput(e.target.value.replace(/\D/g, '').slice(0, 6));
              if (pinError) setPinError('');
            }}
          />
          <button type="submit" className="btn-primary" disabled={savingPin} style={{ padding: '8px 14px', fontSize: 13 }}>
            {savingPin ? 'Saving...' : 'Update Password'}
          </button>
          {pinError && <span style={{ fontSize: 12.5, color: '#f87171' }}>{pinError}</span>}
        </form>
      )}

      {totalCount === 0 ? (
        <div className="empty-state" style={{ marginTop: 40 }}>
          <Lock size={44} style={{ opacity: 0.45 }} />
          <h2>Your Private Vault is Empty</h2>
          <p>
            Move any movie, series, anime, or stream into <strong>Private</strong> using Select Multiple or the item&apos;s category menu.
          </p>
        </div>
      ) : (
        <div className="media-grid" style={{ padding: 0 }}>
          {privateSeries.map((s) => (
            <MediaCard
              key={`priv-s-${s.id}`}
              series={s}
              selectable={selectMode}
              selected={isSelected('series', s.id)}
              serverPort={serverPort}
              onClick={() => (selectMode ? toggleSelect('series', s.id) : onOpenSeries(s.id))}
              onPlayDirect={() => onPlaySeries(s.id)}
              onOpenEpisodes={() => onOpenSeries(s.id)}
              onDelete={() => onDeleteSeries(s.id, s.title)}
            />
          ))}
          {privateMovies.map((m) => (
            <MediaCard
              key={`priv-m-${m.id}`}
              media={m}
              selectable={selectMode}
              selected={isSelected('media', m.id)}
              serverPort={serverPort}
              onClick={() => (selectMode ? toggleSelect('media', m.id) : onOpenMovie(m))}
              onPlayDirect={() => onPlayMedia(m)}
              onDelete={() => onDeleteMedia(m.id, m.title)}
            />
          ))}
          {privateStreams.map((st) => (
            <MediaCard
              key={`priv-st-${st.id}`}
              media={st}
              selectable={selectMode}
              selected={isSelected('media', st.id)}
              serverPort={serverPort}
              onClick={() => (selectMode ? toggleSelect('media', st.id) : onPlayMedia(st))}
              onDelete={() => onDeleteMedia(st.id, st.title)}
            />
          ))}
        </div>
      )}
    </div>
  );
};
