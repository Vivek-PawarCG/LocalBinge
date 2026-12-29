import React, { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, CheckSquare, FolderPlus, Link as LinkIcon, RefreshCw, Trash2, X } from 'lucide-react';
import { api, isElectron } from './api';
import { HeroBanner } from './components/HeroBanner';
import { MediaCard } from './components/MediaCard';
import { MediaRow } from './components/MediaRow';
import { Navbar, NavTab } from './components/Navbar';
import { ProfileGate } from './components/ProfileGate';
import type { MyCloudSessionCache } from './components/MyCloudView';
import { groupMoviesByTitle } from './utils/movieGrouping';
import { matchesMoodOrPlot } from './utils/moodSearch';

function isCloudMedia(item?: MediaItem | null): boolean {
  if (!item) return false;
  const u = item.stream_url || item.file_path || '';
  return u.startsWith('terabox-own://') || u.startsWith('terabox://');
}

const FixMatchModal = lazy(() => import('./components/FixMatchModal').then((m) => ({ default: m.FixMatchModal })));
const DownloadModal = lazy(() => import('./components/DownloadModal').then((m) => ({ default: m.DownloadModal })));
const LanModal = lazy(() => import('./components/LanModal').then((m) => ({ default: m.LanModal })));
const LibraryModal = lazy(() => import('./components/LibraryModal').then((m) => ({ default: m.LibraryModal })));
const MissingPostersModal = lazy(() => import('./components/MissingPostersModal').then((m) => ({ default: m.MissingPostersModal })));
const MovieModal = lazy(() => import('./components/MovieModal').then((m) => ({ default: m.MovieModal })));
const SeriesModal = lazy(() => import('./components/SeriesModal').then((m) => ({ default: m.SeriesModal })));
const SettingsModal = lazy(() => import('./components/SettingsModal').then((m) => ({ default: m.SettingsModal })));
const StatsView = lazy(() => import('./components/StatsView').then((m) => ({ default: m.StatsView })));
const MyCloudView = lazy(() => import('./components/MyCloudView').then((m) => ({ default: m.MyCloudView })));
const PrivateView = lazy(() => import('./components/PrivateView').then((m) => ({ default: m.PrivateView })));
const TelegramView = lazy(() => import('./components/TelegramView').then((m) => ({ default: m.TelegramView })));
const WishlistView = lazy(() => import('./components/WishlistView').then((m) => ({ default: m.WishlistView })));
const StreamUrlModal = lazy(() => import('./components/StreamUrlModal').then((m) => ({ default: m.StreamUrlModal })));
const TelegramModal = lazy(() => import('./components/TelegramModal').then((m) => ({ default: m.TelegramModal })));
const VideoPlayer = lazy(() => import('./components/VideoPlayer').then((m) => ({ default: m.VideoPlayer })));
import {
  AppSettings,
  FolderCategory,
  LibraryData,
  MediaCategory,
  MediaItem,
  Profile,
  ScanProgress,
  SeriesItem,
  UpdateStatus,
} from './types';

