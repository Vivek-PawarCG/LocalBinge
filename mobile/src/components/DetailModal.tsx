import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Image,
  KeyboardAvoidingView,
  Modal,
  NativeModules,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import * as FileSystem from 'expo-file-system/legacy';
import { LinearGradient } from 'expo-linear-gradient';
import { Ionicons } from '@expo/vector-icons';
import { MobileGroupedItem, MobileMediaItem } from '../types';
import { detectMobileQuality } from '../utils';
import { updateMobileCategory, updateMobileGroupMetadata } from '../storage';
import { MobileRichDetails, fetchRichMobileDetails } from '../cinemetaDetails';
import {
  FIX_MATCH_SOURCE_LABELS,
  FixMatchSource,
  MobileMetadataCandidate,
  cleanFixMatchQuery,
  enrichCandidateByImdbId,
  searchMobileMetadataCandidates,
} from '../resolvers';
import {
  cancelMobileDownload,
  pauseMobileDownload,
  resumeMobileDownload,
  startMobileDownload,
  useActiveDownloads,
} from '../downloadManager';

interface DetailModalProps {
  group: MobileGroupedItem;
  suggestions: MobileGroupedItem[];
  onClose: () => void;
  onPlay: (item: MobileMediaItem) => void;
  onToggleMyList: (group: MobileGroupedItem) => void;
  onDownloaded: (id: number, localUri: string) => void;
  onDelete?: (group: MobileGroupedItem) => void;
  onMetadataUpdated?: () => Promise<void>;
  onSelectSuggestion: (group: MobileGroupedItem) => void;
}

