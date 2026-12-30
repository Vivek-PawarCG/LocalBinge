import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Animated,
  Dimensions,
  Easing,
  FlatList,
  Image,
  Linking,
  Modal,
  NativeModules,
  RefreshControl,
  ScrollView,
  StatusBar,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { Ionicons } from '@expo/vector-icons';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import * as FileSystem from 'expo-file-system/legacy';
import appConfig from './app.json';
import { HomePill, MobileGroupedItem, MobileMediaItem, MobileTab } from './src/types';
import {
  clearAllMobileMedia,
  deleteMobileMediaIds,
  getAllMobileMedia,
  getSetting,
  initMobileDb,
  saveMobileOfflineUri,
  saveMobileProgress,
  setSetting,
  toggleMobileMyList,
  updateMobileCategory,
  upsertMobileMedia,
} from './src/storage';
import {
  fetchFromLanServer,
  fetchMobileMetadata,
  resolveMobileStreamUrl,
} from './src/resolvers';
import { DetailModal } from './src/components/DetailModal';
import { MyCloudModal } from './src/components/MyCloudModal';
import { PlayerModal } from './src/components/PlayerModal';
import { PrivateVaultModal } from './src/components/PrivateVaultModal';
import { TelegramExplorerModal } from './src/components/TelegramExplorerModal';
import { buildOwnTeraBoxUri, cleanTbTitle } from './src/terabox';
import type { MobileTgDialog, MobileTgSearchHit, MobileTgStatus } from './src/telegram';
import { groupMobileLibrary, MobileProfile, verifyProfilePin } from './src/utils';
import {
  cancelMobileDownload,
  pauseMobileDownload,
  resumeMobileDownload,
  useActiveDownloads,
} from './src/downloadManager';

const { width: SCREEN_WIDTH } = Dimensions.get('window');

const MOOD_CHIPS = ['Action', 'Comedy', 'Sci-Fi', 'Thriller', 'Anime', 'Drama', 'Horror', 'Romance'];

function inferTitleFromUrl(rawUrl: string): string {
  try {
    const clean = rawUrl.split('?')[0].split('#')[0];
    const seg = decodeURIComponent(clean.split('/').filter(Boolean).pop() || '');
    const noExt = seg.replace(/\.(mp4|mkv|webm|mov|avi|m3u8)$/i, '');
    const cleaned = noExt.replace(/[._-]+/g, ' ').trim();
    return cleaned || 'Untitled Stream';
  } catch {
    return 'Untitled Stream';
  }
}

