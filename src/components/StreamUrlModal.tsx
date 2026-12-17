import React, { useState } from 'react';
import { Link as LinkIcon, X } from 'lucide-react';
import { MediaCategory } from '../types';

interface StreamUrlModalProps {
  onClose: () => void;
  onAddStream: (title: string, url: string, category: MediaCategory) => Promise<void>;
}

export const StreamUrlModal: React.FC<StreamUrlModalProps> = ({ onClose, onAddStream }) => {
  const [title, setTitle] = useState('');
  const [url, setUrl] = useState('');
  const [category, setCategory] = useState<MediaCategory>('stream');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!url.trim()) return;
    setSubmitting(true);
    setError('');
    try {
      await onAddStream(title.trim() || 'Untitled Stream', url.trim(), category);
      onClose();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to add stream URL.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-panel narrow" onClick={(e) => e.stopPropagation()}>
        <button className="modal-close" onClick={onClose} aria-label="Close">
          <X size={18} />
        </button>

        <h2 style={{ fontSize: 22, fontWeight: 700, marginBottom: 6 }}>Add Stream URL</h2>
        <p style={{ fontSize: 13, color: '#b3b3b3', marginBottom: 20 }}>
          Paste a direct media URL (.mp4, .webm, .m3u8 HLS stream) to watch it inside BingeFlix
          with progress tracking.
        </p>

        <form onSubmit={handleSubmit}>
          <div className="form-group">
            <label className="form-label">Title</label>
            <input
              className="form-input"
              type="text"
              autoFocus
              placeholder="e.g. Big Buck Bunny"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
            />
          </div>

          <div className="form-group">
            <label className="form-label">Media URL</label>
            <input
              className="form-input"
              type="url"
              required
              placeholder="https://example.com/video.mp4 or .m3u8"
              value={url}
              onChange={(e) => setUrl(e.target.value)}
            />
          </div>

          <div className="form-group">
            <label className="form-label">Category</label>
            <select
              className="form-select"
              value={category}
              onChange={(e) => setCategory(e.target.value as MediaCategory)}
            >
              <option value="stream">Stream</option>
              <option value="movie">Movie</option>
              <option value="anime">Anime</option>
              <option value="series">Series</option>
            </select>
          </div>

          {error && (
            <p style={{ color: '#f87171', fontSize: 13, marginBottom: 12 }}>{error}</p>
          )}

          <button
            type="submit"
            className="icon-btn primary"
            style={{ width: '100%', justifyContent: 'center', padding: '11px 16px' }}
            disabled={submitting}
          >
            <LinkIcon size={16} />
            <span>{submitting ? 'Adding...' : 'Add & Watch Later'}</span>
          </button>
        </form>
      </div>
    </div>
  );
};
