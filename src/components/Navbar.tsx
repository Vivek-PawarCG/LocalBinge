import React, { useEffect, useRef, useState } from 'react';
import {
  ChevronDown,
  Cloud,
  FolderPlus,
  Heart,
  Link as LinkIcon,
  Lock,
  Menu,
  Pause,
  Play,
  RefreshCw,
  Search,
  Send,
  Settings,
  Sparkles,
  Square,
  Tv,
  Users,
  X,
} from 'lucide-react';
import { isElectron } from '../api';
import { Profile, ScanProgress } from '../types';

export type NavTab = 'home' | 'series' | 'anime' | 'movies' | 'private' | 'mylist' | 'streams' | 'cloud' | 'telegram' | 'wishlist' | 'stats' | 'settings';

interface NavbarProps {
  activeTab: NavTab;
  onSelectTab: (tab: NavTab) => void;
  searchQuery: string;
  onSearchChange: (q: string) => void;
  activeProfile: Profile;
  onSwitchProfile: () => void;
  onOpenLan: () => void;
  onOpenLibrary: () => void;
  onOpenStreamUrl: () => void;
  onOpenSettings: () => void;
  onRescan: () => void;
  isScanning: boolean;
  scanProgress: ScanProgress | null;
  onPauseScan: () => void;
  onResumeScan: () => void;
  onStopScan: () => void;
  scrolled: boolean;
}