function formatMb(bytes: number): string {
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function MainApp() {
  const [ready, setReady] = useState(false);
  const [library, setLibrary] = useState<MobileMediaItem[]>([]);
  const activeDownloads = useActiveDownloads();
  const [tab, setTab] = useState<MobileTab>('home');
  const [homePill, setHomePill] = useState<HomePill>('all');
  const [collectionsMode, setCollectionsMode] = useState<'all' | 'collections'>('collections');
  const [selectedCollection, setSelectedCollection] = useState<string | null>(null);

  const [detailKey, setDetailKey] = useState<string | null>(null);
  const [playingItem, setPlayingItem] = useState<MobileMediaItem | null>(null);
  const [searchQuery, setSearchQuery] = useState('');

  // Add Stream / TeraBox / Drive state
  const [showAddModal, setShowAddModal] = useState(false);
  const [streamUrlInput, setStreamUrlInput] = useState('');
  const [streamTitleInput, setStreamTitleInput] = useState('');
  const [streamCategory, setStreamCategory] = useState<'movie' | 'series' | 'anime'>('movie');
  const [addingStream, setAddingStream] = useState(false);

  // LAN Sync state
  const [lanUrl, setLanUrl] = useState('');
  const [syncingLan, setSyncingLan] = useState(false);
  const [refreshing, setRefreshing] = useState(false);

  // Strict Profile Gate (null = locked on cold launch; Home never renders until unlocked)
  const [profiles, setProfiles] = useState<MobileProfile[]>([
    { id: '1', name: 'Vivek', color: '#E50914' },
    { id: '2', name: 'Kids', color: '#2563eb', isKids: true },
  ]);
  const [activeProfileId, setActiveProfileId] = useState<string | null>(null);
  const activeProfile = useMemo(
    () => profiles.find((p) => p.id === activeProfileId) || null,
    [profiles, activeProfileId]
  );
  const [showAddProfileModal, setShowAddProfileModal] = useState(false);
  const [newProfileName, setNewProfileName] = useState('');
  const [newProfilePin, setNewProfilePin] = useState('');
  const [newProfileColor, setNewProfileColor] = useState('#E50914');
  const [newProfileIsKids, setNewProfileIsKids] = useState(false);
  const [manageProfiles, setManageProfiles] = useState(false);
  const [pinPromptProfile, setPinPromptProfile] = useState<MobileProfile | null>(null);
  const [pinInput, setPinInput] = useState('');
  const [pinError, setPinError] = useState('');

  // Settings, Scan Control, & Telegram state
  const [showSettingsModal, setShowSettingsModal] = useState(false);
  const [settingsTab, setSettingsTab] = useState<'library' | 'playback' | 'telegram' | 'lan' | 'updates'>('library');
  const [posterFetchProgress, setPosterFetchProgress] = useState('');
  const [updateCheckStatus, setUpdateCheckStatus] = useState('');
  const [downloadingApk, setDownloadingApk] = useState(false);
  const [apkProgress, setApkProgress] = useState(0);
  const [cachedApkUri, setCachedApkUri] = useState('');
  const [latestReleaseUrl, setLatestReleaseUrl] = useState('');
  const [showTelegramModal, setShowTelegramModal] = useState(false);
  const [showMyCloudModal, setShowMyCloudModal] = useState(false);
  const [showPrivateModal, setShowPrivateModal] = useState(false);
  const [showScanModal, setShowScanModal] = useState(false);
  const [sortOrder, setSortOrder] = useState<'newest' | 'oldest' | 'year_desc' | 'title_asc'>('newest');
  const [selectMode, setSelectMode] = useState(false);
  const [selectedGroupKeys, setSelectedGroupKeys] = useState<string[]>([]);
  const [defaultQuality, setDefaultQuality] = useState<'Auto' | '1080p' | '720p' | '480p'>('Auto');
  const [tgStatus, setTgStatus] = useState<MobileTgStatus>({ connected: false, hasCredentials: false });
  const [tgApiId, setTgApiId] = useState('');
  const [tgApiHash, setTgApiHash] = useState('');
  const [tgPhone, setTgPhone] = useState('');
  const [tgCode, setTgCode] = useState('');
  const [tgPassword, setTgPassword] = useState('');
  const [tgAuthStep, setTgAuthStep] = useState<'creds' | 'code' | '2fa'>('creds');
  const [tgBusy, setTgBusy] = useState(false);
  const [tgChannelInput, setTgChannelInput] = useState('');
  const [tgScanStatus, setTgScanStatus] = useState('');
  const [tgScanPaused, setTgScanPaused] = useState(false);
  const [tgDialogs, setTgDialogs] = useState<MobileTgDialog[]>([]);
  const [tgSearchHits, setTgSearchHits] = useState<MobileTgSearchHit[]>([]);
  const [tgSearching, setTgSearching] = useState(false);
  const [tgSearchFetchingId, setTgSearchFetchingId] = useState<number | null>(null);

  // Cancelable Telegram Buffering state
  const [tgBufferingTitle, setTgBufferingTitle] = useState<string | null>(null);
  const [tgBufferingPct, setTgBufferingPct] = useState(0);
  const [tgBufferingBytes, setTgBufferingBytes] = useState({ done: 0, total: 0 });
  const tgAbortRef = useRef<AbortController | null>(null);
  const activeStreamStopRef = useRef<(() => void) | null>(null);
  const [tgFallbackItem, setTgFallbackItem] = useState<MobileMediaItem | null>(null);

  // Animated Intro Splash state
  const [showSplash, setShowSplash] = useState(true);
  const splashOpacity = useRef(new Animated.Value(1)).current;
  const splashLogoScale = useRef(new Animated.Value(0.68)).current;
  const splashWordOpacity = useRef(new Animated.Value(0)).current;
  const splashWordY = useRef(new Animated.Value(16)).current;

  useEffect(() => {
    Animated.parallel([
      Animated.spring(splashLogoScale, {
        toValue: 1,
        friction: 6,
        tension: 75,
        useNativeDriver: true,
      }),
      Animated.sequence([
        Animated.delay(220),
        Animated.parallel([
          Animated.timing(splashWordOpacity, {
            toValue: 1,
            duration: 380,
            easing: Easing.out(Easing.cubic),
            useNativeDriver: true,
          }),
          Animated.timing(splashWordY, {
            toValue: 0,
            duration: 380,
            easing: Easing.out(Easing.cubic),
            useNativeDriver: true,
          }),
        ]),
      ]),
    ]).start();

    const timer = setTimeout(() => {
      Animated.timing(splashOpacity, {
        toValue: 0,
        duration: 320,
        easing: Easing.in(Easing.cubic),
        useNativeDriver: true,
      }).start(() => setShowSplash(false));
    }, 1150);

    return () => clearTimeout(timer);
  }, [splashLogoScale, splashOpacity, splashWordOpacity, splashWordY]);

  const reloadLibrary = useCallback(async (pid?: string | null) => {
    const targetPid = pid ?? activeProfileId;
    if (!targetPid) {
      setLibrary([]);
      return;
    }
    const items = await getAllMobileMedia(targetPid);
    setLibrary(items);
  }, [activeProfileId]);

  useEffect(() => {
    (async () => {
      try {
        await initMobileDb();
        const [savedLan, apiIdStr, apiHash, tgSess, tgUser, savedProfilesJson] = await Promise.all([
          getSetting('lan_url'),
          getSetting('tg_api_id'),
          getSetting('tg_api_hash'),
          getSetting('tg_session'),
          getSetting('tg_user'),
          getSetting('profiles_json'),
        ]);
        if (savedLan) setLanUrl(savedLan);
        if (savedProfilesJson) {
          try {
            const parsed = JSON.parse(savedProfilesJson) as MobileProfile[];
            if (Array.isArray(parsed) && parsed.length > 0) setProfiles(parsed);
          } catch {
            // ignore
          }
        }
        setTgStatus({
          connected: Boolean(apiIdStr && apiHash && tgSess),
          hasCredentials: Boolean(apiIdStr && apiHash),
          user: tgUser || undefined,
          apiId: parseInt(apiIdStr, 10) || undefined,
        });
      } finally {
        setReady(true);
      }
    })();
  }, []);

  useEffect(() => {
    if (ready && activeProfileId) {
      reloadLibrary(activeProfileId);
    }
  }, [ready, activeProfileId, reloadLibrary]);

  const privateItems = useMemo(
    () => library.filter((m) => m.category === 'private'),
    [library]
  );

  const groupedLibrary = useMemo(() => {
    const publicItems = library.filter((m) => m.category !== 'private');
    const grouped = groupMobileLibrary(publicItems);
    if (activeProfile?.isKids) {
      return grouped.filter(
        (g) =>
          g.category === 'anime' ||
          /family|animation|kids|children/i.test(g.genres || '')
      );
    }
    return grouped;
  }, [library, activeProfile]);

  const sortGroups = useCallback(
    (list: MobileGroupedItem[]): MobileGroupedItem[] => {
      const copy = [...list];
      if (sortOrder === 'oldest') {
        return copy.sort((a, b) =>
          String(a.primaryItem.added_at || '').localeCompare(String(b.primaryItem.added_at || ''))
        );
      }
      if (sortOrder === 'year_desc') {
        return copy.sort((a, b) => (b.year || 0) - (a.year || 0));
      }
      if (sortOrder === 'title_asc') {
        return copy.sort((a, b) => a.title.localeCompare(b.title));
      }
      return copy.sort((a, b) =>
        String(b.primaryItem.added_at || '').localeCompare(String(a.primaryItem.added_at || ''))
      );
    },
    [sortOrder]
  );

  const cycleSortOrder = () => {
    setSortOrder((prev) =>
      prev === 'newest'
        ? 'oldest'
        : prev === 'oldest'
          ? 'year_desc'
          : prev === 'year_desc'
            ? 'title_asc'
            : 'newest'
    );
  };

  const sortLabel =
    sortOrder === 'newest'
      ? 'Fetched: Newest'
      : sortOrder === 'oldest'
        ? 'Fetched: Oldest'
        : sortOrder === 'year_desc'
          ? 'Release Year'
          : 'Title A–Z';

  const toggleGroupSelection = (key: string) => {
    setSelectedGroupKeys((prev) =>
      prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key]
    );
  };

  const getSelectedItemIds = (): number[] => {
    const keySet = new Set(selectedGroupKeys);
    const ids: number[] = [];
    for (const g of groupedLibrary) {
      if (!keySet.has(g.key)) continue;
      if (g.isSeries) ids.push(...g.episodes.map((e) => e.id));
      else ids.push(...g.versions.map((v) => v.id));
    }
    return ids;
  };

  const handleBulkDeleteMobile = () => {
    const ids = getSelectedItemIds();
    if (ids.length === 0) return;
    Alert.alert(
      `Delete ${selectedGroupKeys.length} Title(s)`,
      'Remove selected items from LocalBinge on this device?',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete',
          style: 'destructive',
          onPress: async () => {
            await deleteMobileMediaIds(ids);
            setSelectedGroupKeys([]);
            setSelectMode(false);
            await reloadLibrary(activeProfileId);
          },
        },
      ]
    );
  };

  const handleBulkMoveMobile = () => {
    const ids = getSelectedItemIds();
    if (ids.length === 0) return;
    Alert.alert('Move Selected To', 'Choose target category:', [
      {
        text: 'Movies',
        onPress: async () => {
          await updateMobileCategory(ids, 'movie');
          setSelectedGroupKeys([]);
          setSelectMode(false);
          await reloadLibrary(activeProfileId);
        },
      },
      {
        text: 'Series',
        onPress: async () => {
          await updateMobileCategory(ids, 'series');
          setSelectedGroupKeys([]);
          setSelectMode(false);
          await reloadLibrary(activeProfileId);
        },
      },
      {
        text: 'Anime',
        onPress: async () => {
          await updateMobileCategory(ids, 'anime');
          setSelectedGroupKeys([]);
          setSelectMode(false);
          await reloadLibrary(activeProfileId);
        },
      },
      {
        text: 'Private Vault',
        onPress: async () => {
          await updateMobileCategory(ids, 'private');
          setSelectedGroupKeys([]);
          setSelectMode(false);
          await reloadLibrary(activeProfileId);
        },
      },
      { text: 'Cancel', style: 'cancel' },
    ]);
  };

  const detailGroup = useMemo(
    () => (detailKey ? groupedLibrary.find((g) => g.key === detailKey) || null : null),
    [detailKey, groupedLibrary]
  );

  const handleRefresh = useCallback(async () => {
    if (!activeProfileId) return;
    setRefreshing(true);
    try {
      const lanEnabled = (await getSetting(`lan_synced_${activeProfileId}`)) === '1';
      const profLanUrl = (await getSetting(`lan_url_${activeProfileId}`)).trim();
      if (lanEnabled && profLanUrl) {
        const remote = await fetchFromLanServer(profLanUrl);
        for (const r of remote) {
          await upsertMobileMedia(r, activeProfileId);
        }
      }
      await reloadLibrary(activeProfileId);
    } catch (e: unknown) {
      Alert.alert('Refresh failed', e instanceof Error ? e.message : 'Could not reach LAN server.');
    } finally {
      setRefreshing(false);
    }
  }, [activeProfileId, reloadLibrary]);

  const handleSyncLan = useCallback(async () => {
    if (!activeProfileId) return;
    const trimmed = lanUrl.trim();
    if (!trimmed) {
      Alert.alert('LAN URL Required', 'Enter your desktop LocalBinge LAN URL (e.g. http://192.168.1.5:48721).');
      return;
    }
    setSyncingLan(true);
    try {
      await setSetting('lan_url', trimmed);
      await setSetting(`lan_url_${activeProfileId}`, trimmed);
      await setSetting(`lan_synced_${activeProfileId}`, '1');
      const remote = await fetchFromLanServer(trimmed);
      for (const r of remote) {
        await upsertMobileMedia(r, activeProfileId);
      }
      await reloadLibrary(activeProfileId);
      Alert.alert('Synced!', `Imported ${remote.length} items into this profile.`);
    } catch (e: unknown) {
      Alert.alert('Sync Failed', e instanceof Error ? e.message : 'Could not connect to PC LAN server.');
    } finally {
      setSyncingLan(false);
    }
  }, [activeProfileId, lanUrl, reloadLibrary]);

  const handleScanLocalFolder = useCallback(async () => {
    if (!activeProfileId) return;
    setTgBusy(true);
    setTgScanStatus('Opening folder picker...');
    try {
      const { scanLocalPhoneFolder } = await import('./src/localScanner');
      const count = await scanLocalPhoneFolder(activeProfileId, setTgScanStatus);
      await reloadLibrary(activeProfileId);
      setTgScanStatus(count > 0 ? `Imported ${count} local videos!` : 'No new videos imported.');
    } catch (e: unknown) {
      setTgScanStatus('');
      Alert.alert('Folder Scan Failed', e instanceof Error ? e.message : 'Could not scan folder.');
    } finally {
      setTgBusy(false);
    }
  }, [activeProfileId, reloadLibrary]);

  const handleAddStream = useCallback(async () => {
    if (!activeProfileId) return;
    const rawUrl = streamUrlInput.trim();
    if (!rawUrl) {
      Alert.alert('URL Required', 'Paste a TeraBox link, Diskwala link, Google Drive link, or direct MP4/M3U8 URL.');
      return;
    }
    setAddingStream(true);
    try {
      const hint = streamTitleInput.trim() || inferTitleFromUrl(rawUrl);
      const resolved = await resolveMobileStreamUrl(rawUrl, hint);
      const meta = await fetchMobileMetadata(
        resolved.title || hint,
        streamCategory === 'series' ? 'series' : 'movie'
      );
      await upsertMobileMedia(
        {
          title: meta?.title || resolved.title || hint,
          media_type: streamCategory === 'series' ? 'episode' : 'movie',
          category: streamCategory,
          stream_url: resolved.streamUrl,
          offline_uri: null,
          poster_url: meta?.poster_url || null,
          backdrop_url: meta?.backdrop_url || null,
          overview: meta?.overview || null,
          genres: meta?.genres || null,
          year: meta?.year || null,
          duration: 0,
        },
        activeProfileId
      );
      await reloadLibrary(activeProfileId);
      setStreamUrlInput('');
      setStreamTitleInput('');
      setShowAddModal(false);
    } catch (e: unknown) {
      Alert.alert('Could Not Add Stream', e instanceof Error ? e.message : 'Failed to resolve stream URL.');
    } finally {
      setAddingStream(false);
    }
  }, [activeProfileId, streamUrlInput, streamTitleInput, streamCategory, reloadLibrary]);

  const handleToggleMyList = useCallback(
    async (group: MobileGroupedItem) => {
      const next = !group.in_my_list;
      const ids = group.isSeries
        ? group.episodes.map((e) => e.id)
        : group.versions.map((v) => v.id);
      await toggleMobileMyList(ids, next);
      await reloadLibrary();
    },
    [reloadLibrary]
  );

  const handleDeleteGroup = useCallback(
    (group: MobileGroupedItem) => {
      const ids = group.isSeries
        ? group.episodes.map((e) => e.id)
        : group.versions.map((v) => v.id);
      const label = group.isSeries ? `${group.title} (${ids.length} episodes)` : group.title;
      Alert.alert('Remove Item', `Remove "${label}" from this profile?`, [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Remove',
          style: 'destructive',
          onPress: async () => {
            await deleteMobileMediaIds(ids);
            if (detailKey === group.key) setDetailKey(null);
            await reloadLibrary();
          },
        },
      ]);
    },
    [detailKey, reloadLibrary]
  );

  const downloadAndPlayTelegramItem = useCallback(
    async (item: MobileMediaItem, notice?: string) => {
      const controller = new AbortController();
      tgAbortRef.current = controller;
      setTgBufferingTitle(notice ? `${notice}\n${item.title}` : item.title);
      setTgBufferingPct(0);
      setTgBufferingBytes({ done: 0, total: 0 });
      try {
        const safeName = item.title.replace(/[^a-z0-9._-]+/gi, '_');
        const dest = `${FileSystem.documentDirectory}${safeName}_${item.id}.mp4`;
        const { downloadMobileTelegramVideo } = await import('./src/telegram');
        const localUri = await downloadMobileTelegramVideo(
          item.stream_url,
          dest,
          (pct, done, total) => {
            setTgBufferingPct(pct);
            setTgBufferingBytes({ done, total });
          },
          controller.signal
        );
        if (item.id > 0) {
          await saveMobileOfflineUri(item.id, localUri);
          await reloadLibrary();
        }
        setTgBufferingTitle(null);
        setPlayingItem({ ...item, offline_uri: localUri });
      } catch (e: unknown) {
        setTgBufferingTitle(null);
        const msg = e instanceof Error ? e.message : 'Could not fetch video.';
        if (msg !== 'CANCELLED') {
          Alert.alert('Telegram Playback Failed', msg);
        }
      } finally {
        tgAbortRef.current = null;
      }
    },
    [reloadLibrary]
  );

  const handlePlayItem = useCallback(
    async (item: MobileMediaItem) => {
      if (item.offline_uri || !item.stream_url?.startsWith('tg://')) {
        setTgFallbackItem(null);
        setPlayingItem(item);
        return;
      }
      // Mount PlayerModal immediately so user sees the Telegram connecting spinner right away
      activeStreamStopRef.current?.();
      activeStreamStopRef.current = null;
      setTgFallbackItem(item);
      setPlayingItem(item);
    },
    []
  );

  const filteredHome = useMemo(() => {
    if (homePill === 'all') return groupedLibrary;
    if (homePill === 'series') return groupedLibrary.filter((g) => g.isSeries || g.category === 'series');
    if (homePill === 'movies') return groupedLibrary.filter((g) => !g.isSeries && g.category === 'movie');
    if (homePill === 'anime') return groupedLibrary.filter((g) => g.category === 'anime');
    if (homePill === 'mylist') return groupedLibrary.filter((g) => g.in_my_list === 1);
    return groupedLibrary;
  }, [groupedLibrary, homePill]);

  const heroGroup = useMemo(() => {
    const withPoster = filteredHome.filter((g) => g.poster_url || g.backdrop_url);
    return withPoster[0] || filteredHome[0] || null;
  }, [filteredHome]);

  const continueWatching = useMemo(
    () => filteredHome.filter((g) => g.position > 5),
    [filteredHome]
  );
  const myListItems = useMemo(() => groupedLibrary.filter((g) => g.in_my_list === 1), [groupedLibrary]);
  const downloadedItems = useMemo(() => groupedLibrary.filter((g) => !!g.offline_uri), [groupedLibrary]);
  const moviesRow = useMemo(() => filteredHome.filter((g) => !g.isSeries && g.category === 'movie'), [filteredHome]);
  const seriesRow = useMemo(() => filteredHome.filter((g) => g.isSeries), [filteredHome]);
  const animeRow = useMemo(() => filteredHome.filter((g) => g.category === 'anime'), [filteredHome]);

  const collections = useMemo(() => {
    const map = new Map<string, MobileGroupedItem[]>();
    const addTo = (key: string, g: MobileGroupedItem) => {
      const list = map.get(key) || [];
      if (!list.some((x) => x.key === g.key)) list.push(g);
      map.set(key, list);
    };

    for (const g of groupedLibrary) {
      if (g.category === 'anime') addTo('Anime', g);
      else if (g.isSeries) addTo('TV Shows', g);
      else addTo('Movies', g);

      if (g.offline_uri) addTo('Downloaded', g);

      if (g.genres) {
        const parts = g.genres.split(',').map((x) => x.trim()).filter(Boolean);
        for (const genre of parts.slice(0, 2)) {
          addTo(genre, g);
        }
      }
    }

    return Array.from(map.entries())
      .map(([name, items]) => ({
        name,
        items,
        cover: items.find((i) => i.poster_url || i.backdrop_url)?.poster_url || items[0]?.backdrop_url || null,
      }))
      .sort((a, b) => b.items.length - a.items.length);
  }, [groupedLibrary]);

  const homeGenreRows = useMemo(
    () =>
      collections
        .filter(
          (c) =>
            !['Anime', 'TV Shows', 'Movies', 'Downloaded'].includes(c.name) &&
            c.items.length >= 2
        )
        .slice(0, 6),
    [collections]
  );

  const recentlyAddedRow = useMemo(() => groupedLibrary.slice(0, 16), [groupedLibrary]);

  const searchResults = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return groupedLibrary.slice(0, 24);
    const terms = q.split(/\s+/).filter(Boolean);
    return groupedLibrary.filter((g) => {
      const hay = `${g.title} ${g.genres || ''} ${g.overview || ''} ${g.year || ''} ${g.category}`.toLowerCase();
      return terms.every((t) => hay.includes(t));
    });
  }, [groupedLibrary, searchQuery]);

  const getSuggestions = useCallback(
    (group: MobileGroupedItem) => {
      const others = groupedLibrary.filter((g) => g.key !== group.key);
      const itemGenres = (group.genres || '').toLowerCase();
      return others
        .sort((a, b) => {
          const aSameCat = a.category === group.category ? 1 : 0;
          const bSameCat = b.category === group.category ? 1 : 0;
          const aGenre = itemGenres && a.genres && itemGenres.includes(a.genres.split(',')[0].trim().toLowerCase()) ? 1 : 0;
          const bGenre = itemGenres && b.genres && itemGenres.includes(b.genres.split(',')[0].trim().toLowerCase()) ? 1 : 0;
          return bSameCat + bGenre - (aSameCat + aGenre);
        })
        .slice(0, 9);
    },
    [groupedLibrary]
  );

  if (!ready) {
    return (
      <View style={styles.splash}>
        <ActivityIndicator size="large" color="#E50914" />
      </View>
    );
  }

  // STRICT PRIVACY GATE: Never render Home until splash ends AND a profile is unlocked!
  if (showSplash || !activeProfileId) {
    return (
      <SafeAreaView style={{ flex: 1, backgroundColor: '#0a0a0a', alignItems: 'center', justifyContent: 'center', padding: 24 }}>
        <StatusBar barStyle="light-content" />
        {showSplash ? (
          <Animated.View style={{ alignItems: 'center', justifyContent: 'center', opacity: splashOpacity }}>
            <View
              style={{
                position: 'absolute',
                width: 280,
                height: 280,
                borderRadius: 140,
                backgroundColor: 'rgba(229, 9, 20, 0.16)',
              }}
            />
            <Animated.Image
              source={require('./assets/icon.png')}
              style={{ width: 96, height: 96, borderRadius: 22, transform: [{ scale: splashLogoScale }] }}
            />
            <Animated.View
              style={{
                marginTop: 18,
                opacity: splashWordOpacity,
                transform: [{ translateY: splashWordY }],
                flexDirection: 'row',
              }}
            >
              <Text style={{ color: '#ffffff', fontSize: 34, fontWeight: '900', letterSpacing: -0.5 }}>Local</Text>
              <Text style={{ color: '#E50914', fontSize: 34, fontWeight: '900', letterSpacing: -0.5 }}>Binge</Text>
            </Animated.View>
          </Animated.View>
        ) : (
          <>
            <View style={{ position: 'absolute', top: 18, left: 20, flexDirection: 'row', alignItems: 'center' }}>
              <Text style={{ color: '#ffffff', fontSize: 22, fontWeight: '900', letterSpacing: -0.5 }}>Local</Text>
              <Text style={{ color: '#E50914', fontSize: 22, fontWeight: '900', letterSpacing: -0.5 }}>Binge</Text>
            </View>

            <Text style={{ color: '#fff', fontSize: 26, fontWeight: '700', marginBottom: 28 }}>Who&apos;s watching?</Text>

            <View style={{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', gap: 20, marginBottom: 28 }}>
              {profiles.map((p) => {
                const confirmDelete = () => {
                  if (profiles.length <= 1) return;
                  Alert.alert('Delete Profile', `Delete "${p.name}" and its local library?`, [
                    { text: 'Cancel', style: 'cancel' },
                    {
                      text: 'Delete',
                      style: 'destructive',
                      onPress: async () => {
                        await clearAllMobileMedia(p.id);
                        const next = profiles.filter((x) => x.id !== p.id);
                        setProfiles(next);
                        await setSetting('profiles_json', JSON.stringify(next));
                      },
                    },
                  ]);
                };
                return (
                  <TouchableOpacity
                    key={p.id}
                    style={{ alignItems: 'center', gap: 8 }}
                    onLongPress={confirmDelete}
                    onPress={() => {
                      if (manageProfiles) {
                        confirmDelete();
                        return;
                      }
                      if (p.pin) {
                        setPinPromptProfile(p);
                        setPinInput('');
                        setPinError('');
                      } else {
                        setActiveProfileId(p.id);
                      }
                    }}
                  >
                    <View
                      style={{
                        width: 88,
                        height: 88,
                        borderRadius: 12,
                        backgroundColor: p.color,
                        alignItems: 'center',
                        justifyContent: 'center',
                      }}
                    >
                      <Text style={{ color: '#fff', fontSize: 34, fontWeight: '900' }}>{p.name[0].toUpperCase()}</Text>
                      {p.pin ? (
                        <View style={{ position: 'absolute', bottom: 6, right: 6, backgroundColor: 'rgba(0,0,0,0.65)', borderRadius: 8, padding: 3 }}>
                          <Ionicons name="lock-closed" size={12} color="#fff" />
                        </View>
                      ) : null}
                      {p.isKids ? (
                        <View style={{ position: 'absolute', top: 6, left: 6, backgroundColor: 'rgba(0,0,0,0.65)', borderRadius: 4, paddingHorizontal: 5, paddingVertical: 1 }}>
                          <Text style={{ color: '#fff', fontSize: 9, fontWeight: '800' }}>KIDS</Text>
                        </View>
                      ) : null}
                      {manageProfiles && profiles.length > 1 ? (
                        <View style={{ position: 'absolute', top: -6, right: -6, backgroundColor: '#E50914', width: 22, height: 22, borderRadius: 11, alignItems: 'center', justifyContent: 'center', borderWidth: 1.5, borderColor: '#0a0a0a' }}>
                          <Ionicons name="close" size={14} color="#fff" />
                        </View>
                      ) : null}
                    </View>
                    <Text style={{ color: '#9ca3af', fontSize: 13, fontWeight: '600' }}>{p.name}</Text>
                  </TouchableOpacity>
                );
              })}

              <TouchableOpacity
                style={{ alignItems: 'center', gap: 8 }}
                onPress={() => {
                  setNewProfileName('');
                  setNewProfilePin('');
                  setNewProfileColor('#E50914');
                  setNewProfileIsKids(false);
                  setShowAddProfileModal(true);
                }}
              >
                <View
                  style={{
                    width: 88,
                    height: 88,
                    borderRadius: 12,
                    borderWidth: 1.5,
                    borderStyle: 'dashed',
                    borderColor: '#4b5563',
                    backgroundColor: '#1f1f1f',
                    alignItems: 'center',
                    justifyContent: 'center',
                  }}
                >
                  <Ionicons name="add" size={32} color="#9ca3af" />
                </View>
                <Text style={{ color: '#9ca3af', fontSize: 13, fontWeight: '600' }}>Add Profile</Text>
              </TouchableOpacity>
            </View>

            {pinPromptProfile ? (
              <View style={{ width: '100%', maxWidth: 280, backgroundColor: '#161616', padding: 16, borderRadius: 14, gap: 10, borderWidth: 1, borderColor: '#333' }}>
                <Text style={{ color: '#fff', fontWeight: '700', fontSize: 15, textAlign: 'center' }}>
                  Enter PIN for {pinPromptProfile.name}
                </Text>
                <TextInput
                  style={[styles.panelInput, { textAlign: 'center', fontSize: 20, letterSpacing: 8 }]}
                  placeholder="••••"
                  placeholderTextColor="#666"
                  keyboardType="numeric"
                  maxLength={4}
                  secureTextEntry
                  value={pinInput}
                  onChangeText={setPinInput}
                />
                {pinError ? <Text style={{ color: '#f87171', fontSize: 12, textAlign: 'center' }}>{pinError}</Text> : null}
                <View style={{ flexDirection: 'row', gap: 8 }}>
                  <TouchableOpacity
                    style={[styles.panelPrimaryBtn, { flex: 1, backgroundColor: '#262626' }]}
                    onPress={() => setPinPromptProfile(null)}
                  >
                    <Text style={styles.panelPrimaryText}>Cancel</Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={[styles.panelPrimaryBtn, { flex: 1 }]}
                    onPress={() => {
                      if (verifyProfilePin(pinPromptProfile, pinInput)) {
                        setActiveProfileId(pinPromptProfile.id);
                        setPinPromptProfile(null);
                      } else {
                        setPinError('Incorrect PIN');
                      }
                    }}
                  >
                    <Text style={styles.panelPrimaryText}>Unlock</Text>
                  </TouchableOpacity>
                </View>
              </View>
            ) : (
              <TouchableOpacity
                style={{
                  borderWidth: 1,
                  borderColor: manageProfiles ? '#E50914' : '#4b5563',
                  paddingHorizontal: 20,
                  paddingVertical: 9,
                  borderRadius: 4,
                }}
                onPress={() => setManageProfiles((v) => !v)}
              >
                <Text style={{ color: manageProfiles ? '#E50914' : '#9ca3af', fontSize: 12, fontWeight: '700', letterSpacing: 1.5 }}>
                  {manageProfiles ? 'DONE' : 'MANAGE PROFILES'}
                </Text>
              </TouchableOpacity>
            )}

            <Modal
              visible={showAddProfileModal}
              transparent
              animationType="fade"
              onRequestClose={() => setShowAddProfileModal(false)}
            >
              <View style={{ flex: 1, backgroundColor: 'rgba(0,0,0,0.82)', alignItems: 'center', justifyContent: 'center', padding: 20 }}>
                <View style={{ width: '100%', maxWidth: 380, backgroundColor: '#141414', borderRadius: 16, padding: 22, borderWidth: 1, borderColor: '#262626' }}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 18 }}>
                    <Text style={{ color: '#fff', fontSize: 20, fontWeight: '800' }}>Add Profile</Text>
                    <TouchableOpacity
                      style={{ width: 32, height: 32, borderRadius: 16, backgroundColor: '#262626', alignItems: 'center', justifyContent: 'center' }}
                      onPress={() => setShowAddProfileModal(false)}
                    >
                      <Ionicons name="close" size={18} color="#d4d4d8" />
                    </TouchableOpacity>
                  </View>

                  <Text style={{ color: '#9ca3af', fontSize: 12, fontWeight: '600', marginBottom: 6 }}>Profile Name</Text>
                  <TextInput
                    style={{
                      backgroundColor: '#1f1f1f',
                      color: '#fff',
                      borderRadius: 8,
                      borderWidth: 1.5,
                      borderColor: '#E50914',
                      paddingHorizontal: 14,
                      paddingVertical: 10,
                      fontSize: 14,
                      marginBottom: 16,
                    }}
                    placeholder="e.g. Vivek"
                    placeholderTextColor="#6b7280"
                    value={newProfileName}
                    onChangeText={setNewProfileName}
                    autoFocus
                  />

                  <Text style={{ color: '#9ca3af', fontSize: 12, fontWeight: '600', marginBottom: 8 }}>Avatar Color</Text>
                  <View style={{ flexDirection: 'row', gap: 10, marginBottom: 18 }}>
                    {['#E50914', '#2563eb', '#22c55e', '#f59e0b', '#8b5cf6', '#ec4899'].map((col) => (
                      <TouchableOpacity
                        key={col}
                        onPress={() => setNewProfileColor(col)}
                        style={{
                          width: 34,
                          height: 34,
                          borderRadius: 8,
                          backgroundColor: col,
                          borderWidth: newProfileColor === col ? 2.5 : 0,
                          borderColor: '#ffffff',
                        }}
                      />
                    ))}
                  </View>

                  <Text style={{ color: '#9ca3af', fontSize: 12, fontWeight: '600', marginBottom: 6 }}>Optional 4-Digit PIN</Text>
                  <TextInput
                    style={{
                      backgroundColor: '#1f1f1f',
                      color: '#fff',
                      borderRadius: 8,
                      borderWidth: 1,
                      borderColor: '#3f3f46',
                      paddingHorizontal: 14,
                      paddingVertical: 10,
                      fontSize: 14,
                      marginBottom: 16,
                    }}
                    placeholder="Leave blank for no PIN"
                    placeholderTextColor="#6b7280"
                    keyboardType="numeric"
                    maxLength={4}
                    secureTextEntry
                    value={newProfilePin}
                    onChangeText={setNewProfilePin}
                  />

                  <TouchableOpacity
                    style={{ flexDirection: 'row', alignItems: 'center', gap: 10, marginBottom: 20 }}
                    onPress={() => setNewProfileIsKids((v) => !v)}
                  >
                    <View
                      style={{
                        width: 18,
                        height: 18,
                        borderRadius: 4,
                        borderWidth: 1.5,
                        borderColor: newProfileIsKids ? '#E50914' : '#d4d4d8',
                        backgroundColor: newProfileIsKids ? '#E50914' : '#ffffff',
                        alignItems: 'center',
                        justifyContent: 'center',
                      }}
                    >
                      {newProfileIsKids ? <Ionicons name="checkmark" size={13} color="#fff" /> : null}
                    </View>
                    <Text style={{ color: '#d4d4d8', fontSize: 13, fontWeight: '600' }}>
                      Kids Profile (Anime &amp; Family-friendly filter)
                    </Text>
                  </TouchableOpacity>

                  <TouchableOpacity
                    style={{
                      backgroundColor: '#E50914',
                      borderRadius: 8,
                      paddingVertical: 13,
                      alignItems: 'center',
                    }}
                    onPress={async () => {
                      const n = newProfileName.trim();
                      if (!n) {
                        Alert.alert('Profile Name', 'Please enter a profile name.');
                        return;
                      }
                      const cleanPin = newProfilePin.replace(/\D/g, '').slice(0, 4);
                      const nextProfile: MobileProfile = {
                        id: String(Date.now()),
                        name: n,
                        color: newProfileColor,
                        pin: cleanPin || undefined,
                        isKids: newProfileIsKids || undefined,
                      };
                      const nextList = [...profiles, nextProfile];
                      setProfiles(nextList);
                      await setSetting('profiles_json', JSON.stringify(nextList));
                      setNewProfileName('');
                      setNewProfilePin('');
                      setNewProfileIsKids(false);
                      setShowAddProfileModal(false);
                      setManageProfiles(false);
                      setActiveProfileId(nextProfile.id);
                    }}
                  >
                    <Text style={{ color: '#fff', fontSize: 14, fontWeight: '800' }}>Create Profile</Text>
                  </TouchableOpacity>
                </View>
              </View>
            </Modal>
          </>
        )}
      </SafeAreaView>
    );
  }

  const renderPosterRow = (title: string, items: MobileGroupedItem[], showProgress = false) => {
    if (items.length === 0) return null;
    return (
      <View style={styles.rowSection}>
        <Text style={styles.rowTitle}>{title}</Text>
        <FlatList
          horizontal
          showsHorizontalScrollIndicator={false}
          data={items}
          keyExtractor={(i) => i.key}
          contentContainerStyle={{ paddingHorizontal: 16, gap: 10 }}
          renderItem={({ item }) => {
            const img = item.poster_url || item.backdrop_url;
            const pct = showProgress && item.duration > 0 ? Math.min(1, item.position / item.duration) : 0;
            return (
              <TouchableOpacity
                style={styles.posterCard}
                activeOpacity={0.85}
                onPress={() => setDetailKey(item.key)}
                onLongPress={() => handleDeleteGroup(item)}
              >
                {img ? (
                  <Image source={{ uri: img }} style={styles.posterImage} />
                ) : (
                  <View style={[styles.posterImage, styles.posterFallback]}>
                    <Ionicons name="film-outline" size={26} color="#555" />
                    <Text style={styles.posterFallbackText} numberOfLines={2}>
                      {item.title}
                    </Text>
                  </View>
                )}
                {item.isSeries && (
                  <View style={styles.epCountBadge}>
                    <Text style={styles.epCountText}>{item.episodes.length} EP</Text>
                  </View>
                )}
                {item.offline_uri && (
                  <View style={styles.offlineBadge}>
                    <Ionicons name="checkmark-circle" size={14} color="#22c55e" />
                  </View>
                )}
                {pct > 0 && (
                  <View style={styles.progressTrack}>
                    <View style={[styles.progressFill, { width: `${Math.round(pct * 100)}%` }]} />
                  </View>
                )}
              </TouchableOpacity>
            );
          }}
        />
      </View>
    );
  };

  return (
    <SafeAreaView style={styles.container} edges={['top']}>
      <StatusBar barStyle="light-content" />

      {/* HOME TAB */}
      {tab === 'home' && (
        <ScrollView
          style={{ flex: 1 }}
          contentContainerStyle={{ paddingBottom: 110 }}
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={handleRefresh} tintColor="#E50914" />}
        >
          {/* Top Bar */}
          <View style={styles.topBar}>
            <View style={styles.brandLeft}>
              <Image source={require('./assets/icon.png')} style={styles.logoBadge} />
              <Text style={styles.topTitle}>Home</Text>
            </View>
            <View style={styles.topActions}>
              {(tgBusy || tgScanStatus) && (
                <TouchableOpacity style={styles.topIconBtn} onPress={() => setShowScanModal(true)}>
                  <Ionicons name="sync" size={21} color={tgBusy ? '#E50914' : '#46d369'} />
                </TouchableOpacity>
              )}
              <TouchableOpacity style={styles.topIconBtn} onPress={() => setShowPrivateModal(true)}>
                <Ionicons name="lock-closed-outline" size={20} color="#e50914" />
              </TouchableOpacity>
              <TouchableOpacity style={styles.topIconBtn} onPress={() => setShowMyCloudModal(true)}>
                <Ionicons name="cloud-outline" size={21} color="#38bdf8" />
              </TouchableOpacity>
              <TouchableOpacity style={styles.topIconBtn} onPress={() => setShowTelegramModal(true)}>
                <Ionicons name="paper-plane-outline" size={21} color="#fff" />
              </TouchableOpacity>
              <TouchableOpacity style={styles.topIconBtn} onPress={() => setShowAddModal(true)}>
                <Ionicons name="add-circle-outline" size={22} color="#fff" />
              </TouchableOpacity>
              <TouchableOpacity style={styles.topIconBtn} onPress={() => setShowSettingsModal(true)}>
                <Ionicons name="settings-outline" size={21} color="#fff" />
              </TouchableOpacity>
              <TouchableOpacity
                style={{
                  width: 28,
                  height: 28,
                  borderRadius: 6,
                  backgroundColor: activeProfile?.color || '#E50914',
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
                onPress={() => {
                  setLibrary([]);
                  setActiveProfileId(null);
                }}
              >
                <Text style={{ color: '#fff', fontWeight: '800', fontSize: 13 }}>
                  {(activeProfile?.name || 'V')[0].toUpperCase()}
                </Text>
              </TouchableOpacity>
            </View>
          </View>

          {/* Filter Pills */}
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.pillsRow}
          >
            {(
              [
                { id: 'all', label: 'All' },
                { id: 'series', label: 'Shows' },
                { id: 'movies', label: 'Movies' },
                { id: 'anime', label: 'Anime' },
                { id: 'mylist', label: 'My List' },
              ] as { id: HomePill; label: string }[]
            ).map((p) => {
              const active = homePill === p.id;
              return (
                <TouchableOpacity
                  key={p.id}
                  style={[styles.pill, active && styles.pillActive]}
                  onPress={() => setHomePill(p.id)}
                >
                  <Text style={[styles.pillText, active && styles.pillTextActive]}>{p.label}</Text>
                </TouchableOpacity>
              );
            })}
          </ScrollView>

          {/* Featured Poster Hero Card */}
          {heroGroup ? (
            <TouchableOpacity
              style={styles.heroCard}
              activeOpacity={0.92}
              onPress={() => setDetailKey(heroGroup.key)}
            >
              {heroGroup.poster_url || heroGroup.backdrop_url ? (
                <>
                  <Image
                    source={{ uri: (heroGroup.poster_url || heroGroup.backdrop_url)! }}
                    style={[StyleSheet.absoluteFill, { opacity: 0.35 }]}
                    resizeMode="cover"
                    blurRadius={24}
                  />
                  <Image
                    source={{ uri: (heroGroup.poster_url || heroGroup.backdrop_url)! }}
                    style={styles.heroImage}
                  />
                </>
              ) : (
                <View style={[styles.heroImage, styles.heroFallback]}>
                  <Ionicons name="film" size={48} color="#444" />
                </View>
              )}
              <LinearGradient
                colors={['rgba(0,0,0,0.05)', 'rgba(0,0,0,0.35)', 'rgba(10,10,10,0.95)']}
                style={styles.heroGradient}
              >
                <Text style={styles.heroTitle} numberOfLines={2}>
                  {heroGroup.title}
                </Text>
                <Text style={styles.heroMeta} numberOfLines={1}>
                  {[
                    heroGroup.year,
                    heroGroup.genres?.split(',').slice(0, 3).join(' • '),
                    heroGroup.isSeries ? `${heroGroup.episodes.length} Episodes` : null,
                  ]
                    .filter(Boolean)
                    .join(' • ') || heroGroup.category.toUpperCase()}
                </Text>
                <View style={styles.heroButtons}>
                  <TouchableOpacity
                    style={styles.heroPlayBtn}
                    onPress={() => handlePlayItem(heroGroup.primaryItem)}
                  >
                    <Ionicons name="play" size={18} color="#000" />
                    <Text style={styles.heroPlayText}>Play</Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={styles.heroListBtn}
                    onPress={() => handleToggleMyList(heroGroup)}
                  >
                    <Ionicons name={heroGroup.in_my_list ? 'checkmark' : 'add'} size={18} color="#fff" />
                    <Text style={styles.heroListText}>
                      {heroGroup.in_my_list ? 'In My List' : 'My List'}
                    </Text>
                  </TouchableOpacity>
                </View>
              </LinearGradient>
            </TouchableOpacity>
          ) : (
            <View style={styles.emptyHero}>
              <Ionicons name="film-outline" size={46} color="#555" />
              <Text style={styles.emptyHeroTitle}>Welcome, {activeProfile?.name || 'Viewer'}</Text>
              <Text style={styles.emptyHeroSub}>
                Connect your Telegram channels, scan local phone folders, or add TeraBox / Drive / direct streams.
              </Text>
              <View style={styles.emptyActions}>
                <TouchableOpacity style={styles.emptyPrimaryBtn} onPress={() => setShowTelegramModal(true)}>
                  <Ionicons name="paper-plane" size={17} color="#000" />
                  <Text style={styles.emptyPrimaryText}>Connect Telegram</Text>
                </TouchableOpacity>
                <TouchableOpacity style={styles.emptySecondaryBtn} onPress={handleScanLocalFolder}>
                  <Ionicons name="folder-open" size={17} color="#fff" />
                  <Text style={styles.emptySecondaryText}>Local Folder</Text>
                </TouchableOpacity>
              </View>
            </View>
          )}

          {/* Rows (All) or 3-column Grid (Movies / Series / Anime / My List) */}
          {homePill === 'all' ? (
            <>
              {renderPosterRow('Continue Watching', continueWatching, true)}
              {renderPosterRow('Recently Added', recentlyAddedRow)}
              {renderPosterRow('My List', myListItems)}
              {renderPosterRow('TV Shows', seriesRow)}
              {renderPosterRow('Movies', moviesRow)}
              {renderPosterRow('Anime', animeRow)}
              {renderPosterRow('Downloaded for Offline', downloadedItems)}
              {homeGenreRows.map((genre) => (
                <React.Fragment key={genre.name}>
                  {renderPosterRow(genre.name, genre.items)}
                </React.Fragment>
              ))}
            </>
          ) : (
            <>
              {renderPosterRow('Continue Watching', continueWatching, true)}
              <View style={{ paddingHorizontal: 14, paddingTop: 4 }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 10, gap: 8 }}>
                  <Text style={styles.rowTitle}>
                    {homePill === 'movies'
                      ? `All Movies (${filteredHome.length})`
                      : homePill === 'series'
                        ? `All Series (${filteredHome.length})`
                        : homePill === 'anime'
                          ? `All Anime (${filteredHome.length})`
                          : `My List (${filteredHome.length})`}
                  </Text>
                  <View style={{ flexDirection: 'row', gap: 6 }}>
                    <TouchableOpacity
                      style={[styles.moodChip, { paddingVertical: 5, paddingHorizontal: 10 }]}
                      onPress={cycleSortOrder}
                    >
                      <Text style={{ color: '#e5e5e5', fontSize: 11.5, fontWeight: '600' }}>{sortLabel}</Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                      style={[
                        styles.moodChip,
                        { paddingVertical: 5, paddingHorizontal: 10 },
                        selectMode && { backgroundColor: '#e50914', borderColor: '#e50914' },
                      ]}
                      onPress={() => {
                        setSelectMode((v) => !v);
                        setSelectedGroupKeys([]);
                      }}
                    >
                      <Text style={{ color: '#fff', fontSize: 11.5, fontWeight: '700' }}>
                        {selectMode ? 'Cancel' : 'Select'}
                      </Text>
                    </TouchableOpacity>
                  </View>
                </View>

                {selectMode && selectedGroupKeys.length > 0 && (
                  <View style={{ flexDirection: 'row', gap: 8, marginBottom: 10 }}>
                    <TouchableOpacity
                      style={[styles.panelPrimaryBtn, { flex: 1, paddingVertical: 8, backgroundColor: '#262626' }]}
                      onPress={handleBulkMoveMobile}
                    >
                      <Text style={styles.panelPrimaryText}>Move ({selectedGroupKeys.length})</Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                      style={[styles.panelPrimaryBtn, { flex: 1, paddingVertical: 8 }]}
                      onPress={handleBulkDeleteMobile}
                    >
                      <Text style={styles.panelPrimaryText}>Delete ({selectedGroupKeys.length})</Text>
                    </TouchableOpacity>
                  </View>
                )}

                {filteredHome.length === 0 ? (
                  <Text style={styles.emptySmall}>No items in this category yet.</Text>
                ) : (
                  <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
                    {sortGroups(filteredHome).map((item) => {
                      const isSel = selectedGroupKeys.includes(item.key);
                      return (
                        <TouchableOpacity
                          key={item.key}
                          style={[
                            styles.gridPosterItem,
                            isSel && { borderWidth: 2, borderColor: '#e50914' },
                          ]}
                          onPress={() =>
                            selectMode ? toggleGroupSelection(item.key) : setDetailKey(item.key)
                          }
                          onLongPress={() => {
                            if (!selectMode) {
                              setSelectMode(true);
                              setSelectedGroupKeys([item.key]);
                            } else {
                              toggleGroupSelection(item.key);
                            }
                          }}
                        >
                          {item.poster_url || item.backdrop_url ? (
                            <Image
                              source={{ uri: (item.poster_url || item.backdrop_url)! }}
                              style={styles.gridPosterImg}
                            />
                          ) : (
                            <View style={[styles.gridPosterImg, styles.posterFallback]}>
                              <Text style={styles.posterFallbackText} numberOfLines={2}>
                                {item.title}
                              </Text>
                            </View>
                          )}
                          {item.isSeries && (
                            <View style={styles.epCountBadge}>
                              <Text style={styles.epCountText}>{item.episodes.length} EP</Text>
                            </View>
                          )}
                          {selectMode && (
                            <View style={{ position: 'absolute', top: 6, right: 6, backgroundColor: 'rgba(0,0,0,0.6)', borderRadius: 4 }}>
                              <Ionicons
                                name={isSel ? 'checkbox' : 'square-outline'}
                                size={18}
                                color={isSel ? '#e50914' : '#fff'}
                              />
                            </View>
                          )}
                        </TouchableOpacity>
                      );
                    })}
                  </View>
                )}
              </View>
            </>
          )}
        </ScrollView>
      )}

      {/* COLLECTIONS TAB */}
      {tab === 'collections' && (
        <View style={{ flex: 1 }}>
          <View style={styles.collectionsHeader}>
            <TouchableOpacity
              style={[styles.segBtn, collectionsMode === 'all' && styles.segBtnActive]}
              onPress={() => {
                setCollectionsMode('all');
                setSelectedCollection(null);
              }}
            >
              <Text style={[styles.segText, collectionsMode === 'all' && styles.segTextActive]}>All</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[styles.segBtn, collectionsMode === 'collections' && styles.segBtnActive]}
              onPress={() => {
                setCollectionsMode('collections');
                setSelectedCollection(null);
              }}
            >
              <Text style={[styles.segText, collectionsMode === 'collections' && styles.segTextActive]}>
                Collections
              </Text>
            </TouchableOpacity>
          </View>

          {selectedCollection ? (
            <View style={{ flex: 1 }}>
              <TouchableOpacity
                style={styles.backCollectionBtn}
                onPress={() => setSelectedCollection(null)}
              >
                <Ionicons name="arrow-back" size={20} color="#fff" />
                <Text style={styles.backCollectionTitle}>{selectedCollection}</Text>
              </TouchableOpacity>
              <FlatList
                key="selected-grid-3"
                data={collections.find((c) => c.name === selectedCollection)?.items || []}
                numColumns={3}
                keyExtractor={(i) => i.key}
                contentContainerStyle={{ padding: 14, paddingBottom: 110, gap: 10 }}
                columnWrapperStyle={{ gap: 10 }}
                renderItem={({ item }) => (
                  <TouchableOpacity
                    style={styles.gridPosterItem}
                    onPress={() => setDetailKey(item.key)}
                    onLongPress={() => handleDeleteGroup(item)}
                  >
                    {item.poster_url || item.backdrop_url ? (
                      <Image
                        source={{ uri: (item.poster_url || item.backdrop_url)! }}
                        style={styles.gridPosterImg}
                      />
                    ) : (
                      <View style={[styles.gridPosterImg, styles.posterFallback]}>
                        <Text style={styles.posterFallbackText} numberOfLines={2}>
                          {item.title}
                        </Text>
                      </View>
                    )}
                    {item.isSeries && (
                      <View style={styles.epCountBadge}>
                        <Text style={styles.epCountText}>{item.episodes.length} EP</Text>
                      </View>
                    )}
                  </TouchableOpacity>
                )}
              />
            </View>
          ) : collectionsMode === 'all' ? (
            <FlatList
              key="all-grid-3"
              data={sortGroups(groupedLibrary)}
              numColumns={3}
              keyExtractor={(i) => i.key}
              contentContainerStyle={{ padding: 14, paddingBottom: 110, gap: 10 }}
              columnWrapperStyle={{ gap: 10 }}
              ListHeaderComponent={
                <View style={{ gap: 8, marginBottom: 4 }}>
                  <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                    <TouchableOpacity
                      style={[styles.moodChip, { paddingVertical: 5, paddingHorizontal: 10 }]}
                      onPress={cycleSortOrder}
                    >
                      <Text style={{ color: '#e5e5e5', fontSize: 11.5, fontWeight: '600' }}>{sortLabel}</Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                      style={[
                        styles.moodChip,
                        { paddingVertical: 5, paddingHorizontal: 10 },
                        selectMode && { backgroundColor: '#e50914', borderColor: '#e50914' },
                      ]}
                      onPress={() => {
                        setSelectMode((v) => !v);
                        setSelectedGroupKeys([]);
                      }}
                    >
                      <Text style={{ color: '#fff', fontSize: 11.5, fontWeight: '700' }}>
                        {selectMode ? 'Cancel' : 'Select'}
                      </Text>
                    </TouchableOpacity>
                  </View>
                  {selectMode && selectedGroupKeys.length > 0 && (
                    <View style={{ flexDirection: 'row', gap: 8 }}>
                      <TouchableOpacity
                        style={[styles.panelPrimaryBtn, { flex: 1, paddingVertical: 8, backgroundColor: '#262626' }]}
                        onPress={handleBulkMoveMobile}
                      >
                        <Text style={styles.panelPrimaryText}>Move ({selectedGroupKeys.length})</Text>
                      </TouchableOpacity>
                      <TouchableOpacity
                        style={[styles.panelPrimaryBtn, { flex: 1, paddingVertical: 8 }]}
                        onPress={handleBulkDeleteMobile}
                      >
                        <Text style={styles.panelPrimaryText}>Delete ({selectedGroupKeys.length})</Text>
                      </TouchableOpacity>
                    </View>
                  )}
                </View>
              }
              ListEmptyComponent={
                <Text style={styles.emptySmall}>No media yet. Connect Telegram or scan a phone folder.</Text>
              }
              renderItem={({ item }) => {
                const isSel = selectedGroupKeys.includes(item.key);
                return (
                <TouchableOpacity
                  style={[styles.gridPosterItem, isSel && { borderWidth: 2, borderColor: '#e50914' }]}
                  onPress={() => (selectMode ? toggleGroupSelection(item.key) : setDetailKey(item.key))}
                  onLongPress={() => {
                    if (!selectMode) {
                      setSelectMode(true);
                      setSelectedGroupKeys([item.key]);
                    } else {
                      toggleGroupSelection(item.key);
                    }
                  }}
                >
                  {item.poster_url || item.backdrop_url ? (
                    <Image
                      source={{ uri: (item.poster_url || item.backdrop_url)! }}
                      style={styles.gridPosterImg}
                    />
                  ) : (
                    <View style={[styles.gridPosterImg, styles.posterFallback]}>
                      <Text style={styles.posterFallbackText} numberOfLines={2}>
                        {item.title}
                      </Text>
                    </View>
                  )}
                  {selectMode && (
                    <View style={{ position: 'absolute', top: 6, right: 6, backgroundColor: 'rgba(0,0,0,0.6)', borderRadius: 4 }}>
                      <Ionicons
                        name={isSel ? 'checkbox' : 'square-outline'}
                        size={18}
                        color={isSel ? '#e50914' : '#fff'}
                      />
                    </View>
                  )}
                  {item.isSeries && (
                    <View style={styles.epCountBadge}>
                      <Text style={styles.epCountText}>{item.episodes.length} EP</Text>
                    </View>
                  )}
                </TouchableOpacity>
                );
              }}
            />
          ) : (
            <FlatList
              key="collections-grid-2"
              data={collections}
              numColumns={2}
              keyExtractor={(c) => c.name}
              contentContainerStyle={{ padding: 14, paddingBottom: 110, gap: 12 }}
              columnWrapperStyle={{ gap: 12 }}
              ListEmptyComponent={
                <Text style={styles.emptySmall}>Collections appear automatically as you add media.</Text>
              }
              renderItem={({ item }) => (
                <TouchableOpacity
                  style={styles.collectionCard}
                  activeOpacity={0.88}
                  onPress={() => setSelectedCollection(item.name)}
                >
                  {item.cover ? (
                    <Image source={{ uri: item.cover }} style={styles.collectionImage} />
                  ) : (
                    <View style={[styles.collectionImage, { backgroundColor: '#1f1f1f' }]} />
                  )}
                  <LinearGradient
                    colors={['transparent', 'rgba(0,0,0,0.88)']}
                    style={styles.collectionGrad}
                  >
                    <Text style={styles.collectionTitle} numberOfLines={1}>
                      {item.name}
                    </Text>
                    <Text style={styles.collectionCount}>
                      {item.items.length} {item.items.length === 1 ? 'title' : 'titles'}
                    </Text>
                  </LinearGradient>
                </TouchableOpacity>
              )}
            />
          )}
        </View>
      )}

      {/* SEARCH TAB */}
      {tab === 'search' && (
        <View style={{ flex: 1 }}>
          <View style={styles.searchBarWrap}>
            <Ionicons name="search" size={18} color="#888" />
            <TextInput
              style={styles.searchInput}
              placeholder="Search titles, genres, or mood/plot..."
              placeholderTextColor="#777"
              value={searchQuery}
              onChangeText={setSearchQuery}
              returnKeyType="search"
            />
            {searchQuery.length > 0 && (
              <TouchableOpacity onPress={() => setSearchQuery('')}>
                <Ionicons name="close-circle" size={18} color="#888" />
              </TouchableOpacity>
            )}
          </View>

          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            style={{ maxHeight: 42 }}
            contentContainerStyle={{ paddingHorizontal: 16, gap: 8, alignItems: 'center' }}
          >
            {MOOD_CHIPS.map((chip) => (
              <TouchableOpacity
                key={chip}
                style={styles.moodChip}
                onPress={() => setSearchQuery(chip)}
              >
                <Text style={styles.moodChipText}>{chip}</Text>
              </TouchableOpacity>
            ))}
          </ScrollView>

          <FlatList
            data={searchResults}
            keyExtractor={(i) => i.key}
            contentContainerStyle={{ padding: 16, paddingBottom: 110, gap: 12 }}
            ListEmptyComponent={
              <Text style={styles.emptySmall}>No local matches for &quot;{searchQuery}&quot;.</Text>
            }
            ListFooterComponent={
              searchQuery.trim().length >= 2 && tgStatus.connected ? (
                <View style={{ marginTop: 12, gap: 10 }}>
                  <TouchableOpacity
                    style={[styles.panelPrimaryBtn, { backgroundColor: '#1d4ed8' }]}
                    disabled={tgSearching}
                    onPress={async () => {
                      setTgSearching(true);
                      try {
                        const { searchMobileTelegramChannels } = await import('./src/telegram');
                        const hits = await searchMobileTelegramChannels(searchQuery);
                        setTgSearchHits(hits);
                      } catch {
                        setTgSearchHits([]);
                      } finally {
                        setTgSearching(false);
                      }
                    }}
                  >
                    {tgSearching ? (
                      <ActivityIndicator size="small" color="#fff" />
                    ) : (
                      <Ionicons name="paper-plane" size={16} color="#fff" />
                    )}
                    <Text style={styles.panelPrimaryText}>
                      {tgSearching ? 'Searching Telegram Channels...' : `Search Telegram for "${searchQuery.trim()}"`}
                    </Text>
                  </TouchableOpacity>

                  {tgSearchHits.length > 0 && (
                    <Text style={{ color: '#9ca3af', fontSize: 12.5, fontWeight: '700' }}>
                      Available on Telegram ({tgSearchHits.length})
                    </Text>
                  )}

                  {tgSearchHits.map((hit) => (
                    <View key={`${hit.channelTarget}-${hit.entry.msgId}`} style={styles.searchRow}>
                      {hit.entry.thumbBase64 ? (
                        <Image source={{ uri: hit.entry.thumbBase64 }} style={styles.searchThumb} />
                      ) : (
                        <View style={[styles.searchThumb, styles.posterFallback]}>
                          <Ionicons name="paper-plane-outline" size={20} color="#2AABEE" />
                        </View>
                      )}
                      <View style={{ flex: 1 }}>
                        <Text style={styles.searchRowTitle} numberOfLines={1}>
                          {hit.entry.title}
                        </Text>
                        <Text style={styles.searchRowMeta} numberOfLines={1}>
                          {hit.channelTitle} • {hit.entry.quality ? `${hit.entry.quality}p` : 'HD'}
                        </Text>
                      </View>
                      <TouchableOpacity
                        style={{ backgroundColor: '#2AABEE', paddingHorizontal: 12, paddingVertical: 7, borderRadius: 999 }}
                        disabled={tgSearchFetchingId === hit.entry.msgId}
                        onPress={async () => {
                          setTgSearchFetchingId(hit.entry.msgId);
                          try {
                            const { importMobileTelegramEntries } = await import('./src/telegram');
                            await importMobileTelegramEntries(
                              hit.channelTarget,
                              [hit.entry],
                              'auto',
                              activeProfileId || '1'
                            );
                            await reloadLibrary(activeProfileId || '1');
                            Alert.alert('Added', `"${hit.entry.title}" added to your library.`);
                          } finally {
                            setTgSearchFetchingId(null);
                          }
                        }}
                      >
                        <Text style={styles.panelPrimaryText}>
                          {tgSearchFetchingId === hit.entry.msgId ? '...' : 'Fetch'}
                        </Text>
                      </TouchableOpacity>
                    </View>
                  ))}
                </View>
              ) : undefined
            }
            renderItem={({ item }) => (
              <TouchableOpacity
                style={styles.searchRow}
                onPress={() => setDetailKey(item.key)}
                onLongPress={() => handleDeleteGroup(item)}
              >
                {item.poster_url || item.backdrop_url ? (
                  <Image
                    source={{ uri: (item.poster_url || item.backdrop_url)! }}
                    style={styles.searchThumb}
                  />
                ) : (
                  <View style={[styles.searchThumb, styles.posterFallback]}>
                    <Ionicons name="film-outline" size={20} color="#555" />
                  </View>
                )}
                <View style={{ flex: 1 }}>
                  <Text style={styles.searchRowTitle} numberOfLines={1}>
                    {item.title}
                  </Text>
                  <Text style={styles.searchRowMeta} numberOfLines={1}>
                    {[
                      item.year,
                      item.isSeries ? `${item.episodes.length} Episodes` : item.category.toUpperCase(),
                      item.genres,
                    ]
                      .filter(Boolean)
                      .join(' • ')}
                  </Text>
                </View>
                <TouchableOpacity
                  style={styles.searchPlayBtn}
                  onPress={() => handlePlayItem(item.primaryItem)}
                >
                  <Ionicons name="play-circle" size={32} color="#fff" />
                </TouchableOpacity>
              </TouchableOpacity>
            )}
          />
        </View>
      )}

      {/* MY LOCALBINGE TAB */}
      {tab === 'mylocalbinge' && (
        <ScrollView style={{ flex: 1 }} contentContainerStyle={{ padding: 16, paddingBottom: 120, gap: 16 }}>
          <View style={styles.profileHeader}>
            <Image source={require('./assets/icon.png')} style={styles.profileAvatar} />
            <View style={{ flex: 1 }}>
              <Text style={styles.profileName}>{activeProfile?.name || 'My LocalBinge'}</Text>
              <Text style={styles.profileSub}>
                {groupedLibrary.length} titles ({library.length} files) • {downloadedItems.length} offline
              </Text>
            </View>
            <TouchableOpacity style={styles.addBtnSmall} onPress={() => setShowAddModal(true)}>
              <Ionicons name="add" size={20} color="#000" />
              <Text style={styles.addBtnSmallText}>Add</Text>
            </TouchableOpacity>
          </View>

          {/* Library Counts (Movies, Series, Anime, Total Files) */}
          <View style={{ flexDirection: 'row', gap: 8 }}>
            {[
              { label: 'Movies', val: groupedLibrary.filter((g) => !g.isSeries && g.category === 'movie').length },
              { label: 'Series', val: groupedLibrary.filter((g) => g.isSeries).length },
              { label: 'Anime', val: groupedLibrary.filter((g) => g.category === 'anime').length },
              { label: 'Files', val: library.length },
            ].map((stat) => (
              <View
                key={stat.label}
                style={{
                  flex: 1,
                  backgroundColor: '#141414',
                  borderRadius: 10,
                  paddingVertical: 10,
                  alignItems: 'center',
                  borderWidth: 1,
                  borderColor: 'rgba(255,255,255,0.08)',
                }}
              >
                <Text style={{ color: '#fff', fontSize: 18, fontWeight: '800' }}>{stat.val}</Text>
                <Text style={{ color: '#9ca3af', fontSize: 11 }}>{stat.label}</Text>
              </View>
            ))}
          </View>

          {/* Quick Actions: Telegram + Local Phone Folders */}
          <View style={{ flexDirection: 'row', gap: 10 }}>
            <TouchableOpacity
              style={[styles.panelPrimaryBtn, { flex: 1 }]}
              onPress={() => setShowTelegramModal(true)}
            >
              <Ionicons name="paper-plane" size={17} color="#fff" />
              <Text style={styles.panelPrimaryText}>Telegram</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[styles.panelPrimaryBtn, { flex: 1, backgroundColor: '#262626' }]}
              onPress={handleScanLocalFolder}
            >
              <Ionicons name="folder-open" size={17} color="#fff" />
              <Text style={styles.panelPrimaryText}>Local Folder</Text>
            </TouchableOpacity>
          </View>

          {/* Offline Downloads (Active + Completed) */}
          <View style={styles.panelCard}>
            <View style={styles.panelHeader}>
              <Ionicons name="download" size={20} color="#22c55e" />
              <Text style={styles.panelTitle}>
                Offline Downloads ({downloadedItems.length}{activeDownloads.length > 0 ? ` • ${activeDownloads.length} active` : ''})
              </Text>
            </View>
            {activeDownloads.map((dl) => (
              <View key={dl.id} style={[styles.listItemRow, { flexDirection: 'column', alignItems: 'stretch', gap: 6 }]}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                  <ActivityIndicator size="small" color={dl.status === 'paused' ? '#888' : '#38bdf8'} />
                  <Text style={styles.listItemText} numberOfLines={1}>
                    {dl.title}
                  </Text>
                  <Text style={{ color: '#38bdf8', fontSize: 12, fontWeight: '700' }}>
                    {dl.status === 'paused' ? `Paused ${dl.pct}%` : `${dl.pct}%`}
                  </Text>
                  <TouchableOpacity
                    onPress={() => (dl.status === 'paused' ? resumeMobileDownload(dl.id) : pauseMobileDownload(dl.id))}
                  >
                    <Ionicons name={dl.status === 'paused' ? 'play' : 'pause'} size={18} color="#fff" />
                  </TouchableOpacity>
                  <TouchableOpacity onPress={() => cancelMobileDownload(dl.id)}>
                    <Ionicons name="close-circle-outline" size={18} color="#f87171" />
                  </TouchableOpacity>
                </View>
                <View style={{ height: 3, backgroundColor: '#262626', borderRadius: 2, overflow: 'hidden' }}>
                  <View style={{ height: 3, width: `${dl.pct}%`, backgroundColor: '#38bdf8' }} />
                </View>
                {dl.totalBytes > 0 ? (
                  <Text style={{ color: '#888', fontSize: 11 }}>
                    {formatMb(dl.downloadedBytes)} / {formatMb(dl.totalBytes)}
                  </Text>
                ) : null}
              </View>
            ))}
            {downloadedItems.length === 0 && activeDownloads.length === 0 ? (
              <Text style={styles.panelDesc}>
                Tap Download inside any movie or episode to save it for offline playback.
              </Text>
            ) : (
              downloadedItems.map((g) => (
                <TouchableOpacity
                  key={g.key}
                  style={styles.listItemRow}
                  onPress={() => setDetailKey(g.key)}
                  onLongPress={() => handleDeleteGroup(g)}
                >
                  <Ionicons name="checkmark-circle" size={18} color="#22c55e" />
                  <Text style={styles.listItemText} numberOfLines={1}>
                    {g.title}
                  </Text>
                  <TouchableOpacity onPress={() => handlePlayItem(g.primaryItem)}>
                    <Ionicons name="play" size={18} color="#fff" />
                  </TouchableOpacity>
                </TouchableOpacity>
              ))
            )}
          </View>

          {/* Connect PC LAN Server */}
          <View style={styles.panelCard}>
            <View style={styles.panelHeader}>
              <Ionicons name="wifi" size={20} color="#E50914" />
              <Text style={styles.panelTitle}>PC LAN Sync (Optional)</Text>
            </View>
            <TextInput
              style={styles.panelInput}
              placeholder="http://192.168.1.10:48721"
              placeholderTextColor="#666"
              value={lanUrl}
              onChangeText={setLanUrl}
              autoCapitalize="none"
              autoCorrect={false}
            />
            <TouchableOpacity
              style={styles.panelPrimaryBtn}
              onPress={handleSyncLan}
              disabled={syncingLan}
            >
              {syncingLan ? (
                <ActivityIndicator color="#fff" size="small" />
              ) : (
                <>
                  <Ionicons name="sync" size={17} color="#fff" />
                  <Text style={styles.panelPrimaryText}>Sync PC Library</Text>
                </>
              )}
            </TouchableOpacity>
          </View>
        </ScrollView>
      )}

      {/* Floating Translucent Bottom Tab Bar */}
      <View style={styles.bottomBarOuter} pointerEvents="box-none">
        <View style={styles.bottomBar}>
          {(
            [
              { id: 'home', label: 'Home', icon: 'home', iconOutline: 'home-outline' },
              { id: 'collections', label: 'Collections', icon: 'albums', iconOutline: 'albums-outline' },
              { id: 'search', label: 'Search', icon: 'search', iconOutline: 'search-outline' },
              { id: 'mylocalbinge', label: 'My LocalBinge', icon: 'person', iconOutline: 'person-outline' },
            ] as const
          ).map((t) => {
            const active = tab === t.id;
            return (
              <TouchableOpacity
                key={t.id}
                style={[styles.tabItem, active && styles.tabItemActive]}
                onPress={() => setTab(t.id)}
                activeOpacity={0.8}
              >
                <Ionicons
                  name={active ? t.icon : t.iconOutline}
                  size={20}
                  color={active ? '#fff' : '#8e8e93'}
                />
                <Text style={[styles.tabLabel, active && styles.tabLabelActive]} numberOfLines={1}>
                  {t.label}
                </Text>
              </TouchableOpacity>
            );
          })}
        </View>
      </View>

      {/* Add TeraBox / Diskwala / Drive / Stream URL Modal */}
      <Modal visible={showAddModal} animationType="slide" transparent onRequestClose={() => setShowAddModal(false)}>
        <View style={styles.modalBackdrop}>
          <View style={styles.modalCard}>
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>Add Stream / TeraBox / Drive</Text>
              <TouchableOpacity onPress={() => setShowAddModal(false)}>
                <Ionicons name="close" size={24} color="#fff" />
              </TouchableOpacity>
            </View>

            <Text style={styles.inputLabel}>Video Link (TeraBox, Diskwala, Google Drive, MP4, M3U8)</Text>
            <TextInput
              style={styles.panelInput}
              placeholder="https://terabox.com/s/... or https://drive.google.com/..."
              placeholderTextColor="#666"
              value={streamUrlInput}
              onChangeText={setStreamUrlInput}
              autoCapitalize="none"
              autoCorrect={false}
            />

            <Text style={styles.inputLabel}>Title (Optional — auto-fetches poster)</Text>
            <TextInput
              style={styles.panelInput}
              placeholder="e.g. Inception"
              placeholderTextColor="#666"
              value={streamTitleInput}
              onChangeText={setStreamTitleInput}
            />

            <Text style={styles.inputLabel}>Category</Text>
            <View style={styles.catRow}>
              {(['movie', 'series', 'anime'] as const).map((cat) => (
                <TouchableOpacity
                  key={cat}
                  style={[styles.catChip, streamCategory === cat && styles.catChipActive]}
                  onPress={() => setStreamCategory(cat)}
                >
                  <Text style={[styles.catChipText, streamCategory === cat && { color: '#000' }]}>
                    {cat.toUpperCase()}
                  </Text>
                </TouchableOpacity>
              ))}
            </View>

            <TouchableOpacity
              style={[styles.panelPrimaryBtn, { marginTop: 12 }]}
              onPress={handleAddStream}
              disabled={addingStream}
            >
              {addingStream ? (
                <ActivityIndicator color="#fff" size="small" />
              ) : (
                <Text style={styles.panelPrimaryText}>Resolve &amp; Add to Library</Text>
              )}
            </TouchableOpacity>
          </View>
        </View>
      </Modal>

      {/* Detail Modal (Series Episodes + Movie Versions) */}
      {detailGroup && (
        <DetailModal
          group={detailGroup}
          suggestions={getSuggestions(detailGroup)}
          onClose={() => setDetailKey(null)}
          onPlay={(item) => {
            setDetailKey(null);
            handlePlayItem(item);
          }}
          onToggleMyList={handleToggleMyList}
          onDownloaded={async (id, localUri) => {
            await saveMobileOfflineUri(id, localUri);
            await reloadLibrary();
          }}
          onDelete={handleDeleteGroup}
          onMetadataUpdated={() => reloadLibrary()}
          onSelectSuggestion={(g) => setDetailKey(g.key)}
        />
      )}

      {/* Legacy inline Telegram modal replaced by TelegramExplorerModal */}
      <Modal visible={false} animationType="slide" transparent onRequestClose={() => setShowTelegramModal(false)}>
        <View style={styles.modalBackdrop}>
          <ScrollView style={{ maxHeight: '88%' }} contentContainerStyle={styles.modalCard}>
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>Telegram Channels</Text>
              <TouchableOpacity onPress={() => setShowTelegramModal(false)}>
                <Ionicons name="close" size={24} color="#fff" />
              </TouchableOpacity>
            </View>

            {!tgStatus.connected ? (
              <View style={{ gap: 10 }}>
                <Text style={styles.panelDesc}>
                  Sign in directly on your phone (no PC needed). Get your API ID &amp; Hash from my.telegram.org.
                </Text>
                {tgAuthStep === 'creds' && (
                  <>
                    <TextInput
                      style={styles.panelInput}
                      placeholder="API ID (e.g. 12345678)"
                      placeholderTextColor="#666"
                      keyboardType="numeric"
                      value={tgApiId}
                      onChangeText={setTgApiId}
                    />
                    <TextInput
                      style={styles.panelInput}
                      placeholder="API Hash"
                      placeholderTextColor="#666"
                      value={tgApiHash}
                      onChangeText={setTgApiHash}
                      autoCapitalize="none"
                    />
                    <TextInput
                      style={styles.panelInput}
                      placeholder="Phone (+919876543210)"
                      placeholderTextColor="#666"
                      keyboardType="phone-pad"
                      value={tgPhone}
                      onChangeText={setTgPhone}
                    />
                    <TouchableOpacity
                      style={styles.panelPrimaryBtn}
                      disabled={tgBusy}
                      onPress={async () => {
                        const idNum = parseInt(tgApiId.trim(), 10);
                        if (!idNum || !tgApiHash.trim() || !tgPhone.trim()) {
                          Alert.alert('Missing Fields', 'Enter API ID, API Hash, and Phone Number.');
                          return;
                        }
                        setTgBusy(true);
                        try {
                          const { sendMobileTelegramCode } = await import('./src/telegram');
                          await sendMobileTelegramCode(idNum, tgApiHash, tgPhone);
                          setTgAuthStep('code');
                        } catch (e: unknown) {
                          Alert.alert('Telegram Error', e instanceof Error ? e.message : 'Failed to send code.');
                        } finally {
                          setTgBusy(false);
                        }
                      }}
                    >
                      {tgBusy ? <ActivityIndicator color="#fff" /> : <Text style={styles.panelPrimaryText}>Send Login Code</Text>}
                    </TouchableOpacity>
                  </>
                )}

                {(tgAuthStep === 'code' || tgAuthStep === '2fa') && (
                  <>
                    <TextInput
                      style={styles.panelInput}
                      placeholder="OTP Code from Telegram"
                      placeholderTextColor="#666"
                      keyboardType="numeric"
                      value={tgCode}
                      onChangeText={setTgCode}
                    />
                    {tgAuthStep === '2fa' && (
                      <TextInput
                        style={styles.panelInput}
                        placeholder="2FA Cloud Password"
                        placeholderTextColor="#666"
                        secureTextEntry
                        value={tgPassword}
                        onChangeText={setTgPassword}
                      />
                    )}
                    <TouchableOpacity
                      style={styles.panelPrimaryBtn}
                      disabled={tgBusy}
                      onPress={async () => {
                        setTgBusy(true);
                        try {
                          const { verifyMobileTelegramCode } = await import('./src/telegram');
                          const st = await verifyMobileTelegramCode(tgCode, tgPassword);
                          setTgStatus(st);
                          setTgAuthStep('creds');
                        } catch (e: unknown) {
                          const msg = e instanceof Error ? e.message : String(e);
                          if (msg === '2FA_REQUIRED') setTgAuthStep('2fa');
                          else Alert.alert('Verification Failed', msg);
                        } finally {
                          setTgBusy(false);
                        }
                      }}
                    >
                      {tgBusy ? <ActivityIndicator color="#fff" /> : <Text style={styles.panelPrimaryText}>Verify &amp; Sign In</Text>}
                    </TouchableOpacity>
                  </>
                )}
              </View>
            ) : (
              <View style={{ gap: 10 }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
                  <Text style={{ color: '#46d369', fontSize: 13, fontWeight: '700' }}>
                    Signed in as {tgStatus.user || 'Telegram User'}
                  </Text>
                  <TouchableOpacity
                    onPress={async () => {
                      const { logoutMobileTelegram } = await import('./src/telegram');
                      await logoutMobileTelegram();
                      setTgStatus({ connected: false, hasCredentials: false });
                      setTgDialogs([]);
                    }}
                  >
                    <Text style={{ color: '#f87171', fontSize: 13, fontWeight: '600' }}>Sign Out</Text>
                  </TouchableOpacity>
                </View>

                <Text style={styles.inputLabel}>Channel Link, @username, or &quot;me&quot;</Text>
                <View style={{ flexDirection: 'row', gap: 8 }}>
                  <TextInput
                    style={[styles.panelInput, { flex: 1 }]}
                    placeholder="@channelname or me"
                    placeholderTextColor="#666"
                    value={tgChannelInput}
                    onChangeText={setTgChannelInput}
                    autoCapitalize="none"
                  />
                  <TouchableOpacity
                    style={[styles.addBtnSmall, { paddingHorizontal: 14 }]}
                    disabled={tgBusy}
                    onPress={async () => {
                      if (!tgChannelInput.trim() || !activeProfileId) return;
                      setTgBusy(true);
                      setTgScanPaused(false);
                      setTgScanStatus('Starting 100-batch scan...');
                      try {
                        const { scanMobileTelegramChannel } = await import('./src/telegram');
                        const count = await scanMobileTelegramChannel(
                          tgChannelInput.trim(),
                          activeProfileId,
                          'auto',
                          setTgScanStatus,
                          async () => reloadLibrary(activeProfileId)
                        );
                        await reloadLibrary(activeProfileId);
                        setTgScanStatus(`Done! Imported ${count} videos.`);
                      } catch (e: unknown) {
                        setTgScanStatus('');
                        Alert.alert('Scan Failed', e instanceof Error ? e.message : 'Could not scan channel.');
                      } finally {
                        setTgBusy(false);
                      }
                    }}
                  >
                    <Text style={styles.addBtnSmallText}>Scan</Text>
                  </TouchableOpacity>
                </View>

                {tgBusy && (
                  <View style={{ flexDirection: 'row', gap: 8 }}>
                    <TouchableOpacity
                      style={[styles.panelPrimaryBtn, { flex: 1, backgroundColor: '#262626' }]}
                      onPress={async () => {
                        const tg = await import('./src/telegram');
                        if (tgScanPaused) {
                          tg.resumeMobileScan();
                          setTgScanPaused(false);
                        } else {
                          tg.pauseMobileScan();
                          setTgScanPaused(true);
                        }
                      }}
                    >
                      <Text style={styles.panelPrimaryText}>{tgScanPaused ? 'Resume' : 'Pause'}</Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                      style={[styles.panelPrimaryBtn, { flex: 1, backgroundColor: '#7f1d1d' }]}
                      onPress={async () => {
                        const tg = await import('./src/telegram');
                        tg.stopMobileScan();
                        setTgScanStatus('Scan stopped.');
                      }}
                    >
                      <Text style={styles.panelPrimaryText}>Stop</Text>
                    </TouchableOpacity>
                  </View>
                )}

                <TouchableOpacity
                  style={[styles.panelPrimaryBtn, { backgroundColor: '#262626' }]}
                  disabled={tgBusy}
                  onPress={async () => {
                    setTgBusy(true);
                    try {
                      const { getMobileJoinedChannels } = await import('./src/telegram');
                      const list = await getMobileJoinedChannels();
                      setTgDialogs(list);
                    } catch (e: unknown) {
                      Alert.alert('Error', e instanceof Error ? e.message : 'Could not load joined channels.');
                    } finally {
                      setTgBusy(false);
                    }
                  }}
                >
                  <Ionicons name="list" size={17} color="#fff" />
                  <Text style={styles.panelPrimaryText}>Browse Joined Channels</Text>
                </TouchableOpacity>

                {tgScanStatus ? (
                  <Text style={{ color: '#38bdf8', fontSize: 12, fontWeight: '600' }}>{tgScanStatus}</Text>
                ) : null}

                {tgDialogs.map((d) => (
                  <View key={d.id} style={styles.listItemRow}>
                    <Ionicons name="paper-plane" size={16} color="#38bdf8" />
                    <Text style={styles.listItemText} numberOfLines={1}>
                      {d.title}
                    </Text>
                    <TouchableOpacity
                      disabled={tgBusy}
                      onPress={async () => {
                        if (!activeProfileId) return;
                        setTgBusy(true);
                        setTgScanPaused(false);
                        setTgScanStatus(`Scanning ${d.title}...`);
                        try {
                          const { scanMobileTelegramChannel } = await import('./src/telegram');
                          const count = await scanMobileTelegramChannel(
                            d.target,
                            activeProfileId,
                            'auto',
                            setTgScanStatus,
                            async () => reloadLibrary(activeProfileId)
                          );
                          await reloadLibrary(activeProfileId);
                          setTgScanStatus(`Done! Imported ${count} videos from ${d.title}.`);
                        } catch (e: unknown) {
                          setTgScanStatus('');
                          Alert.alert('Scan Failed', e instanceof Error ? e.message : 'Failed to scan.');
                        } finally {
                          setTgBusy(false);
                        }
                      }}
                    >
                      <Text style={{ color: '#46d369', fontWeight: '700', fontSize: 13 }}>+ Scan</Text>
                    </TouchableOpacity>
                  </View>
                ))}
              </View>
            )}
          </ScrollView>
        </View>
      </Modal>

      {/* Header Scan Status Modal (Pause / Resume / Stop) */}
      <Modal visible={showScanModal} animationType="fade" transparent onRequestClose={() => setShowScanModal(false)}>
        <View style={styles.modalBackdrop}>
          <View style={styles.modalCard}>
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>Scan Status</Text>
              <TouchableOpacity onPress={() => setShowScanModal(false)}>
                <Ionicons name="close" size={24} color="#fff" />
              </TouchableOpacity>
            </View>
            <Text style={styles.panelDesc}>{tgScanStatus || 'Idle'}</Text>
            {tgBusy && (
              <View style={{ flexDirection: 'row', gap: 10 }}>
                <TouchableOpacity
                  style={[styles.panelPrimaryBtn, { flex: 1, backgroundColor: '#262626' }]}
                  onPress={async () => {
                    const tg = await import('./src/telegram');
                    if (tgScanPaused) {
                      tg.resumeMobileScan();
                      setTgScanPaused(false);
                    } else {
                      tg.pauseMobileScan();
                      setTgScanPaused(true);
                    }
                  }}
                >
                  <Text style={styles.panelPrimaryText}>{tgScanPaused ? 'Resume' : 'Pause'}</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[styles.panelPrimaryBtn, { flex: 1, backgroundColor: '#7f1d1d' }]}
                  onPress={async () => {
                    const tg = await import('./src/telegram');
                    tg.stopMobileScan();
                    setShowScanModal(false);
                  }}
                >
                  <Text style={styles.panelPrimaryText}>Stop</Text>
                </TouchableOpacity>
              </View>
            )}
          </View>
        </View>
      </Modal>

      {/* Cancelable Telegram Video Buffering Overlay */}
      {tgBufferingTitle && (
        <Modal visible transparent animationType="fade">
          <View style={{ flex: 1, backgroundColor: 'rgba(0,0,0,0.88)', alignItems: 'center', justifyContent: 'center', padding: 24, gap: 14 }}>
            <ActivityIndicator size="large" color="#E50914" />
            <Text style={{ color: '#fff', fontSize: 17, fontWeight: '700', textAlign: 'center' }}>
              Fetching from Telegram... {tgBufferingPct}%
            </Text>
            {tgBufferingBytes.total > 0 && (
              <Text style={{ color: '#38bdf8', fontSize: 13, fontWeight: '600' }}>
                {formatMb(tgBufferingBytes.done)} / {formatMb(tgBufferingBytes.total)}
              </Text>
            )}
            <Text style={{ color: '#9ca3af', fontSize: 13, textAlign: 'center' }} numberOfLines={2}>
              {tgBufferingTitle}
            </Text>
            <TouchableOpacity
              style={{ backgroundColor: '#262626', paddingHorizontal: 24, paddingVertical: 10, borderRadius: 999, marginTop: 6 }}
              onPress={() => tgAbortRef.current?.abort()}
            >
              <Text style={{ color: '#fff', fontWeight: '700' }}>Cancel</Text>
            </TouchableOpacity>
          </View>
        </Modal>
      )}

      {/* Multi-Tab Desktop-Style Settings Modal */}
      <Modal visible={showSettingsModal} animationType="slide" onRequestClose={() => setShowSettingsModal(false)}>
        <SafeAreaView style={{ flex: 1, backgroundColor: '#0a0a0a' }}>
          <View style={[styles.modalHeader, { paddingHorizontal: 18, paddingVertical: 14, borderBottomWidth: 1, borderBottomColor: '#222' }]}>
            <View>
              <Text style={styles.modalTitle}>Settings</Text>
              <Text style={{ color: '#888', fontSize: 12 }}>Manage library, playback, Telegram, LAN &amp; updates</Text>
            </View>
            <TouchableOpacity onPress={() => setShowSettingsModal(false)}>
              <Ionicons name="close" size={26} color="#fff" />
            </TouchableOpacity>
          </View>

          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            style={{ maxHeight: 54, borderBottomWidth: 1, borderBottomColor: '#1f1f1f' }}
            contentContainerStyle={{ paddingHorizontal: 14, alignItems: 'center', gap: 8 }}
          >
            {(
              [
                { id: 'library', label: 'Library & Scan', icon: 'library-outline' },
                { id: 'playback', label: 'Playback & Profiles', icon: 'play-circle-outline' },
                { id: 'telegram', label: 'Telegram', icon: 'paper-plane-outline' },
                { id: 'lan', label: 'LAN & Sync', icon: 'wifi-outline' },
                { id: 'updates', label: 'App Updates', icon: 'download-outline' },
              ] as const
            ).map((st) => {
              const active = settingsTab === st.id;
              return (
                <TouchableOpacity
                  key={st.id}
                  style={{
                    flexDirection: 'row',
                    alignItems: 'center',
                    gap: 6,
                    paddingHorizontal: 14,
                    paddingVertical: 8,
                    borderRadius: 999,
                    backgroundColor: active ? '#E50914' : '#1a1a1a',
                  }}
                  onPress={() => setSettingsTab(st.id)}
                >
                  <Ionicons name={st.icon} size={15} color="#fff" />
                  <Text style={{ color: '#fff', fontSize: 13, fontWeight: '700' }}>{st.label}</Text>
                </TouchableOpacity>
              );
            })}
          </ScrollView>

          <ScrollView style={{ flex: 1 }} contentContainerStyle={{ padding: 18, gap: 16 }}>
            {settingsTab === 'library' && (
              <View style={styles.panelCard}>
                <Text style={styles.panelTitle}>Library Overview ({activeProfile?.name})</Text>
                <Text style={styles.panelDesc}>
                  {groupedLibrary.length} titles ({library.length} files) • {groupedLibrary.filter((m) => !m.poster_url).length} missing posters • {downloadedItems.length} offline
                </Text>
                <TouchableOpacity
                  style={[styles.panelPrimaryBtn, { backgroundColor: '#262626' }]}
                  onPress={() => {
                    setShowSettingsModal(false);
                    handleScanLocalFolder();
                  }}
                >
                  <Ionicons name="folder-open-outline" size={18} color="#fff" />
                  <Text style={styles.panelPrimaryText}>Scan Local Phone Folder</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={styles.panelPrimaryBtn}
                  onPress={async () => {
                    const missing = library.filter((m) => !m.poster_url);
                    if (missing.length === 0) {
                      setPosterFetchProgress('All titles already have posters!');
                      return;
                    }
                    let updated = 0;
                    for (let i = 0; i < missing.length; i++) {
                      const item = missing[i];
                      setPosterFetchProgress(`Fetching posters: ${i + 1} / ${missing.length} (${item.title})...`);
                      const meta = await fetchMobileMetadata(
                        item.series_title || item.title,
                        item.media_type === 'episode' ? 'series' : 'movie'
                      );
                      if (meta?.poster_url) {
                        await upsertMobileMedia(
                          {
                            ...item,
                            poster_url: meta.poster_url,
                            backdrop_url: meta.backdrop_url || meta.poster_url,
                            overview: item.overview || meta.overview,
                            genres: item.genres || meta.genres,
                            year: item.year || meta.year,
                          },
                          activeProfileId
                        );
                        updated += 1;
                      }
                    }
                    await reloadLibrary(activeProfileId);
                    setPosterFetchProgress(`Done! Fetched ${updated} new posters.`);
                  }}
                >
                  <Ionicons name="images-outline" size={18} color="#fff" />
                  <Text style={styles.panelPrimaryText}>Fetch Missing Posters</Text>
                </TouchableOpacity>
                {posterFetchProgress ? (
                  <Text style={{ color: '#38bdf8', fontSize: 12, fontWeight: '600' }}>{posterFetchProgress}</Text>
                ) : null}
                <TouchableOpacity
                  style={[styles.panelPrimaryBtn, { backgroundColor: '#7f1d1d', marginTop: 6 }]}
                  onPress={() => {
                    Alert.alert('Clear Profile Library', `Remove all imported media from "${activeProfile?.name}"?`, [
                      { text: 'Cancel', style: 'cancel' },
                      {
                        text: 'Clear All',
                        style: 'destructive',
                        onPress: async () => {
                          await clearAllMobileMedia(activeProfileId);
                          await setSetting(`lan_synced_${activeProfileId}`, '0');
                          await reloadLibrary(activeProfileId);
                          setPosterFetchProgress('Profile library cleared.');
                        },
                      },
                    ]);
                  }}
                >
                  <Ionicons name="trash-outline" size={18} color="#fff" />
                  <Text style={styles.panelPrimaryText}>Clear Profile Library &amp; Cache</Text>
                </TouchableOpacity>
              </View>
            )}

            {settingsTab === 'playback' && (
              <View style={styles.panelCard}>
                <Text style={styles.panelTitle}>Playback &amp; Profiles</Text>
                <Text style={styles.inputLabel}>Preferred Stream Quality</Text>
                <View style={styles.catRow}>
                  {(['Auto', '1080p', '720p', '480p'] as const).map((q) => (
                    <TouchableOpacity
                      key={q}
                      style={[styles.catChip, defaultQuality === q && styles.catChipActive]}
                      onPress={() => setDefaultQuality(q)}
                    >
                      <Text style={[styles.catChipText, defaultQuality === q && { color: '#000' }]}>{q}</Text>
                    </TouchableOpacity>
                  ))}
                </View>

                <Text style={[styles.inputLabel, { marginTop: 10 }]}>
                  Active Profile: {activeProfile?.name || 'Vivek'}
                </Text>
                <TextInput
                  style={styles.panelInput}
                  placeholder="Set or change 4-digit PIN (leave blank to remove)"
                  placeholderTextColor="#666"
                  keyboardType="numeric"
                  maxLength={4}
                  secureTextEntry
                  value={newProfilePin}
                  onChangeText={setNewProfilePin}
                />
                <TouchableOpacity
                  style={[styles.panelPrimaryBtn, { backgroundColor: '#262626' }]}
                  onPress={async () => {
                    const cleanPin = newProfilePin.replace(/\D/g, '').slice(0, 4);
                    const next = profiles.map((p) =>
                      p.id === activeProfileId ? { ...p, pin: cleanPin || undefined } : p
                    );
                    setProfiles(next);
                    await setSetting('profiles_json', JSON.stringify(next));
                    setNewProfilePin('');
                    Alert.alert('Profile Updated', cleanPin ? '4-digit PIN saved.' : 'Profile PIN removed.');
                  }}
                >
                  <Ionicons name="lock-closed-outline" size={17} color="#fff" />
                  <Text style={styles.panelPrimaryText}>Save Profile PIN</Text>
                </TouchableOpacity>

                <TouchableOpacity
                  style={[styles.panelPrimaryBtn, { backgroundColor: '#262626' }]}
                  onPress={() => {
                    setShowSettingsModal(false);
                    setLibrary([]);
                    setActiveProfileId(null);
                  }}
                >
                  <Ionicons name="people-outline" size={18} color="#fff" />
                  <Text style={styles.panelPrimaryText}>Lock &amp; Switch Profile</Text>
                </TouchableOpacity>
              </View>
            )}

            {settingsTab === 'telegram' && (
              <View style={styles.panelCard}>
                <Text style={styles.panelTitle}>Standalone Telegram</Text>
                <Text style={styles.panelDesc}>
                  {tgStatus.connected
                    ? `Signed in as ${tgStatus.user || 'Telegram User'}.`
                    : 'Not signed in. Connect directly with your Telegram API ID & Hash — no PC required.'}
                </Text>
                <TouchableOpacity
                  style={styles.panelPrimaryBtn}
                  onPress={() => {
                    setShowSettingsModal(false);
                    setShowTelegramModal(true);
                  }}
                >
                  <Ionicons name="paper-plane" size={17} color="#fff" />
                  <Text style={styles.panelPrimaryText}>Open Telegram Channels</Text>
                </TouchableOpacity>
              </View>
            )}

            {settingsTab === 'lan' && (
              <>
                <View style={styles.panelCard}>
                  <Text style={styles.panelTitle}>Desktop LAN Sync (Same Wi-Fi)</Text>
                  <Text style={styles.panelDesc}>
                    Connect directly to LocalBinge Desktop on your Wi-Fi to import movies, series, and episodes.
                  </Text>
                  <TextInput
                    style={styles.panelInput}
                    placeholder="http://192.168.1.10:48721"
                    placeholderTextColor="#666"
                    value={lanUrl}
                    onChangeText={setLanUrl}
                    autoCapitalize="none"
                    autoCorrect={false}
                  />
                  <TouchableOpacity style={styles.panelPrimaryBtn} onPress={handleSyncLan} disabled={syncingLan}>
                    {syncingLan ? <ActivityIndicator color="#fff" size="small" /> : <Text style={styles.panelPrimaryText}>Sync PC Library</Text>}
                  </TouchableOpacity>
                </View>
              </>
            )}

            {settingsTab === 'updates' && (
              <View style={styles.panelCard}>
                <Text style={styles.panelTitle}>LocalBinge Android</Text>
                <Text style={styles.panelDesc}>
                  Installed Version: v{appConfig.expo.version} • Long-press any poster to delete.
                </Text>
                <TouchableOpacity
                  style={styles.panelPrimaryBtn}
                  disabled={downloadingApk}
                  onPress={async () => {
                    setUpdateCheckStatus('Checking GitHub Releases...');
                    try {
                      const res = await fetch(
                        `https://api.github.com/repos/Vivek-PawarCG/LocalBinge/releases/latest?t=${Date.now()}`,
                        { cache: 'no-store' }
                      );
                      if (!res.ok) throw new Error(`HTTP ${res.status}`);
                      const data = (await res.json()) as {
                        tag_name?: string;
                        html_url?: string;
                        assets?: Array<{ id?: number; name?: string; size?: number; browser_download_url?: string }>;
                      };
                      const apk = (data.assets || []).find((a) => a.name?.endsWith('.apk'));
                      const nextUrl = apk?.browser_download_url || data.html_url || '';
                      setLatestReleaseUrl(nextUrl);
                      const baseDir = FileSystem.documentDirectory || FileSystem.cacheDirectory || '';
                      const tagClean = (data.tag_name || 'latest').replace(/[^a-z0-9._-]/gi, '');
                      const assetKey = apk?.id || apk?.size || 'latest';
                      const apkFileName = `localbinge-update-${tagClean}-${assetKey}.apk`;
                      const dest = `${baseDir}${apkFileName}`;
                      if (nextUrl.endsWith('.apk') && baseDir) {
                        // Remove any stale cached APKs from older releases/re-uploads
                        try {
                          const files = await FileSystem.readDirectoryAsync(baseDir);
                          for (const f of files) {
                            if (f.startsWith('localbinge-update-') && f.endsWith('.apk') && f !== apkFileName) {
                              await FileSystem.deleteAsync(`${baseDir}${f}`, { idempotent: true });
                            }
                          }
                        } catch {
                          // ignore cleanup error
                        }
                        const info = await FileSystem.getInfoAsync(dest);
                        const sizeOk = apk?.size ? info.exists && info.size === apk.size : info.exists && (info.size || 0) > 1_000_000;
                        if (sizeOk) {
                          setCachedApkUri(dest);
                          setUpdateCheckStatus(`Update ${data.tag_name || ''} (${apk?.name || 'APK'}) ready to install (cached).`);
                        } else {
                          setCachedApkUri('');
                          setUpdateCheckStatus(`Latest release: ${data.tag_name || 'unknown'} (${apk?.name || 'APK'})`);
                        }
                      } else {
                        setCachedApkUri('');
                        setUpdateCheckStatus(`Latest release: ${data.tag_name || 'unknown'}`);
                      }
                    } catch (e: unknown) {
                      setUpdateCheckStatus(e instanceof Error ? e.message : 'Update check failed');
                    }
                  }}
                >
                  <Ionicons name="refresh" size={18} color="#fff" />
                  <Text style={styles.panelPrimaryText}>Check for Updates</Text>
                </TouchableOpacity>
                {updateCheckStatus ? <Text style={{ color: '#46d369', fontSize: 13 }}>{updateCheckStatus}</Text> : null}
                {latestReleaseUrl ? (
                  <View style={{ flexDirection: 'row', gap: 8 }}>
                    <TouchableOpacity
                      style={[
                        styles.panelPrimaryBtn,
                        { flex: 1, backgroundColor: cachedApkUri ? '#15803d' : '#262626' },
                      ]}
                      disabled={downloadingApk}
                      onPress={async () => {
                        const baseDir = FileSystem.documentDirectory || FileSystem.cacheDirectory;
                        const canNativeInstall =
                          latestReleaseUrl.endsWith('.apk') &&
                          typeof NativeModules?.LocalStreamProxy?.installApk === 'function' &&
                          Boolean(baseDir);
                        if (!canNativeInstall || !baseDir) {
                          Linking.openURL(latestReleaseUrl);
                          return;
                        }
                        const tagSlug = latestReleaseUrl.split('/').slice(-2, -1)[0]?.replace(/[^a-z0-9._-]/gi, '') || 'latest';
                        const dest = cachedApkUri || `${baseDir}localbinge-update-${tagSlug}.apk`;
                        setDownloadingApk(true);
                        try {
                          const existingInfo = await FileSystem.getInfoAsync(dest);
                          if (existingInfo.exists && (existingInfo.size || 0) > 1_000_000) {
                            setCachedApkUri(dest);
                            setUpdateCheckStatus('Opening Android installer (using cached APK)...');
                            await NativeModules.LocalStreamProxy.installApk(dest);
                            return;
                          }
                          setApkProgress(0);
                          setUpdateCheckStatus('Downloading APK update...');
                          const tmpDest = `${dest}.part`;
                          const dl = FileSystem.createDownloadResumable(
                            latestReleaseUrl,
                            tmpDest,
                            {},
                            (p) => {
                              if (p.totalBytesExpectedToWrite > 0) {
                                const pct = Math.round((p.totalBytesWritten / p.totalBytesExpectedToWrite) * 100);
                                setApkProgress(pct);
                                setUpdateCheckStatus(`Downloading APK... ${pct}%`);
                              }
                            }
                          );
                          const result = await dl.downloadAsync();
                          if (!result?.uri) throw new Error('APK download did not complete.');
                          await FileSystem.deleteAsync(dest, { idempotent: true });
                          await FileSystem.moveAsync({ from: result.uri, to: dest });
                          setCachedApkUri(dest);
                          setUpdateCheckStatus('APK saved temporarily. Opening Android installer...');
                          await NativeModules.LocalStreamProxy.installApk(dest);
                        } catch (e: unknown) {
                          Alert.alert(
                            'In-App Install Failed',
                            `${e instanceof Error ? e.message : 'Could not install APK.'} Opening in browser instead.`
                          );
                          Linking.openURL(latestReleaseUrl);
                        } finally {
                          setDownloadingApk(false);
                        }
                      }}
                    >
                      {downloadingApk ? (
                        <ActivityIndicator size="small" color="#fff" />
                      ) : (
                        <Ionicons
                          name={cachedApkUri ? 'checkmark-circle-outline' : 'cloud-download-outline'}
                          size={18}
                          color="#fff"
                        />
                      )}
                      <Text style={styles.panelPrimaryText}>
                        {downloadingApk
                          ? `Downloading (${apkProgress}%)...`
                          : cachedApkUri
                            ? 'Install Downloaded Update'
                            : 'Download & Install Update'}
                      </Text>
                    </TouchableOpacity>
                    {cachedApkUri && !downloadingApk ? (
                      <TouchableOpacity
                        style={[styles.panelPrimaryBtn, { backgroundColor: '#262626', paddingHorizontal: 14 }]}
                        onPress={async () => {
                          await FileSystem.deleteAsync(cachedApkUri, { idempotent: true });
                          setCachedApkUri('');
                          setUpdateCheckStatus('Cached APK cleared. Tap Download & Install Update.');
                        }}
                      >
                        <Ionicons name="trash-outline" size={18} color="#f87171" />
                      </TouchableOpacity>
                    ) : null}
                  </View>
                ) : null}
              </View>
            )}
          </ScrollView>
        </SafeAreaView>
      </Modal>

      <MyCloudModal
        visible={showMyCloudModal}
        profileId={activeProfileId || '1'}
        profileName={activeProfile?.name || 'Home'}
        onClose={() => setShowMyCloudModal(false)}
        onPlayMedia={(item) => {
          setShowMyCloudModal(false);
          setPlayingItem(item);
        }}
        onAddMedia={async (entry) => {
          const pid = activeProfileId || '1';
          const uri = buildOwnTeraBoxUri(entry.fsId, entry.path);
          await upsertMobileMedia(
            {
              title: cleanTbTitle(entry.name),
              media_type: 'stream',
              category: 'stream',
              stream_url: uri,
              poster_url: entry.thumbnailUrl,
              backdrop_url: entry.thumbnailUrl,
              duration: 0,
            },
            pid
          );
          await reloadLibrary(pid);
          Alert.alert('Added to Library', `"${cleanTbTitle(entry.name)}" saved to your library.`);
        }}
      />

      <TelegramExplorerModal
        visible={showTelegramModal}
        profileId={activeProfileId || '1'}
        profileName={activeProfile?.name || 'Home'}
        onClose={() => setShowTelegramModal(false)}
        onLibraryChanged={() => reloadLibrary(activeProfileId || '1')}
        onPlayMedia={(item) => {
          setShowTelegramModal(false);
          handlePlayItem(item);
        }}
        onPlayTeraBoxUrl={(url, title) => {
          setShowTelegramModal(false);
          setPlayingItem({
            id: -Date.now(),
            title,
            media_type: 'stream',
            category: 'stream',
            stream_url: url,
            duration: 0,
            position: 0,
            in_my_list: 0,
          });
        }}
      />

      <PrivateVaultModal
        visible={showPrivateModal}
        profileId={activeProfileId || '1'}
        profileName={activeProfile?.name || 'Home'}
        items={privateItems}
        onClose={() => setShowPrivateModal(false)}
        onPlayMedia={(item) => {
          setShowPrivateModal(false);
          handlePlayItem(item);
        }}
        onLibraryChanged={() => reloadLibrary(activeProfileId || '1')}
      />

      {/* Native ExoPlayer Modal */}
      {playingItem && (
        <PlayerModal
          media={playingItem}
          onClearProgress={() => {
            void saveMobileProgress(playingItem.id, 0, playingItem.duration || 0);
          }}
          onFallbackDownload={
            tgFallbackItem
              ? () => {
                  const target = tgFallbackItem;
                  activeStreamStopRef.current?.();
                  activeStreamStopRef.current = null;
                  setPlayingItem(null);
                  setTgFallbackItem(null);
                  void downloadAndPlayTelegramItem(target);
                }
              : undefined
          }
          onClose={async (pos, dur) => {
            const id = playingItem.id;
            activeStreamStopRef.current?.();
            activeStreamStopRef.current = null;
            setTgFallbackItem(null);
            setPlayingItem(null);
            await saveMobileProgress(id, pos, dur);
            await reloadLibrary();
          }}
        />
      )}
    </SafeAreaView>
  );
}

