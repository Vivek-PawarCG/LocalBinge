import React, { useEffect, useState } from 'react';
import {
  ArrowLeft,
  CheckCircle2,
  Download,
  FolderOpen,
  FolderPlus,
  Image as ImageIcon,
  Link as LinkIcon,
  Pause,
  Play,
  RefreshCw,
  RotateCcw,
  Save,
  Send,
  Square,
  Trash2,
  Tv,
  X,
} from 'lucide-react';
import { api, isElectron } from '../api';
import { AppSettings, ScanProgress, UpdateStatus } from '../types';

type SettingsTab = 'library' | 'playback' | 'telegram' | 'downloads' | 'sync' | 'updates';

interface SettingsModalProps {
  pageMode?: boolean;
  settings: AppSettings;
  onClose: () => void;
  onSave: (partial: Partial<AppSettings>) => Promise<void>;
  onOpenLibrary: () => void;
  onOpenStreamUrl: () => void;
  onOpenLan: () => void;
  onOpenTelegram: () => void;
  onRescan: () => void;
  onClearAndRescan: () => void;
  onFetchAllPosters: () => void;
  missingPostersCount: number;
  onOpenMissingPosters: () => void;
  scanProgress: ScanProgress | null;
  updateStatus: UpdateStatus | null;
  onPauseScan: () => void;
  onResumeScan: () => void;
  onStopScan: () => void;
  onLibraryChanged?: () => void | Promise<void>;
}