export const Navbar: React.FC<NavbarProps> = ({
  activeTab,
  onSelectTab,
  searchQuery,
  onSearchChange,
  activeProfile,
  onSwitchProfile,
  onOpenLan,
  onOpenLibrary,
  onOpenStreamUrl,
  onOpenSettings,
  onRescan,
  isScanning,
  scanProgress,
  onPauseScan,
  onResumeScan,
  onStopScan,
  scrolled,
}) => {
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [mobileSearchOpen, setMobileSearchOpen] = useState(false);
  const [scanMenuOpen, setScanMenuOpen] = useState(false);
  const [sourcesMenuOpen, setSourcesMenuOpen] = useState(false);
  const [profileMenuOpen, setProfileMenuOpen] = useState(false);
  const profileMenuRef = useRef<HTMLDivElement | null>(null);
  const sourcesMenuRef = useRef<HTMLDivElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!profileMenuOpen && !sourcesMenuOpen) return;
    const onDocClick = (e: MouseEvent) => {
      if (profileMenuRef.current && !profileMenuRef.current.contains(e.target as Node)) {
        setProfileMenuOpen(false);
      }
      if (sourcesMenuRef.current && !sourcesMenuRef.current.contains(e.target as Node)) {
        setSourcesMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, [profileMenuOpen, sourcesMenuOpen]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const inInput = target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT');
      if (e.key === '/' && !inInput) {
        e.preventDefault();
        setMobileSearchOpen(true);
        searchInputRef.current?.focus();
      } else if (e.key === 'Escape' && document.activeElement === searchInputRef.current) {
        if (searchQuery) {
          onSearchChange('');
        } else {
          searchInputRef.current?.blur();
          setMobileSearchOpen(false);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [searchQuery, onSearchChange]);

  const primaryTabs: Array<{ id: NavTab; label: string }> = [
    { id: 'home', label: 'Home' },
    { id: 'movies', label: 'Movies' },
    { id: 'series', label: 'Series' },
    { id: 'anime', label: 'Anime' },
    { id: 'stats', label: 'My LocalBinge' },
  ];

  const sourceTabs: Array<{ id: NavTab; label: string; icon: 'telegram' | 'cloud' | 'wishlist' | 'streams' | 'private'; locked?: boolean }> = [
    ...(isElectron() ? [{ id: 'telegram' as NavTab, label: 'Telegram', icon: 'telegram' as const, locked: true }] : []),
    ...(isElectron() ? [{ id: 'wishlist' as NavTab, label: 'Wishlist', icon: 'wishlist' as const }] : []),
    ...(isElectron() ? [{ id: 'cloud' as NavTab, label: 'My Cloud', icon: 'cloud' as const, locked: true }] : []),
    { id: 'streams', label: 'Stream URLs', icon: 'streams' },
    { id: 'private', label: 'Private', icon: 'private', locked: true },
  ];

  const isSourceActive = !searchQuery && sourceTabs.some((t) => t.id === activeTab);

  const handleTabClick = (tab: NavTab) => {
    onSearchChange('');
    onSelectTab(tab);
    setDrawerOpen(false);
    setSourcesMenuOpen(false);
  };

  return (
    <>
      <header className={`navbar ${scrolled ? 'scrolled' : ''}`}>
        <div className="navbar-left">
          <button
            className="mobile-menu-btn"
            onClick={() => setDrawerOpen(true)}
            aria-label="Open menu"
          >
            <Menu size={22} />
          </button>

          <div
            className="brand-logo"
            onClick={() => {
              onSearchChange('');
              onSelectTab('home');
            }}
          >
            <span style={{ color: '#ffffff' }}>Local</span>
            <span style={{ color: '#e50914', marginLeft: -6 }}>Binge</span>
          </div>

          <nav className="nav-links">
            {primaryTabs.map((tab) => (
              <button
                key={tab.id}
                className={`nav-link ${!searchQuery && activeTab === tab.id ? 'active' : ''}`}
                onClick={() => handleTabClick(tab.id)}
              >
                {tab.label}
              </button>
            ))}

            <div ref={sourcesMenuRef} style={{ position: 'relative' }}>
              <button
                type="button"
                className={`nav-link ${isSourceActive ? 'active' : ''}`}
                style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}
                onClick={() => setSourcesMenuOpen((v) => !v)}
              >
                <span>Sources</span>
                <ChevronDown
                  size={13}
                  style={{
                    transform: sourcesMenuOpen ? 'rotate(180deg)' : 'rotate(0deg)',
                    transition: 'transform 0.15s ease',
                  }}
                />
              </button>

              {sourcesMenuOpen && (
                <div
                  style={{
                    position: 'absolute',
                    top: 'calc(100% + 10px)',
                    left: 0,
                    width: 210,
                    background: 'rgba(20, 20, 20, 0.98)',
                    backdropFilter: 'blur(16px)',
                    border: '1px solid rgba(255,255,255,0.14)',
                    borderRadius: 10,
                    padding: 6,
                    boxShadow: '0 16px 36px rgba(0,0,0,0.8)',
                    zIndex: 250,
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 2,
                  }}
                >
                  {sourceTabs.map((st) => {
                    const active = !searchQuery && activeTab === st.id;
                    return (
                      <button
                        key={st.id}
                        type="button"
                        onClick={() => handleTabClick(st.id)}
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          padding: '9px 10px',
                          borderRadius: 7,
                          border: 'none',
                          background: active ? 'rgba(229,9,20,0.16)' : 'transparent',
                          color: active ? '#fff' : '#d4d4d8',
                          fontSize: 13,
                          fontWeight: active ? 700 : 500,
                          cursor: 'pointer',
                          textAlign: 'left',
                        }}
                      >
                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                          {st.icon === 'telegram' && <Send size={14} color="#2AABEE" />}
                          {st.icon === 'wishlist' && <Sparkles size={14} color="#f5c518" />}
                          {st.icon === 'cloud' && <Cloud size={14} color="#38bdf8" />}
                          {st.icon === 'streams' && <LinkIcon size={14} color="#a78bfa" />}
                          {st.icon === 'private' && <Lock size={14} color="#e50914" />}
                          <span>{st.label}</span>
                        </span>
                        {st.locked && <Lock size={12} color="#71717a" />}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          </nav>
        </div>

        <div className="navbar-right">
          <div className={`search-box ${mobileSearchOpen ? 'mobile-open' : ''}`}>
            <Search size={15} color="#b3b3b3" />
            <input
              ref={searchInputRef}
              type="text"
              placeholder="Titles, genres... ( / )"
              value={searchQuery}
              onChange={(e) => onSearchChange(e.target.value)}
            />
            {searchQuery && (
              <button
                className="search-clear-btn"
                onClick={() => onSearchChange('')}
                aria-label="Clear search"
              >
                <X size={14} />
              </button>
            )}
          </div>

          <button
            className="mobile-search-toggle"
            onClick={() => setMobileSearchOpen((s) => !s)}
            aria-label="Search"
          >
            <Search size={19} />
          </button>

          {isScanning && (
            <div style={{ position: 'relative' }}>
              <button
                className="icon-btn"
                onClick={() => setScanMenuOpen((v) => !v)}
                title="Scan in progress — click to Pause or Stop"
              >
                <RefreshCw
                  size={15}
                  className={!scanProgress?.paused ? 'spin' : ''}
                  color="#e50914"
                />
              </button>

              {scanMenuOpen && (
                <div
                  style={{
                    position: 'absolute',
                    top: 'calc(100% + 10px)',
                    right: 0,
                    width: 280,
                    background: '#181818',
                    border: '1px solid rgba(255,255,255,0.14)',
                    borderRadius: 10,
                    padding: 14,
                    boxShadow: '0 12px 32px rgba(0,0,0,0.75)',
                    zIndex: 200,
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
                    <span style={{ fontSize: 13, fontWeight: 700, color: '#fff' }}>
                      {scanProgress?.paused
                        ? 'Scan Paused'
                        : scanProgress?.status === 'metadata'
                        ? 'Fetching Posters & Info'
                        : 'Scanning Media'}
                    </span>
                    <button
                      onClick={() => setScanMenuOpen(false)}
                      style={{ background: 'none', border: 'none', color: '#999', cursor: 'pointer', padding: 2 }}
                    >
                      <X size={14} />
                    </button>
                  </div>
                  <div
                    style={{
                      fontSize: 12,
                      color: '#b3b3b3',
                      marginBottom: 12,
                      whiteSpace: 'nowrap',
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                    }}
                  >
                    {scanProgress?.currentFile || scanProgress?.message || 'Working...'}
                    {scanProgress && scanProgress.total > 0
                      ? ` (${scanProgress.processed}/${scanProgress.total})`
                      : ''}
                  </div>
                  <div style={{ display: 'flex', gap: 8 }}>
                    {scanProgress?.paused ? (
                      <button
                        className="icon-btn"
                        style={{ flex: 1, justifyContent: 'center', padding: '7px 10px' }}
                        onClick={onResumeScan}
                      >
                        <Play size={13} />
                        <span>Resume</span>
                      </button>
                    ) : (
                      <button
                        className="icon-btn"
                        style={{ flex: 1, justifyContent: 'center', padding: '7px 10px' }}
                        onClick={onPauseScan}
                      >
                        <Pause size={13} />
                        <span>Pause</span>
                      </button>
                    )}
                    <button
                      className="icon-btn"
                      style={{
                        flex: 1,
                        justifyContent: 'center',
                        padding: '7px 10px',
                        borderColor: 'rgba(229,9,20,0.45)',
                        color: '#ff6b72',
                      }}
                      onClick={() => {
                        setScanMenuOpen(false);
                        onStopScan();
                      }}
                    >
                      <Square size={12} />
                      <span>Stop</span>
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}

          <button
            type="button"
            onClick={() => handleTabClick('mylist')}
            title="My List"
            aria-label="My List"
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              width: 40,
              height: 40,
              borderRadius: 8,
              border: activeTab === 'mylist' ? '1px solid rgba(229,9,20,0.65)' : '1px solid transparent',
              background: activeTab === 'mylist' ? 'rgba(229,9,20,0.16)' : 'transparent',
              color: activeTab === 'mylist' ? '#ff4d58' : '#d4d4d8',
              cursor: 'pointer',
              transition: 'all 0.15s ease',
            }}
          >
            <Heart size={18} fill={activeTab === 'mylist' ? '#ff4d58' : 'none'} />
          </button>

          <div ref={profileMenuRef} style={{ position: 'relative' }}>
            <button
              type="button"
              onClick={() => setProfileMenuOpen((v) => !v)}
              title={`Profile: ${activeProfile.name}`}
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 6,
                background: 'transparent',
                border: 'none',
                padding: 0,
                cursor: 'pointer',
                color: '#e5e5e5',
              }}
            >
              <span
                className="navbar-avatar"
                style={{ background: activeProfile.avatar_color }}
              >
                {activeProfile.name.slice(0, 1).toUpperCase()}
              </span>
              <ChevronDown
                size={14}
                style={{
                  transform: profileMenuOpen ? 'rotate(180deg)' : 'rotate(0deg)',
                  transition: 'transform 0.15s ease',
                }}
              />
            </button>

            {profileMenuOpen && (
              <div
                style={{
                  position: 'absolute',
                  top: 'calc(100% + 12px)',
                  right: 0,
                  width: 248,
                  background: 'rgba(20, 20, 20, 0.98)',
                  backdropFilter: 'blur(16px)',
                  border: '1px solid rgba(255,255,255,0.14)',
                  borderRadius: 12,
                  padding: 8,
                  boxShadow: '0 16px 40px rgba(0,0,0,0.8)',
                  zIndex: 250,
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 2,
                }}
              >
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 10,
                    padding: '8px 10px 10px',
                    borderBottom: '1px solid rgba(255,255,255,0.08)',
                    marginBottom: 4,
                  }}
                >
                  <span
                    className="navbar-avatar"
                    style={{ background: activeProfile.avatar_color, width: 32, height: 32, fontSize: 13 }}
                  >
                    {activeProfile.name.slice(0, 1).toUpperCase()}
                  </span>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontSize: 13.5, fontWeight: 700, color: '#fff', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {activeProfile.name}
                    </div>
                    <div style={{ fontSize: 11, color: '#9ca3af' }}>Active Profile</div>
                  </div>
                </div>

                <button
                  type="button"
                  className="profile-menu-item"
                  onClick={() => {
                    setProfileMenuOpen(false);
                    onSwitchProfile();
                  }}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 10,
                    padding: '9px 10px',
                    borderRadius: 8,
                    background: 'transparent',
                    border: 'none',
                    color: '#e5e5e5',
                    fontSize: 13,
                    fontWeight: 500,
                    cursor: 'pointer',
                    textAlign: 'left',
                  }}
                >
                  <Users size={15} color="#9ca3af" />
                  <span>Switch Profile</span>
                </button>

                <div style={{ height: 1, background: 'rgba(255,255,255,0.08)', margin: '4px 6px' }} />

                {isElectron() && (
                  <button
                    type="button"
                    className="profile-menu-item"
                    onClick={() => {
                      setProfileMenuOpen(false);
                      onOpenLibrary();
                    }}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: 10,
                      padding: '9px 10px',
                      borderRadius: 8,
                      background: 'transparent',
                      border: 'none',
                      color: '#e5e5e5',
                      fontSize: 13,
                      fontWeight: 500,
                      cursor: 'pointer',
                      textAlign: 'left',
                    }}
                  >
                    <FolderPlus size={15} color="#9ca3af" />
                    <span>Add Local Folder</span>
                  </button>
                )}

                <button
                  type="button"
                  className="profile-menu-item"
                  onClick={() => {
                    setProfileMenuOpen(false);
                    onOpenStreamUrl();
                  }}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 10,
                    padding: '9px 10px',
                    borderRadius: 8,
                    background: 'transparent',
                    border: 'none',
                    color: '#e5e5e5',
                    fontSize: 13,
                    fontWeight: 500,
                    cursor: 'pointer',
                    textAlign: 'left',
                  }}
                >
                  <LinkIcon size={15} color="#9ca3af" />
                  <span>Add Stream / Drive / TeraBox</span>
                </button>

                <button
                  type="button"
                  className="profile-menu-item"
                  onClick={() => {
                    setProfileMenuOpen(false);
                    onRescan();
                  }}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 10,
                    padding: '9px 10px',
                    borderRadius: 8,
                    background: 'transparent',
                    border: 'none',
                    color: '#e5e5e5',
                    fontSize: 13,
                    fontWeight: 500,
                    cursor: 'pointer',
                    textAlign: 'left',
                  }}
                >
                  <RefreshCw size={15} color="#9ca3af" />
                  <span>Rescan Library</span>
                </button>

                <button
                  type="button"
                  className="profile-menu-item"
                  onClick={() => {
                    setProfileMenuOpen(false);
                    onOpenLan();
                  }}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 10,
                    padding: '9px 10px',
                    borderRadius: 8,
                    background: 'transparent',
                    border: 'none',
                    color: '#e5e5e5',
                    fontSize: 13,
                    fontWeight: 500,
                    cursor: 'pointer',
                    textAlign: 'left',
                  }}
                >
                  <Tv size={15} color="#9ca3af" />
                  <span>Watch on TV / Phone (LAN)</span>
                </button>

                <div style={{ height: 1, background: 'rgba(255,255,255,0.08)', margin: '4px 6px' }} />

                <button
                  type="button"
                  className="profile-menu-item"
                  onClick={() => {
                    setProfileMenuOpen(false);
                    onOpenSettings();
                  }}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 10,
                    padding: '9px 10px',
                    borderRadius: 8,
                    background: 'transparent',
                    border: 'none',
                    color: '#e5e5e5',
                    fontSize: 13,
                    fontWeight: 600,
                    cursor: 'pointer',
                    textAlign: 'left',
                  }}
                >
                  <Settings size={15} color="#9ca3af" />
                  <span>Settings &amp; Downloads</span>
                </button>
              </div>
            )}
          </div>
        </div>
      </header>

      {drawerOpen && (
        <div className="mobile-drawer-backdrop" onClick={() => setDrawerOpen(false)}>
          <aside className="mobile-drawer" onClick={(e) => e.stopPropagation()}>
            <div className="mobile-drawer-header">
              <span className="brand-logo" style={{ fontSize: 20 }}>
                <span style={{ color: '#ffffff' }}>Local</span>
                <span style={{ color: '#e50914', marginLeft: -6 }}>Binge</span>
              </span>
              <button
                className="mobile-menu-btn"
                onClick={() => setDrawerOpen(false)}
                aria-label="Close menu"
              >
                <X size={20} />
              </button>
            </div>

            <div className="mobile-drawer-section">
              {[...primaryTabs, ...sourceTabs].map((tab) => (
                <button
                  key={tab.id}
                  className={`mobile-drawer-item ${
                    !searchQuery && activeTab === tab.id ? 'active' : ''
                  }`}
                  onClick={() => handleTabClick(tab.id)}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            <div className="mobile-drawer-divider" />

            <div className="mobile-drawer-section">
              <button
                className="mobile-drawer-item"
                onClick={() => {
                  setDrawerOpen(false);
                  onOpenStreamUrl();
                }}
              >
                <LinkIcon size={16} />
                <span>Add Stream URL</span>
              </button>
              <button
                className="mobile-drawer-item"
                onClick={() => {
                  setDrawerOpen(false);
                  onOpenLan();
                }}
              >
                <Tv size={16} />
                <span>Watch on TV / Phone</span>
              </button>
              <button
                className="mobile-drawer-item"
                onClick={() => {
                  setDrawerOpen(false);
                  onRescan();
                }}
              >
                <RefreshCw size={16} className={isScanning ? 'spin' : ''} />
                <span>Rescan Library</span>
              </button>
              <button
                className="mobile-drawer-item"
                onClick={() => {
                  setDrawerOpen(false);
                  onOpenSettings();
                }}
              >
                <Settings size={16} />
                <span>Settings</span>
              </button>
            </div>
          </aside>
        </div>
      )}
    </>
  );
};
