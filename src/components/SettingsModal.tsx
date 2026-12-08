import React, { useState } from 'react';
import { Save, X } from 'lucide-react';
import { AppSettings } from '../types';

interface SettingsModalProps {
  settings: AppSettings;
  onClose: () => void;
  onSave: (partial: Partial<AppSettings>) => Promise<void>;
}

export const SettingsModal: React.FC<SettingsModalProps> = ({ settings, onClose, onSave }) => {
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

        <h2 style={{ fontSize: 22, fontWeight: 700, marginBottom: 6 }}>Settings</h2>
        <p style={{ fontSize: 13, color: '#b3b3b3', marginBottom: 20 }}>
          Configure metadata lookup and playback preferences.
        </p>

        <form onSubmit={handleSubmit}>
          <div className="form-group" style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <input
              id="onlineMetadata"
              type="checkbox"
              checked={form.onlineMetadata}
              onChange={(e) => setForm({ ...form, onlineMetadata: e.target.checked })}
            />
            <label htmlFor="onlineMetadata" style={{ fontSize: 14, cursor: 'pointer' }}>
              Auto-fetch posters &amp; descriptions when online (AniList, TVMaze, iTunes)
            </label>
          </div>

          <div className="form-group" style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <input
              id="autoPlayNext"
              type="checkbox"
              checked={form.autoPlayNext}
              onChange={(e) => setForm({ ...form, autoPlayNext: e.target.checked })}
            />
            <label htmlFor="autoPlayNext" style={{ fontSize: 14, cursor: 'pointer' }}>
              Auto-play next episode when current episode finishes
            </label>
          </div>

          <div className="form-group">
            <label className="form-label">Optional TMDB API Key (for richer Movie/TV posters)</label>
            <input
              className="form-input"
              type="password"
              placeholder="Leave blank to use free AniList / TVMaze / iTunes"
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
