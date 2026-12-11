import React, { useEffect, useState } from 'react';
import { CheckCircle2, Download, FolderOpen, HardDrive, X } from 'lucide-react';
import { api } from '../api';
import { MediaItem } from '../types';

interface DownloadModalProps {
  media: MediaItem;
  onClose: () => void;
  onDownloaded: () => void;
}

function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return 'Unknown size';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let idx = 0;
  let val = bytes;
  while (val >= 1024 && idx < units.length - 1) {
    val /= 1024;
    idx += 1;
  }
  return `${val.toFixed(idx >= 2 ? 2 : 0)} ${units[idx]}`;
}

export const DownloadModal: React.FC<DownloadModalProps> = ({
  media,
  onClose,
  onDownloaded,
}) => {
  const [loadingInfo, setLoadingInfo] = useState(true);
  const [fileName, setFileName] = useState(media.title);
  const [sizeBytes, setSizeBytes] = useState(0);
  const [targetDir, setTargetDir] = useState('');
  const [percent, setPercent] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setLoadingInfo(true);
    api
      .getDownloadInfo(media.id)
      .then((info) => {
        if (cancelled) return;
        setFileName(info.fileName);
        setSizeBytes(info.sizeBytes);
        setTargetDir(info.targetDir);
      })
      .catch((err) => {
        if (!cancelled) setError(err instanceof Error ? err.message : 'Failed to load file info');
      })
      .finally(() => {
        if (!cancelled) setLoadingInfo(false);
      });
    return () => {
      cancelled = true;
    };
  }, [media.id]);

  useEffect(() => {
    return api.onDownloadProgress((p) => {
      if (p.mediaId !== media.id) return;
      if (p.status === 'downloading') setPercent(p.percent);
      else if (p.status === 'done') {
        setPercent(100);
        onDownloaded();
      } else if (p.status === 'error') {
        setPercent(null);
        setError(p.message || 'Download failed');
      }
    });
  }, [media.id, onDownloaded]);

  const handlePickFolder = async () => {
    const picked = await api.pickFolder();
    if (picked) {
      setTargetDir(picked);
    }
  };

  const handleStart = async () => {
    setError(null);
    setPercent(0);
    try {
      await api.downloadMedia(media.id, targetDir || undefined);
    } catch (err) {
      setPercent(null);
      setError(err instanceof Error ? err.message : 'Download failed');
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-panel narrow" onClick={(e) => e.stopPropagation()}>
        <button className="modal-close" onClick={onClose} aria-label="Close">
          <X size={18} />
        </button>

        <h2 style={{ fontSize: 20, fontWeight: 700, marginBottom: 4 }}>Download for Offline</h2>
        <p style={{ fontSize: 13, color: '#b3b3b3', marginBottom: 18 }}>
          Save this video locally for buffer-free offline playback.
        </p>

        <div
          style={{
            background: 'rgba(255,255,255,0.04)',
            border: '1px solid rgba(255,255,255,0.1)',
            borderRadius: 10,
            padding: 14,
            marginBottom: 16,
            display: 'flex',
            flexDirection: 'column',
            gap: 10,
          }}
        >
          <div style={{ fontSize: 14, fontWeight: 700, color: '#fff', wordBreak: 'break-word' }}>
            {loadingInfo ? media.title : fileName}
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12.5, color: '#d4d4d4' }}>
            <HardDrive size={14} color="#46d369" />
            <span>Size: {loadingInfo ? 'Checking...' : formatBytes(sizeBytes)}</span>
          </div>

          <div>
            <div style={{ fontSize: 12, color: '#9e9e9e', marginBottom: 6 }}>Save Location:</div>
            <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
              <input
                className="form-input"
                type="text"
                value={targetDir}
                onChange={(e) => setTargetDir(e.target.value)}
                placeholder="Default AppData downloads folder"
                style={{ fontSize: 12, padding: '8px 10px' }}
              />
              <button
                type="button"
                className="icon-btn"
                style={{ flexShrink: 0, padding: '8px 12px', fontSize: 12 }}
                onClick={handlePickFolder}
              >
                <FolderOpen size={14} />
                <span>Browse</span>
              </button>
            </div>
          </div>
        </div>

        {percent !== null && (
          <div style={{ marginBottom: 14 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12, marginBottom: 6 }}>
              <span>{percent === 100 ? 'Download complete!' : 'Downloading...'}</span>
              <span>{percent}%</span>
            </div>
            <div style={{ height: 6, background: '#262626', borderRadius: 999, overflow: 'hidden' }}>
              <div
                style={{
                  width: `${percent}%`,
                  height: '100%',
                  background: percent === 100 ? '#46d369' : '#e50914',
                  transition: 'width 0.2s ease',
                }}
              />
            </div>
          </div>
        )}

        {error && (
          <div style={{ fontSize: 12.5, color: '#ff6b72', marginBottom: 12 }}>{error}</div>
        )}

        <div style={{ display: 'flex', gap: 10 }}>
          {percent === 100 ? (
            <button
              type="button"
              className="icon-btn primary"
              style={{ flex: 1, justifyContent: 'center', padding: '10px 14px' }}
              onClick={onClose}
            >
              <CheckCircle2 size={16} />
              <span>Done</span>
            </button>
          ) : (
            <>
              <button
                type="button"
                className="icon-btn"
                style={{ flex: 1, justifyContent: 'center', padding: '10px 14px' }}
                onClick={onClose}
              >
                {percent !== null ? 'Run in Background' : 'Cancel'}
              </button>
              <button
                type="button"
                className="icon-btn primary"
                style={{ flex: 1, justifyContent: 'center', padding: '10px 14px' }}
                disabled={loadingInfo || percent !== null}
                onClick={handleStart}
              >
                <Download size={15} />
                <span>{percent !== null ? `Downloading ${percent}%` : 'Start Download'}</span>
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