export const DetailModal: React.FC<DetailModalProps> = ({
  group,
  suggestions,
  onClose,
  onPlay,
  onToggleMyList,
  onDownloaded,
  onDelete,
  onMetadataUpdated,
  onSelectSuggestion,
}) => {
  const activeDownloads = useActiveDownloads();
  const [selectedVersionId, setSelectedVersionId] = useState<number>(group.primaryItem.id);
  const [showFixMatch, setShowFixMatch] = useState(false);
  const [fixQuery, setFixQuery] = useState(group.title);
  const [fixResults, setFixResults] = useState<MobileMetadataCandidate[]>([]);
  const [fixSearching, setFixSearching] = useState(false);
  const [fixError, setFixError] = useState<string | null>(null);
  const [fixFailedBanner, setFixFailedBanner] = useState<string | null>(null);
  const [fixSourceFilter, setFixSourceFilter] = useState<'all' | FixMatchSource>('all');
  const [fixAvailableSources, setFixAvailableSources] = useState<FixMatchSource[]>([]);
  const [applyingCandidateId, setApplyingCandidateId] = useState<string | null>(null);
  const [fixSearchedQuery, setFixSearchedQuery] = useState<string | null>(null);
  const [fixNeedsPrompt, setFixNeedsPrompt] = useState(false);
  const searchSeqRef = useRef(0);
  const searchAbortRef = useRef<AbortController | null>(null);

  const visibleFixResults = useMemo(() => {
    if (fixSourceFilter === 'all') return fixResults;
    return fixResults.filter(
      (c) => c.source === fixSourceFilter || c.sources.includes(fixSourceFilter)
    );
  }, [fixResults, fixSourceFilter]);

  const runFixMatchSearch = async (rawQuery: string) => {
    const cleaned = cleanFixMatchQuery(rawQuery);
    if (!cleaned) {
      setFixResults([]);
      setFixError(null);
      setFixFailedBanner(null);
      setFixSearchedQuery(null);
      setFixNeedsPrompt(true);
      return;
    }
    searchAbortRef.current?.abort();
    const ctrl = new AbortController();
    searchAbortRef.current = ctrl;
    const seq = ++searchSeqRef.current;

    setFixNeedsPrompt(false);
    setFixError(null);
    setFixFailedBanner(null);
    setFixSearching(true);
    setFixSearchedQuery(cleaned);
    try {
      const res = await searchMobileMetadataCandidates(
        cleaned,
        group.isSeries ? 'series' : 'movie',
        {
          hintYear: group.year,
          signal: ctrl.signal,
        }
      );
      if (seq !== searchSeqRef.current) return;
      setFixAvailableSources(res.availableSources);
      if (res.succeededSources.length === 0 && res.failedSources.length > 0) {
        setFixResults([]);
        setFixError(
          `Search failed — ${res.failedSources.map((f) => `${f.label} ${f.reason}`).join(' · ')}`
        );
      } else {
        setFixResults(res.candidates);
        if (res.failedSources.length > 0) {
          setFixFailedBanner(
            res.failedSources.map((f) => `${f.label} ${f.reason}`).join(' · ')
          );
        }
      }
    } catch {
      if (ctrl.signal.aborted || seq !== searchSeqRef.current) return;
      setFixResults([]);
      setFixError('Search failed — check your connection and try again.');
    } finally {
      if (seq === searchSeqRef.current) {
        setFixSearching(false);
      }
    }
  };

  useEffect(() => {
    if (!showFixMatch) {
      searchAbortRef.current?.abort();
    }
  }, [showFixMatch]);
  const [customPosterUrl, setCustomPosterUrl] = useState(group.poster_url || '');
  const [snapSec, setSnapSec] = useState('50');
  const [capturingSnap, setCapturingSnap] = useState(false);
  const [richDetails, setRichDetails] = useState<MobileRichDetails | null>(null);

  useEffect(() => {
    let cancelled = false;
    setRichDetails(null);
    fetchRichMobileDetails(group.isSeries ? 'series' : 'movie', group.title, group.year)
      .then((res) => {
        if (!cancelled) setRichDetails(res);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [group.key, group.title, group.isSeries, group.year]);

  const seasons = useMemo(() => {
    if (!group.isSeries) return [];
    const set = new Set<number>();
    for (const ep of group.episodes) {
      set.add(ep.season_number || 1);
    }
    return Array.from(set).sort((a, b) => a - b);
  }, [group]);

  const [selectedSeason, setSelectedSeason] = useState<number>(seasons[0] || 1);

  useEffect(() => {
    setSelectedSeason(seasons[0] || 1);
    setSelectedVersionId(group.primaryItem.id);
  }, [group.key, group.primaryItem.id, seasons]);

  const activeMovieItem = useMemo(() => {
    if (group.isSeries) return group.primaryItem;
    return group.versions.find((v) => v.id === selectedVersionId) || group.primaryItem;
  }, [group, selectedVersionId]);

  const seasonEpisodes = useMemo(() => {
    if (!group.isSeries) return [];
    return group.episodes.filter((e) => (e.season_number || 1) === selectedSeason);
  }, [group, selectedSeason]);

  const bg = group.backdrop_url || group.poster_url;
  const isPrimaryOffline = Boolean(activeMovieItem.offline_uri);
  const primaryActiveDl = activeDownloads.find((d) => d.id === activeMovieItem.id);

  const handleDownloadItem = (target: MobileMediaItem) => {
    const existing = activeDownloads.find((d) => d.id === target.id);
    if (existing) {
      if (existing.status === 'paused') resumeMobileDownload(target.id);
      else if (existing.status === 'downloading') pauseMobileDownload(target.id);
      else cancelMobileDownload(target.id);
      return;
    }
    startMobileDownload(target, onDownloaded);
  };

  const playLabel = group.isSeries
    ? `${group.primaryItem.position > 5 ? 'Resume' : 'Play'} S${String(
        group.primaryItem.season_number || 1
      ).padStart(2, '0')}E${String(group.primaryItem.episode_number || 1).padStart(2, '0')}`
    : activeMovieItem.position > 5
    ? 'Resume'
    : 'Play';

  return (
    <Modal visible animationType="slide" onRequestClose={onClose}>
      <ScrollView style={styles.container} contentContainerStyle={{ paddingBottom: 48 }}>
        <View style={styles.hero}>
          {bg ? (
            <>
              <Image source={{ uri: bg }} style={StyleSheet.absoluteFill} resizeMode="cover" blurRadius={24} />
              <View style={[StyleSheet.absoluteFill, { backgroundColor: 'rgba(10,10,10,0.45)' }]} />
              <Image source={{ uri: bg }} style={styles.heroImageContain} resizeMode="contain" />
            </>
          ) : (
            <View style={[styles.heroImg, { backgroundColor: '#1a1a1a' }]} />
          )}
          <LinearGradient colors={['transparent', 'rgba(10,10,10,0.75)', '#0a0a0a']} style={styles.grad} />
          <TouchableOpacity onPress={onClose} style={styles.closeBtn}>
            <Ionicons name="close" size={22} color="#fff" />
          </TouchableOpacity>
        </View>

        <View style={styles.body}>
          <Text style={styles.title}>{group.title}</Text>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8, marginTop: 6 }}>
            {richDetails?.rating && (
              <Text style={{ color: '#e5e5e5', fontSize: 13, fontWeight: '700' }}>
                <Text style={{ color: '#f5c518' }}>★ </Text>
                {richDetails.rating}
              </Text>
            )}
            {group.year ? <Text style={styles.meta}>{group.year}</Text> : null}
            {richDetails?.certification ? (
              <View style={{ borderWidth: 1, borderColor: 'rgba(255,255,255,0.4)', borderRadius: 4, paddingHorizontal: 5, paddingVertical: 1 }}>
                <Text style={{ color: '#e5e5e5', fontSize: 10.5, fontWeight: '700' }}>{richDetails.certification}</Text>
              </View>
            ) : null}
            <Text style={styles.meta}>
              {group.isSeries ? `${group.episodes.length} Episodes` : isPrimaryOffline ? 'Offline Ready' : 'Stream'}
            </Text>
          </View>

          {/* Category Switcher */}
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6, marginTop: 12 }}>
            {(['movie', 'series', 'anime', 'private'] as const).map((cat) => {
              const active = group.category === cat;
              return (
                <TouchableOpacity
                  key={cat}
                  style={[styles.qualityChip, active && styles.qualityChipActive]}
                  onPress={async () => {
                    const ids = group.isSeries
                      ? group.episodes.map((e) => e.id)
                      : group.versions.map((v) => v.id);
                    await updateMobileCategory(ids, cat);
                    await onMetadataUpdated?.();
                    if (cat === 'private') onClose();
                  }}
                >
                  <Text style={[styles.qualityText, active && { color: '#000' }]}>
                    {cat === 'private' ? 'Move to Private' : cat.charAt(0).toUpperCase() + cat.slice(1)}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </ScrollView>

          {/* Multi-Quality Selector for Movies */}
          {!group.isSeries && group.versions.length > 1 && (
            <View style={{ flexDirection: 'row', gap: 8, marginTop: 12 }}>
              {group.versions.map((v) => {
                const q = detectMobileQuality(v.title);
                const label = q > 0 ? `${q}p` : 'HD';
                const active = v.id === activeMovieItem.id;
                return (
                  <TouchableOpacity
                    key={v.id}
                    style={[styles.qualityChip, active && styles.qualityChipActive]}
                    onPress={() => setSelectedVersionId(v.id)}
                  >
                    <Text style={[styles.qualityText, active && { color: '#000' }]}>{label}</Text>
                  </TouchableOpacity>
                );
              })}
            </View>
          )}

          <TouchableOpacity
            style={styles.playBtn}
            onPress={() => {
              onClose();
              onPlay(activeMovieItem);
            }}
          >
            <Ionicons name="play" size={20} color="#000" />
            <Text style={styles.playText}>{playLabel}</Text>
          </TouchableOpacity>

          <View style={styles.actionRow}>
            <TouchableOpacity style={styles.actionBtn} onPress={() => onToggleMyList(group)}>
              <Ionicons
                name={group.in_my_list ? 'checkmark' : 'add'}
                size={22}
                color={group.in_my_list ? '#46d369' : '#fff'}
              />
              <Text style={styles.actionLabel}>My List</Text>
            </TouchableOpacity>

            {!group.isSeries && (
              <TouchableOpacity
                style={styles.actionBtn}
                disabled={isPrimaryOffline}
                onPress={() => handleDownloadItem(activeMovieItem)}
              >
                <Ionicons
                  name={
                    isPrimaryOffline
                      ? 'checkmark-circle'
                      : primaryActiveDl?.status === 'paused'
                      ? 'play-circle-outline'
                      : primaryActiveDl
                      ? 'pause-circle-outline'
                      : 'download-outline'
                  }
                  size={22}
                  color={isPrimaryOffline ? '#46d369' : primaryActiveDl ? '#38bdf8' : '#fff'}
                />
                <Text style={styles.actionLabel}>
                  {isPrimaryOffline
                    ? 'Saved'
                    : primaryActiveDl?.status === 'paused'
                    ? `Paused ${primaryActiveDl.pct}%`
                    : primaryActiveDl
                    ? `${primaryActiveDl.pct}%`
                    : 'Download'}
                </Text>
              </TouchableOpacity>
            )}

            {!group.isSeries && primaryActiveDl && (
              <TouchableOpacity style={styles.actionBtn} onPress={() => cancelMobileDownload(activeMovieItem.id)}>
                <Ionicons name="close-circle-outline" size={22} color="#f87171" />
                <Text style={[styles.actionLabel, { color: '#f87171' }]}>Stop</Text>
              </TouchableOpacity>
            )}

            <TouchableOpacity
              style={styles.actionBtn}
              onPress={() => {
                const cleaned = cleanFixMatchQuery(group.title);
                setFixQuery(cleaned);
                setCustomPosterUrl(group.poster_url || '');
                setFixResults([]);
                setFixError(null);
                setFixSearchedQuery(null);
                setShowFixMatch(true);
                if (cleaned) {
                  void runFixMatchSearch(cleaned);
                } else {
                  setFixNeedsPrompt(true);
                }
              }}
            >
              <Ionicons name="color-wand-outline" size={22} color="#fff" />
              <Text style={styles.actionLabel}>Fix Match</Text>
            </TouchableOpacity>

            {onDelete && (
              <TouchableOpacity style={styles.actionBtn} onPress={() => onDelete(group)}>
                <Ionicons name="trash-outline" size={22} color="#f87171" />
                <Text style={[styles.actionLabel, { color: '#f87171' }]}>Remove</Text>
              </TouchableOpacity>
            )}
          </View>

          {primaryActiveDl?.error && <Text style={styles.errText}>{primaryActiveDl.error}</Text>}

          {(group.overview || richDetails?.overview) ? (
            <Text style={styles.overview}>{group.overview || richDetails?.overview}</Text>
          ) : null}

          {(group.genres || richDetails?.genres?.length || richDetails?.director) && (
            <View style={{ marginTop: 10, gap: 4 }}>
              {(group.genres || richDetails?.genres?.length) ? (
                <Text style={{ color: '#9ca3af', fontSize: 12.5 }}>
                  Genres: <Text style={{ color: '#e5e5e5' }}>{group.genres || richDetails?.genres?.join(', ')}</Text>
                </Text>
              ) : null}
              {richDetails?.director ? (
                <Text style={{ color: '#9ca3af', fontSize: 12.5 }}>
                  Director / Creator: <Text style={{ color: '#e5e5e5' }}>{richDetails.director}</Text>
                </Text>
              ) : null}
            </View>
          )}

          {richDetails && richDetails.cast.length > 0 && (
            <View style={{ marginTop: 20 }}>
              <Text style={styles.sectionTitle}>Cast</Text>
              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 12, paddingTop: 4 }}>
                {richDetails.cast.map((c, idx) => (
                  <View key={`${c.name}-${idx}`} style={{ width: 76, alignItems: 'center' }}>
                    {c.photo ? (
                      <Image
                        source={{ uri: c.photo }}
                        style={{ width: 60, height: 60, borderRadius: 30, backgroundColor: '#222', marginBottom: 6 }}
                      />
                    ) : (
                      <View style={{ width: 60, height: 60, borderRadius: 30, backgroundColor: '#222', alignItems: 'center', justifyContent: 'center', marginBottom: 6 }}>
                        <Text style={{ color: '#fff', fontWeight: '700', fontSize: 18 }}>{c.name[0]}</Text>
                      </View>
                    )}
                    <Text style={{ color: '#e5e5e5', fontSize: 11, fontWeight: '600', textAlign: 'center' }} numberOfLines={2}>
                      {c.name}
                    </Text>
                    {c.character ? (
                      <Text style={{ color: '#888', fontSize: 10, textAlign: 'center' }} numberOfLines={1}>
                        {c.character}
                      </Text>
                    ) : null}
                  </View>
                ))}
              </ScrollView>
            </View>
          )}

          {/* Episodes List for Series */}
          {group.isSeries && (
            <View style={{ marginTop: 22 }}>
              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8, marginBottom: 14 }}>
                {seasons.map((s) => (
                  <TouchableOpacity
                    key={s}
                    style={[styles.seasonTab, selectedSeason === s && styles.seasonTabActive]}
                    onPress={() => setSelectedSeason(s)}
                  >
                    <Text style={[styles.seasonTabText, selectedSeason === s && { color: '#000' }]}>
                      Season {s}
                    </Text>
                  </TouchableOpacity>
                ))}
              </ScrollView>

              <View style={{ gap: 10 }}>
                {seasonEpisodes.map((ep) => {
                  const epDl = activeDownloads.find((d) => d.id === ep.id);
                  const epOffline = Boolean(ep.offline_uri);
                  const epMeta = richDetails?.episodes.find(
                    (re) =>
                      re.season === (ep.season_number || 1) &&
                      re.episode === (ep.episode_number || 1)
                  );
                  return (
                    <TouchableOpacity
                      key={ep.id}
                      style={styles.epRow}
                      onPress={() => {
                        onClose();
                        onPlay(ep);
                      }}
                    >
                      {epMeta?.thumbnail ? (
                        <Image
                          source={{ uri: epMeta.thumbnail }}
                          style={{ width: 88, height: 52, borderRadius: 6, backgroundColor: '#1f1f1f' }}
                        />
                      ) : (
                        <View style={styles.epPlayIcon}>
                          <Ionicons name="play" size={16} color="#fff" />
                        </View>
                      )}
                      <View style={{ flex: 1 }}>
                        <Text style={styles.epTitle} numberOfLines={1}>
                          {ep.episode_number ? `E${String(ep.episode_number).padStart(2, '0')} • ` : ''}
                          {epMeta?.name || ep.title}
                        </Text>
                        {epMeta?.overview ? (
                          <Text style={{ color: '#9ca3af', fontSize: 11.5, marginTop: 2 }} numberOfLines={2}>
                            {epMeta.overview}
                          </Text>
                        ) : null}
                        <Text style={styles.epMeta}>
                          {epOffline
                            ? 'Downloaded Offline'
                            : epDl
                            ? `${epDl.status === 'paused' ? 'Paused' : 'Downloading'} ${epDl.pct}%`
                            : ep.position > 5
                            ? 'In Progress'
                            : 'Tap to play'}
                        </Text>
                      </View>
                      <TouchableOpacity
                        style={{ padding: 8 }}
                        disabled={epOffline}
                        onPress={() => handleDownloadItem(ep)}
                      >
                        <Ionicons
                          name={
                            epOffline
                              ? 'checkmark-circle'
                              : epDl?.status === 'paused'
                              ? 'play-circle-outline'
                              : epDl
                              ? 'pause-circle-outline'
                              : 'download-outline'
                          }
                          size={20}
                          color={epOffline ? '#46d369' : epDl ? '#38bdf8' : '#d4d4d4'}
                        />
                        {epDl ? (
                          <Text style={{ color: '#38bdf8', fontSize: 10, textAlign: 'center' }}>{epDl.pct}%</Text>
                        ) : null}
                      </TouchableOpacity>
                    </TouchableOpacity>
                  );
                })}
              </View>
            </View>
          )}

          {suggestions.length > 0 && (
            <View style={{ marginTop: 26 }}>
              <Text style={styles.sectionTitle}>More Like This</Text>
              <View style={styles.grid}>
                {suggestions.map((s) => (
                  <TouchableOpacity
                    key={s.key}
                    style={styles.gridCard}
                    onPress={() => onSelectSuggestion(s)}
                  >
                    {s.poster_url || s.backdrop_url ? (
                      <Image
                        source={{ uri: s.poster_url || s.backdrop_url || '' }}
                        style={styles.gridImg}
                        resizeMode="cover"
                      />
                    ) : (
                      <View style={[styles.gridImg, styles.gridFallback]}>
                        <Text style={styles.gridFallbackText} numberOfLines={2}>
                          {s.title}
                        </Text>
                      </View>
                    )}
                  </TouchableOpacity>
                ))}
              </View>
            </View>
          )}
        </View>
      </ScrollView>

      {showFixMatch && (
        <View
          style={[
            StyleSheet.absoluteFill,
            { backgroundColor: 'rgba(0,0,0,0.85)', justifyContent: 'flex-end', zIndex: 50 },
          ]}
        >
          <KeyboardAvoidingView
            behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
            style={{ flex: 1, justifyContent: 'flex-end' }}
          >
            <View
              style={{
                backgroundColor: '#141414',
                borderTopLeftRadius: 20,
                borderTopRightRadius: 20,
                padding: 20,
                maxHeight: '88%',
                borderTopWidth: 1,
                borderColor: '#262626',
              }}
            >
              <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 14 }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                  <Ionicons name="color-wand" size={20} color="#E50914" />
                  <Text style={{ color: '#fff', fontSize: 18, fontWeight: '800' }}>Fix Match &amp; Poster</Text>
                </View>
                <TouchableOpacity onPress={() => setShowFixMatch(false)}>
                  <Ionicons name="close" size={24} color="#aaa" />
                </TouchableOpacity>
              </View>

              <View style={{ flexDirection: 'row', gap: 8, marginBottom: 12 }}>
                <TextInput
                  style={{ flex: 1, backgroundColor: '#1f1f1f', color: '#fff', borderRadius: 10, paddingHorizontal: 12, paddingVertical: 10, borderWidth: 1, borderColor: '#333', fontSize: 14 }}
                  placeholder="Search title (IMDb, Cinemeta, AniList...)..."
                  placeholderTextColor="#666"
                  returnKeyType="search"
                  value={fixQuery}
                  onChangeText={(t) => {
                    setFixQuery(t);
                    if (fixNeedsPrompt && t.trim()) setFixNeedsPrompt(false);
                  }}
                  onSubmitEditing={() => void runFixMatchSearch(fixQuery)}
                />
                <TouchableOpacity
                  style={{ backgroundColor: '#E50914', borderRadius: 10, paddingHorizontal: 16, justifyContent: 'center' }}
                  disabled={fixSearching}
                  onPress={() => void runFixMatchSearch(fixQuery)}
                >
                  {fixSearching ? (
                    <ActivityIndicator size="small" color="#fff" />
                  ) : (
                    <Text style={{ color: '#fff', fontWeight: '700' }}>Search</Text>
                  )}
                </TouchableOpacity>
              </View>

              <View style={{ flexDirection: 'row', gap: 8, marginBottom: 14 }}>
                <TextInput
                  style={{ flex: 1, backgroundColor: '#1f1f1f', color: '#fff', borderRadius: 10, paddingHorizontal: 12, paddingVertical: 9, borderWidth: 1, borderColor: '#333', fontSize: 13 }}
                  placeholder="Or paste custom poster URL (https://...)"
                  placeholderTextColor="#666"
                  value={customPosterUrl}
                  onChangeText={setCustomPosterUrl}
                  autoCapitalize="none"
                />
                <TouchableOpacity
                  style={{ backgroundColor: '#262626', borderRadius: 10, paddingHorizontal: 14, justifyContent: 'center', borderWidth: 1, borderColor: '#444' }}
                  onPress={async () => {
                    const url = customPosterUrl.trim();
                    if (!url) {
                      Alert.alert('Poster URL', 'Paste a valid image URL first.');
                      return;
                    }
                    const ids = group.isSeries ? group.episodes.map((e) => e.id) : group.versions.map((v) => v.id);
                    await updateMobileGroupMetadata(ids, { poster_url: url, backdrop_url: url });
                    await onMetadataUpdated?.();
                    setShowFixMatch(false);
                  }}
                >
                  <Text style={{ color: '#fff', fontWeight: '700', fontSize: 13 }}>Save URL</Text>
                </TouchableOpacity>
              </View>

              <View style={{ flexDirection: 'row', gap: 8, marginBottom: 14, alignItems: 'center' }}>
                <TextInput
                  style={{ width: 64, backgroundColor: '#1f1f1f', color: '#fff', borderRadius: 10, paddingHorizontal: 10, paddingVertical: 8, borderWidth: 1, borderColor: '#333', fontSize: 13, textAlign: 'center' }}
                  keyboardType="numeric"
                  value={snapSec}
                  onChangeText={setSnapSec}
                />
                <Text style={{ color: '#9ca3af', fontSize: 12 }}>sec</Text>
                <TouchableOpacity
                  style={{ flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, backgroundColor: '#1f2937', borderRadius: 10, paddingVertical: 10, borderWidth: 1, borderColor: '#374151' }}
                  disabled={capturingSnap}
                  onPress={async () => {
                    const mod = NativeModules.LocalStreamProxy;
                    if (!mod?.captureSnapshot) {
                      Alert.alert('Snapshot Unavailable', 'Native video snapshot requires the installed APK.');
                      return;
                    }
                    const targetItem = group.isSeries ? group.episodes[0] || group.primaryItem : activeMovieItem;
                    const sec = Math.max(1, parseInt(snapSec, 10) || 50);
                    setCapturingSnap(true);
                    let stopProxy: (() => void) | null = null;
                    try {
                      let sourceUrl = targetItem.offline_uri || targetItem.stream_url;
                      if (!targetItem.offline_uri && targetItem.stream_url?.startsWith('tg://')) {
                        const { startMobileTelegramStream } = await import('../telegram');
                        const proxy = await startMobileTelegramStream(targetItem.stream_url);
                        if (!proxy) throw new Error('Telegram stream proxy unavailable.');
                        sourceUrl = proxy.streamUrl;
                        stopProxy = proxy.stop;
                      }
                      const destPath = `${FileSystem.documentDirectory}snap_${targetItem.id}_${sec}_${Date.now()}.jpg`;
                      const savedUri: string = await mod.captureSnapshot(sourceUrl, sec, destPath);
                      const ids = group.isSeries ? group.episodes.map((e) => e.id) : group.versions.map((v) => v.id);
                      await updateMobileGroupMetadata(ids, { poster_url: savedUri, backdrop_url: savedUri });
                      await onMetadataUpdated?.();
                      setShowFixMatch(false);
                    } catch (err: unknown) {
                      Alert.alert('Snapshot Failed', err instanceof Error ? err.message : 'Could not capture frame.');
                    } finally {
                      stopProxy?.();
                      setCapturingSnap(false);
                    }
                  }}
                >
                  {capturingSnap ? (
                    <ActivityIndicator size="small" color="#fff" />
                  ) : (
                    <>
                      <Ionicons name="camera-outline" size={16} color="#fff" />
                      <Text style={{ color: '#fff', fontWeight: '700', fontSize: 13 }}>Use Video Snapshot (~50s)</Text>
                    </>
                  )}
                </TouchableOpacity>
              </View>

              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                style={{ marginBottom: 12, maxHeight: 34 }}
                contentContainerStyle={{ gap: 6, alignItems: 'center' }}
              >
                {(
                  [
                    'all',
                    ...(fixAvailableSources.length > 0
                      ? fixAvailableSources
                      : group.isSeries
                        ? (['imdb', 'cinemeta', 'tvmaze', 'anilist'] as FixMatchSource[])
                        : (['imdb', 'cinemeta', 'anilist'] as FixMatchSource[])),
                  ] as Array<'all' | FixMatchSource>
                ).map((src) => {
                  const active = fixSourceFilter === src;
                  const label = src === 'all' ? 'All' : FIX_MATCH_SOURCE_LABELS[src];
                  return (
                    <TouchableOpacity
                      key={src}
                      onPress={() => setFixSourceFilter(src)}
                      style={{
                        paddingHorizontal: 11,
                        paddingVertical: 5,
                        borderRadius: 999,
                        backgroundColor: active ? '#E50914' : '#1f1f1f',
                        borderWidth: 1,
                        borderColor: active ? '#E50914' : '#333',
                      }}
                    >
                      <Text style={{ color: '#fff', fontSize: 12, fontWeight: active ? '700' : '500' }}>
                        {label}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </ScrollView>

              {fixFailedBanner ? (
                <Text style={{ color: '#fbbf24', fontSize: 11.5, marginBottom: 8 }}>
                  Partial results ({fixFailedBanner})
                </Text>
              ) : null}

              <ScrollView style={{ maxHeight: 300 }} keyboardShouldPersistTaps="handled">
                {fixSearching && fixResults.length === 0 ? (
                  <View style={{ paddingVertical: 28, alignItems: 'center', gap: 8 }}>
                    <ActivityIndicator size="small" color="#E50914" />
                    <Text style={{ color: '#9ca3af', fontSize: 13 }}>Searching sources...</Text>
                  </View>
                ) : fixError ? (
                  <View style={{ paddingVertical: 20, alignItems: 'center', gap: 8 }}>
                    <Text style={{ color: '#f87171', fontSize: 13, textAlign: 'center' }}>{fixError}</Text>
                    <TouchableOpacity
                      style={{ backgroundColor: '#262626', paddingHorizontal: 14, paddingVertical: 7, borderRadius: 8 }}
                      onPress={() => void runFixMatchSearch(fixQuery)}
                    >
                      <Text style={{ color: '#fff', fontSize: 12.5, fontWeight: '700' }}>Try Again</Text>
                    </TouchableOpacity>
                  </View>
                ) : fixNeedsPrompt ? (
                  <Text style={{ color: '#9ca3af', fontSize: 13, textAlign: 'center', paddingVertical: 20 }}>
                    Type a movie or series title above to search.
                  </Text>
                ) : fixSearchedQuery && fixResults.length === 0 ? (
                  <Text style={{ color: '#9ca3af', fontSize: 13, textAlign: 'center', paddingVertical: 20 }}>
                    No results for &apos;{fixSearchedQuery}&apos;
                  </Text>
                ) : fixResults.length > 0 && visibleFixResults.length === 0 ? (
                  <Text style={{ color: '#9ca3af', fontSize: 13, textAlign: 'center', paddingVertical: 20 }}>
                    No {fixSourceFilter === 'all' ? '' : `${FIX_MATCH_SOURCE_LABELS[fixSourceFilter]} `}results for &apos;{fixSearchedQuery || fixQuery}&apos;
                  </Text>
                ) : (
                  visibleFixResults.map((c) => (
                    <TouchableOpacity
                      key={`${c.source}_${c.id}`}
                      disabled={applyingCandidateId !== null}
                      style={{ flexDirection: 'row', gap: 12, paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: '#222', alignItems: 'center' }}
                      onPress={async () => {
                        setApplyingCandidateId(c.id);
                        try {
                          const enriched = await enrichCandidateByImdbId(
                            c,
                            group.isSeries ? 'series' : 'movie'
                          );
                          const ids = group.isSeries ? group.episodes.map((e) => e.id) : group.versions.map((v) => v.id);
                          await updateMobileGroupMetadata(ids, {
                            ...(group.isSeries ? { series_title: enriched.title } : { title: enriched.title }),
                            poster_url: enriched.poster_url,
                            backdrop_url: enriched.backdrop_url,
                            overview: enriched.overview,
                            genres: enriched.genres,
                            year: enriched.year,
                          });
                          await onMetadataUpdated?.();
                          setShowFixMatch(false);
                        } finally {
                          setApplyingCandidateId(null);
                        }
                      }}
                    >
                      {c.poster_url ? (
                        <Image source={{ uri: c.poster_url }} style={{ width: 48, height: 70, borderRadius: 6, backgroundColor: '#222' }} />
                      ) : (
                        <View style={{ width: 48, height: 70, borderRadius: 6, backgroundColor: '#222', alignItems: 'center', justifyContent: 'center' }}>
                          <Ionicons name="film-outline" size={20} color="#666" />
                        </View>
                      )}
                      <View style={{ flex: 1 }}>
                        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                          <Text style={{ color: '#fff', fontWeight: '700', fontSize: 14, flexShrink: 1 }}>{c.title}</Text>
                          <View style={{ backgroundColor: '#262626', borderRadius: 4, paddingHorizontal: 6, paddingVertical: 2, borderWidth: 1, borderColor: '#3a3a3a' }}>
                            <Text style={{ color: '#d4d4d4', fontSize: 10, fontWeight: '700' }}>
                              {FIX_MATCH_SOURCE_LABELS[c.source]}
                            </Text>
                          </View>
                        </View>
                        <Text style={{ color: '#9ca3af', fontSize: 12, marginTop: 2 }}>
                          {[c.year, c.genres].filter(Boolean).join(' • ') || c.imdbId || c.id}
                        </Text>
                      </View>
                      {applyingCandidateId === c.id ? (
                        <ActivityIndicator size="small" color="#E50914" />
                      ) : (
                        <Ionicons name="checkmark-circle-outline" size={22} color="#E50914" />
                      )}
                    </TouchableOpacity>
                  ))
                )}
              </ScrollView>
            </View>
          </KeyboardAvoidingView>
        </View>
      )}
    </Modal>
  );
};

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#0a0a0a' },
  hero: { height: 280, position: 'relative' },
  heroImg: { width: '100%', height: '100%' },
  heroImageContain: { width: '100%', height: '100%' },
  grad: { position: 'absolute', left: 0, right: 0, top: 0, bottom: 0 },
  closeBtn: {
    position: 'absolute',
    top: 44,
    right: 16,
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: 'rgba(0,0,0,0.65)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  body: { paddingHorizontal: 18, marginTop: -24 },
  title: { color: '#fff', fontSize: 24, fontWeight: '800' },
  meta: { color: '#a3a3a3', fontSize: 13, marginTop: 6 },
  qualityChip: {
    paddingHorizontal: 14,
    paddingVertical: 6,
    borderRadius: 999,
    backgroundColor: '#242424',
    borderWidth: 1,
    borderColor: '#3a3a3a',
  },
  qualityChipActive: { backgroundColor: '#fff', borderColor: '#fff' },
  qualityText: { color: '#fff', fontSize: 12, fontWeight: '700' },
  playBtn: {
    marginTop: 16,
    backgroundColor: '#fff',
    borderRadius: 8,
    paddingVertical: 12,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  playText: { color: '#000', fontSize: 16, fontWeight: '700' },
  actionRow: { flexDirection: 'row', gap: 28, marginTop: 18 },
  actionBtn: { alignItems: 'center', gap: 4 },
  actionLabel: { color: '#d4d4d4', fontSize: 12 },
  errText: { color: '#f87171', fontSize: 12, marginTop: 10 },
  overview: { color: '#d4d4d4', fontSize: 14, lineHeight: 20, marginTop: 16 },
  seasonTab: {
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderRadius: 8,
    backgroundColor: '#1f1f1f',
  },
  seasonTabActive: { backgroundColor: '#fff' },
  seasonTabText: { color: '#d4d4d4', fontSize: 13, fontWeight: '700' },
  epRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    backgroundColor: '#141414',
    padding: 10,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#222',
  },
  epPlayIcon: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: 'rgba(255,255,255,0.12)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  epTitle: { color: '#fff', fontSize: 14, fontWeight: '600' },
  epMeta: { color: '#888', fontSize: 11, marginTop: 2 },
  sectionTitle: { color: '#fff', fontSize: 17, fontWeight: '700', marginBottom: 12 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  gridCard: { width: '31%', aspectRatio: 2 / 3, borderRadius: 8, overflow: 'hidden', backgroundColor: '#1a1a1a' },
  gridImg: { width: '100%', height: '100%' },
  gridFallback: { alignItems: 'center', justifyContent: 'center', padding: 8 },
  gridFallbackText: { color: '#a3a3a3', fontSize: 11, textAlign: 'center' },
});
