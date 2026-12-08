import React, { useState } from 'react';
import { FolderPlus, Link as LinkIcon, RefreshCw, RotateCcw, Save, Send, Tv, X } from 'lucide-react';
import { isElectron } from '../api';
import { AppSettings } from '../types';

interface SettingsModalProps {
  settings: AppSettings;
  onClose: () => void;
  onSave: (partial: Partial<AppSettings>) => Promise<void>;
  onOpenLibrary: () => void;
  onOpenStreamUrl: () => void;
  onOpenLan: () => void;
  onOpenTelegram: () => void;
  onRescan: () => void;
  onClearAndRescan: () => void;
}

export const SettingsModal: React.FC<SettingsModalProps> = ({
  settings,
  onClose,
  onSave,
  onOpenLibrary,
  onOpenStreamUrl,
  onOpenLan,
  onOpenTelegram,
  onRescan,
  onClearAndRescan,
}) => {
  const [form, setForm] = useState<AppSettings>({ ...settings });
  const [saving, setSaving] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await onSave(form);
      onClose();
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-panel narrow" onClick={(e) => e.stopPropagation()}>
        <button className="modal-close" onClick={onClose} aria-label="Close">
          <X size={18} />
        </button>

        <h2 style={{ fontSize: 22, fontWeight: 700, marginBottom: 4 }}>Settings</h2>
        <p style={{ fontSize: 13, color: '#b3b3b3', marginBottom: 20 }}>
          Manage library tools, metadata lookup, and playback preferences.
        </p>

        {/* Quick Actions */}
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: '1fr 1fr',
            gap: 8,
            marginBottom: 22,
            paddingBottom: 18,
            borderBottom: '1px solid rgba(255,255,255,0.1)',
          }}
        >
          {isElectron() && (
            <button
              type="button"
              className="icon-btn"
              style={{ justifyContent: 'center', padding: '10px 12px' }}
              onClick={() => {
                onClose();
                onOpenLibrary();
              }}
            >
              <FolderPlus size={15} />
              <span>Media Folders</span>
            </button>
          )}
          <button
            type="button"
            className="icon-btn"
            style={{ justifyContent: 'center', padding: '10px 12px' }}
            onClick={() => {
              onClose();
              onOpenStreamUrl();
            }}
          >
            <LinkIcon size={15} />
            <span>Add Stream URL</span>
          </button>
          <button
            type="button"
            className="icon-btn"
            style={{ justifyContent: 'center', padding: '10px 12px' }}
            onClick={() => {
              onClose();
              onOpenLan();
            }}
          >
            <Tv size={15} />
            <span>Watch on TV / Phone</span>
          </button>
          {isElectron() && (
            <button
              type="button"
              className="icon-btn"
              style={{ justifyContent: 'center', padding: '10px 12px' }}
              onClick={() => {
                onClose();
                onOpenTelegram();
              }}
            >
              <Send size={15} color="#2AABEE" />
              <span>Telegram Channels</span>
            </button>
          )}
          <button
            type="button"
            className="icon-btn"
            style={{ justifyContent: 'center', padding: '10px 12px' }}
            onClick={() => {
              onClose();
              onRescan();
            }}
          >
            <RefreshCw size={15} />
            <span>Rescan Library</span>
          </button>
          {isElectron() && (
            <button
              type="button"
              className="icon-btn"
              style={{ justifyContent: 'center', padding: '10px 12px', gridColumn: '1 / -1' }}
              onClick={() => {
                onClose();
                onClearAndRescan();
              }}
            >
              <RotateCcw size={15} color="#ff6b72" />
              <span>Clear &amp; Re-Fetch All Metadata</span>
            </button>
          )}
        </div>

        <form onSubmit={handleSubmit}>
          <div className="form-group" style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <input
              id="onlineMetadata"
              type="checkbox"
              style={{ width: 16, height: 16, accentColor: '#e50914' }}
              checked={form.onlineMetadata}
              onChange={(e) => setForm({ ...form, onlineMetadata: e.target.checked })}
            />
            <label htmlFor="onlineMetadata" style={{ fontSize: 14, cursor: 'pointer' }}>
              Auto-fetch 16:9 backdrops, logos &amp; descriptions when online
            </label>
          </div>

          <div className="form-group" style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <input
              id="autoPlayNext"
              type="checkbox"
              style={{ width: 16, height: 16, accentColor: '#e50914' }}
              checked={form.autoPlayNext}
              onChange={(e) => setForm({ ...form, autoPlayNext: e.target.checked })}
            />
            <label htmlFor="autoPlayNext" style={{ fontSize: 14, cursor: 'pointer' }}>
              Auto-play next episode when current episode finishes
            </label>
          </div>

          {isElectron() && (
            <div className="form-group" style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <input
                id="minimizeToTray"
                type="checkbox"
                style={{ width: 16, height: 16, accentColor: '#e50914' }}
                checked={form.minimizeToTray}
                onChange={(e) => setForm({ ...form, minimizeToTray: e.target.checked })}
              />
              <label htmlFor="minimizeToTray" style={{ fontSize: 14, cursor: 'pointer' }}>
                Minimize to System Tray on close (keeps Phone/TV server running)
              </label>
            </div>
          )}

          <div className="form-group">
            <label className="form-label">Optional TMDB API Key (for richer Movie/TV posters)</label>
            <input
              className="form-input"
              type="password"
              placeholder="Leave blank to use built-in Cinemeta / AniList"
              value={form.tmdbApiKey}
              onChange={(e) => setForm({ ...form, tmdbApiKey: e.target.value })}
            />
          </div>

          <button
            type="submit"
            className="icon-btn primary"
            style={{ width: '100%', justifyContent: 'center', padding: '11px 16px' }}
            disabled={saving}
          >
            <Save size={16} />
            <span>{saving ? 'Saving...' : 'Save Settings'}</span>
          </button>
        </form>
      </div>
    </div>
  );
};