export const SettingsModal: React.FC<SettingsModalProps> = ({
  pageMode = false,
  settings,
  onClose,
  onSave,
  onOpenLibrary,
  onOpenStreamUrl,
  onOpenLan,
  onOpenTelegram,
  onRescan,
  onClearAndRescan,
  onFetchAllPosters,
  missingPostersCount,
  onOpenMissingPosters,
  scanProgress,
  updateStatus,
  onPauseScan,
  onResumeScan,
  onStopScan,
  onLibraryChanged,
}) => {
  const [activeTab, setActiveTab] = useState<SettingsTab>('library');
  const [form, setForm] = useState<AppSettings>({ ...settings });
  const [saving, setSaving] = useState(false);
  const [appVersion, setAppVersion] = useState<string>('');
  const [checkingUpdate, setCheckingUpdate] = useState(false);
  const [storageStats, setStorageStats] = useState<{
    dbBytes: number;
    thumbnailsBytes: number;
    thumbnailCount: number;
    downloadsBytes: number;
    tempBytes?: number;
    downloadsDir: string;
  } | null>(null);
  const [cleaningThumbs, setCleaningThumbs] = useState(false);
  const [cleanNote, setCleanNote] = useState('');
  const [downloads, setDownloads] = useState<
    Array<{
      mediaId: number;
      title?: string;
      status: string;
      percent: number;
      message?: string;
      localPath?: string;
    }>
  >([]);

  useEffect(() => {
    if (isElectron()) {
      api.getAppVersion().then(setAppVersion).catch(() => {});
      api.getStorageStats().then(setStorageStats).catch(() => {});
      window.bingeflix?.getDownloads().then(setDownloads).catch(() => {});
      const off = window.bingeflix?.onDownloadProgress((p) => {
        setDownloads((prev) => {
          const idx = prev.findIndex((d) => d.mediaId === p.mediaId);
          if (p.status === 'stopped') {
            return prev.filter((d) => d.mediaId !== p.mediaId);
          }
          if (idx >= 0) {
            const next = [...prev];
            next[idx] = { ...next[idx], ...p };
            return next;
          }
          return [p, ...prev];
        });
      });
      return () => {
        off?.();
      };
    }
  }, []);

  const handleCheckUpdates = async () => {
    setCheckingUpdate(true);
    try {
      await api.checkForUpdates();
    } finally {
      setCheckingUpdate(false);
    }
  };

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

  const tabs: Array<{ id: SettingsTab; label: string; icon: React.ReactNode; electronOnly?: boolean }> = [
    { id: 'library', label: 'Library & Scan', icon: <FolderPlus size={16} /> },
    { id: 'playback', label: 'Playback & UI', icon: <Play size={16} /> },
    { id: 'telegram', label: 'Telegram', icon: <Send size={16} />, electronOnly: true },
    { id: 'downloads', label: 'Downloads', icon: <Download size={16} />, electronOnly: true },
    { id: 'sync', label: 'LAN & Sync', icon: <Tv size={16} />, electronOnly: true },
    { id: 'updates', label: 'App Updates', icon: <Download size={16} />, electronOnly: true },
  ];

  const visibleTabs = tabs.filter((t) => !t.electronOnly || isElectron());
  const showSaveFooter = activeTab === 'playback' || activeTab === 'telegram' || activeTab === 'sync';

  const content = (
    <>
      {pageMode ? (
        <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 18 }}>
          <button
            type="button"
            className="btn-secondary"
            style={{ padding: '8px 12px' }}
            onClick={onClose}
          >
            <ArrowLeft size={16} />
            <span>Back</span>
          </button>
          <div>
            <h1 style={{ fontSize: 24, fontWeight: 800, margin: 0 }}>Settings</h1>
            <p style={{ fontSize: 13, color: '#b3b3b3', margin: '2px 0 0' }}>
              Manage library tools, Telegram preferences, downloads &amp; storage, scrobbling, and updates.
            </p>
          </div>
        </div>
      ) : (
        <>
          <button className="modal-close" onClick={onClose} aria-label="Close">
            <X size={18} />
          </button>

          <h2 style={{ fontSize: 22, fontWeight: 700, marginBottom: 4 }}>Settings</h2>
          <p style={{ fontSize: 13, color: '#b3b3b3', marginBottom: 18 }}>
            Manage library tools, Telegram preferences, scrobbling, and updates.
          </p>
        </>
      )}

      <div className="settings-layout">
          <aside className="settings-sidebar" aria-label="Settings sections">
            {visibleTabs.map((tab) => (
              <button
                key={tab.id}
                type="button"
                className={`settings-tab-btn ${activeTab === tab.id ? 'active' : ''}`}
                onClick={() => setActiveTab(tab.id)}
              >
                {tab.icon}
                <span>{tab.label}</span>
              </button>
            ))}
          </aside>

          <form className="settings-content" onSubmit={handleSubmit}>
            <div>
              {activeTab === 'library' && (
                <div>
                  {scanProgress && scanProgress.status !== 'done' && (
                    <div
                      style={{
                        background: 'rgba(229,9,20,0.08)',
                        border: '1px solid rgba(229,9,20,0.35)',
                        borderRadius: 10,
                        padding: 12,
                        marginBottom: 14,
                      }}
                    >
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
                        <span style={{ fontSize: 13, fontWeight: 700, color: '#fff' }}>
                          {scanProgress.paused
                            ? 'Scan Paused'
                            : scanProgress.status === 'metadata'
                            ? 'Fetching Posters & Info'
                            : 'Scanning Media'}
                        </span>
                        {scanProgress.total > 0 && (
                          <span style={{ fontSize: 12, color: '#b3b3b3' }}>
                            {scanProgress.processed}/{scanProgress.total}
                          </span>
                        )}
                      </div>
                      <div style={{ fontSize: 12, color: '#b3b3b3', marginBottom: 10 }}>
                        {scanProgress.currentFile || scanProgress.message || 'Working...'}
                      </div>
                      <div style={{ display: 'flex', gap: 8 }}>
                        {scanProgress.paused ? (
                          <button
                            type="button"
                            className="icon-btn"
                            style={{ flex: 1, justifyContent: 'center', padding: '8px 12px' }}
                            onClick={onResumeScan}
                          >
                            <Play size={14} />
                            <span>Resume</span>
                          </button>
                        ) : (
                          <button
                            type="button"
                            className="icon-btn"
                            style={{ flex: 1, justifyContent: 'center', padding: '8px 12px' }}
                            onClick={onPauseScan}
                          >
                            <Pause size={14} />
                            <span>Pause</span>
                          </button>
                        )}
                        <button
                          type="button"
                          className="icon-btn"
                          style={{
                            flex: 1,
                            justifyContent: 'center',
                            padding: '8px 12px',
                            borderColor: 'rgba(229,9,20,0.45)',
                            color: '#ff6b72',
                          }}
                          onClick={onStopScan}
                        >
                          <Square size={13} />
                          <span>Stop</span>
                        </button>
                      </div>
                    </div>
                  )}

                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
                    {isElectron() && (
                      <button
                        type="button"
                        className="icon-btn"
                        style={{ justifyContent: 'center', padding: '11px 12px' }}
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
                      style={{ justifyContent: 'center', padding: '11px 12px' }}
                      onClick={() => {
                        onClose();
                        onOpenStreamUrl();
                      }}
                    >
                      <LinkIcon size={15} />
                      <span>Add Stream / TeraBox URL</span>
                    </button>
                    <button
                      type="button"
                      className="icon-btn"
                      style={{ justifyContent: 'center', padding: '11px 12px', gridColumn: '1 / -1' }}
                      onClick={() => {
                        onClose();
                        onRescan();
                      }}
                    >
                      <RefreshCw size={15} />
                      <span>Full Rescan (Folders + Telegram)</span>
                    </button>
                    {isElectron() && (
                      <>
                        <button
                          type="button"
                          className="icon-btn"
                          style={{ justifyContent: 'center', padding: '10px 12px' }}
                          onClick={() => {
                            onClose();
                            void api.rescanFolders();
                          }}
                        >
                          <FolderPlus size={14} />
                          <span>Scan Local Folders Only</span>
                        </button>
                        <button
                          type="button"
                          className="icon-btn"
                          style={{ justifyContent: 'center', padding: '10px 12px' }}
                          onClick={() => {
                            onClose();
                            void api.syncTelegramChannels();
                          }}
                        >
                          <RefreshCw size={14} />
                          <span>Sync Telegram Channels</span>
                        </button>
                      </>
                    )}
                    {isElectron() && (
                      <>
                        <button
                          type="button"
                          className="icon-btn"
                          style={{ justifyContent: 'center', padding: '11px 12px', gridColumn: '1 / -1' }}
                          onClick={() => {
                            onClose();
                            onFetchAllPosters();
                          }}
                        >
                          <ImageIcon size={15} color="#46d369" />
                          <span>Fetch / Update All Posters</span>
                        </button>
                        <button
                          type="button"
                          className="icon-btn"
                          style={{ justifyContent: 'center', padding: '11px 12px', gridColumn: '1 / -1' }}
                          onClick={() => {
                            onClose();
                            onOpenMissingPosters();
                          }}
                        >
                          <ImageIcon size={15} color="#f5c518" />
                          <span>Missing Posters Quick-Fix ({missingPostersCount})</span>
                        </button>
                        <button
                          type="button"
                          className="icon-btn"
                          style={{ justifyContent: 'center', padding: '11px 12px', gridColumn: '1 / -1' }}
                          onClick={() => {
                            onClose();
                            onClearAndRescan();
                          }}
                        >
                          <RotateCcw size={15} color="#ff6b72" />
                          <span>Clear &amp; Re-Fetch All Metadata</span>
                        </button>
                      </>
                    )}
                  </div>
                </div>
              )}

              {activeTab === 'playback' && (
                <div>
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

                  {isElectron() && (
                    <div className="form-group" style={{ marginTop: 12 }}>
                      <label className="form-label">Offline Download Folder</label>
                      <div style={{ display: 'flex', gap: 8 }}>
                        <input
                          className="form-input"
                          type="text"
                          placeholder="Default: AppData/Roaming/localbinge/downloads"
                          value={form.downloadDir || ''}
                          onChange={(e) => setForm({ ...form, downloadDir: e.target.value })}
                        />
                        <button
                          type="button"
                          className="icon-btn"
                          style={{ flexShrink: 0, padding: '8px 12px' }}
                          onClick={async () => {
                            const picked = await api.pickFolder();
                            if (picked) setForm({ ...form, downloadDir: picked });
                          }}
                        >
                          <FolderOpen size={14} />
                          <span>Browse</span>
                        </button>
                      </div>
                    </div>
                  )}

                  <div className="form-group" style={{ marginTop: 14 }}>
                    <label className="form-label">Optional TMDB API Key (for richer Movie/TV posters)</label>
                    <input
                      className="form-input"
                      type="password"
                      placeholder="Leave blank to use built-in Cinemeta / AniList"
                      value={form.tmdbApiKey}
                      onChange={(e) => setForm({ ...form, tmdbApiKey: e.target.value })}
                    />
                  </div>
                </div>
              )}

              {activeTab === 'telegram' && isElectron() && (
                <div>
                  <button
                    type="button"
                    className="icon-btn"
                    style={{ width: '100%', justifyContent: 'center', padding: '10px 12px', marginBottom: 16 }}
                    onClick={() => {
                      onClose();
                      onOpenTelegram();
                    }}
                  >
                    <Send size={15} color="#2AABEE" />
                    <span>Manage Telegram Account &amp; Channels</span>
                  </button>

                  <div className="form-group" style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                    <input
                      id="ephemeralSearch"
                      type="checkbox"
                      style={{ width: 16, height: 16, accentColor: '#e50914' }}
                      checked={form.ephemeralSearch !== false}
                      onChange={(e) => setForm({ ...form, ephemeralSearch: e.target.checked })}
                    />
                    <label htmlFor="ephemeralSearch" style={{ fontSize: 13.5, cursor: 'pointer' }}>
                      Ephemeral Search (only save Telegram search results when played or added to My List)
                    </label>
                  </div>

                  <div className="form-group" style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                    <input
                      id="tgInclude4kMovies"
                      type="checkbox"
                      style={{ width: 16, height: 16, accentColor: '#e50914' }}
                      checked={form.tgInclude4kMovies !== false}
                      onChange={(e) => setForm({ ...form, tgInclude4kMovies: e.target.checked })}
                    />
                    <label htmlFor="tgInclude4kMovies" style={{ fontSize: 13.5, cursor: 'pointer' }}>
                      Include 4K (2160p) versions for Telegram movies
                    </label>
                  </div>

                  <div className="form-group">
                    <label className="form-label">Telegram Series Quality Preference</label>
                    <select
                      className="form-input"
                      value={form.tgSeriesQuality || '720'}
                      onChange={(e) =>
                        setForm({ ...form, tgSeriesQuality: e.target.value as '720' | '1080' | 'any' })
                      }
                    >
                      <option value="720">Strictly 720p (Recommended)</option>
                      <option value="1080">Strictly 1080p</option>
                      <option value="any">Any quality (1 copy per episode)</option>
                    </select>
                  </div>
                </div>
              )}

              {activeTab === 'downloads' && isElectron() && (
                <div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12, gap: 8, flexWrap: 'wrap' }}>
                    <div style={{ fontWeight: 700, fontSize: 15 }}>Offline Downloads</div>
                    <div style={{ display: 'flex', gap: 8 }}>
                      {downloads.length > 0 && (
                        <button
                          type="button"
                          className="icon-btn"
                          style={{ color: '#ff6b72', borderColor: 'rgba(255,107,114,0.35)' }}
                          onClick={async () => {
                            await api.clearDownloads();
                            setDownloads([]);
                            api.getStorageStats().then(setStorageStats).catch(() => {});
                          }}
                        >
                          <Trash2 size={14} />
                          <span>Clear Downloads</span>
                        </button>
                      )}
                      <button
                        type="button"
                        className="icon-btn"
                        onClick={() => window.bingeflix?.getDownloads().then(setDownloads).catch(() => {})}
                      >
                        <RefreshCw size={14} />
                        <span>Refresh</span>
                      </button>
                    </div>
                  </div>
                  {downloads.length === 0 ? (
                    <div style={{ padding: 20, borderRadius: 10, background: 'rgba(255,255,255,0.03)', color: '#9ca3af', fontSize: 13 }}>
                      No active or completed offline downloads yet.
                    </div>
                  ) : (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                      {downloads.map((d) => (
                        <div
                          key={d.mediaId}
                          style={{
                            padding: 12,
                            borderRadius: 10,
                            background: 'rgba(255,255,255,0.04)',
                            border: '1px solid rgba(255,255,255,0.08)',
                          }}
                        >
                          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, marginBottom: 6 }}>
                            <div style={{ fontWeight: 600, fontSize: 13, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                              {d.title || `Media #${d.mediaId}`}
                            </div>
                            <span style={{ fontSize: 12, fontWeight: 700, color: d.status === 'done' ? '#46d369' : d.status === 'error' ? '#f87171' : '#e5e5e5' }}>
                              {d.status === 'done' ? '100% • Saved' : d.status === 'paused' ? `Paused • ${d.percent}%` : d.status === 'error' ? 'Error' : `${d.percent}%`}
                            </span>
                          </div>
                          {(d.status === 'downloading' || d.status === 'paused') && (
                            <>
                              <div style={{ height: 5, borderRadius: 99, background: 'rgba(255,255,255,0.1)', overflow: 'hidden', marginBottom: 8 }}>
                                <div style={{ width: `${d.percent}%`, height: '100%', background: d.status === 'paused' ? '#f59e0b' : '#e50914', transition: 'width 0.2s ease' }} />
                              </div>
                              <div style={{ display: 'flex', gap: 8 }}>
                                {d.status === 'downloading' ? (
                                  <button
                                    type="button"
                                    className="icon-btn"
                                    onClick={async () => {
                                      await window.bingeflix?.pauseDownload(d.mediaId);
                                      window.bingeflix?.getDownloads().then(setDownloads).catch(() => {});
                                    }}
                                  >
                                    <Pause size={13} />
                                    <span>Pause</span>
                                  </button>
                                ) : (
                                  <button
                                    type="button"
                                    className="icon-btn"
                                    onClick={async () => {
                                      await window.bingeflix?.resumeDownload(d.mediaId);
                                      window.bingeflix?.getDownloads().then(setDownloads).catch(() => {});
                                    }}
                                  >
                                    <Play size={13} />
                                    <span>Resume</span>
                                  </button>
                                )}
                                <button
                                  type="button"
                                  className="icon-btn"
                                  style={{ color: '#f87171' }}
                                  onClick={async () => {
                                    await window.bingeflix?.stopDownload(d.mediaId);
                                    window.bingeflix?.getDownloads().then(setDownloads).catch(() => {});
                                  }}
                                >
                                  <Square size={13} />
                                  <span>Stop</span>
                                </button>
                              </div>
                            </>
                          )}
                          {d.localPath && (
                            <div style={{ fontSize: 11, color: '#9ca3af', marginTop: 4, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                              {d.localPath}
                            </div>
                          )}
                          {d.message && d.status === 'error' && (
                            <div style={{ fontSize: 11, color: '#f87171', marginTop: 4 }}>{d.message}</div>
                          )}
                        </div>
                      ))}
                    </div>
                  )}

                  {storageStats && (
                    <div
                      style={{
                        marginTop: 20,
                        padding: 14,
                        borderRadius: 10,
                        background: 'rgba(255,255,255,0.04)',
                        border: '1px solid rgba(255,255,255,0.09)',
                      }}
                    >
                      <div style={{ fontSize: 14, fontWeight: 700, marginBottom: 10 }}>
                        Storage &amp; Cache Usage
                      </div>
                      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 10, marginBottom: 12 }}>
                        <div style={{ padding: 10, borderRadius: 8, background: 'rgba(0,0,0,0.3)' }}>
                          <div style={{ fontSize: 11, color: '#9ca3af' }}>Library DB</div>
                          <div style={{ fontSize: 15, fontWeight: 700, marginTop: 2 }}>
                            {(storageStats.dbBytes / (1024 * 1024)).toFixed(1)} MB
                          </div>
                        </div>
                        <div style={{ padding: 10, borderRadius: 8, background: 'rgba(0,0,0,0.3)' }}>
                          <div style={{ fontSize: 11, color: '#9ca3af' }}>
                            Thumbnails ({storageStats.thumbnailCount})
                          </div>
                          <div style={{ fontSize: 15, fontWeight: 700, marginTop: 2 }}>
                            {(storageStats.thumbnailsBytes / (1024 * 1024)).toFixed(1)} MB
                          </div>
                        </div>
                        <div style={{ padding: 10, borderRadius: 8, background: 'rgba(0,0,0,0.3)' }}>
                          <div style={{ fontSize: 11, color: '#9ca3af' }}>Offline Downloads</div>
                          <div style={{ fontSize: 15, fontWeight: 700, marginTop: 2 }}>
                            {(storageStats.downloadsBytes / (1024 * 1024)).toFixed(1)} MB
                          </div>
                        </div>
                        <div style={{ padding: 10, borderRadius: 8, background: 'rgba(0,0,0,0.3)' }}>
                          <div style={{ fontSize: 11, color: '#9ca3af' }}>Temp Cache</div>
                          <div style={{ fontSize: 15, fontWeight: 700, marginTop: 2 }}>
                            {((storageStats.tempBytes || 0) / (1024 * 1024)).toFixed(1)} MB
                          </div>
                        </div>
                      </div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                        <button
                          type="button"
                          className="icon-btn"
                          disabled={cleaningThumbs}
                          onClick={async () => {
                            setCleaningThumbs(true);
                            setCleanNote('');
                            try {
                              const res = await api.cleanUnusedThumbnails();
                              setCleanNote(
                                res.removed > 0
                                  ? `Removed ${res.removed} unused thumbnails (${(res.freedBytes / (1024 * 1024)).toFixed(1)} MB freed).`
                                  : 'All cached thumbnails are in use.'
                              );
                              const fresh = await api.getStorageStats();
                              setStorageStats(fresh);
                            } finally {
                              setCleaningThumbs(false);
                            }
                          }}
                        >
                          <RefreshCw size={13} className={cleaningThumbs ? 'spin' : ''} />
                          <span>{cleaningThumbs ? 'Cleaning...' : 'Clean Unused Thumbnails'}</span>
                        </button>
                        <button
                          type="button"
                          className="icon-btn"
                          disabled={cleaningThumbs}
                          onClick={async () => {
                            setCleaningThumbs(true);
                            setCleanNote('');
                            try {
                              const res = await api.cleanTempCache();
                              setCleanNote(
                                res.removed > 0
                                  ? `Cleared ${res.removed} temp items (${(res.freedBytes / (1024 * 1024)).toFixed(1)} MB freed).`
                                  : 'Temp cache is already clean.'
                              );
                              const fresh = await api.getStorageStats();
                              setStorageStats(fresh);
                            } finally {
                              setCleaningThumbs(false);
                            }
                          }}
                        >
                          <Trash2 size={13} />
                          <span>Clean Temp Cache</span>
                        </button>
                        <button
                          type="button"
                          className="icon-btn"
                          disabled={cleaningThumbs}
                          onClick={async () => {
                            setCleaningThumbs(true);
                            setCleanNote('');
                            try {
                              const res = await api.cleanSingleEpisodeSeries();
                              setCleanNote(
                                res.removedSeries > 0
                                  ? `Removed ${res.removedSeries} 1-episode series (${res.removedEpisodes} items).`
                                  : 'No 1-episode false series found.'
                              );
                              if (res.removedSeries > 0) await onLibraryChanged?.();
                              const fresh = await api.getStorageStats();
                              setStorageStats(fresh);
                            } finally {
                              setCleaningThumbs(false);
                            }
                          }}
                        >
                          <Trash2 size={13} />
                          <span>Clean 1-Episode False Series</span>
                        </button>
                        <button
                          type="button"
                          className="icon-btn"
                          disabled={cleaningThumbs}
                          onClick={async () => {
                            setCleanNote('');
                            try {
                              const res = await api.backupLibrary();
                              if (res.ok) setCleanNote(`Backup saved to ${res.path}`);
                            } catch (err) {
                              setCleanNote(err instanceof Error ? err.message : 'Backup failed.');
                            }
                          }}
                        >
                          <Download size={13} />
                          <span>Backup Library (.db)</span>
                        </button>
                        <button
                          type="button"
                          className="icon-btn"
                          disabled={cleaningThumbs}
                          onClick={async () => {
                            setCleanNote('');
                            try {
                              const res = await api.restoreLibrary();
                              if (res.ok) {
                                await onLibraryChanged?.();
                                const fresh = await api.getStorageStats();
                                setStorageStats(fresh);
                                setCleanNote('Library restored from backup.');
                              }
                            } catch (err) {
                              setCleanNote(err instanceof Error ? err.message : 'Restore failed.');
                            }
                          }}
                        >
                          <RefreshCw size={13} />
                          <span>Restore Backup</span>
                        </button>
                        {cleanNote && <span style={{ fontSize: 12, color: '#46d369' }}>{cleanNote}</span>}
                      </div>
                    </div>
                  )}
                </div>
              )}

              {activeTab === 'sync' && isElectron() && (
                <div>
                  <button
                    type="button"
                    className="icon-btn"
                    style={{ width: '100%', justifyContent: 'center', padding: '10px 12px', marginBottom: 16 }}
                    onClick={() => {
                      onClose();
                      onOpenLan();
                    }}
                  >
                    <Tv size={15} />
                    <span>Open Watch on TV / Phone (LAN QR &amp; URL)</span>
                  </button>

                  <div className="form-group">
                    <label className="form-label">AniList Access Token (auto-scrobble anime at 85%)</label>
                    <input
                      className="form-input"
                      type="password"
                      placeholder="Paste AniList OAuth token"
                      value={form.anilistToken || ''}
                      onChange={(e) => setForm({ ...form, anilistToken: e.target.value })}
                    />
                  </div>

                  <div className="form-group">
                    <label className="form-label">Trakt Scrobbling (optional)</label>
                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
                      <input
                        className="form-input"
                        type="text"
                        placeholder="Trakt Client ID"
                        value={form.traktClientId || ''}
                        onChange={(e) => setForm({ ...form, traktClientId: e.target.value })}
                      />
                      <input
                        className="form-input"
                        type="password"
                        placeholder="Trakt Access Token"
                        value={form.traktAccessToken || ''}
                        onChange={(e) => setForm({ ...form, traktAccessToken: e.target.value })}
                      />
                    </div>
                  </div>
                </div>
              )}

              {activeTab === 'updates' && isElectron() && (
                <div
                  style={{
                    padding: 16,
                    borderRadius: 10,
                    background: 'rgba(255,255,255,0.04)',
                    border: '1px solid rgba(255,255,255,0.1)',
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
                    <span style={{ fontSize: 15, fontWeight: 700 }}>LocalBinge Desktop</span>
                    {appVersion && (
                      <span style={{ fontSize: 12.5, color: '#b3b3b3' }}>Current: v{appVersion}</span>
                    )}
                  </div>

                  {updateStatus && (
                    <div
                      style={{
                        fontSize: 13,
                        color: updateStatus.status === 'error' ? '#ff6b72' : '#d4d4d4',
                        marginBottom: 12,
                      }}
                    >
                      {updateStatus.status === 'available'
                        ? `New version v${updateStatus.version} is available.`
                        : updateStatus.status === 'downloaded'
                        ? `LocalBinge v${updateStatus.version} is downloaded and ready to install.`
                        : updateStatus.status === 'downloading'
                        ? `Downloading update... ${updateStatus.percent ?? 0}%`
                        : updateStatus.message || 'Ready'}
                    </div>
                  )}

                  {updateStatus?.status === 'downloading' && (
                    <div style={{ height: 6, background: '#262626', borderRadius: 999, overflow: 'hidden', marginBottom: 12 }}>
                      <div
                        style={{
                          width: `${updateStatus.percent ?? 0}%`,
                          height: '100%',
                          background: '#e50914',
                          transition: 'width 0.2s ease',
                        }}
                      />
                    </div>
                  )}

                  <div style={{ display: 'flex', gap: 8 }}>
                    <button
                      type="button"
                      className="icon-btn"
                      style={{ flex: 1, justifyContent: 'center', padding: '10px 12px' }}
                      disabled={checkingUpdate || updateStatus?.status === 'checking' || updateStatus?.status === 'downloading'}
                      onClick={handleCheckUpdates}
                    >
                      <RefreshCw size={14} className={checkingUpdate || updateStatus?.status === 'checking' ? 'spin' : ''} />
                      <span>{checkingUpdate || updateStatus?.status === 'checking' ? 'Checking...' : 'Check for Updates'}</span>
                    </button>

                    {updateStatus?.status === 'available' && (
                      <button
                        type="button"
                        className="icon-btn primary"
                        style={{ flex: 1, justifyContent: 'center', padding: '10px 12px' }}
                        onClick={() => api.downloadUpdate()}
                      >
                        <Download size={14} />
                        <span>Download Update</span>
                      </button>
                    )}

                    {updateStatus?.status === 'downloaded' && (
                      <button
                        type="button"
                        className="icon-btn primary"
                        style={{ flex: 1, justifyContent: 'center', padding: '10px 12px' }}
                        onClick={() => api.installUpdate()}
                      >
                        <CheckCircle2 size={14} />
                        <span>Restart &amp; Install</span>
                      </button>
                    )}
                  </div>
                </div>
              )}
            </div>

            {showSaveFooter && (
              <button
                type="submit"
                className="icon-btn primary"
                style={{ width: '100%', justifyContent: 'center', padding: '11px 16px', marginTop: 18 }}
                disabled={saving}
              >
                <Save size={16} />
                <span>{saving ? 'Saving...' : 'Save Settings'}</span>
              </button>
            )}
          </form>
        </div>
    </>
  );

  if (pageMode) {
    return (
      <div style={{ padding: '86px 48px 60px', maxWidth: 1080, margin: '0 auto' }}>
        <div
          style={{
            background: '#16161d',
            border: '1px solid rgba(255,255,255,0.09)',
            borderRadius: 16,
            padding: 28,
          }}
        >
          {content}
        </div>
      </div>
    );
  }

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-panel settings-modal-panel" onClick={(e) => e.stopPropagation()}>
        {content}
      </div>
    </div>
  );
};
