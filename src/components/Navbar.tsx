import React, { useState } from 'react';
import {
  FolderPlus,
  Link as LinkIcon,
  Menu,
  Pause,
  Play,
  RefreshCw,
  Search,
  Settings,
  Square,
  Tv,
  X,
} from 'lucide-react';
import { isElectron } from '../api';
import { Profile, ScanProgress } from '../types';

export type NavTab = 'home' | 'series' | 'anime' | 'movies' | 'mylist' | 'streams' | 'stats';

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

  const tabs: Array<{ id: NavTab; label: string }> = [
    { id: 'home', label: 'Home' },
    { id: 'series', label: 'Series' },
    { id: 'anime', label: 'Anime' },
    { id: 'movies', label: 'Movies' },
    { id: 'mylist', label: 'My List' },
    { id: 'stats', label: 'My LocalBinge' },
    { id: 'streams', label: 'Stream URLs' },
  ];

  const handleTabClick = (tab: NavTab) => {
    onSearchChange('');
    onSelectTab(tab);
    setDrawerOpen(false);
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
            {tabs.map((tab) => (
              <button
                key={tab.id}
                className={`nav-link ${!searchQuery && activeTab === tab.id ? 'active' : ''}`}
                onClick={() => handleTabClick(tab.id)}
              >
                {tab.label}
              </button>
            ))}
          </nav>
        </div>

        <div className="navbar-right">
          <div className={`search-box ${mobileSearchOpen ? 'mobile-open' : ''}`}>
            <Search size={15} color="#b3b3b3" />
            <input
              type="text"
              placeholder="Titles, genres..."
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

          <div className="desktop-only-actions">
            <button className="icon-btn" onClick={onOpenLan} title="Watch on Phone / TV (Wi-Fi)">
              <Tv size={15} />
            </button>

            <button className="icon-btn" onClick={onOpenStreamUrl} title="Add Stream URL">
              <LinkIcon size={15} />
            </button>

            {isElectron() && (
              <button className="icon-btn" onClick={onOpenLibrary} title="Manage Media Folders">
                <FolderPlus size={15} />
              </button>
            )}

            <div style={{ position: 'relative' }}>
              <button
                className="icon-btn"
                onClick={() => {
                  if (isScanning) {
                    setScanMenuOpen((v) => !v);
                  } else {
                    onRescan();
                  }
                }}
                title={isScanning ? 'Scan in progress — click to Pause or Stop' : 'Rescan Library'}
              >
                <RefreshCw
                  size={15}
                  className={isScanning && !scanProgress?.paused ? 'spin' : ''}
                  color={isScanning ? '#e50914' : undefined}
                />
              </button>

              {isScanning && scanMenuOpen && (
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

            <button className="icon-btn" onClick={onOpenSettings} title="Settings">
              <Settings size={15} />
            </button>
          </div>

          <button
            className="navbar-avatar"
            style={{ background: activeProfile.avatar_color }}
            onClick={onSwitchProfile}
            title={`Profile: ${activeProfile.name} (Click to switch)`}
          >
            {activeProfile.name.slice(0, 1).toUpperCase()}
          </button>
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
              {tabs.map((tab) => (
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
