import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  ChevronLeft,
  ChevronRight,
  Cloud,
  Folder,
  FolderPlus,
  KeyRound,
  LayoutGrid,
  List as ListIcon,
  Loader2,
  Lock,
  LogOut,
  Play,
  Plus,
  RefreshCw,
  Search,
  ShieldCheck,
  Video,
} from 'lucide-react';
import { FolderCategory, MediaItem } from '../types';

const PAGE_SIZE = 20;

interface TbEntry {
  fsId: string;
  path: string;
  name: string;
  isDir: boolean;
  size: number;
  thumbnailUrl: string | null;
}

export interface TbStatusCache {
  connected: boolean;
  user?: string;
  quotaUsed?: number;
  quotaTotal?: number;
}

export interface MyCloudSessionCache {
  status: TbStatusCache;
  currentDir: string;
  entries: TbEntry[];
}

interface MyCloudViewProps {
  profileName: string;
  myCloudPin: string;
  isUnlocked: boolean;
  cachedSession: MyCloudSessionCache | null;
  onCacheUpdate: (next: MyCloudSessionCache | null) => void;
  onUnlock: () => void;
  onLock: () => void;
  onSavePin: (nextPin: string) => Promise<void>;
  onPlayMedia: (item: MediaItem) => void;
  onLibraryChanged: () => Promise<void>;
}