class AppErrorBoundary extends React.Component<
  { children: React.ReactNode },
  { error: string | null }
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { error: null };
  }
  static getDerivedStateFromError(err: Error) {
    return { error: err?.message || String(err) };
  }
  render() {
    if (this.state.error) {
      return (
        <View style={{ flex: 1, backgroundColor: '#0a0a0a', alignItems: 'center', justifyContent: 'center', padding: 24 }}>
          <Text style={{ color: '#E50914', fontSize: 20, fontWeight: '800', marginBottom: 10 }}>
            Something went wrong
          </Text>
          <Text style={{ color: '#d4d4d4', fontSize: 13, textAlign: 'center', marginBottom: 20 }}>
            {this.state.error}
          </Text>
          <TouchableOpacity
            style={{ backgroundColor: '#fff', paddingHorizontal: 20, paddingVertical: 10, borderRadius: 8 }}
            onPress={() => this.setState({ error: null })}
          >
            <Text style={{ color: '#000', fontWeight: '700' }}>Retry</Text>
          </TouchableOpacity>
        </View>
      );
    }
    return this.props.children;
  }
}

export default function App() {
  return (
    <SafeAreaProvider>
      <AppErrorBoundary>
        <MainApp />
      </AppErrorBoundary>
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  splash: {
    flex: 1,
    backgroundColor: '#0a0a0a',
    alignItems: 'center',
    justifyContent: 'center',
  },
  container: {
    flex: 1,
    backgroundColor: '#0a0a0a',
  },
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingTop: 6,
    paddingBottom: 10,
  },
  brandLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  logoBadge: {
    width: 28,
    height: 28,
    borderRadius: 6,
  },
  topTitle: {
    color: '#fff',
    fontSize: 22,
    fontWeight: '800',
  },
  topActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  topIconBtn: {
    padding: 4,
  },
  pillsRow: {
    paddingHorizontal: 16,
    paddingBottom: 14,
    gap: 8,
  },
  pill: {
    paddingHorizontal: 14,
    paddingVertical: 6,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.22)',
    backgroundColor: 'rgba(255,255,255,0.06)',
  },
  pillActive: {
    backgroundColor: '#fff',
    borderColor: '#fff',
  },
  pillText: {
    color: '#d4d4d4',
    fontSize: 13,
    fontWeight: '600',
  },
  pillTextActive: {
    color: '#000',
  },
  heroCard: {
    marginHorizontal: 18,
    height: Math.round(SCREEN_WIDTH * 1.18),
    borderRadius: 16,
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.14)',
    backgroundColor: '#161616',
    marginBottom: 22,
  },
  heroImage: {
    width: '100%',
    height: '100%',
    resizeMode: 'contain',
  },
  heroFallback: {
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#1a1a1a',
  },
  heroGradient: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    padding: 18,
    paddingTop: 80,
    alignItems: 'center',
  },
  heroTitle: {
    color: '#fff',
    fontSize: 26,
    fontWeight: '900',
    textAlign: 'center',
    letterSpacing: 0.4,
  },
  heroMeta: {
    color: '#d4d4d4',
    fontSize: 12,
    marginTop: 6,
    textAlign: 'center',
  },
  heroButtons: {
    flexDirection: 'row',
    gap: 10,
    marginTop: 14,
    width: '100%',
  },
  heroPlayBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    backgroundColor: '#fff',
    paddingVertical: 10,
    borderRadius: 8,
  },
  heroPlayText: {
    color: '#000',
    fontSize: 15,
    fontWeight: '700',
  },
  heroListBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    backgroundColor: 'rgba(255,255,255,0.2)',
    paddingVertical: 10,
    borderRadius: 8,
  },
  heroListText: {
    color: '#fff',
    fontSize: 15,
    fontWeight: '600',
  },
  emptyHero: {
    marginHorizontal: 18,
    padding: 26,
    borderRadius: 16,
    backgroundColor: '#141414',
    borderWidth: 1,
    borderColor: '#262626',
    alignItems: 'center',
    marginBottom: 22,
  },
  emptyHeroTitle: {
    color: '#fff',
    fontSize: 18,
    fontWeight: '700',
    marginTop: 12,
    textAlign: 'center',
  },
  emptyHeroSub: {
    color: '#9ca3af',
    fontSize: 13,
    textAlign: 'center',
    marginTop: 6,
    lineHeight: 19,
  },
  emptyActions: {
    flexDirection: 'row',
    gap: 10,
    marginTop: 16,
  },
  emptyPrimaryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: '#fff',
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 8,
  },
  emptyPrimaryText: {
    color: '#000',
    fontWeight: '700',
    fontSize: 13,
  },
  emptySecondaryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: '#262626',
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 8,
  },
  emptySecondaryText: {
    color: '#fff',
    fontWeight: '600',
    fontSize: 13,
  },
  rowSection: {
    marginBottom: 22,
  },
  rowTitle: {
    color: '#fff',
    fontSize: 17,
    fontWeight: '700',
    paddingHorizontal: 16,
    marginBottom: 10,
  },
  posterCard: {
    width: 112,
    height: 164,
    borderRadius: 10,
    overflow: 'hidden',
    backgroundColor: '#1c1c1c',
  },
  posterImage: {
    width: '100%',
    height: '100%',
    resizeMode: 'cover',
  },
  posterFallback: {
    alignItems: 'center',
    justifyContent: 'center',
    padding: 8,
    backgroundColor: '#1a1a1a',
  },
  posterFallbackText: {
    color: '#9ca3af',
    fontSize: 11,
    textAlign: 'center',
    marginTop: 6,
  },
  epCountBadge: {
    position: 'absolute',
    top: 6,
    left: 6,
    backgroundColor: 'rgba(229,9,20,0.88)',
    borderRadius: 6,
    paddingHorizontal: 6,
    paddingVertical: 2,
  },
  epCountText: {
    color: '#fff',
    fontSize: 10,
    fontWeight: '800',
  },
  offlineBadge: {
    position: 'absolute',
    top: 6,
    right: 6,
    backgroundColor: 'rgba(0,0,0,0.72)',
    borderRadius: 10,
    padding: 2,
  },
  progressTrack: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    height: 3,
    backgroundColor: 'rgba(255,255,255,0.2)',
  },
  progressFill: {
    height: 3,
    backgroundColor: '#E50914',
  },
  collectionsHeader: {
    flexDirection: 'row',
    justifyContent: 'center',
    gap: 10,
    paddingVertical: 12,
  },
  segBtn: {
    paddingHorizontal: 18,
    paddingVertical: 7,
    borderRadius: 999,
  },
  segBtnActive: {
    backgroundColor: '#262626',
  },
  segText: {
    color: '#888',
    fontSize: 15,
    fontWeight: '700',
  },
  segTextActive: {
    color: '#fff',
  },
  backCollectionBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 16,
    paddingVertical: 10,
  },
  backCollectionTitle: {
    color: '#fff',
    fontSize: 18,
    fontWeight: '700',
  },
  collectionCard: {
    flex: 1,
    height: 220,
    borderRadius: 14,
    overflow: 'hidden',
    backgroundColor: '#1c1c1c',
  },
  collectionImage: {
    width: '100%',
    height: '100%',
    resizeMode: 'cover',
  },
  collectionGrad: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    padding: 12,
    paddingTop: 48,
  },
  collectionTitle: {
    color: '#fff',
    fontSize: 16,
    fontWeight: '800',
  },
  collectionCount: {
    color: '#b3b3b3',
    fontSize: 12,
    marginTop: 2,
  },
  gridPosterItem: {
    width: (SCREEN_WIDTH - 48) / 3,
    height: 158,
    borderRadius: 8,
    overflow: 'hidden',
    backgroundColor: '#1a1a1a',
  },
  gridPosterImg: {
    width: '100%',
    height: '100%',
    resizeMode: 'cover',
  },
  searchBarWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    margin: 16,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 10,
    backgroundColor: '#1a1a1a',
    borderWidth: 1,
    borderColor: '#2a2a2a',
  },
  searchInput: {
    flex: 1,
    color: '#fff',
    fontSize: 14,
  },
  moodChip: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 999,
    backgroundColor: '#1f1f1f',
    borderWidth: 1,
    borderColor: '#333',
  },
  moodChipText: {
    color: '#d4d4d4',
    fontSize: 12,
    fontWeight: '600',
  },
  searchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    backgroundColor: '#141414',
    padding: 8,
    borderRadius: 10,
  },
  searchThumb: {
    width: 64,
    height: 90,
    borderRadius: 6,
    backgroundColor: '#222',
  },
  searchRowTitle: {
    color: '#fff',
    fontSize: 15,
    fontWeight: '700',
  },
  searchRowMeta: {
    color: '#9ca3af',
    fontSize: 12,
    marginTop: 4,
  },
  searchPlayBtn: {
    padding: 4,
  },
  profileHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  profileAvatar: {
    width: 48,
    height: 48,
    borderRadius: 10,
  },
  profileName: {
    color: '#fff',
    fontSize: 19,
    fontWeight: '800',
  },
  profileSub: {
    color: '#9ca3af',
    fontSize: 12,
    marginTop: 2,
  },
  addBtnSmall: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: '#fff',
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 8,
  },
  addBtnSmallText: {
    color: '#000',
    fontWeight: '700',
    fontSize: 13,
  },
  panelCard: {
    backgroundColor: '#141414',
    borderRadius: 14,
    padding: 16,
    borderWidth: 1,
    borderColor: '#242424',
    gap: 10,
  },
  panelHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  panelTitle: {
    color: '#fff',
    fontSize: 15,
    fontWeight: '700',
  },
  panelDesc: {
    color: '#9ca3af',
    fontSize: 13,
    lineHeight: 18,
  },
  panelInput: {
    backgroundColor: '#1f1f1f',
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#333',
    paddingHorizontal: 12,
    paddingVertical: 10,
    color: '#fff',
    fontSize: 14,
  },
  panelPrimaryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    backgroundColor: '#E50914',
    paddingVertical: 11,
    borderRadius: 8,
  },
  panelPrimaryText: {
    color: '#fff',
    fontSize: 14,
    fontWeight: '700',
  },
  listItemRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 8,
    borderTopWidth: 1,
    borderTopColor: '#222',
  },
  listItemText: {
    flex: 1,
    color: '#e5e5e5',
    fontSize: 14,
  },
  emptySmall: {
    color: '#888',
    textAlign: 'center',
    marginTop: 40,
    fontSize: 14,
  },
  bottomBarOuter: {
    position: 'absolute',
    left: 16,
    right: 16,
    bottom: 16,
    alignItems: 'center',
  },
  bottomBar: {
    flexDirection: 'row',
    width: '100%',
    backgroundColor: 'rgba(20, 20, 22, 0.92)',
    borderRadius: 999,
    paddingVertical: 6,
    paddingHorizontal: 6,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.12)',
  },
  tabItem: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 6,
    borderRadius: 999,
    gap: 2,
  },
  tabItemActive: {
    backgroundColor: 'rgba(255,255,255,0.1)',
  },
  tabLabel: {
    color: '#8e8e93',
    fontSize: 10,
    fontWeight: '600',
  },
  tabLabelActive: {
    color: '#fff',
  },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.78)',
    justifyContent: 'flex-end',
  },
  modalCard: {
    backgroundColor: '#161616',
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    padding: 20,
    gap: 10,
    borderTopWidth: 1,
    borderTopColor: '#2c2c2c',
  },
  modalHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 4,
  },
  modalTitle: {
    color: '#fff',
    fontSize: 17,
    fontWeight: '800',
  },
  inputLabel: {
    color: '#b3b3b3',
    fontSize: 12,
    fontWeight: '600',
  },
  catRow: {
    flexDirection: 'row',
    gap: 8,
  },
  catChip: {
    flex: 1,
    alignItems: 'center',
    paddingVertical: 8,
    borderRadius: 8,
    backgroundColor: '#242424',
  },
  catChipActive: {
    backgroundColor: '#fff',
  },
  catChipText: {
    color: '#d4d4d4',
    fontSize: 12,
    fontWeight: '700',
  },
});