export const App: React.FC = () => {
  const [serverPort, setServerPort] = useState<number>(0);
  const [profiles, setProfiles] = useState<Profile[]>([]);
  const [activeProfile, setActiveProfile] = useState<Profile | null>(null);
  const [myCloudUnlocked, setMyCloudUnlocked] = useState<boolean>(false);
  const [privateUnlocked, setPrivateUnlocked] = useState<boolean>(false);
  const [telegramUnlocked, setTelegramUnlocked] = useState<boolean>(false);
  const [tbSessionCache, setTbSessionCache] = useState<MyCloudSessionCache | null>(null);

  const [library, setLibrary] = useState<LibraryData>({
    continueWatching: [],
    series: [],
    movies: [],
    streams: [],
    myList: [],
    profiles: [],
    folders: [],
    settings: {
      tmdbApiKey: '',
      onlineMetadata: true,
      autoPlayNext: true,
      minimizeToTray: true,
      defaultSubtitleLang: 'en',
    },
  });

  const [activeTab, setActiveTab] = useState<NavTab>('home');
  const [sortBy, setSortBy] = useState<
    'added_desc' | 'added_asc' | 'year_desc' | 'year_asc' | 'title_asc' | 'title_desc'
  >('added_desc');
  const [yearFilter, setYearFilter] = useState<string>('all');
  const [selectMode, setSelectMode] = useState<boolean>(false);
  const [selectedItems, setSelectedItems] = useState<Array<{ type: 'media' | 'series'; id: number }>>([]);
  const [bulkCategoryTarget, setBulkCategoryTarget] = useState<MediaCategory>('anime');
  const [selectedGenre, setSelectedGenre] = useState<string | null>(null);
  const [gridVisibleCount, setGridVisibleCount] = useState<number>(36);
  const loadMoreRef = useRef<HTMLDivElement>(null);
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [tgSearching, setTgSearching] = useState<boolean>(false);
  const [tgSearchNote, setTgSearchNote] = useState<string>('');
  const [ephemeralMovies, setEphemeralMovies] = useState<MediaItem[]>([]);
  const [ephemeralSeries, setEphemeralSeries] = useState<Array<{ series: SeriesItem; episodes: MediaItem[] }>>([]);
  const [scrolled, setScrolled] = useState<boolean>(false);

  const [showLibraryModal, setShowLibraryModal] = useState<boolean>(false);
  const [showStreamModal, setShowStreamModal] = useState<boolean>(false);
  const [showSettingsModal, setShowSettingsModal] = useState<boolean>(false);
  const [showLanModal, setShowLanModal] = useState<boolean>(false);
  const [showTelegramModal, setShowTelegramModal] = useState<boolean>(false);

  const [selectedSeries, setSelectedSeries] = useState<{
    series: SeriesItem;
    episodes: MediaItem[];
  } | null>(null);
  const [selectedMovie, setSelectedMovie] = useState<MediaItem | null>(null);
  const [downloadTarget, setDownloadTarget] = useState<MediaItem | null>(null);
  const [showMissingPosters, setShowMissingPosters] = useState<boolean>(false);

  const [playerState, setPlayerState] = useState<{
    media: MediaItem;
    queue: MediaItem[];
  } | null>(null);

  const [scanProgress, setScanProgress] = useState<ScanProgress | null>(null);
  const [updateStatus, setUpdateStatus] = useState<UpdateStatus | null>(null);
  const [fixMatchTarget, setFixMatchTarget] = useState<{
    targetType: 'media' | 'series';
    targetId: number;
    initialTitle: string;
    kind: 'movie' | 'series' | 'anime';
    initialBackdrop?: string | null;
    initialPoster?: string | null;
    initialLogo?: string | null;
  } | null>(null);
  const [confirmModal, setConfirmModal] = useState<{
    title: string;
    message: string;
    confirmLabel?: string;
    onConfirm: () => Promise<void>;
  } | null>(null);

  const loadLibrary = useCallback(async (profileId: number) => {
    const data = await api.getLibrary(profileId);
    setLibrary(data);
    setProfiles(data.profiles);
  }, []);

  useEffect(() => {
    api.getServerPort().then(setServerPort);
    api.getProfiles().then(setProfiles);

    const unsub = api.onScanProgress((progress) => {
      setScanProgress(progress);
      if (progress.status === 'metadata' && activeProfile) {
        // Show all scanned media immediately on start (processed === 0), then stream poster updates in batches
        if (progress.processed === 0 || progress.processed % 25 === 0) {
          loadLibrary(activeProfile.id);
        }
      } else if (progress.status === 'done') {
        if (activeProfile) loadLibrary(activeProfile.id);
        window.setTimeout(() => setScanProgress(null), 2500);
      }
    });

    const unsubUpdate = api.onUpdateStatus(setUpdateStatus);

    const onScroll = () => setScrolled(window.scrollY > 20);
    window.addEventListener('scroll', onScroll);

    return () => {
      unsub();
      unsubUpdate();
      window.removeEventListener('scroll', onScroll);
    };
  }, [activeProfile, loadLibrary]);

  useEffect(() => {
    if (activeTab !== 'private') {
      setPrivateUnlocked(false);
    }
    if (activeTab !== 'telegram') {
      setTelegramUnlocked(false);
    }
  }, [activeTab]);

  useEffect(() => {
    if (activeProfile) {
      loadLibrary(activeProfile.id);
    }
  }, [activeProfile, loadLibrary]);

  const handleOpenMovie = async (movie: MediaItem) => {
    if (!activeProfile) return;
    if (movie.id < 0) {
      setSelectedMovie(movie);
      return;
    }
    const fresh = await api.getMediaById(movie.id, activeProfile.id);
    setSelectedMovie(fresh ? { ...fresh, versions: movie.versions } : movie);
  };

  const handleOpenSeries = async (seriesId: number) => {
    if (!activeProfile) return;
    if (seriesId < 0) {
      const eph = ephemeralSeries.find((e) => e.series.id === seriesId);
      if (eph) {
        setSelectedSeries(eph);
      }
      return;
    }
    const details = await api.getSeriesDetails(seriesId, activeProfile.id);
    if (details.series) {
      setSelectedSeries({ series: details.series, episodes: details.episodes });
    }
  };

  const commitIfEphemeral = async (item: MediaItem): Promise<MediaItem> => {
    if (item.id > 0 || !activeProfile) return item;
    const saved = await api.commitEphemeralMedia(item);
    await loadLibrary(activeProfile.id);
    return saved;
  };

  const handlePlayMedia = async (item: MediaItem, queue: MediaItem[] = []) => {
    if (!activeProfile) return;
    let target = item;
    if (item.id < 0) {
      target = await commitIfEphemeral(item);
    } else {
      const fresh = await api.getMediaById(item.id, activeProfile.id);
      if (fresh) target = { ...fresh, versions: item.versions };
    }
    if (target.media_type === 'episode' && target.series_id && queue.length === 0) {
      const details = await api.getSeriesDetails(target.series_id, activeProfile.id);
      setPlayerState({ media: target, queue: details.episodes });
    } else if (queue.some((qItem) => qItem.id < 0)) {
      const committedQueue = await Promise.all(queue.map((qItem) => commitIfEphemeral(qItem)));
      setPlayerState({ media: target, queue: committedQueue });
    } else {
      setPlayerState({ media: target, queue });
    }
  };

  const handlePlaySeries = async (seriesId: number) => {
    if (!activeProfile) return;
    if (seriesId < 0) {
      const eph = ephemeralSeries.find((e) => e.series.id === seriesId);
      if (eph && eph.episodes.length > 0) {
        await handlePlayMedia(eph.episodes[0], eph.episodes);
      }
      return;
    }
    const details = await api.getSeriesDetails(seriesId, activeProfile.id);
    const episodes = details.episodes;
    if (episodes.length === 0) return;
    const inProgress = [...episodes]
      .filter((e) => (e.position ?? 0) > 5 && !e.completed)
      .sort((a, b) => (b.last_watched_at || '').localeCompare(a.last_watched_at || ''));
    const target = inProgress[0] || episodes.find((e) => !e.completed) || episodes[0];
    setPlayerState({ media: target, queue: episodes });
  };

  const handleRemoveContinue = async (mediaId: number) => {
    if (!activeProfile) return;
    await api.removeFromContinueWatching(mediaId, activeProfile.id);
    await loadLibrary(activeProfile.id);
  };

  const handleToggleMyList = async (itemType: 'media' | 'series', itemId: number, ephMedia?: MediaItem) => {
    if (!activeProfile) return;
    let targetId = itemId;
    if (itemId < 0) {
      if (itemType === 'media' && ephMedia) {
        const saved = await commitIfEphemeral(ephMedia);
        targetId = saved.id;
      } else if (itemType === 'series') {
        const eph = ephemeralSeries.find((e) => e.series.id === itemId);
        if (eph && eph.episodes[0]) {
          const savedEp = await commitIfEphemeral(eph.episodes[0]);
          if (savedEp.series_id) targetId = savedEp.series_id;
        }
      }
    }
    if (targetId <= 0) return;
    await api.toggleMyList(activeProfile.id, itemType, targetId);
    await loadLibrary(activeProfile.id);
  };

  const handleDeleteMedia = (mediaId: number, title: string) => {
    if (!activeProfile) return;
    setConfirmModal({
      title: `Remove "${title}"?`,
      message: 'This removes the item from BingeFlix. Your local files on disk will not be deleted.',
      onConfirm: async () => {
        await api.deleteMedia(mediaId);
        await loadLibrary(activeProfile.id);
      },
    });
  };

  const handleDeleteSeries = (seriesId: number, title: string) => {
    if (!activeProfile) return;
    setConfirmModal({
      title: `Remove "${title}"?`,
      message: 'This removes the series from BingeFlix. Your local files on disk will not be deleted.',
      onConfirm: async () => {
        await api.deleteSeries(seriesId);
        await loadLibrary(activeProfile.id);
      },
    });
  };

  const handleAddFolder = async (folderPath: string, category: FolderCategory) => {
    if (!activeProfile) return;
    setScanProgress({ status: 'scanning', total: 0, processed: 0, message: 'Starting scan...' });
    await api.addFolderAndScan(folderPath, category);
    await loadLibrary(activeProfile.id);
  };

  const handleRemoveFolder = async (folderId: number) => {
    if (!activeProfile) return;
    await api.removeFolder(folderId);
    await loadLibrary(activeProfile.id);
  };

  const handleRescan = async () => {
    if (!activeProfile) return;
    setScanProgress({ status: 'scanning', total: 0, processed: 0, message: 'Rescanning...', paused: false });
    await api.rescanLibrary();
    await loadLibrary(activeProfile.id);
  };

  const handlePauseScan = async () => {
    await api.pauseScan();
  };

  const handleResumeScan = async () => {
    await api.resumeScan();
  };

  const handleStopScan = async () => {
    await api.stopScan();
    if (activeProfile) await loadLibrary(activeProfile.id);
  };

  const handleFetchAllPosters = async () => {
    if (!activeProfile) return;
    setScanProgress({
      status: 'metadata',
      total: 0,
      processed: 0,
      message: 'Updating posters & info for all media...',
      paused: false,
    });
    await api.fetchAllPosters();
  };

  const handleClearAndRescan = () => {
    if (!activeProfile) return;
    setConfirmModal({
      title: 'Clear & Re-Fetch Library?',
      message:
        'This clears cached media entries and re-scans all your folders and Telegram channels from scratch. Your profiles, folders, and Telegram login stay intact.',
      onConfirm: async () => {
        setScanProgress({
          status: 'scanning',
          total: 0,
          processed: 0,
          message: 'Clearing and re-scanning...',
        });
        await api.clearAndRescan();
        await loadLibrary(activeProfile.id);
      },
    });
  };

  const handleAddStream = async (title: string, url: string, category: MediaCategory) => {
    if (!activeProfile) return;
    await api.addStreamUrl(title, url, category);
    await loadLibrary(activeProfile.id);
  };

  const handleSaveSettings = async (partial: Partial<AppSettings>) => {
    if (!activeProfile) return;
    await api.saveSettings(partial);
    await loadLibrary(activeProfile.id);
  };

  const q = searchQuery.trim().toLowerCase();
  const isKids = activeProfile?.is_kids === 1;

  const isInMyList = useCallback(
    (type: 'media' | 'series', id: number) =>
      library.myList.some((e) => e.item_type === type && e.item_id === id),
    [library.myList]
  );

  const visibleSeries = useMemo(() => {
    return library.series.filter((s) => {
      if (s.category === 'private') return false;
      if (isKids && s.category !== 'anime' && !/animation|family|comedy/i.test(s.genres || '')) {
        return false;
      }
      return !q || matchesMoodOrPlot(q, s);
    });
  }, [library.series, isKids, q]);

  const tvSeries = useMemo(() => visibleSeries.filter((s) => s.category === 'series'), [visibleSeries]);
  const animeSeries = useMemo(
    () =>
      visibleSeries.filter(
        (s) => s.category === 'anime' || (s.category !== 'series' && /\banime\b/i.test(s.genres || ''))
      ),
    [visibleSeries]
  );

  const filteredMovies = useMemo(() => {
    const raw = library.movies.filter((m) => {
      if (m.category === 'anime' || m.category === 'private') return false;
      if (isKids && !/animation|family|comedy|adventure/i.test(m.genres || '')) return false;
      return !q || matchesMoodOrPlot(q, m);
    });
    return groupMoviesByTitle(raw);
  }, [library.movies, isKids, q]);

  const animeMovies = useMemo(() => {
    const raw = library.movies.filter((m) => {
      if (m.category === 'private') return false;
      if (m.category !== 'anime' && !/\banime\b|\banimation\b/i.test(m.genres || '')) return false;
      if (isKids && !/animation|family|comedy|adventure/i.test(m.genres || '')) return false;
      return !q || matchesMoodOrPlot(q, m);
    });
    return groupMoviesByTitle(raw);
  }, [library.movies, isKids, q]);

  const privateSeries = useMemo(
    () => library.series.filter((s) => s.category === 'private'),
    [library.series]
  );

  const privateMovies = useMemo(
    () => groupMoviesByTitle(library.movies.filter((m) => m.category === 'private')),
    [library.movies]
  );

  const privateStreams = useMemo(
    () => library.streams.filter((st) => st.category === 'private'),
    [library.streams]
  );

  const missingMovies = useMemo(
    () => groupMoviesByTitle(library.movies.filter((m) => m.category !== 'private')).filter((m) => !m.poster_url && !m.backdrop_url),
    [library.movies]
  );

  const missingSeries = useMemo(
    () => library.series.filter((s) => s.category !== 'private' && !s.poster_url && !s.backdrop_url),
    [library.series]
  );

  const availableYears = useMemo(() => {
    const years = new Set<number>();
    let hasUnknown = false;
    const collect = (arr: Array<{ year: number | null }>) => {
      for (const item of arr) {
        if (item.year && item.year > 1900) years.add(item.year);
        else hasUnknown = true;
      }
    };
    if (activeTab === 'series') collect(tvSeries);
    else if (activeTab === 'anime') {
      collect(animeSeries);
      collect(animeMovies);
    } else if (activeTab === 'movies') {
      collect(filteredMovies);
    }
    return {
      list: Array.from(years).sort((a, b) => b - a),
      hasUnknown,
    };
  }, [activeTab, tvSeries, animeSeries, animeMovies, filteredMovies]);

  const filterAndSort = useCallback(
    <T extends { title: string; year: number | null; added_at?: string; updated_at?: string }>(
      items: T[]
    ): T[] => {
      const filtered =
        yearFilter === 'all'
          ? items
          : yearFilter === 'unknown'
          ? items.filter((i) => !i.year)
          : items.filter((i) => String(i.year) === yearFilter);

      const getDateMs = (i: T) => {
        const raw = i.added_at || i.updated_at || '';
        const ms = raw ? Date.parse(raw) : 0;
        return Number.isFinite(ms) ? ms : 0;
      };

      return [...filtered].sort((a, b) => {
        if (sortBy === 'added_desc') return getDateMs(b) - getDateMs(a);
        if (sortBy === 'added_asc') return getDateMs(a) - getDateMs(b);
        if (sortBy === 'year_desc') return (b.year ?? -1) - (a.year ?? -1) || a.title.localeCompare(b.title);
        if (sortBy === 'year_asc') {
          const ya = a.year ?? 99999;
          const yb = b.year ?? 99999;
          return ya - yb || a.title.localeCompare(b.title);
        }
        if (sortBy === 'title_desc') return b.title.localeCompare(a.title);
        return a.title.localeCompare(b.title);
      });
    },
    [sortBy, yearFilter]
  );

  const sortedTvSeries = useMemo(() => filterAndSort(tvSeries), [filterAndSort, tvSeries]);
  const sortedAnimeSeries = useMemo(() => filterAndSort(animeSeries), [filterAndSort, animeSeries]);
  const sortedAnimeMovies = useMemo(() => filterAndSort(animeMovies), [filterAndSort, animeMovies]);
  const sortedMovies = useMemo(() => filterAndSort(filteredMovies), [filterAndSort, filteredMovies]);

  const filteredStreams = useMemo(
    () =>
      library.streams.filter(
        (s) =>
          s.category !== 'private' &&
          (!q ||
            s.title.toLowerCase().includes(q) ||
            (s.genres || '').toLowerCase().includes(q))
      ),
    [library.streams, q]
  );

  const searchExploreTags = useMemo(() => {
    const tags = new Set<string>();
    library.series
      .filter((s) => s.category !== 'private')
      .forEach((s) => {
        tags.add(s.title);
        (s.genres || '')
          .split(',')
          .map((g) => g.trim())
          .filter(Boolean)
          .forEach((g) => tags.add(g));
      });
    library.movies.filter((m) => m.category !== 'private').forEach((m) => tags.add(m.title));
    library.streams.filter((st) => st.category !== 'private').forEach((st) => tags.add(st.title));
    return Array.from(tags).slice(0, 10);
  }, [library.series, library.movies, library.streams]);

  const filteredContinue = useMemo(
    () =>
      library.continueWatching.filter(
        (c) =>
          c.category !== 'private' &&
          (!q ||
            c.title.toLowerCase().includes(q) ||
            (c.series_title || '').toLowerCase().includes(q))
      ),
    [library.continueWatching, q]
  );

  const recentlyAddedItems = useMemo(() => {
    const combined = [...filteredMovies, ...animeMovies, ...filteredStreams];
    const seen = new Set<number>();
    return combined
      .filter((item) => {
        if (seen.has(item.id)) return false;
        seen.add(item.id);
        return true;
      })
      .sort((a, b) => (Date.parse(b.added_at || '') || 0) - (Date.parse(a.added_at || '') || 0));
  }, [filteredMovies, animeMovies, filteredStreams]);

  const myListItems = useMemo(() => {
    const items: Array<{ kind: 'series'; item: SeriesItem } | { kind: 'media'; item: MediaItem }> = [];
    for (const entry of library.myList) {
      if (entry.item_type === 'series') {
        const s = visibleSeries.find((x) => x.id === entry.item_id);
        if (s) items.push({ kind: 'series', item: s });
      } else {
        const m = [...filteredMovies, ...filteredStreams].find((x) => x.id === entry.item_id);
        if (m) items.push({ kind: 'media', item: m });
      }
    }
    return items;
  }, [library.myList, visibleSeries, filteredMovies, filteredStreams]);

  // Dynamic genre rows built from fetched Cinemeta / AniList genres
  const genreRows = useMemo(() => {
    const map = new Map<
      string,
      Array<{ kind: 'series'; item: SeriesItem } | { kind: 'media'; item: MediaItem }>
    >();

    const addGenre = (
      genresStr: string | null | undefined,
      entry: { kind: 'series'; item: SeriesItem } | { kind: 'media'; item: MediaItem }
    ) => {
      if (!genresStr) return;
      for (const raw of genresStr.split(',')) {
        const g = raw.trim();
        if (!g) continue;
        if (!map.has(g)) map.set(g, []);
        map.get(g)!.push(entry);
      }
    };

    visibleSeries.forEach((s) => addGenre(s.genres, { kind: 'series', item: s }));
    filteredMovies.forEach((m) => addGenre(m.genres, { kind: 'media', item: m }));
    filteredStreams.forEach((st) => addGenre(st.genres, { kind: 'media', item: st }));

    return Array.from(map.entries())
      .filter(([, list]) => list.length >= 3)
      .sort((a, b) => b[1].length - a[1].length)
      .slice(0, 6);
  }, [visibleSeries, filteredMovies, filteredStreams]);

  const HOME_ROW_LIMIT = 18;
  const GRID_PAGE_SIZE = 36;

  useEffect(() => {
    setGridVisibleCount(GRID_PAGE_SIZE);
    window.scrollTo({ top: 0, behavior: 'auto' });
  }, [activeTab, selectedGenre, searchQuery]);

  useEffect(() => {
    const el = loadMoreRef.current;
    if (!el) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting) {
          setGridVisibleCount((prev) => prev + GRID_PAGE_SIZE);
        }
      },
      { rootMargin: '320px' }
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [activeTab, selectedGenre, searchQuery, gridVisibleCount, activeProfile]);

  useEffect(() => {
    const qTrim = searchQuery.trim();
    setTgSearchNote('');
    setEphemeralMovies([]);
    setEphemeralSeries([]);
    if (!activeProfile || !isElectron() || qTrim.length < 3) {
      setTgSearching(false);
      return;
    }

    let cancelled = false;
    const timer = window.setTimeout(async () => {
      setTgSearching(true);
      try {
        const myCloudPin = library.settings.myCloudPins?.[String(activeProfile.id)] || '';
        const canSearchCloud = !myCloudPin || myCloudUnlocked;
        const [tgSettled, tbSettled] = await Promise.allSettled([
          api.tgSearchChannels(qTrim),
          canSearchCloud && window.bingeflix?.tbSearchFiles
            ? window.bingeflix.tbSearchFiles(qTrim)
            : Promise.resolve([]),
        ]);
        if (cancelled) return;
        const res = tgSettled.status === 'fulfilled' ? tgSettled.value : null;
        const tbItems = tbSettled.status === 'fulfilled' ? tbSettled.value : [];
        const tgMovies = res?.ephemeralMovies || [];
        const tgSeries = res?.ephemeralSeries || [];
        const mergedMovies = [...tgMovies, ...tbItems];
        if (mergedMovies.length || tgSeries.length) {
          setEphemeralMovies(groupMoviesByTitle(mergedMovies));
          setEphemeralSeries(tgSeries);
          const totalEph = mergedMovies.length + tgSeries.length;
          const sources = [
            tgMovies.length || tgSeries.length ? 'Telegram' : '',
            tbItems.length ? 'TeraBox' : '',
          ]
            .filter(Boolean)
            .join(' & ');
          setTgSearchNote(`Found ${totalEph} result${totalEph === 1 ? '' : 's'} on ${sources} (click Play or + to save)`);
        } else if (res && res.added > 0) {
          await loadLibrary(activeProfile.id);
          if (!cancelled) {
            setTgSearchNote(`Fetched ${res.added} new item${res.added === 1 ? '' : 's'} from Telegram`);
          }
        }
      } catch {
        // Ignore offline/search errors
      } finally {
        if (!cancelled) setTgSearching(false);
      }
    }, 600);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [searchQuery, activeProfile, loadLibrary]);

  // Keyboard & TV remote spatial navigation across media cards
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (
        playerState ||
        selectedSeries ||
        showSettingsModal ||
        showLibraryModal ||
        showStreamModal ||
        showLanModal ||
        showTelegramModal ||
        fixMatchTarget ||
        confirmModal
      ) {
        return;
      }
      const activeEl = document.activeElement as HTMLElement | null;
      const tag = activeEl?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') {
        if (e.key === 'Escape') activeEl?.blur();
        return;
      }
      if (e.key === 'Escape') {
        if (searchQuery) setSearchQuery('');
        else if (selectedGenre) setSelectedGenre(null);
        return;
      }
      if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key)) return;
      const cards = Array.from(document.querySelectorAll<HTMLElement>('.media-card'));
      if (cards.length === 0) return;

      const curIdx = activeEl ? cards.indexOf(activeEl) : -1;
      if (curIdx === -1) {
        e.preventDefault();
        cards[0].focus();
        cards[0].scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'smooth' });
        return;
      }

      e.preventDefault();
      if (e.key === 'ArrowRight') {
        const next = cards[Math.min(cards.length - 1, curIdx + 1)];
        next.focus();
        next.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'smooth' });
      } else if (e.key === 'ArrowLeft') {
        const prev = cards[Math.max(0, curIdx - 1)];
        prev.focus();
        prev.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'smooth' });
      } else {
        const curRect = cards[curIdx].getBoundingClientRect();
        const curCx = curRect.left + curRect.width / 2;
        const curCy = curRect.top + curRect.height / 2;
        const goingDown = e.key === 'ArrowDown';
        let best: HTMLElement | null = null;
        let bestScore = Infinity;
        for (const c of cards) {
          if (c === cards[curIdx]) continue;
          const r = c.getBoundingClientRect();
          const cy = r.top + r.height / 2;
          const dy = cy - curCy;
          if (goingDown ? dy <= 20 : dy >= -20) continue;
          const cx = r.left + r.width / 2;
          const score = Math.abs(dy) * 2 + Math.abs(cx - curCx);
          if (score < bestScore) {
            bestScore = score;
            best = c;
          }
        }
        if (best) {
          best.focus();
          best.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'smooth' });
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    playerState,
    selectedSeries,
    showSettingsModal,
    showLibraryModal,
    showStreamModal,
    showLanModal,
    showTelegramModal,
    fixMatchTarget,
    confirmModal,
    searchQuery,
    selectedGenre,
  ]);

  if (!activeProfile) {
    return (
      <ProfileGate
        profiles={profiles}
        onSelectProfile={(p) => {
          setMyCloudUnlocked(false);
          setTbSessionCache(null);
          setActiveProfile(p);
        }}
        onCreateProfile={async (name, color, kids, pin) => {
          await api.createProfile(name, color, kids, pin);
          const updated = await api.getProfiles();
          setProfiles(updated);
        }}
        onUpdateProfile={async (id, updates) => {
          await api.updateProfile(id, updates);
          const updated = await api.getProfiles();
          setProfiles(updated);
        }}
        onDeleteProfile={async (id) => {
          await api.deleteProfile(id);
          const updated = await api.getProfiles();
          setProfiles(updated);
        }}
      />
    );
  }

  const hasAnyContent =
    library.series.length > 0 || library.movies.length > 0 || library.streams.length > 0;

  const isScanning = Boolean(scanProgress && scanProgress.status !== 'done');
  const myCloudPin = library.settings.myCloudPins?.[String(activeProfile.id)] || '';
  const cloudLocked = Boolean(myCloudPin) && !myCloudUnlocked;

  const handleOpenCategoryTab = (tab: NavTab) => {
    setSelectedGenre(null);
    setSelectMode(false);
    setSelectedItems([]);
    setYearFilter('all');
    setActiveTab(tab);
  };

  const isItemSelected = (type: 'media' | 'series', id: number) =>
    selectedItems.some((x) => x.type === type && x.id === id);

  const toggleItemSelection = (type: 'media' | 'series', id: number, extraIds?: number[]) => {
    const ids = extraIds && extraIds.length > 0 ? extraIds : [id];
    setSelectedItems((prev) => {
      const anySelected = ids.some((x) => prev.some((p) => p.type === type && p.id === x));
      if (anySelected) {
        return prev.filter((p) => !(p.type === type && ids.includes(p.id)));
      }
      const next = [...prev];
      for (const x of ids) {
        if (!next.some((p) => p.type === type && p.id === x)) {
          next.push({ type, id: x });
        }
      }
      return next;
    });
  };

  const handleBulkMove = async (targetCategory: MediaCategory) => {
    if (selectedItems.length === 0 || !activeProfile) return;
    try {
      await api.bulkUpdateCategory(selectedItems, targetCategory);
      setSelectedItems([]);
      setSelectMode(false);
      await loadLibrary(activeProfile.id);
    } catch (err) {
      console.error('Bulk move failed:', err);
    }
  };

  const handleBulkDelete = () => {
    if (selectedItems.length === 0 || !activeProfile) return;
    const count = selectedItems.length;
    setConfirmModal({
      title: `Delete ${count} Selected Item${count === 1 ? '' : 's'}`,
      message: `Remove ${count} selected item${count === 1 ? '' : 's'} from LocalBinge? (Your original files on disk will not be deleted.)`,
      confirmLabel: `Delete ${count}`,
      onConfirm: async () => {
        setConfirmModal(null);
        await api.bulkDeleteItems(selectedItems);
        setSelectedItems([]);
        setSelectMode(false);
        await loadLibrary(activeProfile.id);
      },
    });
  };

  return (
    <div>
      <Navbar
        activeTab={activeTab}
        onSelectTab={handleOpenCategoryTab}
        searchQuery={searchQuery}
        onSearchChange={setSearchQuery}
        activeProfile={activeProfile}
        onSwitchProfile={() => {
          setMyCloudUnlocked(false);
          setPrivateUnlocked(false);
          setTelegramUnlocked(false);
          setTbSessionCache(null);
          setActiveProfile(null);
        }}
        onOpenLan={() => setShowLanModal(true)}
        onOpenLibrary={() => setShowLibraryModal(true)}
        onOpenStreamUrl={() => setShowStreamModal(true)}
        onOpenSettings={() => setActiveTab('settings')}
        onRescan={handleRescan}
        isScanning={isScanning}
        scanProgress={scanProgress}
        onPauseScan={handlePauseScan}
        onResumeScan={handleResumeScan}
        onStopScan={handleStopScan}
        scrolled={scrolled}
      />

      {q ? (
        <div className="search-page">
          {(tgSearching || tgSearchNote) && (
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 12, fontSize: 12, color: '#b3b3b3' }}>
              {tgSearching && <RefreshCw size={13} className="spin" color="#e50914" />}
              <span>{tgSearching ? `Searching Telegram channels for "${searchQuery.trim()}"...` : tgSearchNote}</span>
            </div>
          )}
          {searchExploreTags.length > 0 && (
            <div className="search-explore-bar">
              <span className="search-explore-label">More to explore:</span>
              {searchExploreTags.map((tag) => (
                <button
                  key={tag}
                  className="search-pill"
                  onClick={() => setSearchQuery(tag)}
                >
                  {tag}
                </button>
              ))}
            </div>
          )}

          {visibleSeries.length === 0 &&
            filteredMovies.length === 0 &&
            filteredStreams.length === 0 &&
            ephemeralSeries.length === 0 &&
            ephemeralMovies.length === 0 ? (
            <div style={{ textAlign: 'center', padding: '72px 24px', color: '#9e9e9e' }}>
              <p style={{ fontSize: 16, marginBottom: 8 }}>
                Your search for &quot;{searchQuery}&quot; did not have any matches.
              </p>
              <p style={{ fontSize: 13, marginBottom: 18 }}>Try searching for a title, genre, or clear your search.</p>
              <button
                type="button"
                className="btn-secondary"
                onClick={() => setSearchQuery('')}
              >
                <X size={15} />
                <span>Clear Search</span>
              </button>
            </div>
          ) : (
            <div className="media-grid" style={{ padding: 0 }}>
              {ephemeralSeries.map((entry) => (
                <MediaCard
                  key={`eph-s-${entry.series.id}`}
                  series={entry.series}
                  serverPort={serverPort}
                  inMyList={false}
                  onClick={() => handleOpenSeries(entry.series.id)}
                  onPlayDirect={() => handlePlaySeries(entry.series.id)}
                  onOpenEpisodes={() => handleOpenSeries(entry.series.id)}
                  onToggleMyList={() => handleToggleMyList('series', entry.series.id)}
                />
              ))}
              {ephemeralMovies.map((m) => (
                <MediaCard
                  key={`eph-m-${m.id}`}
                  media={m}
                  serverPort={serverPort}
                  inMyList={false}
                  onClick={() => handleOpenMovie(m)}
                  onPlayDirect={() => handlePlayMedia(m)}
                  onToggleMyList={() => handleToggleMyList('media', m.id, m)}
                />
              ))}
              {visibleSeries.map((s) => (
                <MediaCard
                  key={`sr-s-${s.id}`}
                  series={s}
                  serverPort={serverPort}
                  inMyList={isInMyList('series', s.id)}
                  onClick={() => handleOpenSeries(s.id)}
                  onPlayDirect={() => handlePlaySeries(s.id)}
                  onOpenEpisodes={() => handleOpenSeries(s.id)}
                  onToggleMyList={() => handleToggleMyList('series', s.id)}
                  onFixMatch={() =>
                    setFixMatchTarget({
                      targetType: 'series',
                      targetId: s.id,
                      initialTitle: s.title,
                      kind: s.category === 'anime' ? 'anime' : 'series',
                      initialBackdrop: s.backdrop_url,
                      initialPoster: s.poster_url,
                      initialLogo: s.logo_url,
                    })
                  }
                  onDelete={() => handleDeleteSeries(s.id, s.title)}
                />
              ))}
              {filteredMovies.map((m) => {
                const locked = cloudLocked && isCloudMedia(m);
                return (
                  <MediaCard
                    key={`sr-m-${m.id}`}
                    media={m}
                    locked={locked}
                    serverPort={serverPort}
                    inMyList={isInMyList('media', m.id)}
                    onClick={() => (locked ? setActiveTab('cloud') : handleOpenMovie(m))}
                    onPlayDirect={() => (locked ? setActiveTab('cloud') : handlePlayMedia(m))}
                    onToggleMyList={() => handleToggleMyList('media', m.id)}
                    onFixMatch={() =>
                      setFixMatchTarget({
                        targetType: 'media',
                        targetId: m.id,
                        initialTitle: m.title,
                        kind: 'movie',
                        initialBackdrop: m.backdrop_url,
                        initialPoster: m.poster_url,
                        initialLogo: m.logo_url,
                      })
                    }
                    onDelete={() => handleDeleteMedia(m.id, m.title)}
                  />
                );
              })}
              {filteredStreams.map((st) => {
                const locked = cloudLocked && isCloudMedia(st);
                return (
                  <MediaCard
                    key={`sr-st-${st.id}`}
                    media={st}
                    locked={locked}
                    serverPort={serverPort}
                    inMyList={isInMyList('media', st.id)}
                    onClick={() => (locked ? setActiveTab('cloud') : handlePlayMedia(st))}
                    onToggleMyList={() => handleToggleMyList('media', st.id)}
                    onDelete={() => handleDeleteMedia(st.id, st.title)}
                  />
                );
              })}
            </div>
          )}
        </div>
      ) : !hasAnyContent ? (
        <div className="empty-state">
          <h1 style={{ fontSize: 34, fontWeight: 800 }}>Welcome to LocalBinge</h1>
          <p style={{ color: '#b3b3b3', maxWidth: 520, lineHeight: 1.6 }}>
            Search any movie or series above to fetch it on-demand from your connected Telegram
            channels, or add local media folders.
          </p>
          <div style={{ display: 'flex', gap: 12, marginTop: 8 }}>
            {isElectron() && (
              <button
                className="btn-play"
                style={{ background: '#e50914', color: 'white' }}
                onClick={() => setShowLibraryModal(true)}
              >
                <FolderPlus size={18} />
                <span>Add Media Folder</span>
              </button>
            )}
            <button className="btn-secondary" onClick={() => setShowStreamModal(true)}>
              <LinkIcon size={18} />
              <span>Add Stream URL</span>
            </button>
          </div>
        </div>
      ) : activeTab === 'cloud' ? (
        <Suspense fallback={null}>
          <MyCloudView
            profileName={activeProfile.name}
            myCloudPin={myCloudPin}
            isUnlocked={myCloudUnlocked}
            cachedSession={tbSessionCache}
            onCacheUpdate={setTbSessionCache}
            onUnlock={() => setMyCloudUnlocked(true)}
            onLock={() => setMyCloudUnlocked(false)}
            onSavePin={async (nextPin) => {
              const nextPins = { ...(library.settings.myCloudPins || {}) };
              if (nextPin) {
                nextPins[String(activeProfile.id)] = nextPin;
              } else {
                delete nextPins[String(activeProfile.id)];
              }
              await api.saveSettings({ ...library.settings, myCloudPins: nextPins });
              setLibrary((prev) => ({
                ...prev,
                settings: { ...prev.settings, myCloudPins: nextPins },
              }));
              setMyCloudUnlocked(true);
            }}
            onPlayMedia={(item) => handlePlayMedia(item)}
            onLibraryChanged={() => loadLibrary(activeProfile.id)}
          />
        </Suspense>
      ) : activeTab === 'private' ? (
        <Suspense fallback={null}>
          <PrivateView
            profileName={activeProfile.name}
            privatePin={library.settings.privatePins?.[String(activeProfile.id)] || ''}
            isUnlocked={privateUnlocked}
            serverPort={serverPort}
            privateSeries={privateSeries}
            privateMovies={privateMovies}
            privateStreams={privateStreams}
            onUnlock={() => setPrivateUnlocked(true)}
            onLock={() => setPrivateUnlocked(false)}
            onSavePin={async (nextPin) => {
              const nextPins = { ...(library.settings.privatePins || {}) };
              nextPins[String(activeProfile.id)] = nextPin;
              await api.saveSettings({ ...library.settings, privatePins: nextPins });
              setLibrary((prev) => ({
                ...prev,
                settings: { ...prev.settings, privatePins: nextPins },
              }));
              setPrivateUnlocked(true);
            }}
            onOpenSeries={handleOpenSeries}
            onPlaySeries={handlePlaySeries}
            onOpenMovie={handleOpenMovie}
            onPlayMedia={(item) => handlePlayMedia(item)}
            onBulkMove={async (items, targetCategory) => {
              await api.bulkUpdateCategory(items, targetCategory);
              if (activeProfile) await loadLibrary(activeProfile.id);
            }}
            onBulkDelete={(items) => {
              setSelectedItems(items);
              setConfirmModal({
                title: `Delete ${items.length} ${items.length === 1 ? 'item' : 'items'}?`,
                message: 'This will remove the selected items from your LocalBinge library (original files on disk are never deleted).',
                onConfirm: async () => {
                  await api.bulkDeleteItems(items);
                  setSelectedItems([]);
                  await loadLibrary(activeProfile.id);
                },
              });
            }}
            onDeleteMedia={handleDeleteMedia}
            onDeleteSeries={handleDeleteSeries}
          />
        </Suspense>
      ) : activeTab === 'telegram' ? (
        <Suspense fallback={null}>
          <TelegramView
            profileId={activeProfile.id}
            profileName={activeProfile.name}
            telegramPin={library.settings.telegramPins?.[String(activeProfile.id)] || ''}
            isUnlocked={telegramUnlocked}
            onUnlock={() => setTelegramUnlocked(true)}
            onLock={() => setTelegramUnlocked(false)}
            onSavePin={async (nextPin) => {
              const nextPins = { ...(library.settings.telegramPins || {}) };
              nextPins[String(activeProfile.id)] = nextPin;
              await api.saveSettings({ ...library.settings, telegramPins: nextPins });
              setLibrary((prev) => ({
                ...prev,
                settings: { ...prev.settings, telegramPins: nextPins },
              }));
              setTelegramUnlocked(true);
            }}
            onPlayMedia={(item) => handlePlayMedia(item)}
            onLibraryChanged={() => loadLibrary(activeProfile.id)}
          />
        </Suspense>
      ) : activeTab === 'wishlist' ? (
        <Suspense fallback={null}>
          <WishlistView
            profileId={activeProfile.id}
            onLibraryChanged={() => loadLibrary(activeProfile.id)}
          />
        </Suspense>
      ) : activeTab === 'settings' ? (
        <Suspense fallback={null}>
          <SettingsModal
            pageMode
            settings={library.settings}
            onLibraryChanged={() => loadLibrary(activeProfile.id)}
            onClose={() => setActiveTab('home')}
            onSave={handleSaveSettings}
            onOpenLibrary={() => setShowLibraryModal(true)}
            onOpenStreamUrl={() => setShowStreamModal(true)}
            onOpenLan={() => setShowLanModal(true)}
            onOpenTelegram={() => setShowTelegramModal(true)}
            onRescan={handleRescan}
            onClearAndRescan={handleClearAndRescan}
            onFetchAllPosters={handleFetchAllPosters}
            missingPostersCount={missingMovies.length + missingSeries.length}
            onOpenMissingPosters={() => setShowMissingPosters(true)}
            scanProgress={scanProgress}
            updateStatus={updateStatus}
            onPauseScan={handlePauseScan}
            onResumeScan={handleResumeScan}
            onStopScan={handleStopScan}
          />
        </Suspense>
      ) : activeTab === 'stats' ? (
        <Suspense fallback={null}>
          <StatsView
            profile={activeProfile}
            serverPort={serverPort}
            moviesCount={library.movies.length}
            seriesCount={library.series.length}
            cloudLocked={cloudLocked}
            onUnlockCloud={() => setActiveTab('cloud')}
            onPlayMedia={(item) => handlePlayMedia(item)}
          />
        </Suspense>
      ) : activeTab === 'home' && selectedGenre ? (
        <div className="search-page">
          <div style={{ display: 'flex', alignItems: 'center', gap: 14, marginBottom: 20 }}>
            <button
              className="icon-btn"
              onClick={() => setSelectedGenre(null)}
              style={{ padding: '7px 14px' }}
            >
              <ArrowLeft size={15} />
              <span>Back</span>
            </button>
            <h1 style={{ fontSize: 26, fontWeight: 800 }}>{selectedGenre}</h1>
            <span style={{ fontSize: 13, color: '#b3b3b3' }}>
              {(genreRows.find(([g]) => g === selectedGenre)?.[1] || []).length} titles
            </span>
          </div>
          <div className="media-grid" style={{ padding: 0 }}>
            {(genreRows.find(([g]) => g === selectedGenre)?.[1] || [])
              .slice(0, gridVisibleCount)
              .map((entry) =>
                entry.kind === 'series' ? (
                  <MediaCard
                    key={`gp-${selectedGenre}-s-${entry.item.id}`}
                    series={entry.item}
                    serverPort={serverPort}
                    inMyList={isInMyList('series', entry.item.id)}
                    onClick={() => handleOpenSeries(entry.item.id)}
                    onPlayDirect={() => handlePlaySeries(entry.item.id)}
                    onOpenEpisodes={() => handleOpenSeries(entry.item.id)}
                    onToggleMyList={() => handleToggleMyList('series', entry.item.id)}
                  />
                ) : (
                  <MediaCard
                    key={`gp-${selectedGenre}-m-${entry.item.id}`}
                    media={entry.item}
                    serverPort={serverPort}
                    inMyList={isInMyList('media', entry.item.id)}
                    onClick={() => handleOpenMovie(entry.item)}
                    onPlayDirect={() => handlePlayMedia(entry.item)}
                    onToggleMyList={() => handleToggleMyList('media', entry.item.id)}
                  />
                )
              )}
          </div>
          <div ref={loadMoreRef} style={{ height: 40 }} />
        </div>
      ) : activeTab === 'home' ? (
        <>
          <HeroBanner
            continueWatching={cloudLocked ? filteredContinue.filter((c) => !isCloudMedia(c)) : filteredContinue}
            series={visibleSeries}
            movies={cloudLocked ? filteredMovies.filter((m) => !isCloudMedia(m)) : filteredMovies}
            myList={library.myList}
            serverPort={serverPort}
            onPlayMedia={(item) => handlePlayMedia(item)}
            onPlaySeries={handlePlaySeries}
            onOpenSeries={handleOpenSeries}
            onOpenMovie={handleOpenMovie}
            onToggleMyList={handleToggleMyList}
          />

          <main className="main-content">
            {filteredContinue.length > 0 && (
              <MediaRow title={`Continue Watching for ${activeProfile.name}`} count={filteredContinue.length}>
                {filteredContinue.map((item) => {
                  const locked = cloudLocked && isCloudMedia(item);
                  return (
                    <MediaCard
                      key={item.id}
                      media={item}
                      landscape
                      locked={locked}
                      serverPort={serverPort}
                      inMyList={
                        item.series_id
                          ? isInMyList('series', item.series_id)
                          : isInMyList('media', item.id)
                      }
                      onClick={() => (locked ? setActiveTab('cloud') : handlePlayMedia(item))}
                      onOpenEpisodes={
                        !locked && item.series_id ? () => handleOpenSeries(item.series_id!) : undefined
                      }
                      onToggleMyList={() =>
                        item.series_id
                          ? handleToggleMyList('series', item.series_id)
                          : handleToggleMyList('media', item.id)
                      }
                      onRemoveContinue={() => handleRemoveContinue(item.id)}
                    />
                  );
                })}
              </MediaRow>
            )}

            {recentlyAddedItems.length > 0 && (
              <MediaRow
                title="Recently Added"
                count={recentlyAddedItems.length}
                onSeeMore={() => handleOpenCategoryTab('movies')}
              >
                {recentlyAddedItems.slice(0, HOME_ROW_LIMIT).map((item) => {
                  const locked = cloudLocked && isCloudMedia(item);
                  return (
                    <MediaCard
                      key={`recent-${item.id}`}
                      media={item}
                      locked={locked}
                      serverPort={serverPort}
                      inMyList={isInMyList('media', item.id)}
                      onClick={() =>
                        locked
                          ? setActiveTab('cloud')
                          : item.media_type === 'stream'
                          ? handlePlayMedia(item)
                          : handleOpenMovie(item)
                      }
                      onPlayDirect={() => (locked ? setActiveTab('cloud') : handlePlayMedia(item))}
                      onToggleMyList={() => handleToggleMyList('media', item.id)}
                    />
                  );
                })}
              </MediaRow>
            )}

            {myListItems.length > 0 && (
              <MediaRow
                title="My List"
                count={myListItems.length}
                onSeeMore={() => handleOpenCategoryTab('mylist')}
              >
                {myListItems.slice(0, HOME_ROW_LIMIT).map((entry) =>
                  entry.kind === 'series' ? (
                    <MediaCard
                      key={`ml-s-${entry.item.id}`}
                      series={entry.item}
                      serverPort={serverPort}
                      inMyList
                      onClick={() => handleOpenSeries(entry.item.id)}
                      onPlayDirect={() => handlePlaySeries(entry.item.id)}
                      onOpenEpisodes={() => handleOpenSeries(entry.item.id)}
                      onToggleMyList={() => handleToggleMyList('series', entry.item.id)}
                    />
                  ) : (() => {
                    const locked = cloudLocked && isCloudMedia(entry.item);
                    return (
                      <MediaCard
                        key={`ml-m-${entry.item.id}`}
                        media={entry.item}
                        locked={locked}
                        serverPort={serverPort}
                        inMyList
                        onClick={() => (locked ? setActiveTab('cloud') : handleOpenMovie(entry.item))}
                        onPlayDirect={() => (locked ? setActiveTab('cloud') : handlePlayMedia(entry.item))}
                        onToggleMyList={() => handleToggleMyList('media', entry.item.id)}
                      />
                    );
                  })()
                )}
              </MediaRow>
            )}

            {animeSeries.length > 0 && (
              <MediaRow
                title="Anime"
                count={animeSeries.length}
                onSeeMore={() => handleOpenCategoryTab('anime')}
              >
                {animeSeries.slice(0, HOME_ROW_LIMIT).map((s) => (
                  <MediaCard
                    key={s.id}
                    series={s}
                    serverPort={serverPort}
                    inMyList={isInMyList('series', s.id)}
                    onClick={() => handleOpenSeries(s.id)}
                    onPlayDirect={() => handlePlaySeries(s.id)}
                    onOpenEpisodes={() => handleOpenSeries(s.id)}
                    onToggleMyList={() => handleToggleMyList('series', s.id)}
                    onFixMatch={() =>
                      setFixMatchTarget({
                        targetType: 'series',
                        targetId: s.id,
                        initialTitle: s.title,
                        kind: 'anime',
                        initialBackdrop: s.backdrop_url,
                        initialPoster: s.poster_url,
                        initialLogo: s.logo_url,
                      })
                    }
                    onDelete={() => handleDeleteSeries(s.id, s.title)}
                  />
                ))}
              </MediaRow>
            )}

            {tvSeries.length > 0 && (
              <MediaRow
                title="TV Series"
                count={tvSeries.length}
                onSeeMore={() => handleOpenCategoryTab('series')}
              >
                {tvSeries.slice(0, HOME_ROW_LIMIT).map((s) => (
                  <MediaCard
                    key={s.id}
                    series={s}
                    serverPort={serverPort}
                    inMyList={isInMyList('series', s.id)}
                    onClick={() => handleOpenSeries(s.id)}
                    onPlayDirect={() => handlePlaySeries(s.id)}
                    onOpenEpisodes={() => handleOpenSeries(s.id)}
                    onToggleMyList={() => handleToggleMyList('series', s.id)}
                    onFixMatch={() =>
                      setFixMatchTarget({
                        targetType: 'series',
                        targetId: s.id,
                        initialTitle: s.title,
                        kind: 'series',
                        initialBackdrop: s.backdrop_url,
                        initialPoster: s.poster_url,
                        initialLogo: s.logo_url,
                      })
                    }
                    onDelete={() => handleDeleteSeries(s.id, s.title)}
                  />
                ))}
              </MediaRow>
            )}

            {filteredMovies.length > 0 && (
              <MediaRow
                title="Movies"
                count={filteredMovies.length}
                onSeeMore={() => handleOpenCategoryTab('movies')}
              >
                {filteredMovies.slice(0, HOME_ROW_LIMIT).map((m) => (
                  <MediaCard
                    key={m.id}
                    media={m}
                    serverPort={serverPort}
                    inMyList={isInMyList('media', m.id)}
                    onClick={() => handleOpenMovie(m)}
                    onPlayDirect={() => handlePlayMedia(m)}
                    onToggleMyList={() => handleToggleMyList('media', m.id)}
                    onFixMatch={() =>
                      setFixMatchTarget({
                        targetType: 'media',
                        targetId: m.id,
                        initialTitle: m.title,
                        kind: 'movie',
                        initialBackdrop: m.backdrop_url,
                        initialPoster: m.poster_url,
                        initialLogo: m.logo_url,
                      })
                    }
                    onDelete={() => handleDeleteMedia(m.id, m.title)}
                  />
                ))}
              </MediaRow>
            )}

            {genreRows.map(([genre, entries]) => (
              <MediaRow
                key={genre}
                title={genre}
                count={entries.length}
                onSeeMore={() => setSelectedGenre(genre)}
              >
                {entries.slice(0, HOME_ROW_LIMIT).map((entry) =>
                  entry.kind === 'series' ? (
                    <MediaCard
                      key={`g-${genre}-s-${entry.item.id}`}
                      series={entry.item}
                      serverPort={serverPort}
                      inMyList={isInMyList('series', entry.item.id)}
                      onClick={() => handleOpenSeries(entry.item.id)}
                      onPlayDirect={() => handlePlaySeries(entry.item.id)}
                      onOpenEpisodes={() => handleOpenSeries(entry.item.id)}
                      onToggleMyList={() => handleToggleMyList('series', entry.item.id)}
                    />
                  ) : (
                    <MediaCard
                      key={`g-${genre}-m-${entry.item.id}`}
                      media={entry.item}
                      serverPort={serverPort}
                      inMyList={isInMyList('media', entry.item.id)}
                      onClick={() => handleOpenMovie(entry.item)}
                      onPlayDirect={() => handlePlayMedia(entry.item)}
                      onToggleMyList={() => handleToggleMyList('media', entry.item.id)}
                    />
                  )
                )}
              </MediaRow>
            ))}

            {filteredStreams.length > 0 && (
              <MediaRow
                title="Stream URLs"
                count={filteredStreams.length}
                onSeeMore={() => handleOpenCategoryTab('streams')}
              >
                {filteredStreams.slice(0, HOME_ROW_LIMIT).map((st) => {
                  const locked = cloudLocked && isCloudMedia(st);
                  return (
                    <MediaCard
                      key={st.id}
                      media={st}
                      landscape
                      locked={locked}
                      serverPort={serverPort}
                      inMyList={isInMyList('media', st.id)}
                      onClick={() => (locked ? setActiveTab('cloud') : handlePlayMedia(st))}
                      onToggleMyList={() => handleToggleMyList('media', st.id)}
                      onDelete={() => handleDeleteMedia(st.id, st.title)}
                    />
                  );
                })}
              </MediaRow>
            )}
          </main>
        </>
      ) : (
        <>
          <div
            style={{
              display: 'flex',
              flexWrap: 'wrap',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 10,
              padding: '86px 48px 0',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
              <button
                type="button"
                className={`icon-btn ${selectMode ? 'primary' : ''}`}
                onClick={() => {
                  setSelectMode((v) => !v);
                  setSelectedItems([]);
                }}
              >
                <CheckSquare size={14} />
                <span>{selectMode ? 'Done Selecting' : 'Select Multiple'}</span>
              </button>

              {selectMode && (
                <>
                  <button
                    type="button"
                    className="icon-btn"
                    onClick={() => {
                      const allOnTab: Array<{ type: 'media' | 'series'; id: number }> = [];
                      if (activeTab === 'series') {
                        sortedTvSeries.slice(0, gridVisibleCount).forEach((s) => allOnTab.push({ type: 'series', id: s.id }));
                      } else if (activeTab === 'anime') {
                        sortedAnimeSeries.slice(0, gridVisibleCount).forEach((s) => allOnTab.push({ type: 'series', id: s.id }));
                        sortedAnimeMovies
                          .slice(0, Math.max(0, gridVisibleCount - sortedAnimeSeries.length))
                          .forEach((m) => {
                            const vids = m.versions?.length ? m.versions.map((v) => v.id) : [m.id];
                            vids.forEach((vid) => allOnTab.push({ type: 'media', id: vid }));
                          });
                      } else if (activeTab === 'movies') {
                        sortedMovies.slice(0, gridVisibleCount).forEach((m) => {
                          const vids = m.versions?.length ? m.versions.map((v) => v.id) : [m.id];
                          vids.forEach((vid) => allOnTab.push({ type: 'media', id: vid }));
                        });
                      } else if (activeTab === 'mylist') {
                        myListItems.slice(0, gridVisibleCount).forEach((e) => allOnTab.push({ type: e.kind, id: e.item.id }));
                      } else if (activeTab === 'streams') {
                        filteredStreams.slice(0, gridVisibleCount).forEach((st) => allOnTab.push({ type: 'media', id: st.id }));
                      }
                      setSelectedItems(allOnTab);
                    }}
                  >
                    <span>Select All</span>
                  </button>
                  {selectedItems.length > 0 && (
                    <button
                      type="button"
                      className="icon-btn"
                      onClick={() => setSelectedItems([])}
                    >
                      <X size={14} />
                      <span>Clear ({selectedItems.length})</span>
                    </button>
                  )}
                </>
              )}
            </div>

            {!selectMode && (activeTab === 'movies' || activeTab === 'series' || activeTab === 'anime') && (
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                <select
                  className="form-select"
                  style={{ width: 'auto', padding: '6px 10px', fontSize: 13 }}
                  value={yearFilter}
                  onChange={(e) => {
                    setYearFilter(e.target.value);
                    setGridVisibleCount(36);
                  }}
                  title="Filter by Release Year"
                >
                  <option value="all">All Years</option>
                  {availableYears.list.map((y) => (
                    <option key={y} value={String(y)}>
                      {y}
                    </option>
                  ))}
                  {availableYears.hasUnknown && <option value="unknown">Unknown Year</option>}
                </select>

                <select
                  className="form-select"
                  style={{ width: 'auto', padding: '6px 10px', fontSize: 13 }}
                  value={sortBy}
                  onChange={(e) => {
                    setSortBy(
                      e.target.value as
                        | 'added_desc'
                        | 'added_asc'
                        | 'year_desc'
                        | 'year_asc'
                        | 'title_asc'
                        | 'title_desc'
                    );
                    setGridVisibleCount(36);
                  }}
                  title="Sort Library"
                >
                  <option value="added_desc">Fetched: Newest First</option>
                  <option value="added_asc">Fetched: Oldest First</option>
                  <option value="year_desc">Release Year: Newest</option>
                  <option value="year_asc">Release Year: Oldest</option>
                  <option value="title_asc">Title: A → Z</option>
                  <option value="title_desc">Title: Z → A</option>
                </select>

                {(yearFilter !== 'all' || sortBy !== 'added_desc') && (
                  <button
                    type="button"
                    className="icon-btn"
                    style={{ padding: '6px 10px', fontSize: 12 }}
                    onClick={() => {
                      setYearFilter('all');
                      setSortBy('added_desc');
                    }}
                  >
                    Reset
                  </button>
                )}
              </div>
            )}

            {selectMode && selectedItems.length > 0 && (
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                <span style={{ fontSize: 13, fontWeight: 700, color: '#e5e5e5' }}>
                  {selectedItems.length} selected
                </span>
                <select
                  className="form-select"
                  style={{ width: 'auto', padding: '6px 10px', fontSize: 13 }}
                  value={bulkCategoryTarget}
                  onChange={(e) => setBulkCategoryTarget(e.target.value as MediaCategory)}
                >
                  <option value="anime">Move to Anime</option>
                  <option value="series">Move to Series</option>
                  <option value="movie">Move to Movies</option>
                  <option value="stream">Move to Stream URLs</option>
                  <option value="private">Move to Private</option>
                </select>
                <button
                  type="button"
                  className="icon-btn primary"
                  onClick={() => void handleBulkMove(bulkCategoryTarget)}
                >
                  <span>Move</span>
                </button>
                <button
                  type="button"
                  className="icon-btn"
                  style={{ color: '#ff6b72', borderColor: 'rgba(255,107,114,0.35)' }}
                  onClick={handleBulkDelete}
                >
                  <Trash2 size={14} />
                  <span>Delete</span>
                </button>
              </div>
            )}
          </div>

          <div className="media-grid" style={{ paddingTop: 20 }}>
            {activeTab === 'series' &&
              sortedTvSeries.slice(0, gridVisibleCount).map((s) => (
                <MediaCard
                  key={s.id}
                  series={s}
                  selectable={selectMode}
                  selected={isItemSelected('series', s.id)}
                  serverPort={serverPort}
                  inMyList={isInMyList('series', s.id)}
                  onClick={() =>
                    selectMode ? toggleItemSelection('series', s.id) : handleOpenSeries(s.id)
                  }
                  onPlayDirect={() => handlePlaySeries(s.id)}
                  onOpenEpisodes={() => handleOpenSeries(s.id)}
                  onToggleMyList={() => handleToggleMyList('series', s.id)}
                  onFixMatch={() =>
                    setFixMatchTarget({
                      targetType: 'series',
                      targetId: s.id,
                      initialTitle: s.title,
                      kind: 'series',
                      initialBackdrop: s.backdrop_url,
                      initialPoster: s.poster_url,
                      initialLogo: s.logo_url,
                    })
                  }
                  onDelete={() => handleDeleteSeries(s.id, s.title)}
                />
              ))}
            {activeTab === 'anime' && (
              <>
                {sortedAnimeSeries.slice(0, gridVisibleCount).map((s) => (
                  <MediaCard
                    key={s.id}
                    series={s}
                    selectable={selectMode}
                    selected={isItemSelected('series', s.id)}
                    serverPort={serverPort}
                    inMyList={isInMyList('series', s.id)}
                    onClick={() =>
                      selectMode ? toggleItemSelection('series', s.id) : handleOpenSeries(s.id)
                    }
                    onPlayDirect={() => handlePlaySeries(s.id)}
                    onOpenEpisodes={() => handleOpenSeries(s.id)}
                    onToggleMyList={() => handleToggleMyList('series', s.id)}
                    onFixMatch={() =>
                      setFixMatchTarget({
                        targetType: 'series',
                        targetId: s.id,
                        initialTitle: s.title,
                        kind: 'anime',
                        initialBackdrop: s.backdrop_url,
                        initialPoster: s.poster_url,
                        initialLogo: s.logo_url,
                      })
                    }
                    onDelete={() => handleDeleteSeries(s.id, s.title)}
                  />
                ))}
                {sortedAnimeMovies
                  .slice(0, Math.max(0, gridVisibleCount - sortedAnimeSeries.length))
                  .map((m) => (
                    <MediaCard
                      key={`anime-m-${m.id}`}
                      media={m}
                      selectable={selectMode}
                      selected={isItemSelected('media', m.id)}
                      serverPort={serverPort}
                      inMyList={isInMyList('media', m.id)}
                      onClick={() =>
                        selectMode
                          ? toggleItemSelection('media', m.id, m.versions?.map((v) => v.id))
                          : handleOpenMovie(m)
                      }
                      onPlayDirect={() => handlePlayMedia(m)}
                      onToggleMyList={() => handleToggleMyList('media', m.id)}
                      onFixMatch={() =>
                        setFixMatchTarget({
                          targetType: 'media',
                          targetId: m.id,
                          initialTitle: m.title,
                          kind: 'anime',
                          initialBackdrop: m.backdrop_url,
                          initialPoster: m.poster_url,
                          initialLogo: m.logo_url,
                        })
                      }
                      onDelete={() => handleDeleteMedia(m.id, m.title)}
                    />
                  ))}
              </>
            )}
            {activeTab === 'movies' &&
              sortedMovies.slice(0, gridVisibleCount).map((m) => (
                <MediaCard
                  key={m.id}
                  media={m}
                  selectable={selectMode}
                  selected={isItemSelected('media', m.id)}
                  serverPort={serverPort}
                  inMyList={isInMyList('media', m.id)}
                  onClick={() =>
                    selectMode
                      ? toggleItemSelection('media', m.id, m.versions?.map((v) => v.id))
                      : handleOpenMovie(m)
                  }
                  onPlayDirect={() => handlePlayMedia(m)}
                  onToggleMyList={() => handleToggleMyList('media', m.id)}
                  onFixMatch={() =>
                    setFixMatchTarget({
                      targetType: 'media',
                      targetId: m.id,
                      initialTitle: m.title,
                      kind: 'movie',
                      initialBackdrop: m.backdrop_url,
                      initialPoster: m.poster_url,
                      initialLogo: m.logo_url,
                    })
                  }
                  onDelete={() => handleDeleteMedia(m.id, m.title)}
                />
              ))}
            {activeTab === 'mylist' &&
              myListItems.slice(0, gridVisibleCount).map((entry) =>
                entry.kind === 'series' ? (
                  <MediaCard
                    key={`tab-ml-s-${entry.item.id}`}
                    series={entry.item}
                    selectable={selectMode}
                    selected={isItemSelected('series', entry.item.id)}
                    serverPort={serverPort}
                    inMyList
                    onClick={() =>
                      selectMode
                        ? toggleItemSelection('series', entry.item.id)
                        : handleOpenSeries(entry.item.id)
                    }
                    onPlayDirect={() => handlePlaySeries(entry.item.id)}
                    onOpenEpisodes={() => handleOpenSeries(entry.item.id)}
                    onToggleMyList={() => handleToggleMyList('series', entry.item.id)}
                  />
                ) : (() => {
                  const locked = cloudLocked && isCloudMedia(entry.item);
                  return (
                    <MediaCard
                      key={`tab-ml-m-${entry.item.id}`}
                      media={entry.item}
                      locked={locked}
                      selectable={selectMode && !locked}
                      selected={isItemSelected('media', entry.item.id)}
                      serverPort={serverPort}
                      inMyList
                      onClick={() =>
                        locked
                          ? setActiveTab('cloud')
                          : selectMode
                          ? toggleItemSelection('media', entry.item.id)
                          : handleOpenMovie(entry.item)
                      }
                      onPlayDirect={() => (locked ? setActiveTab('cloud') : handlePlayMedia(entry.item))}
                      onToggleMyList={() => handleToggleMyList('media', entry.item.id)}
                    />
                  );
                })()
              )}
            {activeTab === 'streams' &&
              filteredStreams.slice(0, gridVisibleCount).map((st) => {
                const locked = cloudLocked && isCloudMedia(st);
                return (
                  <MediaCard
                    key={st.id}
                    media={st}
                    locked={locked}
                    selectable={selectMode && !locked}
                    selected={isItemSelected('media', st.id)}
                    serverPort={serverPort}
                    inMyList={isInMyList('media', st.id)}
                    onClick={() =>
                      locked
                        ? setActiveTab('cloud')
                        : selectMode
                        ? toggleItemSelection('media', st.id)
                        : handlePlayMedia(st)
                    }
                    onToggleMyList={() => handleToggleMyList('media', st.id)}
                    onDelete={() => handleDeleteMedia(st.id, st.title)}
                  />
                );
              })}
          </div>
          <div ref={loadMoreRef} style={{ height: 40 }} />
        </>
      )}

      <Suspense fallback={null}>
        {selectedMovie && (
          <MovieModal
            movie={selectedMovie}
            allMovies={filteredMovies}
            allSeries={visibleSeries}
            serverPort={serverPort}
            inMyList={isInMyList('media', selectedMovie.id)}
            onClose={() => setSelectedMovie(null)}
            onPlay={(item) => handlePlayMedia(item)}
            onToggleMyList={(item) => handleToggleMyList('media', item.id, item)}
            onFixMatch={(m) =>
              setFixMatchTarget({
                targetType: 'media',
                targetId: m.id,
                initialTitle: m.title,
                kind: 'movie',
                initialBackdrop: m.backdrop_url,
                initialPoster: m.poster_url,
                initialLogo: m.logo_url,
              })
            }
            onChangeCategory={async (item, cat) => {
              await api.bulkUpdateCategory([{ type: 'media', id: item.id }], cat);
              setSelectedMovie(null);
              if (activeProfile) await loadLibrary(activeProfile.id);
            }}
            onSelectMovie={(m) => handleOpenMovie(m)}
            onSelectSeries={(sid) => handleOpenSeries(sid)}
            onRequestDownload={(item) => setDownloadTarget(item)}
          />
        )}

        {showMissingPosters && (
          <MissingPostersModal
            missingMovies={missingMovies}
            missingSeries={missingSeries}
            onClose={() => setShowMissingPosters(false)}
            onLibraryChanged={() =>
              activeProfile ? loadLibrary(activeProfile.id) : Promise.resolve()
            }
            onFixMovie={(m) => {
              setFixMatchTarget({
                targetType: 'media',
                targetId: m.id,
                initialTitle: m.title,
                kind: 'movie',
                initialBackdrop: m.backdrop_url,
                initialPoster: m.poster_url,
                initialLogo: m.logo_url,
              });
            }}
            onFixSeries={(s) => {
              setFixMatchTarget({
                targetType: 'series',
                targetId: s.id,
                initialTitle: s.title,
                kind: s.category === 'anime' ? 'anime' : 'series',
                initialBackdrop: s.backdrop_url,
                initialPoster: s.poster_url,
                initialLogo: s.logo_url,
              });
            }}
          />
        )}

        {selectedSeries && (
          <SeriesModal
            series={selectedSeries.series}
            episodes={selectedSeries.episodes}
            serverPort={serverPort}
            onClose={() => setSelectedSeries(null)}
            onPlayEpisode={(ep, queue) => {
              setSelectedSeries(null);
              handlePlayMedia(ep, queue);
            }}
            onRequestDownload={(ep) => setDownloadTarget(ep)}
            onChangeCategory={async (cat) => {
              const s = selectedSeries.series;
              await api.bulkUpdateCategory([{ type: 'series', id: s.id }], cat);
              setSelectedSeries(null);
              if (activeProfile) await loadLibrary(activeProfile.id);
            }}
            onFixMatch={() => {
              const s = selectedSeries.series;
              setSelectedSeries(null);
              setFixMatchTarget({
                targetType: 'series',
                targetId: s.id,
                initialTitle: s.title,
                kind: s.category === 'anime' ? 'anime' : 'series',
                initialBackdrop: s.backdrop_url,
                initialPoster: s.poster_url,
                initialLogo: s.logo_url,
              });
            }}
          />
        )}

        {fixMatchTarget && (
          <FixMatchModal
            targetType={fixMatchTarget.targetType}
            targetId={fixMatchTarget.targetId}
            initialTitle={fixMatchTarget.initialTitle}
            kind={fixMatchTarget.kind}
            initialBackdrop={fixMatchTarget.initialBackdrop}
            initialPoster={fixMatchTarget.initialPoster}
            initialLogo={fixMatchTarget.initialLogo}
            onClose={() => setFixMatchTarget(null)}
            onApplied={() => loadLibrary(activeProfile.id)}
          />
        )}

        {showLibraryModal && (
          <LibraryModal
            folders={library.folders}
            isScanning={isScanning}
            onClose={() => setShowLibraryModal(false)}
            onAddFolder={handleAddFolder}
            onRemoveFolder={handleRemoveFolder}
          />
        )}

        {showStreamModal && (
          <StreamUrlModal
            onClose={() => setShowStreamModal(false)}
            onAddStream={handleAddStream}
          />
        )}

        {showSettingsModal && (
          <SettingsModal
            settings={library.settings}
            onLibraryChanged={() => loadLibrary(activeProfile.id)}
            onClose={() => setShowSettingsModal(false)}
            onSave={handleSaveSettings}
            onOpenLibrary={() => setShowLibraryModal(true)}
            onOpenStreamUrl={() => setShowStreamModal(true)}
            onOpenLan={() => setShowLanModal(true)}
            onOpenTelegram={() => setShowTelegramModal(true)}
            onRescan={handleRescan}
            onClearAndRescan={handleClearAndRescan}
            onFetchAllPosters={handleFetchAllPosters}
            missingPostersCount={missingMovies.length + missingSeries.length}
            onOpenMissingPosters={() => setShowMissingPosters(true)}
            scanProgress={scanProgress}
            updateStatus={updateStatus}
            onPauseScan={handlePauseScan}
            onResumeScan={handleResumeScan}
            onStopScan={handleStopScan}
          />
        )}

        {showLanModal && <LanModal onClose={() => setShowLanModal(false)} />}

        {showTelegramModal && (
          <TelegramModal
            isScanning={isScanning}
            onClose={() => setShowTelegramModal(false)}
            onLibraryChanged={() => loadLibrary(activeProfile.id)}
          />
        )}

        {confirmModal && (
          <div className="modal-backdrop" onClick={() => setConfirmModal(null)}>
            <div className="modal-panel narrow" onClick={(e) => e.stopPropagation()}>
              <h2 style={{ fontSize: 20, fontWeight: 700, marginBottom: 8 }}>{confirmModal.title}</h2>
              <p style={{ fontSize: 13, color: '#b3b3b3', marginBottom: 20, lineHeight: 1.5 }}>
                {confirmModal.message}
              </p>
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10 }}>
                <button className="icon-btn" onClick={() => setConfirmModal(null)}>
                  Cancel
                </button>
                <button
                  className="icon-btn primary"
                  onClick={async () => {
                    const fn = confirmModal.onConfirm;
                    setConfirmModal(null);
                    await fn();
                  }}
                >
                  {confirmModal.confirmLabel || 'Remove'}
                </button>
              </div>
            </div>
          </div>
        )}

        {playerState && (
          <VideoPlayer
            media={playerState.media}
            profileId={activeProfile.id}
            queue={playerState.queue}
            serverPort={serverPort}
            autoPlayNext={library.settings.autoPlayNext}
            onClose={() => setPlayerState(null)}
            onSelectMedia={(next) => handlePlayMedia(next, playerState.queue)}
            onProgressSaved={() => loadLibrary(activeProfile.id)}
            onRequestDownload={(item) => setDownloadTarget(item)}
          />
        )}

        {downloadTarget && (
          <DownloadModal
            media={downloadTarget}
            onClose={() => setDownloadTarget(null)}
            onDownloaded={async () => {
              await loadLibrary(activeProfile.id);
              if (selectedMovie) {
                const fresh = await api.getMediaById(selectedMovie.id, activeProfile.id);
                if (fresh) setSelectedMovie({ ...fresh, versions: selectedMovie.versions });
              }
            }}
          />
        )}
      </Suspense>

      {updateStatus &&
        (updateStatus.status === 'available' ||
          updateStatus.status === 'downloading' ||
          updateStatus.status === 'downloaded') && (
          <div className="update-banner">
            <span style={{ fontSize: 13, fontWeight: 600 }}>
              {updateStatus.status === 'downloaded'
                ? `LocalBinge v${updateStatus.version} is ready!`
                : updateStatus.status === 'downloading'
                  ? `Downloading update${updateStatus.percent !== undefined ? ` (${updateStatus.percent}%)` : '...'}`
                  : `LocalBinge v${updateStatus.version} is available`}
            </span>
            {updateStatus.status === 'available' && (
              <button className="icon-btn primary" onClick={() => api.downloadUpdate()}>
                Download Update
              </button>
            )}
            {updateStatus.status === 'downloaded' && (
              <button className="icon-btn primary" onClick={() => api.installUpdate()}>
                Restart &amp; Update
              </button>
            )}
          </div>
        )}

    </div>
  );
};
