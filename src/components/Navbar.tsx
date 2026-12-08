import React from 'react';
import { FolderPlus, Link as LinkIcon, RefreshCw, Search, Settings, Tv, X } from 'lucide-react';
import { isElectron } from '../api';
import { Profile } from '../types';

export type NavTab = 'home' | 'series' | 'anime' | 'movies' | 'mylist' | 'streams';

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
  scrolled,
}) => {
  const tabs: Array<{ id: NavTab; label: string }> = [
    { id: 'home', label: 'Home' },
    { id: 'series', label: 'Series' },
    { id: 'anime', label: 'Anime' },
    { id: 'movies', label: 'Movies' },
    { id: 'mylist', label: 'My List' },
    { id: 'streams', label: 'Stream URLs' },
  ];

  return (
    <header className={`navbar ${scrolled ? 'scrolled' : ''}`}>
      <div className="navbar-left">
        <div className="brand-logo" onClick={() => onSelectTab('home')}>
          BINGEFLIX
        </div>
        <nav className="nav-links">
          {tabs.map((tab) => (
            <button
              key={tab.id}
              className={`nav-link ${!searchQuery && activeTab === tab.id ? 'active' : ''}`}
              onClick={() => {
                onSearchChange('');
                onSelectTab(tab.id);
              }}
            >
              {tab.label}
            </button>
          ))}
        </nav>
      </div>

      <div className="navbar-right">
        <div className="search-box">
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

        <button
          className="icon-btn"
          onClick={onRescan}
          disabled={isScanning}
          title="Rescan Library"
        >
          <RefreshCw size={15} className={isScanning ? 'spin' : ''} />
        </button>

        <button className="icon-btn" onClick={onOpenSettings} title="Settings">
          <Settings size={15} />
        </button>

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
  );
};