function formatBytes(bytes?: number): string {
  if (!bytes || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let idx = 0;
  let val = bytes;
  while (val >= 1024 && idx < units.length - 1) {
    val /= 1024;
    idx += 1;
  }
  return `${val.toFixed(idx >= 3 ? 1 : 0)} ${units[idx]}`;
}

function getFileExt(name: string): string {
  const m = name.match(/\.([a-z0-9]{2,5})$/i);
  return m ? m[1].toUpperCase() : 'VIDEO';
}

function cleanVideoTitle(rawName: string): string {
  return rawName
    .replace(/\.[^.]+$/, '')
    .replace(/@[A-Za-z0-9_]+/g, ' ')
    .replace(/\[[^\]]*\]/g, ' ')
    .replace(/[._]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim() || rawName;
}

function buildPageNumbers(current: number, total: number): Array<number | 'ellipsis'> {
  if (total <= 7) {
    return Array.from({ length: total }, (_, i) => i + 1);
  }
  const pages: Array<number | 'ellipsis'> = [1];
  if (current > 3) pages.push('ellipsis');
  const start = Math.max(2, current - 1);
  const end = Math.min(total - 1, current + 1);
  for (let p = start; p <= end; p += 1) {
    pages.push(p);
  }
  if (current < total - 2) pages.push('ellipsis');
  pages.push(total);
  return pages;
}

export const MyCloudView: React.FC<MyCloudViewProps> = ({
  profileName,
  myCloudPin,
  isUnlocked,
  cachedSession,
  onCacheUpdate,
  onUnlock,
  onLock,
  onSavePin,
  onPlayMedia,
  onLibraryChanged,
}) => {
  const [pinInput, setPinInput] = useState('');
  const [pinError, setPinError] = useState('');
  const [showPinConfig, setShowPinConfig] = useState(false);
  const [cfgCurrentPin, setCfgCurrentPin] = useState('');
  const [cfgNewPin, setCfgNewPin] = useState('');
  const [cfgError, setCfgError] = useState('');
  const [status, setStatus] = useState<TbStatusCache>(
    cachedSession?.status ?? { connected: false }
  );
  const [loadingStatus, setLoadingStatus] = useState(!cachedSession);
  const [loggingIn, setLoggingIn] = useState(false);
  const [showCookieBox, setShowCookieBox] = useState(false);
  const [ndusInput, setNdusInput] = useState('');

  const [currentDir, setCurrentDir] = useState(cachedSession?.currentDir ?? '/');
  const [entries, setEntries] = useState<TbEntry[]>(cachedSession?.entries ?? []);
  const [loadingDir, setLoadingDir] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<MediaItem[] | null>(null);
  const [importCategory, setImportCategory] = useState<FolderCategory>('auto');
  const [viewMode, setViewMode] = useState<'grid' | 'list'>('grid');
  const [currentPage, setCurrentPage] = useState(1);
  const [busyMsg, setBusyMsg] = useState('');
  const [error, setError] = useState('');

  const loadFolder = useCallback(
    async (dir: string, nextStatus?: TbStatusCache) => {
      if (!window.bingeflix) return;
      setLoadingDir(true);
      setError('');
      setSearchResults(null);
      setCurrentPage(1);
      try {
        const list = await window.bingeflix.tbListFolder(dir);
        setEntries(list);
        setCurrentDir(dir);
        onCacheUpdate({
          status: nextStatus ?? status,
          currentDir: dir,
          entries: list,
        });
      } catch (err: unknown) {
        setError(err instanceof Error ? err.message : 'Failed to load TeraBox folder.');
      } finally {
        setLoadingDir(false);
      }
    },
    [onCacheUpdate, status]
  );

  const refreshStatus = useCallback(async () => {
    if (!window.bingeflix) return;
    setLoadingStatus(true);
    try {
      const st = await window.bingeflix.tbStatus();
      setStatus(st);
      if (st.connected) {
        await loadFolder('/', st);
      } else {
        onCacheUpdate({ status: st, currentDir: '/', entries: [] });
      }
    } finally {
      setLoadingStatus(false);
    }
  }, [loadFolder, onCacheUpdate]);

  const needsPinUnlock = Boolean(myCloudPin) && !isUnlocked;

  useEffect(() => {
    if (!needsPinUnlock && !cachedSession) {
      void refreshStatus();
    }
  }, [needsPinUnlock, cachedSession, refreshStatus]);

  const handleLogin = async () => {
    if (!window.bingeflix) return;
    setLoggingIn(true);
    setError('');
    try {
      const st = await window.bingeflix.tbLogin();
      setStatus(st);
      if (st.connected) {
        await loadFolder('/', st);
      }
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'TeraBox login failed.');
    } finally {
      setLoggingIn(false);
    }
  };

  const handleSaveCookie = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!window.bingeflix || !ndusInput.trim()) return;
    setLoggingIn(true);
    setError('');
    try {
      const st = await window.bingeflix.tbSetCookie(ndusInput.trim());
      setStatus(st);
      setNdusInput('');
      setShowCookieBox(false);
      if (st.connected) {
        await loadFolder('/', st);
      }
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Invalid ndus cookie.');
    } finally {
      setLoggingIn(false);
    }
  };

  const handleLogout = async () => {
    if (!window.bingeflix) return;
    await window.bingeflix.tbLogout();
    setStatus({ connected: false });
    setEntries([]);
    setCurrentDir('/');
    onCacheUpdate(null);
  };

  const handleSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!window.bingeflix) return;
    const q = searchQuery.trim();
    if (!q) {
      setSearchResults(null);
      return;
    }
    setLoadingDir(true);
    setError('');
    setCurrentPage(1);
    try {
      const items = await window.bingeflix.tbSearchFiles(q);
      setSearchResults(items);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'TeraBox search failed.');
    } finally {
      setLoadingDir(false);
    }
  };

  const handleImportFolder = async () => {
    if (!window.bingeflix) return;
    setBusyMsg(`Importing videos from ${currentDir === '/' ? 'All Files' : currentDir}...`);
    setError('');
    try {
      const res = await window.bingeflix.tbImportFolder(currentDir, importCategory);
      await onLibraryChanged();
      setBusyMsg(`Imported ${res.added} video${res.added === 1 ? '' : 's'} into your library (fetching posters in background).`);
    } catch (err: unknown) {
      setBusyMsg('');
      setError(err instanceof Error ? err.message : 'Import failed.');
    }
  };

  const handleAddEntry = async (entry: TbEntry) => {
    if (!window.bingeflix) return;
    setBusyMsg(`Adding "${entry.name}"...`);
    try {
      await window.bingeflix.tbAddFile(entry, importCategory);
      await onLibraryChanged();
      setBusyMsg(`Added "${entry.name}" to your library.`);
    } catch (err: unknown) {
      setBusyMsg('');
      setError(err instanceof Error ? err.message : 'Failed to add file.');
    }
  };

  const handlePlayEntry = async (entry: TbEntry) => {
    if (!window.bingeflix) return;
    const uri = `terabox-own://${encodeURIComponent(entry.fsId)}?path=${encodeURIComponent(entry.path)}`;
    const synthetic: MediaItem = {
      id: -Math.abs(entry.fsId.split('').reduce((a, c) => a + c.charCodeAt(0), 1000)),
      series_id: null,
      folder_id: null,
      title: cleanVideoTitle(entry.name),
      file_path: uri,
      stream_url: uri,
      media_type: 'stream',
      category: 'stream',
      season_number: null,
      episode_number: null,
      duration: 0,
      video_codec: 'h264',
      audio_codec: 'aac',
      width: null,
      height: null,
      thumbnail_path: null,
      poster_url: entry.thumbnailUrl,
      backdrop_url: entry.thumbnailUrl,
      logo_url: null,
      overview: null,
      genres: null,
      year: null,
      subtitles_json: '[]',
      audio_tracks_json: '[]',
      chapters_json: '[]',
      added_at: new Date().toISOString(),
      position: 0,
      completed: 0,
    };
    const committed = await window.bingeflix.commitEphemeralMedia(synthetic);
    await onLibraryChanged();
    onPlayMedia(committed);
  };

  const parentDir =
    currentDir === '/'
      ? '/'
      : currentDir.split('/').slice(0, -1).join('/') || '/';

  const breadcrumbs = useMemo(() => {
    const parts = currentDir.split('/').filter(Boolean);
    return parts.map((name, idx) => ({
      name,
      path: `/${parts.slice(0, idx + 1).join('/')}`,
    }));
  }, [currentDir]);

  const sortedEntries = useMemo(() => {
    const dirs = entries.filter((e) => e.isDir).sort((a, b) => a.name.localeCompare(b.name));
    const files = entries.filter((e) => !e.isDir).sort((a, b) => a.name.localeCompare(b.name));
    return [...dirs, ...files];
  }, [entries]);

  const activeTotal = searchResults ? searchResults.length : sortedEntries.length;
  const totalPages = Math.max(1, Math.ceil(activeTotal / PAGE_SIZE));
  const safePage = Math.min(currentPage, totalPages);

  const pagedEntries = useMemo(() => {
    if (searchResults) return [];
    const start = (safePage - 1) * PAGE_SIZE;
    return sortedEntries.slice(start, start + PAGE_SIZE);
  }, [sortedEntries, searchResults, safePage]);

  const pagedDirs = useMemo(() => pagedEntries.filter((e) => e.isDir), [pagedEntries]);
  const pagedFiles = useMemo(() => pagedEntries.filter((e) => !e.isDir), [pagedEntries]);

  const pagedSearchResults = useMemo(() => {
    if (!searchResults) return [];
    const start = (safePage - 1) * PAGE_SIZE;
    return searchResults.slice(start, start + PAGE_SIZE);
  }, [searchResults, safePage]);

  const handlePageChange = (page: number) => {
    const clamped = Math.max(1, Math.min(totalPages, page));
    setCurrentPage(clamped);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleUnlockSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (pinInput === myCloudPin) {
      setPinError('');
      setPinInput('');
      onUnlock();
    } else {
      setPinError('Incorrect My Cloud PIN.');
      setPinInput('');
    }
  };

  const handlePinConfigSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setCfgError('');
    if (myCloudPin && cfgCurrentPin !== myCloudPin) {
      setCfgError('Enter your current My Cloud PIN.');
      return;
    }
    const clean = cfgNewPin.trim();
    if (clean && clean.length !== 4) {
      setCfgError('PIN must be 4 digits (or leave blank to remove).');
      return;
    }
    await onSavePin(clean);
    setCfgCurrentPin('');
    setCfgNewPin('');
    setShowPinConfig(false);
    setBusyMsg(clean ? 'My Cloud PIN updated.' : 'My Cloud PIN removed.');
  };

  if (needsPinUnlock) {
    return (
      <div className="search-page" style={{ maxWidth: 460, margin: '48px auto 0' }}>
        <div
          style={{
            padding: 28,
            borderRadius: 16,
            background: 'rgba(255,255,255,0.04)',
            border: '1px solid rgba(255,255,255,0.1)',
            textAlign: 'center',
          }}
        >
          <div
            style={{
              width: 56,
              height: 56,
              borderRadius: '50%',
              background: 'rgba(56,189,248,0.12)',
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              marginBottom: 14,
            }}
          >
            <Lock size={26} color="#38bdf8" />
          </div>
          <h1 style={{ fontSize: 20, fontWeight: 800, margin: '0 0 6px' }}>My Cloud Locked</h1>
          <p style={{ fontSize: 13, color: '#9ca3af', margin: '0 0 18px' }}>
            Enter the 4-digit My Cloud PIN for <strong>{profileName}</strong> to access your TeraBox files.
          </p>
          {pinError && (
            <div style={{ color: '#f87171', fontSize: 13, marginBottom: 12 }}>{pinError}</div>
          )}
          <form onSubmit={handleUnlockSubmit} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <input
              className="form-input"
              type="password"
              autoFocus
              maxLength={4}
              placeholder="4-digit PIN"
              style={{ textAlign: 'center', fontSize: 20, letterSpacing: 8 }}
              value={pinInput}
              onChange={(e) => setPinInput(e.target.value.replace(/\D/g, ''))}
            />
            <button
              type="submit"
              className="icon-btn primary"
              style={{ justifyContent: 'center', padding: '10px 16px' }}
              disabled={pinInput.length !== 4}
            >
              <Lock size={14} />
              <span>Unlock My Cloud</span>
            </button>
          </form>
        </div>
      </div>
    );
  }

  return (
    <div className="search-page" style={{ maxWidth: 1200, margin: '0 auto' }}>
      <div
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 14,
          padding: 18,
          borderRadius: 14,
          background: 'rgba(255,255,255,0.04)',
          border: '1px solid rgba(255,255,255,0.08)',
          marginBottom: 20,
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
          <Cloud size={26} color="#38bdf8" />
          <div>
            <h1 style={{ fontSize: 20, fontWeight: 800, margin: 0 }}>My Cloud (TeraBox)</h1>
            <div style={{ fontSize: 13, color: '#9ca3af', marginTop: 2 }}>
              {loadingStatus
                ? 'Checking TeraBox session...'
                : status.connected
                ? `Connected (${profileName})${
                    status.quotaTotal
                      ? ` • ${formatBytes(status.quotaUsed)} / ${formatBytes(status.quotaTotal)} used`
                      : ''
                  } • Full-length playback unlocked`
                : `Connect your TeraBox account for ${profileName} to browse your cloud library and unlock full-length playback.`}
            </div>
          </div>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          {loadingStatus ? null : status.connected ? (
            <>
              <button
                type="button"
                className="icon-btn"
                onClick={() => void loadFolder(currentDir)}
                disabled={loadingDir}
              >
                <RefreshCw size={14} className={loadingDir ? 'spin' : ''} />
                <span>Refresh</span>
              </button>
              <button
                type="button"
                className="icon-btn"
                onClick={() => setShowPinConfig((v) => !v)}
              >
                <ShieldCheck size={14} color={myCloudPin ? '#46d369' : undefined} />
                <span>{myCloudPin ? 'Change PIN' : 'Set Cloud PIN'}</span>
              </button>
              {myCloudPin && (
                <button type="button" className="icon-btn" onClick={onLock}>
                  <Lock size={14} />
                  <span>Lock</span>
                </button>
              )}
              <button type="button" className="icon-btn" onClick={handleLogout}>
                <LogOut size={14} />
                <span>Disconnect</span>
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                className="icon-btn primary"
                onClick={handleLogin}
                disabled={loggingIn}
              >
                <Cloud size={15} />
                <span>{loggingIn ? 'Signing in...' : 'Connect TeraBox Account'}</span>
              </button>
              <button
                type="button"
                className="icon-btn"
                onClick={() => setShowCookieBox((v) => !v)}
              >
                <KeyRound size={14} />
                <span>Paste ndus Cookie</span>
              </button>
              <button
                type="button"
                className="icon-btn"
                onClick={() => setShowPinConfig((v) => !v)}
              >
                <ShieldCheck size={14} color={myCloudPin ? '#46d369' : undefined} />
                <span>{myCloudPin ? 'Change PIN' : 'Set Cloud PIN'}</span>
              </button>
            </>
          )}
        </div>
      </div>

      {showPinConfig && !loadingStatus && (
        <form
          onSubmit={handlePinConfigSubmit}
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            alignItems: 'center',
            gap: 10,
            marginBottom: 16,
            padding: 14,
            borderRadius: 10,
            background: 'rgba(255,255,255,0.03)',
            border: '1px solid rgba(255,255,255,0.1)',
          }}
        >
          <Lock size={16} color="#38bdf8" />
          {myCloudPin && (
            <input
              className="form-input"
              type="password"
              maxLength={4}
              style={{ width: 140, padding: '7px 10px', fontSize: 13 }}
              placeholder="Current PIN"
              value={cfgCurrentPin}
              onChange={(e) => setCfgCurrentPin(e.target.value.replace(/\D/g, ''))}
            />
          )}
          <input
            className="form-input"
            type="password"
            maxLength={4}
            style={{ width: 210, padding: '7px 10px', fontSize: 13 }}
            placeholder={myCloudPin ? 'New 4-digit PIN (blank = remove)' : 'New 4-digit PIN'}
            value={cfgNewPin}
            onChange={(e) => setCfgNewPin(e.target.value.replace(/\D/g, ''))}
          />
          <button type="submit" className="icon-btn primary">
            Save PIN
          </button>
          <button
            type="button"
            className="icon-btn"
            onClick={() => {
              setShowPinConfig(false);
              setCfgError('');
            }}
          >
            Cancel
          </button>
          {cfgError && <span style={{ color: '#f87171', fontSize: 12 }}>{cfgError}</span>}
        </form>
      )}

      {loadingStatus && (
        <div
          style={{
            padding: 48,
            borderRadius: 14,
            background: 'rgba(255,255,255,0.02)',
            border: '1px solid rgba(255,255,255,0.06)',
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            justifyContent: 'center',
            gap: 12,
            color: '#9ca3af',
          }}
        >
          <Loader2 size={32} color="#38bdf8" className="spin" />
          <div style={{ fontSize: 14, fontWeight: 600, color: '#e5e5e5' }}>
            Checking TeraBox session...
          </div>
          <div style={{ fontSize: 12 }}>
            Verifying your cloud connection and loading folders
          </div>
        </div>
      )}

      {!loadingStatus && showCookieBox && !status.connected && (
        <form
          onSubmit={handleSaveCookie}
          style={{
            display: 'flex',
            gap: 8,
            marginBottom: 16,
            padding: 12,
            borderRadius: 10,
            background: 'rgba(255,255,255,0.03)',
            border: '1px solid rgba(255,255,255,0.08)',
          }}
        >
          <input
            className="form-input"
            placeholder="Paste ndus cookie value from TeraBox web DevTools..."
            value={ndusInput}
            onChange={(e) => setNdusInput(e.target.value)}
          />
          <button type="submit" className="icon-btn primary" disabled={loggingIn} style={{ display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
            {loggingIn ? (
              <>
                <Loader2 size={14} className="spin" />
                <span>Verifying...</span>
              </>
            ) : (
              <span>Save Cookie</span>
            )}
          </button>
        </form>
      )}

      {error && (
        <div style={{ color: '#f87171', fontSize: 13, marginBottom: 14 }}>{error}</div>
      )}
      {busyMsg && (
        <div style={{ color: '#46d369', fontSize: 13, marginBottom: 14 }}>{busyMsg}</div>
      )}

      {!loadingStatus && status.connected && (
        <>
          <div
            style={{
              display: 'flex',
              flexWrap: 'wrap',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 10,
              marginBottom: 18,
              padding: '10px 14px',
              borderRadius: 12,
              background: 'rgba(255,255,255,0.03)',
              border: '1px solid rgba(255,255,255,0.07)',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap', minWidth: 0 }}>
              {currentDir !== '/' && !searchResults && (
                <button
                  type="button"
                  className="icon-btn"
                  style={{ padding: '6px 10px' }}
                  onClick={() => void loadFolder(parentDir)}
                  title="Go Up"
                >
                  <ArrowLeft size={14} />
                  <span>Up</span>
                </button>
              )}

              {searchResults ? (
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <span style={{ fontSize: 13, fontWeight: 700, color: '#e5e5e5' }}>
                    Search: &ldquo;{searchQuery}&rdquo;
                  </span>
                  <button
                    type="button"
                    className="icon-btn"
                    style={{ padding: '4px 10px', fontSize: 12 }}
                    onClick={() => {
                      setSearchQuery('');
                      setSearchResults(null);
                      setCurrentPage(1);
                    }}
                  >
                    Clear
                  </button>
                </div>
              ) : (
                <div style={{ display: 'flex', alignItems: 'center', gap: 4, flexWrap: 'wrap', fontSize: 13 }}>
                  <button
                    type="button"
                    onClick={() => void loadFolder('/')}
                    style={{
                      background: 'transparent',
                      border: 'none',
                      color: currentDir === '/' ? '#fff' : '#9ca3af',
                      fontWeight: currentDir === '/' ? 700 : 500,
                      cursor: 'pointer',
                      padding: '4px 6px',
                      borderRadius: 6,
                    }}
                  >
                    All Files
                  </button>
                  {breadcrumbs.map((crumb, idx) => {
                    const isLast = idx === breadcrumbs.length - 1;
                    return (
                      <React.Fragment key={crumb.path}>
                        <ChevronRight size={14} color="#52525b" />
                        <button
                          type="button"
                          onClick={() => void loadFolder(crumb.path)}
                          style={{
                            background: 'transparent',
                            border: 'none',
                            color: isLast ? '#fff' : '#9ca3af',
                            fontWeight: isLast ? 700 : 500,
                            cursor: 'pointer',
                            padding: '4px 6px',
                            borderRadius: 6,
                            maxWidth: 200,
                            overflow: 'hidden',
                            textOverflow: 'ellipsis',
                            whiteSpace: 'nowrap',
                          }}
                          title={crumb.name}
                        >
                          {crumb.name}
                        </button>
                      </React.Fragment>
                    );
                  })}
                </div>
              )}

              {activeTotal > 0 && (
                <span
                  style={{
                    fontSize: 11,
                    color: '#9ca3af',
                    background: 'rgba(255,255,255,0.06)',
                    padding: '2px 8px',
                    borderRadius: 999,
                    marginLeft: 4,
                  }}
                >
                  {activeTotal} {activeTotal === 1 ? 'item' : 'items'}
                </span>
              )}
            </div>

            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <form onSubmit={handleSearch} style={{ display: 'flex', gap: 6 }}>
                <input
                  className="form-input"
                  style={{ width: 200, padding: '6px 10px', fontSize: 13 }}
                  placeholder="Search my TeraBox..."
                  value={searchQuery}
                  onChange={(e) => {
                    setSearchQuery(e.target.value);
                    if (!e.target.value.trim()) {
                      setSearchResults(null);
                      setCurrentPage(1);
                    }
                  }}
                />
                <button type="submit" className="icon-btn">
                  <Search size={14} />
                  <span>Search</span>
                </button>
              </form>

              <div
                style={{
                  display: 'flex',
                  borderRadius: 8,
                  overflow: 'hidden',
                  border: '1px solid rgba(255,255,255,0.12)',
                }}
              >
                <button
                  type="button"
                  title="Grid View"
                  onClick={() => setViewMode('grid')}
                  style={{
                    padding: '6px 9px',
                    background: viewMode === 'grid' ? 'rgba(255,255,255,0.16)' : 'transparent',
                    border: 'none',
                    color: viewMode === 'grid' ? '#fff' : '#9ca3af',
                    cursor: 'pointer',
                    display: 'flex',
                    alignItems: 'center',
                  }}
                >
                  <LayoutGrid size={14} />
                </button>
                <button
                  type="button"
                  title="List View"
                  onClick={() => setViewMode('list')}
                  style={{
                    padding: '6px 9px',
                    background: viewMode === 'list' ? 'rgba(255,255,255,0.16)' : 'transparent',
                    border: 'none',
                    color: viewMode === 'list' ? '#fff' : '#9ca3af',
                    cursor: 'pointer',
                    display: 'flex',
                    alignItems: 'center',
                  }}
                >
                  <ListIcon size={14} />
                </button>
              </div>

              <select
                className="form-select"
                style={{ width: 110, padding: '6px 10px', fontSize: 13 }}
                value={importCategory}
                onChange={(e) => setImportCategory(e.target.value as FolderCategory)}
              >
                <option value="auto">Auto</option>
                <option value="movie">Movies</option>
                <option value="series">Series</option>
                <option value="anime">Anime</option>
              </select>

              {!searchResults && (
                <button
                  type="button"
                  className="icon-btn primary"
                  onClick={handleImportFolder}
                  disabled={loadingDir}
                >
                  <FolderPlus size={14} />
                  <span>Import This Folder</span>
                </button>
              )}
            </div>
          </div>

          {loadingDir ? (
            <div style={{ color: '#9ca3af', padding: 32, textAlign: 'center' }}>
              Loading TeraBox files...
            </div>
          ) : searchResults ? (
            searchResults.length === 0 ? (
              <div style={{ color: '#9ca3af', padding: 32, textAlign: 'center' }}>
                No matching videos in your TeraBox account.
              </div>
            ) : (
              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: 'repeat(auto-fill, minmax(220px, 1fr))',
                  gap: 14,
                }}
              >
                {pagedSearchResults.map((item) => (
                  <div
                    key={item.stream_url}
                    style={{
                      borderRadius: 10,
                      overflow: 'hidden',
                      background: '#161616',
                      border: '1px solid rgba(255,255,255,0.08)',
                      display: 'flex',
                      flexDirection: 'column',
                    }}
                  >
                    <div
                      style={{
                        aspectRatio: '16 / 9',
                        background: '#0d0d0d',
                        position: 'relative',
                        overflow: 'hidden',
                      }}
                    >
                      {item.poster_url ? (
                        <img
                          src={item.poster_url}
                          alt={item.title}
                          referrerPolicy="no-referrer"
                          style={{ width: '100%', height: '100%', objectFit: 'cover' }}
                        />
                      ) : (
                        <div style={{ height: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                          <Video size={28} color="#444" />
                        </div>
                      )}
                    </div>
                    <div style={{ padding: 10, display: 'flex', flexDirection: 'column', gap: 8, flex: 1 }}>
                      <div
                        style={{
                          fontSize: 13,
                          fontWeight: 700,
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                          whiteSpace: 'nowrap',
                        }}
                        title={item.title}
                      >
                        {item.title}
                      </div>
                      <button
                        type="button"
                        className="icon-btn primary"
                        style={{ justifyContent: 'center' }}
                        onClick={async () => {
                          if (!window.bingeflix) return;
                          const committed = await window.bingeflix.commitEphemeralMedia(item);
                          await onLibraryChanged();
                          onPlayMedia(committed);
                        }}
                      >
                        <Play size={13} />
                        <span>Play</span>
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )
          ) : entries.length === 0 ? (
            <div style={{ color: '#9ca3af', padding: 32, textAlign: 'center' }}>
              This folder has no subfolders or video files.
            </div>
          ) : viewMode === 'list' ? (
            <div
              style={{
                borderRadius: 12,
                overflow: 'hidden',
                border: '1px solid rgba(255,255,255,0.08)',
                background: 'rgba(255,255,255,0.02)',
              }}
            >
              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: '1fr 90px 100px 130px',
                  gap: 12,
                  padding: '10px 14px',
                  fontSize: 11,
                  fontWeight: 700,
                  textTransform: 'uppercase',
                  letterSpacing: 0.6,
                  color: '#71717a',
                  borderBottom: '1px solid rgba(255,255,255,0.07)',
                }}
              >
                <span>Name</span>
                <span>Type</span>
                <span>Size</span>
                <span style={{ textAlign: 'right' }}>Actions</span>
              </div>
              {pagedEntries.map((entry) =>
                entry.isDir ? (
                  <div
                    key={entry.path}
                    onClick={() => void loadFolder(entry.path)}
                    style={{
                      display: 'grid',
                      gridTemplateColumns: '1fr 90px 100px 130px',
                      gap: 12,
                      padding: '10px 14px',
                      alignItems: 'center',
                      borderBottom: '1px solid rgba(255,255,255,0.05)',
                      cursor: 'pointer',
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
                      <Folder size={18} color="#f59e0b" style={{ flexShrink: 0 }} />
                      <span
                        style={{
                          fontSize: 13,
                          fontWeight: 600,
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                          whiteSpace: 'nowrap',
                        }}
                        title={entry.name}
                      >
                        {entry.name}
                      </span>
                    </div>
                    <span style={{ fontSize: 12, color: '#9ca3af' }}>Folder</span>
                    <span style={{ fontSize: 12, color: '#71717a' }}>—</span>
                    <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                      <ChevronRight size={16} color="#71717a" />
                    </div>
                  </div>
                ) : (
                  <div
                    key={entry.fsId || entry.path}
                    style={{
                      display: 'grid',
                      gridTemplateColumns: '1fr 90px 100px 130px',
                      gap: 12,
                      padding: '8px 14px',
                      alignItems: 'center',
                      borderBottom: '1px solid rgba(255,255,255,0.05)',
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
                      <div
                        style={{
                          width: 48,
                          height: 28,
                          borderRadius: 5,
                          overflow: 'hidden',
                          background: '#111',
                          flexShrink: 0,
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                        }}
                      >
                        {entry.thumbnailUrl ? (
                          <img
                            src={entry.thumbnailUrl}
                            alt={entry.name}
                            referrerPolicy="no-referrer"
                            style={{ width: '100%', height: '100%', objectFit: 'cover' }}
                          />
                        ) : (
                          <Video size={14} color="#52525b" />
                        )}
                      </div>
                      <div style={{ minWidth: 0 }}>
                        <div
                          style={{
                            fontSize: 13,
                            fontWeight: 600,
                            overflow: 'hidden',
                            textOverflow: 'ellipsis',
                            whiteSpace: 'nowrap',
                          }}
                          title={entry.name}
                        >
                          {cleanVideoTitle(entry.name)}
                        </div>
                        <div
                          style={{
                            fontSize: 11,
                            color: '#71717a',
                            overflow: 'hidden',
                            textOverflow: 'ellipsis',
                            whiteSpace: 'nowrap',
                          }}
                        >
                          {entry.name}
                        </div>
                      </div>
                    </div>
                    <span style={{ fontSize: 12, color: '#9ca3af' }}>{getFileExt(entry.name)}</span>
                    <span style={{ fontSize: 12, color: '#9ca3af' }}>{formatBytes(entry.size)}</span>
                    <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 6 }}>
                      <button
                        type="button"
                        className="icon-btn primary"
                        style={{ padding: '5px 10px', fontSize: 12 }}
                        onClick={() => void handlePlayEntry(entry)}
                      >
                        <Play size={12} />
                        <span>Play</span>
                      </button>
                      <button
                        type="button"
                        className="icon-btn"
                        style={{ padding: '5px 8px' }}
                        title="Add to Library"
                        onClick={() => void handleAddEntry(entry)}
                      >
                        <Plus size={13} />
                      </button>
                    </div>
                  </div>
                )
              )}
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 22 }}>
              {pagedDirs.length > 0 && (
                <div>
                  <div
                    style={{
                      fontSize: 11,
                      fontWeight: 700,
                      textTransform: 'uppercase',
                      letterSpacing: 0.7,
                      color: '#71717a',
                      marginBottom: 10,
                    }}
                  >
                    Folders
                  </div>
                  <div
                    style={{
                      display: 'grid',
                      gridTemplateColumns: 'repeat(auto-fill, minmax(195px, 1fr))',
                      gap: 10,
                    }}
                  >
                    {pagedDirs.map((entry) => (
                      <button
                        key={entry.path}
                        type="button"
                        onClick={() => void loadFolder(entry.path)}
                        style={{
                          textAlign: 'left',
                          padding: '12px 14px',
                          borderRadius: 10,
                          background: 'rgba(255,255,255,0.04)',
                          border: '1px solid rgba(255,255,255,0.08)',
                          color: '#fff',
                          cursor: 'pointer',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          gap: 10,
                        }}
                        title={entry.name}
                      >
                        <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
                          <Folder size={20} color="#f59e0b" style={{ flexShrink: 0 }} />
                          <span
                            style={{
                              fontSize: 13,
                              fontWeight: 600,
                              overflow: 'hidden',
                              textOverflow: 'ellipsis',
                              whiteSpace: 'nowrap',
                            }}
                          >
                            {entry.name}
                          </span>
                        </div>
                        <ChevronRight size={14} color="#71717a" style={{ flexShrink: 0 }} />
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {pagedFiles.length > 0 && (
                <div>
                  <div
                    style={{
                      fontSize: 11,
                      fontWeight: 700,
                      textTransform: 'uppercase',
                      letterSpacing: 0.7,
                      color: '#71717a',
                      marginBottom: 10,
                    }}
                  >
                    Videos
                  </div>
                  <div
                    style={{
                      display: 'grid',
                      gridTemplateColumns: 'repeat(auto-fill, minmax(220px, 1fr))',
                      gap: 14,
                    }}
                  >
                    {pagedFiles.map((entry) => (
                      <div
                        key={entry.fsId || entry.path}
                        style={{
                          borderRadius: 10,
                          overflow: 'hidden',
                          background: '#161616',
                          border: '1px solid rgba(255,255,255,0.08)',
                          display: 'flex',
                          flexDirection: 'column',
                        }}
                      >
                        <div
                          style={{
                            aspectRatio: '16 / 9',
                            background: '#0d0d0d',
                            position: 'relative',
                            overflow: 'hidden',
                            cursor: 'pointer',
                          }}
                          onClick={() => void handlePlayEntry(entry)}
                        >
                          {entry.thumbnailUrl ? (
                            <img
                              src={entry.thumbnailUrl}
                              alt={entry.name}
                              referrerPolicy="no-referrer"
                              style={{ width: '100%', height: '100%', objectFit: 'cover' }}
                            />
                          ) : (
                            <div style={{ height: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                              <Video size={28} color="#444" />
                            </div>
                          )}
                          <span
                            style={{
                              position: 'absolute',
                              top: 8,
                              left: 8,
                              fontSize: 10,
                              fontWeight: 700,
                              padding: '2px 6px',
                              borderRadius: 4,
                              background: 'rgba(0,0,0,0.72)',
                              color: '#e4e4e7',
                            }}
                          >
                            {getFileExt(entry.name)}
                          </span>
                          <span
                            style={{
                              position: 'absolute',
                              bottom: 8,
                              right: 8,
                              fontSize: 10,
                              fontWeight: 600,
                              padding: '2px 6px',
                              borderRadius: 4,
                              background: 'rgba(0,0,0,0.72)',
                              color: '#d4d4d8',
                            }}
                          >
                            {formatBytes(entry.size)}
                          </span>
                        </div>
                        <div style={{ padding: 10, display: 'flex', flexDirection: 'column', gap: 8, flex: 1 }}>
                          <div
                            style={{
                              fontSize: 13,
                              fontWeight: 700,
                              overflow: 'hidden',
                              textOverflow: 'ellipsis',
                              whiteSpace: 'nowrap',
                            }}
                            title={entry.name}
                          >
                            {cleanVideoTitle(entry.name)}
                          </div>
                          <div style={{ display: 'flex', gap: 6, marginTop: 'auto' }}>
                            <button
                              type="button"
                              className="icon-btn primary"
                              style={{ flex: 1, justifyContent: 'center' }}
                              onClick={() => void handlePlayEntry(entry)}
                            >
                              <Play size={13} />
                              <span>Play</span>
                            </button>
                            <button
                              type="button"
                              className="icon-btn"
                              title="Add to Library"
                              onClick={() => void handleAddEntry(entry)}
                            >
                              <Plus size={14} />
                            </button>
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}

          {!loadingDir && activeTotal > PAGE_SIZE && (
            <div
              style={{
                display: 'flex',
                flexWrap: 'wrap',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 12,
                marginTop: 22,
                paddingTop: 16,
                borderTop: '1px solid rgba(255,255,255,0.08)',
              }}
            >
              <div style={{ fontSize: 12, color: '#9ca3af' }}>
                Showing {(safePage - 1) * PAGE_SIZE + 1}–{Math.min(safePage * PAGE_SIZE, activeTotal)} of {activeTotal} items
              </div>

              <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <button
                  type="button"
                  className="icon-btn"
                  style={{ padding: '6px 10px' }}
                  disabled={safePage <= 1}
                  onClick={() => handlePageChange(safePage - 1)}
                >
                  <ChevronLeft size={14} />
                  <span>Prev</span>
                </button>

                {buildPageNumbers(safePage, totalPages).map((p, idx) =>
                  p === 'ellipsis' ? (
                    <span key={`e-${idx}`} style={{ color: '#71717a', padding: '0 4px', fontSize: 12 }}>
                      ...
                    </span>
                  ) : (
                    <button
                      key={p}
                      type="button"
                      className={`icon-btn ${p === safePage ? 'primary' : ''}`}
                      style={{ minWidth: 32, padding: '6px 8px', justifyContent: 'center' }}
                      onClick={() => handlePageChange(p)}
                    >
                      {p}
                    </button>
                  )
                )}

                <button
                  type="button"
                  className="icon-btn"
                  style={{ padding: '6px 10px' }}
                  disabled={safePage >= totalPages}
                  onClick={() => handlePageChange(safePage + 1)}
                >
                  <span>Next</span>
                  <ChevronRight size={14} />
                </button>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
};
