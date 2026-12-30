import React, { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  AppState,
  FlatList,
  Image,
  Modal,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { SafeAreaView } from 'react-native-safe-area-context';
import {
  MobileTgBrowseEntry,
  MobileTgDialog,
  MobileTgStatus,
  browseMobileTelegramChannel,
  fetchMobileChannelThumbs,
  getMobileJoinedChannels,
  getMobileTelegramStatus,
  getSavedTelegramPin,
  importMobileTelegramEntries,
  logoutMobileTelegram,
  saveTelegramPin,
  scanMobileTelegramChannel,
  sendMobileTelegramCode,
  verifyMobileTelegramCode,
} from '../telegram';
import { MobileMediaItem } from '../types';

function formatSec(seconds: number): string {
  if (!seconds || seconds <= 0) return '';
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  return h > 0 ? `${h}h ${m}m` : `${m}m`;
}

interface TelegramExplorerModalProps {
  visible: boolean;
  profileId: string;
  profileName: string;
  onClose: () => void;
  onLibraryChanged: () => Promise<void>;
  onPlayTeraBoxUrl?: (url: string, title: string) => void;
  onPlayMedia?: (item: MobileMediaItem) => void;
}

export const TelegramExplorerModal: React.FC<TelegramExplorerModalProps> = ({
  visible,
  profileId,
  profileName,
  onClose,
  onLibraryChanged,
  onPlayTeraBoxUrl,
  onPlayMedia,
}) => {
  const [tgPin, setTgPin] = useState('');
  const [unlocked, setUnlocked] = useState(false);
  const [pinInput, setPinInput] = useState('');
  const [pinError, setPinError] = useState('');
  const [showPinSetup, setShowPinSetup] = useState(false);
  const [newPinInput, setNewPinInput] = useState('');

  const [status, setStatus] = useState<MobileTgStatus>({ connected: false, hasCredentials: false });
  const [loading, setLoading] = useState(true);

  // Auth form
  const [apiId, setApiId] = useState('');
  const [apiHash, setApiHash] = useState('');
  const [phone, setPhone] = useState('');
  const [code, setCode] = useState('');
  const [password2fa, setPassword2fa] = useState('');
  const [authStep, setAuthStep] = useState<'creds' | 'code'>('creds');
  const [authBusy, setAuthBusy] = useState(false);

  // Channels list
  const [channels, setChannels] = useState<MobileTgDialog[]>([]);
  const [channelFilter, setChannelFilter] = useState('');
  const [customChannel, setCustomChannel] = useState('');

  // Active channel feed
  const [activeChannel, setActiveChannel] = useState<{ target: string; title: string } | null>(null);
  const [feedQuery, setFeedQuery] = useState('');
  const [entries, setEntries] = useState<MobileTgBrowseEntry[]>([]);
  const [nextOffsetId, setNextOffsetId] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const [loadingFeed, setLoadingFeed] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);

  // Selection & fetch
  const [selectedIds, setSelectedIds] = useState<Set<number>>(new Set());
  const [fetchedIds, setFetchedIds] = useState<Set<number>>(new Set());
  const [fetchingIds, setFetchingIds] = useState<Set<number>>(new Set());
  const [startingMsgId, setStartingMsgId] = useState<number | null>(null);
  const [targetCategory, setTargetCategory] = useState<'auto' | 'movie' | 'series' | 'anime'>('auto');
  const [viewMode, setViewMode] = useState<'list' | 'grid'>('list');
  const [scanningAll, setScanningAll] = useState(false);
  const [scanNote, setScanNote] = useState('');

  const loadChannels = useCallback(async () => {
    try {
      const list = await getMobileJoinedChannels();
      setChannels(list);
    } catch {
      // ignore
    }
  }, []);

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      const savedPin = await getSavedTelegramPin(profileId);
      setTgPin(savedPin);
      if (savedPin && !unlocked) {
        setLoading(false);
        return;
      }
      const st = await getMobileTelegramStatus();
      setStatus(st);
      if (st.connected) {
        await loadChannels();
      }
    } finally {
      setLoading(false);
    }
  }, [profileId, unlocked, loadChannels]);

  useEffect(() => {
    if (!visible) {
      setUnlocked(false);
      setPinInput('');
      setPinError('');
      setShowPinSetup(false);
    } else {
      void refresh();
    }
  }, [visible, refresh]);

  useEffect(() => {
    setUnlocked(false);
    setPinInput('');
    setPinError('');
  }, [profileId]);

  useEffect(() => {
    const sub = AppState.addEventListener('change', (next) => {
      if (next !== 'active') {
        setUnlocked(false);
        setPinInput('');
      }
    });
    return () => sub.remove();
  }, []);

  const openChannel = async (target: string, title: string, query = '') => {
    setActiveChannel({ target, title });
    setLoadingFeed(true);
    setEntries([]);
    setSelectedIds(new Set());
    setNextOffsetId(0);
    setHasMore(false);
    try {
      const res = await browseMobileTelegramChannel(target, { limit: 12, query });
      setEntries(res.entries);
      setNextOffsetId(res.nextOffsetId);
      setHasMore(res.hasMore);
      setLoadingFeed(false);
      // Lazy-load thumbnails in background so channel opens immediately
      const thumbIds = res.entries.filter((e) => !e.teraboxUrl).map((e) => e.msgId);
      if (thumbIds.length > 0) {
        void fetchMobileChannelThumbs(res.normalizedChannel, thumbIds).then((thumbs) => {
          setEntries((prev) =>
            prev.map((e) => (thumbs[e.msgId] ? { ...e, thumbBase64: thumbs[e.msgId] } : e))
          );
        });
      }
    } catch (e) {
      setLoadingFeed(false);
      Alert.alert('Channel Error', e instanceof Error ? e.message : 'Could not load channel.');
    }
  };

  const handleLoadMore = async () => {
    if (!activeChannel || loadingMore || !hasMore) return;
    setLoadingMore(true);
    try {
      const res = await browseMobileTelegramChannel(activeChannel.target, {
        offsetId: nextOffsetId,
        limit: 12,
        query: feedQuery,
      });
      setEntries((prev) => {
        const seen = new Set(prev.map((p) => p.msgId));
        return [...prev, ...res.entries.filter((e) => !seen.has(e.msgId))];
      });
      setNextOffsetId(res.nextOffsetId);
      setHasMore(res.hasMore);
      const thumbIds = res.entries.filter((e) => !e.teraboxUrl).map((e) => e.msgId);
      if (thumbIds.length > 0) {
        void fetchMobileChannelThumbs(res.normalizedChannel, thumbIds).then((thumbs) => {
          setEntries((prev) =>
            prev.map((e) => (thumbs[e.msgId] ? { ...e, thumbBase64: thumbs[e.msgId] } : e))
          );
        });
      }
    } catch {
      // ignore
    } finally {
      setLoadingMore(false);
    }
  };

  const handleDirectPlay = (item: MobileTgBrowseEntry) => {
    if (!activeChannel || startingMsgId !== null) return;
    setStartingMsgId(item.msgId);
    try {
      if (item.teraboxUrl && onPlayTeraBoxUrl) {
        onPlayTeraBoxUrl(item.teraboxUrl, item.title);
        return;
      }
      onPlayMedia?.({
        id: -item.msgId,
        profile_id: profileId,
        title: item.title,
        media_type: item.mediaType,
        category: item.category,
        stream_url: `tg://${activeChannel.target}/${item.msgId}`,
        poster_url: item.thumbBase64 || null,
        backdrop_url: item.thumbBase64 || null,
        year: item.year,
        duration: item.duration,
        position: 0,
        in_my_list: 0,
        season_number: item.seasonNumber,
        episode_number: item.episodeNumber,
      });
    } catch (err: unknown) {
      Alert.alert('Playback Failed', err instanceof Error ? err.message : 'Could not start stream.');
    } finally {
      setStartingMsgId(null);
    }
  };

  const handleFetchEntries = async (list: MobileTgBrowseEntry[]) => {
    if (!activeChannel || list.length === 0) return;
    const ids = list.map((e) => e.msgId);
    setFetchingIds((prev) => new Set([...prev, ...ids]));
    try {
      const added = await importMobileTelegramEntries(
        activeChannel.target,
        list,
        targetCategory,
        profileId
      );
      setFetchedIds((prev) => new Set([...prev, ...ids]));
      setSelectedIds(new Set());
      await onLibraryChanged();
      if (added > 1) {
        Alert.alert('Imported', `Added ${added} items from ${activeChannel.title}.`);
      }
    } catch (e) {
      Alert.alert('Fetch Failed', e instanceof Error ? e.message : 'Could not import items.');
    } finally {
      setFetchingIds((prev) => {
        const next = new Set(prev);
        ids.forEach((id) => next.delete(id));
        return next;
      });
    }
  };

  const handleUnlock = () => {
    if (pinInput === tgPin) {
      setPinError('');
      setPinInput('');
      setUnlocked(true);
    } else {
      setPinError('Incorrect PIN.');
      setPinInput('');
    }
  };

  const handleSavePin = async () => {
    const clean = newPinInput.trim();
    if (clean && !/^\d{4,6}$/.test(clean)) {
      Alert.alert('Invalid PIN', 'Enter a 4 to 6 digit PIN (or leave blank to remove).');
      return;
    }
    await saveTelegramPin(profileId, clean);
    setTgPin(clean);
    setNewPinInput('');
    setShowPinSetup(false);
    setUnlocked(true);
    Alert.alert('Telegram PIN', clean ? 'PIN saved.' : 'PIN removed.');
  };

  const needsPin = Boolean(tgPin) && !unlocked;
  const filteredChannels = channels.filter(
    (c) =>
      !channelFilter.trim() ||
      c.title.toLowerCase().includes(channelFilter.trim().toLowerCase()) ||
      (c.username || '').toLowerCase().includes(channelFilter.trim().toLowerCase())
  );

  return (
    <Modal visible={visible} animationType="slide" onRequestClose={onClose}>
      <SafeAreaView style={styles.root}>
        {/* Header */}
        <View style={styles.header}>
          <TouchableOpacity
            style={styles.headerIconBtn}
            onPress={() => {
              if (activeChannel) {
                setActiveChannel(null);
                setEntries([]);
              } else {
                onClose();
              }
            }}
          >
            <Ionicons name={activeChannel ? 'arrow-back' : 'close'} size={22} color="#fff" />
          </TouchableOpacity>
          <View style={{ flex: 1 }}>
            <Text style={styles.headerTitle} numberOfLines={1}>
              {activeChannel ? activeChannel.title : 'Telegram Explorer'}
            </Text>
            <Text style={styles.headerSub} numberOfLines={1}>
              {activeChannel
                ? `Channel Feed • ${entries.length} loaded`
                : status.connected
                  ? `Signed in as ${status.user || 'Telegram'}`
                  : 'Connect Telegram'}
            </Text>
          </View>
          {!needsPin && (
            <TouchableOpacity style={styles.headerIconBtn} onPress={() => setShowPinSetup((v) => !v)}>
              <Ionicons
                name={tgPin ? 'lock-closed' : 'shield-outline'}
                size={20}
                color={tgPin ? '#46d369' : '#e5e5e5'}
              />
            </TouchableOpacity>
          )}
          {!needsPin && status.connected && (
            <TouchableOpacity
              style={styles.headerIconBtn}
              onPress={() => {
                Alert.alert('Disconnect Telegram', 'Sign out of Telegram on this device?', [
                  { text: 'Cancel', style: 'cancel' },
                  {
                    text: 'Sign Out',
                    style: 'destructive',
                    onPress: async () => {
                      await logoutMobileTelegram();
                      setStatus({ connected: false, hasCredentials: false });
                      setChannels([]);
                      setActiveChannel(null);
                    },
                  },
                ]);
              }}
            >
              <Ionicons name="log-out-outline" size={20} color="#ef4444" />
            </TouchableOpacity>
          )}
        </View>

        {loading ? (
          <View style={styles.centerBox}>
            <ActivityIndicator size="large" color="#2AABEE" />
          </View>
        ) : needsPin ? (
          <View style={styles.pinGate}>
            <Ionicons name="lock-closed" size={44} color="#2AABEE" />
            <Text style={styles.pinTitle}>Telegram Locked</Text>
            <Text style={styles.pinSub}>
              Enter your 4–6 digit PIN for {profileName} to access Telegram channels.
            </Text>
            {pinError ? <Text style={styles.errorText}>{pinError}</Text> : null}
            <TextInput
              style={styles.pinInput}
              keyboardType="number-pad"
              maxLength={6}
              secureTextEntry
              placeholder="PIN"
              placeholderTextColor="#666"
              value={pinInput}
              onChangeText={(t) => setPinInput(t.replace(/\D/g, ''))}
              onSubmitEditing={handleUnlock}
            />
            <TouchableOpacity style={styles.primaryBtn} onPress={handleUnlock}>
              <Text style={styles.primaryBtnText}>Unlock Telegram</Text>
            </TouchableOpacity>
          </View>
        ) : (
          <>
            {showPinSetup && (
              <View style={styles.pinSetupBox}>
                <Text style={styles.sectionTitle}>
                  {tgPin ? 'Change or Remove Telegram PIN' : 'Set 4–6 Digit Telegram PIN'}
                </Text>
                <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center' }}>
                  <TextInput
                    style={[styles.input, { flex: 1, marginBottom: 0 }]}
                    keyboardType="number-pad"
                    maxLength={6}
                    secureTextEntry
                    placeholder={tgPin ? 'New PIN (blank = remove)' : '4–6 digit PIN'}
                    placeholderTextColor="#6b7280"
                    value={newPinInput}
                    onChangeText={(t) => setNewPinInput(t.replace(/\D/g, ''))}
                  />
                  <TouchableOpacity style={styles.smallBtn} onPress={handleSavePin}>
                    <Text style={styles.primaryBtnText}>Save</Text>
                  </TouchableOpacity>
                </View>
              </View>
            )}

            {!status.connected ? (
              <View style={styles.loginBox}>
                <Text style={styles.sectionTitle}>Sign in to Telegram</Text>
                <Text style={styles.mutedText}>
                  Get your API ID & Hash from my.telegram.org to browse your channels directly.
                </Text>
                {authStep === 'creds' ? (
                  <>
                    <TextInput
                      style={styles.input}
                      placeholder="API ID (e.g. 12345678)"
                      placeholderTextColor="#6b7280"
                      keyboardType="number-pad"
                      value={apiId}
                      onChangeText={setApiId}
                    />
                    <TextInput
                      style={styles.input}
                      placeholder="API Hash"
                      placeholderTextColor="#6b7280"
                      value={apiHash}
                      onChangeText={setApiHash}
                    />
                    <TextInput
                      style={styles.input}
                      placeholder="Phone (+91...)"
                      placeholderTextColor="#6b7280"
                      keyboardType="phone-pad"
                      value={phone}
                      onChangeText={setPhone}
                    />
                    <TouchableOpacity
                      style={styles.primaryBtn}
                      disabled={authBusy}
                      onPress={async () => {
                        setAuthBusy(true);
                        try {
                          await sendMobileTelegramCode(parseInt(apiId, 10), apiHash.trim(), phone.trim());
                          setAuthStep('code');
                        } catch (e) {
                          Alert.alert('Telegram Error', e instanceof Error ? e.message : 'Failed to send code');
                        } finally {
                          setAuthBusy(false);
                        }
                      }}
                    >
                      <Text style={styles.primaryBtnText}>{authBusy ? 'Sending...' : 'Send OTP Code'}</Text>
                    </TouchableOpacity>
                  </>
                ) : (
                  <>
                    <TextInput
                      style={styles.input}
                      placeholder="OTP Code"
                      placeholderTextColor="#6b7280"
                      keyboardType="number-pad"
                      value={code}
                      onChangeText={setCode}
                    />
                    <TextInput
                      style={styles.input}
                      placeholder="2FA Password (if enabled)"
                      placeholderTextColor="#6b7280"
                      secureTextEntry
                      value={password2fa}
                      onChangeText={setPassword2fa}
                    />
                    <TouchableOpacity
                      style={styles.primaryBtn}
                      disabled={authBusy}
                      onPress={async () => {
                        setAuthBusy(true);
                        try {
                          const st = await verifyMobileTelegramCode(code.trim(), password2fa || undefined);
                          setStatus(st);
                          await loadChannels();
                        } catch (e) {
                          Alert.alert('Verification Failed', e instanceof Error ? e.message : 'Invalid code');
                        } finally {
                          setAuthBusy(false);
                        }
                      }}
                    >
                      <Text style={styles.primaryBtnText}>{authBusy ? 'Verifying...' : 'Verify & Connect'}</Text>
                    </TouchableOpacity>
                  </>
                )}
              </View>
            ) : !activeChannel ? (
              <View style={{ flex: 1 }}>
                <View style={styles.searchBar}>
                  <Ionicons name="search" size={16} color="#9ca3af" />
                  <TextInput
                    style={styles.searchInput}
                    placeholder="Filter channels or enter @username..."
                    placeholderTextColor="#6b7280"
                    value={channelFilter}
                    onChangeText={(t) => {
                      setChannelFilter(t);
                      setCustomChannel(t);
                    }}
                    onSubmitEditing={() => {
                      if (customChannel.trim()) {
                        void openChannel(customChannel.trim(), customChannel.trim());
                      }
                    }}
                  />
                  {customChannel.trim().startsWith('@') && (
                    <TouchableOpacity
                      style={styles.smallBtn}
                      onPress={() => void openChannel(customChannel.trim(), customChannel.trim())}
                    >
                      <Text style={styles.primaryBtnText}>Open</Text>
                    </TouchableOpacity>
                  )}
                </View>

                <FlatList
                  data={filteredChannels}
                  keyExtractor={(item) => item.id}
                  ListHeaderComponent={
                    <TouchableOpacity
                      style={styles.channelRow}
                      onPress={() => void openChannel('me', 'Saved Messages')}
                    >
                      <View style={[styles.avatar, { backgroundColor: '#2AABEE' }]}>
                        <Ionicons name="bookmark" size={18} color="#fff" />
                      </View>
                      <View style={{ flex: 1 }}>
                        <Text style={styles.channelTitle}>Saved Messages</Text>
                        <Text style={styles.channelSub}>Your personal Telegram cloud</Text>
                      </View>
                      <Ionicons name="chevron-forward" size={18} color="#6b7280" />
                    </TouchableOpacity>
                  }
                  renderItem={({ item }) => (
                    <TouchableOpacity
                      style={styles.channelRow}
                      onPress={() => void openChannel(item.target, item.title)}
                    >
                      <View style={styles.avatar}>
                        <Text style={styles.avatarText}>{(item.title || 'C')[0].toUpperCase()}</Text>
                      </View>
                      <View style={{ flex: 1 }}>
                        <Text style={styles.channelTitle} numberOfLines={1}>
                          {item.title}
                        </Text>
                        <Text style={styles.channelSub} numberOfLines={1}>
                          {item.username ? `@${item.username}` : 'Private Group / Channel'}
                        </Text>
                      </View>
                      <Ionicons name="chevron-forward" size={18} color="#6b7280" />
                    </TouchableOpacity>
                  )}
                />
              </View>
            ) : (
              <View style={{ flex: 1 }}>
                {/* Channel Feed Controls */}
                <View style={styles.feedControls}>
                  <View style={[styles.searchBar, { flex: 1, margin: 0 }]}>
                    <Ionicons name="search" size={15} color="#9ca3af" />
                    <TextInput
                      style={styles.searchInput}
                      placeholder="Search inside channel..."
                      placeholderTextColor="#6b7280"
                      value={feedQuery}
                      onChangeText={setFeedQuery}
                      onSubmitEditing={() =>
                        void openChannel(activeChannel.target, activeChannel.title, feedQuery)
                      }
                    />
                  </View>
                  <TouchableOpacity
                    style={[styles.smallBtn, { backgroundColor: '#262626' }]}
                    disabled={scanningAll}
                    onPress={async () => {
                      setScanningAll(true);
                      setScanNote('Scanning channel...');
                      try {
                        const count = await scanMobileTelegramChannel(
                          activeChannel.target,
                          profileId,
                          targetCategory,
                          (msg) => setScanNote(msg),
                          onLibraryChanged
                        );
                        setScanNote(`Done: ${count} items synced.`);
                        await onLibraryChanged();
                      } catch (e) {
                        setScanNote(e instanceof Error ? e.message : 'Scan failed');
                      } finally {
                        setScanningAll(false);
                      }
                    }}
                  >
                    <Text style={styles.primaryBtnText}>{scanningAll ? 'Scanning...' : 'Scan All'}</Text>
                  </TouchableOpacity>
                </View>

                {/* Category chips + Grid/List toggle */}
                <View style={[styles.catRow, { justifyContent: 'space-between', alignItems: 'center' }]}>
                  <View style={{ flexDirection: 'row', gap: 8 }}>
                    {(['auto', 'movie', 'series', 'anime'] as const).map((cat) => (
                      <TouchableOpacity
                        key={cat}
                        style={[styles.catChip, targetCategory === cat && styles.catChipActive]}
                        onPress={() => setTargetCategory(cat)}
                      >
                        <Text style={[styles.catChipText, targetCategory === cat && { color: '#fff' }]}>
                          {cat === 'auto' ? 'Auto' : cat.charAt(0).toUpperCase() + cat.slice(1)}
                        </Text>
                      </TouchableOpacity>
                    ))}
                  </View>
                  <TouchableOpacity
                    style={styles.catChip}
                    onPress={() => setViewMode((m) => (m === 'list' ? 'grid' : 'list'))}
                  >
                    <Ionicons
                      name={viewMode === 'list' ? 'grid-outline' : 'list-outline'}
                      size={15}
                      color="#fff"
                    />
                  </TouchableOpacity>
                </View>

                {scanNote ? (
                  <Text style={{ color: '#46d369', fontSize: 12, paddingHorizontal: 14, marginBottom: 6 }}>
                    {scanNote}
                  </Text>
                ) : null}

                {loadingFeed ? (
                  <View style={styles.centerBox}>
                    <ActivityIndicator size="large" color="#2AABEE" />
                  </View>
                ) : (
                  <FlatList
                    key={`tg-feed-${viewMode}`}
                    data={entries}
                    numColumns={viewMode === 'grid' ? 2 : 1}
                    keyExtractor={(item) => String(item.msgId)}
                    columnWrapperStyle={viewMode === 'grid' ? { gap: 10 } : undefined}
                    contentContainerStyle={{ padding: 12, paddingBottom: 90, gap: 10 }}
                    renderItem={({ item }) => {
                      const isSel = selectedIds.has(item.msgId);
                      const isFetching = fetchingIds.has(item.msgId);
                      const isDone = fetchedIds.has(item.msgId);
                      if (viewMode === 'grid') {
                        return (
                          <View style={[styles.gridCard, isSel && styles.feedCardSelected]}>
                            <TouchableOpacity
                              onPress={() => {
                                setSelectedIds((prev) => {
                                  const next = new Set(prev);
                                  if (next.has(item.msgId)) next.delete(item.msgId);
                                  else next.add(item.msgId);
                                  return next;
                                });
                              }}
                            >
                              {item.thumbBase64 ? (
                                <Image source={{ uri: item.thumbBase64 }} style={styles.gridThumb} />
                              ) : (
                                <View style={[styles.gridThumb, styles.centerBox]}>
                                  <Ionicons name="film-outline" size={28} color="#6b7280" />
                                </View>
                              )}
                              <View style={styles.gridBadge}>
                                <Text style={{ color: '#fff', fontSize: 10, fontWeight: '700' }}>
                                  {item.quality ? `${item.quality}p` : 'HD'}
                                </Text>
                              </View>
                              <View style={styles.gridCheck}>
                                <Ionicons
                                  name={isSel ? 'checkbox' : 'square-outline'}
                                  size={18}
                                  color={isSel ? '#2AABEE' : '#e5e7eb'}
                                />
                              </View>
                            </TouchableOpacity>
                            <View style={{ padding: 8, gap: 6 }}>
                              <Text style={styles.feedTitle} numberOfLines={2}>
                                {item.title}
                              </Text>
                              <Text style={{ color: '#6b7280', fontSize: 10.5 }} numberOfLines={1}>
                                {item.fileName}
                              </Text>
                              <View style={{ flexDirection: 'row', gap: 6 }}>
                                {onPlayMedia && (
                                  <TouchableOpacity
                                    style={[
                                      styles.fetchBtn,
                                      { backgroundColor: '#fff', borderColor: '#fff' },
                                      startingMsgId === item.msgId && { opacity: 0.7 },
                                    ]}
                                    disabled={startingMsgId !== null}
                                    onPress={() => handleDirectPlay(item)}
                                  >
                                    {startingMsgId === item.msgId ? (
                                      <ActivityIndicator size="small" color="#000" />
                                    ) : (
                                      <Ionicons name="play" size={14} color="#000" />
                                    )}
                                  </TouchableOpacity>
                                )}
                                <TouchableOpacity
                                  style={[
                                    styles.fetchBtn,
                                    { flex: 1, justifyContent: 'center' },
                                    isDone && { backgroundColor: 'rgba(70,211,105,0.2)', borderColor: '#46d369' },
                                  ]}
                                  disabled={isFetching}
                                  onPress={() => void handleFetchEntries([item])}
                                >
                                  {isFetching ? (
                                    <ActivityIndicator size="small" color="#fff" />
                                  ) : (
                                    <Ionicons
                                      name={isDone ? 'checkmark-circle' : 'add-circle-outline'}
                                      size={14}
                                      color={isDone ? '#46d369' : '#fff'}
                                    />
                                  )}
                                  <Text style={[styles.fetchBtnText, isDone && { color: '#46d369' }]}>
                                    {isDone ? 'Added' : 'Fetch'}
                                  </Text>
                                </TouchableOpacity>
                              </View>
                            </View>
                          </View>
                        );
                      }
                      return (
                        <View style={[styles.feedCard, isSel && styles.feedCardSelected]}>
                          <TouchableOpacity
                            style={styles.checkBox}
                            onPress={() => {
                              setSelectedIds((prev) => {
                                const next = new Set(prev);
                                if (next.has(item.msgId)) next.delete(item.msgId);
                                else next.add(item.msgId);
                                return next;
                              });
                            }}
                          >
                            <Ionicons
                              name={isSel ? 'checkbox' : 'square-outline'}
                              size={20}
                              color={isSel ? '#2AABEE' : '#6b7280'}
                            />
                          </TouchableOpacity>
                          {item.thumbBase64 ? (
                            <Image source={{ uri: item.thumbBase64 }} style={styles.feedThumb} />
                          ) : (
                            <View style={[styles.feedThumb, styles.centerBox]}>
                              <Ionicons name="film-outline" size={22} color="#6b7280" />
                            </View>
                          )}
                          <View style={{ flex: 1, minWidth: 0 }}>
                            <Text style={styles.feedTitle} numberOfLines={2}>
                              {item.title}
                            </Text>
                            <Text style={{ color: '#6b7280', fontSize: 11, marginTop: 1 }} numberOfLines={1}>
                              {item.fileName}
                            </Text>
                            <Text style={styles.feedMeta}>
                              {item.quality ? `${item.quality}p` : 'HD'}
                              {item.duration > 0 ? ` • ${formatSec(item.duration)}` : ''}
                              {item.mediaType === 'episode' && item.episodeNumber
                                ? ` • S${String(item.seasonNumber ?? 1).padStart(2, '0')}E${String(
                                    item.episodeNumber
                                  ).padStart(2, '0')}`
                                : ''}
                            </Text>
                            <View style={{ flexDirection: 'row', gap: 8, marginTop: 6 }}>
                              {onPlayMedia && (
                                <TouchableOpacity
                                  style={[
                                    styles.fetchBtn,
                                    { backgroundColor: '#fff', borderColor: '#fff' },
                                    startingMsgId === item.msgId && { opacity: 0.7 },
                                  ]}
                                  disabled={startingMsgId !== null}
                                  onPress={() => handleDirectPlay(item)}
                                >
                                  {startingMsgId === item.msgId ? (
                                    <ActivityIndicator size="small" color="#000" />
                                  ) : (
                                    <Ionicons name="play" size={14} color="#000" />
                                  )}
                                  <Text style={[styles.fetchBtnText, { color: '#000' }]}>
                                    {startingMsgId === item.msgId ? 'Starting...' : 'Play'}
                                  </Text>
                                </TouchableOpacity>
                              )}
                              <TouchableOpacity
                                style={[
                                  styles.fetchBtn,
                                  isDone && { backgroundColor: 'rgba(70,211,105,0.2)', borderColor: '#46d369' },
                                ]}
                                disabled={isFetching}
                                onPress={() => void handleFetchEntries([item])}
                              >
                                {isFetching ? (
                                  <ActivityIndicator size="small" color="#fff" />
                                ) : (
                                  <Ionicons
                                    name={isDone ? 'checkmark-circle' : 'add-circle-outline'}
                                    size={14}
                                    color={isDone ? '#46d369' : '#fff'}
                                  />
                                )}
                                <Text style={[styles.fetchBtnText, isDone && { color: '#46d369' }]}>
                                  {isDone ? 'Added' : 'Fetch'}
                                </Text>
                              </TouchableOpacity>
                              {item.teraboxUrl && onPlayTeraBoxUrl && (
                                <TouchableOpacity
                                  style={[styles.fetchBtn, { borderColor: '#38bdf8' }]}
                                  onPress={() => onPlayTeraBoxUrl(item.teraboxUrl!, item.title)}
                                >
                                  <Ionicons name="cloud-outline" size={14} color="#38bdf8" />
                                  <Text style={[styles.fetchBtnText, { color: '#38bdf8' }]}>TeraBox</Text>
                                </TouchableOpacity>
                              )}
                            </View>
                          </View>
                        </View>
                      );
                    }}
                    ListFooterComponent={
                      hasMore ? (
                        <TouchableOpacity
                          style={[styles.primaryBtn, { marginTop: 6, backgroundColor: '#1f2937' }]}
                          disabled={loadingMore}
                          onPress={handleLoadMore}
                        >
                          <Text style={styles.primaryBtnText}>
                            {loadingMore ? 'Loading...' : 'Load More (12)'}
                          </Text>
                        </TouchableOpacity>
                      ) : undefined
                    }
                  />
                )}

                {selectedIds.size > 0 && (
                  <View style={styles.floatingBar}>
                    <Text style={{ color: '#fff', fontWeight: '700', fontSize: 13 }}>
                      {selectedIds.size} selected
                    </Text>
                    <TouchableOpacity
                      style={styles.smallBtn}
                      onPress={() =>
                        void handleFetchEntries(entries.filter((e) => selectedIds.has(e.msgId)))
                      }
                    >
                      <Text style={styles.primaryBtnText}>Fetch Selected</Text>
                    </TouchableOpacity>
                  </View>
                )}
              </View>
            )}
          </>
        )}
      </SafeAreaView>
    </Modal>
  );
};

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#0e1621' },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 14,
    paddingVertical: 12,
    backgroundColor: '#17212b',
    borderBottomWidth: 1,
    borderBottomColor: 'rgba(255,255,255,0.08)',
  },
  headerIconBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(255,255,255,0.07)',
  },
  headerTitle: { color: '#fff', fontSize: 17, fontWeight: '800' },
  headerSub: { color: '#8b9bb4', fontSize: 12 },
  centerBox: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  pinGate: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 28, gap: 12 },
  pinTitle: { color: '#fff', fontSize: 22, fontWeight: '800' },
  pinSub: { color: '#9ca3af', fontSize: 13, textAlign: 'center', marginBottom: 4 },
  pinInput: {
    width: 170,
    backgroundColor: '#17212b',
    color: '#fff',
    borderRadius: 10,
    padding: 12,
    fontSize: 20,
    textAlign: 'center',
    letterSpacing: 6,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.16)',
  },
  errorText: { color: '#ef4444', fontSize: 13 },
  pinSetupBox: {
    margin: 12,
    padding: 12,
    borderRadius: 10,
    backgroundColor: '#17212b',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.1)',
    gap: 8,
  },
  loginBox: { padding: 20, gap: 12 },
  sectionTitle: { color: '#fff', fontSize: 16, fontWeight: '700' },
  mutedText: { color: '#8b9bb4', fontSize: 13 },
  input: {
    backgroundColor: '#17212b',
    color: '#fff',
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 14,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.1)',
  },
  primaryBtn: {
    backgroundColor: '#2AABEE',
    borderRadius: 10,
    paddingVertical: 12,
    paddingHorizontal: 20,
    alignItems: 'center',
    justifyContent: 'center',
  },
  smallBtn: {
    backgroundColor: '#2AABEE',
    borderRadius: 8,
    paddingVertical: 9,
    paddingHorizontal: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  primaryBtnText: { color: '#fff', fontWeight: '700', fontSize: 13 },
  searchBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    margin: 12,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 10,
    backgroundColor: '#17212b',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.08)',
  },
  searchInput: { flex: 1, color: '#fff', fontSize: 14, paddingVertical: 2 },
  channelRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 14,
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: 'rgba(255,255,255,0.05)',
  },
  avatar: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: '#2b5278',
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarText: { color: '#fff', fontSize: 17, fontWeight: '800' },
  channelTitle: { color: '#fff', fontSize: 15, fontWeight: '700' },
  channelSub: { color: '#8b9bb4', fontSize: 12 },
  feedControls: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 12,
    paddingTop: 10,
  },
  catRow: {
    flexDirection: 'row',
    gap: 8,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  catChip: {
    paddingHorizontal: 12,
    paddingVertical: 5,
    borderRadius: 999,
    backgroundColor: '#17212b',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.1)',
  },
  catChipActive: { backgroundColor: '#2AABEE', borderColor: '#2AABEE' },
  catChipText: { color: '#8b9bb4', fontSize: 12, fontWeight: '600' },
  feedCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    padding: 10,
    borderRadius: 12,
    backgroundColor: '#17212b',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.07)',
  },
  feedCardSelected: { borderColor: '#2AABEE', backgroundColor: '#1b2b3b' },
  checkBox: { padding: 4 },
  feedThumb: { width: 84, height: 56, borderRadius: 6, backgroundColor: '#0e1621' },
  gridCard: {
    flex: 1,
    borderRadius: 12,
    overflow: 'hidden',
    backgroundColor: '#17212b',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.07)',
  },
  gridThumb: { width: '100%', height: 110, backgroundColor: '#0e1621' },
  gridBadge: {
    position: 'absolute',
    left: 6,
    bottom: 6,
    backgroundColor: 'rgba(0,0,0,0.75)',
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 4,
  },
  gridCheck: {
    position: 'absolute',
    right: 6,
    top: 6,
    backgroundColor: 'rgba(0,0,0,0.55)',
    borderRadius: 4,
    padding: 2,
  },
  feedTitle: { color: '#fff', fontSize: 13.5, fontWeight: '700' },
  feedMeta: { color: '#8b9bb4', fontSize: 11.5, marginTop: 2 },
  fetchBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.2)',
    backgroundColor: 'rgba(255,255,255,0.06)',
  },
  fetchBtnText: { color: '#fff', fontSize: 11.5, fontWeight: '700' },
  floatingBar: {
    position: 'absolute',
    left: 16,
    right: 16,
    bottom: 16,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderRadius: 12,
    backgroundColor: '#17212b',
    borderWidth: 1,
    borderColor: '#2AABEE',
  },
});
