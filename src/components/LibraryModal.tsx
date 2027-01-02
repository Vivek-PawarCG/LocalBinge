import React, { useState } from 'react';
import { FolderPlus, RefreshCw, Trash2, X } from 'lucide-react';
import { api } from '../api';
import { FolderCategory, LibraryFolder } from '../types';

interface LibraryModalProps {
  folders: LibraryFolder[];
  isScanning: boolean;
  onClose: () => void;
  onAddFolder: (path: string, category: FolderCategory) => Promise<void>;
  onRemoveFolder: (folderId: number) => Promise<void>;
}

export const LibraryModal: React.FC<LibraryModalProps> = ({
  folders,
  isScanning,
  onClose,
  onAddFolder,
  onRemoveFolder,
}) => {
  const [category, setCategory] = useState<FolderCategory>('auto');

  const handlePickAndAdd = async () => {
    const selected = await api.pickFolder();
    if (selected) {
      await onAddFolder(selected, category);
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-panel narrow" onClick={(e) => e.stopPropagation()}>
        <button className="modal-close" onClick={onClose} aria-label="Close">
          <X size={18} />
        </button>

        <h2 style={{ fontSize: 22, fontWeight: 700, marginBottom: 6 }}>Media Folders</h2>
        <p style={{ fontSize: 13, color: '#b3b3b3', marginBottom: 20 }}>
          Add local folders containing your Movies, Series, or Anime. LocalBinge scans subfolders
          and remembers your exact playback timestamps.
        </p>

        <div className="form-group">
          <label className="form-label">Folder Type</label>
          <select
            className="form-select"
            value={category}
            onChange={(e) => setCategory(e.target.value as FolderCategory)}
          >
            <option value="auto">Auto-Detect (Movies, Series &amp; Anime)</option>
            <option value="movie">Movies Only</option>
            <option value="series">TV Series</option>
            <option value="anime">Anime</option>
          </select>
        </div>

        <button
          className="icon-btn primary"
          style={{ width: '100%', justifyContent: 'center', padding: '11px 16px' }}
          onClick={handlePickAndAdd}
          disabled={isScanning}
        >
          <FolderPlus size={17} />
          <span>{isScanning ? 'Scanning...' : 'Choose Folder from PC'}</span>
        </button>

        <div style={{ marginTop: 22 }}>
          <div className="form-label">Configured Folders ({folders.length})</div>
          {folders.length === 0 ? (
            <p style={{ fontSize: 13, color: '#777', marginTop: 8 }}>
              No folders added yet. Click &quot;Choose Folder from PC&quot; above to start.
            </p>
          ) : (
            <div className="folder-list">
              {folders.map((f) => (
                <div key={f.id} className="folder-item">
                  <div style={{ minWidth: 0, flex: 1 }}>
                    <div
                      style={{
                        fontSize: 13,
                        fontWeight: 600,
                        whiteSpace: 'nowrap',
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                      }}
                      title={f.path}
                    >
                      {f.path}
                    </div>
                    <div style={{ fontSize: 11, color: '#b3b3b3', textTransform: 'uppercase' }}>
                      Type: {f.category}
                    </div>
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    <button
                      className="icon-btn"
                      disabled={isScanning}
                      onClick={() => void api.scanSingleFolder(f.id)}
                      title="Scan only this folder"
                    >
                      <RefreshCw size={14} className={isScanning ? 'spin' : ''} />
                    </button>
                    <button
                      className="icon-btn"
                      onClick={() => onRemoveFolder(f.id)}
                      title="Remove folder from LocalBinge"
                    >
                      <Trash2 size={14} color="#ff6b72" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
