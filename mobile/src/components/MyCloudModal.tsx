import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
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
import { WebView } from 'react-native-webview';
import * as FileSystem from 'expo-file-system/legacy';
import { Ionicons } from '@expo/vector-icons';
import { getSetting, setSetting } from '../storage';
import { MobileMediaItem } from '../types';
import {
  buildOwnTeraBoxUri,
  cleanTbTitle,
  clearNdus,
  extractTeraBoxShortUrl,
  formatBytes,
  getSavedCloudPin,
  getTeraBoxStatus,
  isTeraBoxShareUrl,
  listTeraBoxFolder,
  MobileTbEntry,
  MobileTbStatus,
  resolveTeraBoxShareUrl,
  saveCloudPin,
  saveNdus,
  searchTeraBoxFiles,
} from '../terabox';

const PAGE_SIZE = 20;

interface MyCloudModalProps {
  visible: boolean;
  profileId: string;
  profileName: string;
  onClose: () => void;
  onPlayMedia: (item: MobileMediaItem) => void;
  onAddMedia: (entry: MobileTbEntry) => Promise<void>;
}

export const MyCloudModal: React.FC<MyCloudModalProps> = ({
  visible,
  profileId,
  profileName,
  onClose,
  onPlayMedia,
  onAddMedia,
}) => {
  const [cloudPin, setCloudPin] = useState('');
  const [unlocked, setUnlocked] = useState(false);
  const [pinInput, setPinInput] = useState('');
  const [pinError, setPinError] = useState('');
  const [showPinSetup, setShowPinSetup] = useState(false);
  const [newPinInput, setNewPinInput] = useState('');

  const [status, setStatus] = useState<MobileTbStatus>({ connected: false });
  const [loadingStatus, setLoadingStatus] = useState(true);
  const [showLoginWebView, setShowLoginWebView] = useState(false);
  const [showCookieBox, setShowCookieBox] = useState(false);
  const [cookieInput, setCookieInput] = useState('');
  const [savingCookie, setSavingCookie] = useState(false);
  const [webViewConnected, setWebViewConnected] = useState(false);
  const loginWebViewRef = useRef<any>(null);
  const [quickLink, setQuickLink] = useState('');
  const [resolvingLink, setResolvingLink] = useState(false);
  const [quickError, setQuickError] = useState('');

  const [currentDir, setCurrentDir] = useState('/');
  const [entries, setEntries] = useState<MobileTbEntry[]>([]);
  const [loadingDir, setLoadingDir] = useState(false);
  const [error, setError] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [isSearching, setIsSearching] = useState(false);
  const [viewMode, setViewMode] = useState<'list' | 'grid'>('list');
  const [page, setPage] = useState(1);

  const mapRawEntries = (list: Array<Record<string, unknown>>): MobileTbEntry[] => {
    const videoExts = ['.mp4', '.mkv', '.avi', '.mov', '.webm', '.m4v', '.ts', '.flv'];
    const out: MobileTbEntry[] = [];
    for (const item of list) {
      const isDir = item.isdir === 1;
      const name = String(item.server_filename || '');
      if (!name) continue;
      if (!isDir && !videoExts.some((ext) => name.toLowerCase().endsWith(ext))) continue;
      const thumbs = (item.thumbs || {}) as Record<string, string | undefined>;
      out.push({
        fsId: String(item.fs_id ?? ''),
        path: String(item.path || `/${name}`),
        name,
        isDir,
        size: Number(item.size || 0),
        thumbnailUrl: thumbs.url3 || thumbs.url2 || thumbs.url1 || null,
      });
    }
    return out.sort((a, b) =>
      a.isDir !== b.isDir ? (a.isDir ? -1 : 1) : a.name.localeCompare(b.name)
    );
  };

  const triggerWebViewList = useCallback((dir: string) => {
    loginWebViewRef.current?.injectJavaScript(`
      (function() {
        fetch('/api/list?dir=${encodeURIComponent(dir)}&order=name&desc=0&num=100&page=1&web=1&clienttype=0&app_id=250528', { credentials: 'include' })
          .then(function(r) { return r.json(); })
          .then(function(j) {
            window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'list_result', dir: ${JSON.stringify(dir)}, data: j }));
          })
          .catch(function(err) {
            window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'list_error', error: String(err) }));
          });
      })();
      true;
    `);
  }, []);

  const triggerWebViewSearch = useCallback((query: string) => {
    loginWebViewRef.current?.injectJavaScript(`
      (function() {
        fetch('/api/search?key=${encodeURIComponent(query)}&recursion=1&order=name&desc=0&num=60&page=1&web=1&clienttype=0&app_id=250528', { credentials: 'include' })
          .then(function(r) { return r.json(); })
          .then(function(j) {
            window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'search_result', data: j }));
          })
          .catch(function(err) {
            window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'list_error', error: String(err) }));
          });
      })();
      true;
    `);
  }, []);

  const loadFolder = useCallback(
    async (dir: string) => {
      setLoadingDir(true);
      setError('');
      setIsSearching(false);
      setPage(1);
      if (webViewConnected && loginWebViewRef.current) {
        triggerWebViewList(dir);
        return;
      }
      try {
        const list = await listTeraBoxFolder(profileId, dir);
        setEntries(list);
        setCurrentDir(dir);
      } catch (err: unknown) {
        setError(err instanceof Error ? err.message : 'Failed to load TeraBox folder.');
      } finally {
        setLoadingDir(false);
      }
    },
    [profileId, webViewConnected, triggerWebViewList]
  );

  const refresh = useCallback(async () => {
    setLoadingStatus(true);
    setError('');
    try {
      const savedPin = await getSavedCloudPin(profileId);
      setCloudPin(savedPin);
      if (savedPin && !unlocked) {
        setLoadingStatus(false);
        return;
      }
      const savedWv = (await getSetting(`terabox_wv_p${profileId}`)) === '1';
      if (savedWv) {
        setWebViewConnected(true);
        setStatus((prev) => (prev.connected ? prev : { connected: true }));
        setLoadingStatus(false);
        // WebView checkSession/list will populate entries automatically once loaded
        if (loginWebViewRef.current) {
          triggerWebViewList('/');
        }
        return;
      }
      const st = await getTeraBoxStatus(profileId);
      setStatus(st);
      if (st.connected) {
        await loadFolder('/');
      } else {
        setEntries([]);
      }
    } finally {
      setLoadingStatus(false);
    }
  }, [profileId, unlocked, loadFolder]);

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
    const sub = AppState.addEventListener('change', (nextState) => {
      if (nextState !== 'active') {
        setUnlocked(false);
        setPinInput('');
      }
    });
    return () => sub.remove();
  }, []);

  const handleSaveCookie = async (raw?: string) => {
    const val = (raw ?? cookieInput).trim();
    if (!val) return;
    setSavingCookie(true);
    setError('');
    try {
      await saveNdus(profileId, val);
      setCookieInput('');
      setShowCookieBox(false);
      setShowLoginWebView(false);
      await refresh();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Invalid ndus cookie.');
    } finally {
      setSavingCookie(false);
    }
  };

  const handleLogout = () => {
    Alert.alert('Disconnect TeraBox', `Disconnect My Cloud for ${profileName}?`, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Disconnect',
        style: 'destructive',
        onPress: async () => {
          await clearNdus(profileId);
          await setSetting(`terabox_wv_p${profileId}`, '');
          setWebViewConnected(false);
          setStatus({ connected: false });
          setEntries([]);
          setCurrentDir('/');
        },
      },
    ]);
  };

  const handleSearch = async () => {
    const q = searchQuery.trim();
    if (!q) {
      await loadFolder(currentDir);
      return;
    }
    setLoadingDir(true);
    setError('');
    setIsSearching(true);
    setPage(1);
    if (webViewConnected && loginWebViewRef.current) {
      triggerWebViewSearch(q);
      return;
    }
    try {
      const list = await searchTeraBoxFiles(profileId, q);
      setEntries(list);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Search failed.');
    } finally {
      setLoadingDir(false);
    }
  };

  const pendingQuickSaveRef = useRef(false);

  const writeM3u8AndPlay = useCallback(
    async (
      m3u8Text: string,
      origin: string,
      ua: string,
      meta: { id: number; title: string; poster: string | null }
    ) => {
      const lines = m3u8Text.split('\n').map((line) => {
        const trimmed = line.trim();
        if (!trimmed || trimmed.startsWith('#')) return line;
        if (/^https?:\/\//i.test(trimmed)) return trimmed;
        return `${origin}${trimmed.startsWith('/') ? '' : '/'}${trimmed}`;
      });
      const outPath = `${FileSystem.cacheDirectory}tb_stream_${Date.now()}.m3u8`;
      await FileSystem.writeAsStringAsync(outPath, lines.join('\n'));
      onPlayMedia({
        id: meta.id,
        profile_id: profileId,
        title: meta.title,
        media_type: 'stream',
        category: 'stream',
        stream_url: outPath,
        is_hls: true,
        stream_headers: {
          'User-Agent':
            ua ||
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
          Referer: `${origin}/main`,
        },
        poster_url: meta.poster,
        backdrop_url: meta.poster,
        duration: 0,
        position: 0,
        in_my_list: 0,
      });
    },
    [onPlayMedia, profileId]
  );

  const handleQuickStream = async (saveToLib = false) => {
    const raw = quickLink.trim();
    if (!raw) return;
    if (!isTeraBoxShareUrl(raw)) {
      setQuickError('Paste a valid TeraBox / 1024TeraBox / TeraShare link.');
      return;
    }
    const shorturl = extractTeraBoxShortUrl(raw);
    if (webViewConnected && loginWebViewRef.current && shorturl) {
      pendingQuickSaveRef.current = saveToLib;
      setResolvingLink(true);
      setQuickError('');
      loginWebViewRef.current.injectJavaScript(`
        (function() {
          fetch('/api/shorturlinfo?app_id=250528&web=1&channel=dubox&clienttype=0&shorturl=${encodeURIComponent(
            shorturl
          )}&root=1', { credentials: 'include' })
            .then(function(r) { return r.json(); })
            .then(function(info) {
              if (!info || info.errno !== 0 || !info.list || !info.list.length) {
                window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'quick_error', error: 'Could not read share link (errno ' + (info ? info.errno : '?') + ').' }));
                return;
              }
              var vid = info.list.find(function(x) { return x.isdir !== 1 && /\\.(mp4|mkv|avi|mov|webm|m4v|ts|flv)$/i.test(x.server_filename || ''); }) || info.list.find(function(x) { return x.isdir !== 1; });
              if (!vid) {
                window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'quick_error', error: 'No video file found in this TeraBox link.' }));
                return;
              }
              var streamApi = '/share/streaming?app_id=250528&web=1&channel=dubox&clienttype=0&uk=' + encodeURIComponent(String(info.uk || '')) + '&shareid=' + encodeURIComponent(String(info.shareid || '')) + '&type=M3U8_AUTO_480&fid=' + encodeURIComponent(String(vid.fs_id || ''));
              fetch(streamApi, { credentials: 'include' })
                .then(function(sr) { return sr.text(); })
                .then(function(txt) {
                  window.ReactNativeWebView.postMessage(JSON.stringify({
                    type: 'quick_result',
                    rawUrl: ${JSON.stringify(raw)},
                    fileName: vid.server_filename || 'video.mp4',
                    size: vid.size || 0,
                    thumb: (vid.thumbs && (vid.thumbs.url3 || vid.thumbs.url1)) || null,
                    m3u8: txt && txt.trim().indexOf('#EXTM3U') === 0 ? txt : null,
                    dlink: vid.dlink || null,
                    origin: window.location.origin,
                    ua: navigator.userAgent
                  }));
                })
                .catch(function() {
                  window.ReactNativeWebView.postMessage(JSON.stringify({
                    type: 'quick_result',
                    rawUrl: ${JSON.stringify(raw)},
                    fileName: vid.server_filename || 'video.mp4',
                    size: vid.size || 0,
                    thumb: (vid.thumbs && (vid.thumbs.url3 || vid.thumbs.url1)) || null,
                    m3u8: null,
                    dlink: vid.dlink || null,
                    origin: window.location.origin,
                    ua: navigator.userAgent
                  }));
                });
            })
            .catch(function(err) {
              window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'quick_error', error: String(err) }));
            });
        })();
        true;
      `);
      return;
    }

    setResolvingLink(true);
    setQuickError('');
    try {
      const resolved = await resolveTeraBoxShareUrl(profileId, raw);
      if (!resolved) {
        setQuickError('Could not resolve this link. Connect your TeraBox account below for full access.');
        return;
      }
      const title = cleanTbTitle(resolved.fileName);
      if (saveToLib) {
        await onAddMedia({
          fsId: raw,
          path: raw,
          name: resolved.fileName,
          isDir: false,
          size: resolved.size || 0,
          thumbnailUrl: resolved.thumbnailUrl || null,
        });
      }
      onPlayMedia({
        id: -Math.abs(raw.split('').reduce((a, c) => a + c.charCodeAt(0), 2000)),
        profile_id: profileId,
        title,
        media_type: 'stream',
        category: 'stream',
        stream_url: `terabox://${raw}`,
        poster_url: resolved.thumbnailUrl || null,
        backdrop_url: resolved.thumbnailUrl || null,
        duration: 0,
        position: 0,
        in_my_list: 0,
      });
    } catch {
      setQuickError('Failed to reach TeraBox. Check your connection.');
    } finally {
      setResolvingLink(false);
    }
  };

  const pendingPlayEntryRef = useRef<MobileTbEntry | null>(null);

  const handlePlay = (entry: MobileTbEntry) => {
    if (webViewConnected && loginWebViewRef.current) {
      pendingPlayEntryRef.current = entry;
      setLoadingDir(true);
      loginWebViewRef.current.injectJavaScript(`
        (function() {
          var p = encodeURIComponent(${JSON.stringify(entry.path)});
          var url720 = '/api/streaming?path=' + p + '&type=M3U8_AUTO_720&app_id=250528&web=1&clienttype=0';
          var url480 = '/api/streaming?path=' + p + '&type=M3U8_AUTO_480&app_id=250528&web=1&clienttype=0';
          fetch(url720, { credentials: 'include' })
            .then(function(r) { return r.text(); })
            .then(function(txt) {
              if (txt && txt.trim().indexOf('#EXTM3U') === 0) {
                window.ReactNativeWebView.postMessage(JSON.stringify({
                  type: 'play_hls_result',
                  m3u8: txt,
                  origin: window.location.origin,
                  ua: navigator.userAgent
                }));
                return;
              }
              return fetch(url480, { credentials: 'include' })
                .then(function(r2) { return r2.text(); })
                .then(function(txt2) {
                  if (txt2 && txt2.trim().indexOf('#EXTM3U') === 0) {
                    window.ReactNativeWebView.postMessage(JSON.stringify({
                      type: 'play_hls_result',
                      m3u8: txt2,
                      origin: window.location.origin,
                      ua: navigator.userAgent
                    }));
                  } else {
                    window.ReactNativeWebView.postMessage(JSON.stringify({
                      type: 'play_result',
                      dlink: null,
                      errno: -1
                    }));
                  }
                });
            })
            .catch(function(err) {
              window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'list_error', error: String(err) }));
            });
        })();
        true;
      `);
      return;
    }
    const uri = buildOwnTeraBoxUri(entry.fsId, entry.path);
    const synthetic: MobileMediaItem = {
      id: -Math.abs(entry.fsId.split('').reduce((a, c) => a + c.charCodeAt(0), 1000)),
      profile_id: profileId,
      title: cleanTbTitle(entry.name),
      media_type: 'stream',
      category: 'stream',
      stream_url: uri,
      poster_url: entry.thumbnailUrl,
      backdrop_url: entry.thumbnailUrl,
      duration: 0,
      position: 0,
      in_my_list: 0,
    };
    onPlayMedia(synthetic);
  };

  const handleUnlock = () => {
    if (pinInput === cloudPin) {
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
    await saveCloudPin(profileId, clean);
    setCloudPin(clean);
    setNewPinInput('');
    setShowPinSetup(false);
    setUnlocked(true);
    Alert.alert('My Cloud PIN', clean ? 'PIN saved.' : 'PIN removed.');
  };

  const totalPages = Math.max(1, Math.ceil(entries.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const pagedEntries = useMemo(() => {
    const start = (safePage - 1) * PAGE_SIZE;
    return entries.slice(start, start + PAGE_SIZE);
  }, [entries, safePage]);

  const parentDir =
    currentDir === '/' ? '/' : currentDir.split('/').slice(0, -1).join('/') || '/';

  const needsPin = Boolean(cloudPin) && !unlocked;

  return (
    <Modal visible={visible} animationType="slide" onRequestClose={onClose}>
      <View style={styles.container}>
        <View style={styles.header}>
          <TouchableOpacity onPress={onClose} style={styles.iconBtn}>
            <Ionicons name="arrow-back" size={22} color="#fff" />
          </TouchableOpacity>
          <View style={{ flex: 1 }}>
            <Text style={styles.headerTitle}>My Cloud (TeraBox)</Text>
            <Text style={styles.headerSub} numberOfLines={1}>
              {status.connected
                ? `Connected • ${profileName}${
                    status.quotaTotal
                      ? ` • ${formatBytes(status.quotaUsed)} / ${formatBytes(status.quotaTotal)}`
                      : ''
                  }`
                : `${profileName} • Not connected`}
            </Text>
          </View>
          {!needsPin && (
            <TouchableOpacity
              style={styles.iconBtn}
              onPress={() => setShowPinSetup((v) => !v)}
            >
              <Ionicons
                name={cloudPin ? 'lock-closed' : 'shield-outline'}
                size={20}
                color={cloudPin ? '#46d369' : '#e5e5e5'}
              />
            </TouchableOpacity>
          )}
          {!needsPin && status.connected && (
            <TouchableOpacity style={styles.iconBtn} onPress={handleLogout}>
              <Ionicons name="log-out-outline" size={20} color="#fca5a5" />
            </TouchableOpacity>
          )}
        </View>

        {needsPin ? (
          <View style={styles.pinGate}>
            <Ionicons name="lock-closed" size={44} color="#38bdf8" />
            <Text style={styles.pinTitle}>My Cloud Locked</Text>
            <Text style={styles.pinSub}>
              Enter your 4–6 digit PIN for {profileName} to access your TeraBox files.
            </Text>
            {pinError ? <Text style={styles.errorText}>{pinError}</Text> : null}
            <TextInput
              style={styles.pinInput}
              keyboardType="number-pad"
              maxLength={6}
              secureTextEntry
              placeholder="••••"
              placeholderTextColor="#666"
              value={pinInput}
              onChangeText={(t) => setPinInput(t.replace(/\D/g, ''))}
            />
            <TouchableOpacity style={styles.primaryBtn} onPress={handleUnlock}>
              <Text style={styles.primaryBtnText}>Unlock My Cloud</Text>
            </TouchableOpacity>
          </View>
        ) : (
          <>
            {showPinSetup && (
              <View style={styles.panelBox}>
                <Text style={styles.panelTitle}>
                  {cloudPin ? 'Change or Remove Cloud PIN' : 'Set 4–6 Digit Cloud PIN'}
                </Text>
                <View style={styles.row}>
                  <TextInput
                    style={[styles.input, { flex: 1 }]}
                    keyboardType="number-pad"
                    maxLength={6}
                    secureTextEntry
                    placeholder={cloudPin ? 'New PIN (blank = remove)' : '4–6 digit PIN'}
                    placeholderTextColor="#777"
                    value={newPinInput}
                    onChangeText={(t) => setNewPinInput(t.replace(/\D/g, ''))}
                  />
                  <TouchableOpacity style={styles.smallPrimaryBtn} onPress={handleSavePin}>
                    <Text style={styles.primaryBtnText}>Save</Text>
                  </TouchableOpacity>
                </View>
              </View>
            )}

            {/* Quick TeraBox Link -> Play Card (inspired by quick downloader UI) */}
            <View style={styles.quickCard}>
              <Text style={styles.quickLabel}>Quick TeraBox Link Player</Text>
              <View style={styles.quickInputWrap}>
                <TextInput
                  style={styles.quickInput}
                  placeholder="Paste TeraBox / TeraShare link..."
                  placeholderTextColor="#7a7a85"
                  autoCapitalize="none"
                  autoCorrect={false}
                  value={quickLink}
                  onChangeText={(t) => {
                    setQuickLink(t);
                    if (quickError) setQuickError('');
                  }}
                  onSubmitEditing={() => void handleQuickStream(false)}
                />
                {quickLink ? (
                  <TouchableOpacity
                    style={styles.quickPasteBtn}
                    onPress={() => {
                      setQuickLink('');
                      setQuickError('');
                    }}
                  >
                    <Ionicons name="close-circle" size={18} color="#9ca3af" />
                  </TouchableOpacity>
                ) : (
                  <Ionicons name="link-outline" size={18} color="#9ca3af" style={{ marginRight: 6 }} />
                )}
              </View>
              <View style={styles.row}>
                <TouchableOpacity
                  style={[styles.quickStreamBtn, { flex: 1 }]}
                  disabled={resolvingLink || !quickLink.trim()}
                  onPress={() => void handleQuickStream(false)}
                >
                  {resolvingLink ? (
                    <ActivityIndicator size="small" color="#fff" />
                  ) : (
                    <>
                      <Ionicons name="play" size={16} color="#fff" />
                      <Text style={styles.quickStreamText}>Stream Now</Text>
                    </>
                  )}
                </TouchableOpacity>
                <TouchableOpacity
                  style={styles.quickSaveBtn}
                  disabled={resolvingLink || !quickLink.trim()}
                  onPress={() => void handleQuickStream(true)}
                >
                  <Ionicons name="bookmark-outline" size={18} color="#fff" />
                </TouchableOpacity>
              </View>
              <Text style={styles.quickHosts}>
                Works with TeraBox • 1024TeraBox • TeraShare • 1024Tera • TeraBoxApp
              </Text>
              {quickError ? <Text style={styles.errorText}>{quickError}</Text> : null}
            </View>

            {loadingStatus ? (
              <View style={styles.center}>
                <ActivityIndicator size="large" color="#38bdf8" />
                <Text style={styles.muted}>Checking TeraBox session...</Text>
              </View>
            ) : !status.connected ? (
              <View style={styles.center}>
                <Ionicons name="cloud-outline" size={54} color="#38bdf8" />
                <Text style={styles.connectTitle}>Connect Your TeraBox Account</Text>
                <Text style={styles.mutedCenter}>
                  Sign in with TeraBox WebView or paste your ndus cookie from browser DevTools.
                </Text>
                <TouchableOpacity
                  style={styles.primaryBtn}
                  onPress={() => setShowLoginWebView(true)}
                >
                  <Ionicons name="log-in-outline" size={18} color="#fff" />
                  <Text style={styles.primaryBtnText}>Login with TeraBox</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={styles.secondaryBtn}
                  onPress={() => setShowCookieBox((v) => !v)}
                >
                  <Ionicons name="key-outline" size={16} color="#fff" />
                  <Text style={styles.secondaryBtnText}>Paste ndus Cookie</Text>
                </TouchableOpacity>

                {showCookieBox && (
                  <View style={[styles.panelBox, { width: '100%', marginTop: 14 }]}>
                    <TextInput
                      style={styles.input}
                      placeholder="Paste ndus value or full cookie string..."
                      placeholderTextColor="#777"
                      autoCapitalize="none"
                      autoCorrect={false}
                      value={cookieInput}
                      onChangeText={setCookieInput}
                    />
                    <TouchableOpacity
                      style={[styles.primaryBtn, { marginTop: 10, width: '100%' }]}
                      onPress={() => void handleSaveCookie()}
                      disabled={savingCookie}
                    >
                      {savingCookie ? (
                        <>
                          <ActivityIndicator size="small" color="#fff" />
                          <Text style={styles.primaryBtnText}>Verifying &amp; Saving...</Text>
                        </>
                      ) : (
                        <Text style={styles.primaryBtnText}>Save Cookie</Text>
                      )}
                    </TouchableOpacity>
                  </View>
                )}
                {error ? <Text style={[styles.errorText, { marginTop: 10 }]}>{error}</Text> : null}
              </View>
            ) : (
              <>
                <View style={styles.toolbar}>
                  <View style={styles.row}>
                    {currentDir !== '/' && !isSearching && (
                      <TouchableOpacity
                        style={styles.smallBtn}
                        onPress={() => void loadFolder(parentDir)}
                      >
                        <Ionicons name="arrow-up" size={16} color="#fff" />
                      </TouchableOpacity>
                    )}
                    <Text style={styles.pathText} numberOfLines={1}>
                      {isSearching ? `Search: "${searchQuery}"` : currentDir === '/' ? 'All Files' : currentDir}
                    </Text>
                    <TouchableOpacity
                      style={styles.smallBtn}
                      onPress={() => void loadFolder(currentDir)}
                    >
                      <Ionicons name="refresh" size={16} color="#fff" />
                    </TouchableOpacity>
                    <TouchableOpacity
                      style={styles.smallBtn}
                      onPress={() => setViewMode((m) => (m === 'list' ? 'grid' : 'list'))}
                    >
                      <Ionicons
                        name={viewMode === 'list' ? 'grid-outline' : 'list-outline'}
                        size={16}
                        color="#fff"
                      />
                    </TouchableOpacity>
                  </View>
                  <View style={[styles.row, { marginTop: 8 }]}>
                    <TextInput
                      style={[styles.input, { flex: 1 }]}
                      placeholder="Search my TeraBox..."
                      placeholderTextColor="#777"
                      value={searchQuery}
                      onChangeText={setSearchQuery}
                      onSubmitEditing={() => void handleSearch()}
                    />
                    <TouchableOpacity style={styles.smallPrimaryBtn} onPress={() => void handleSearch()}>
                      <Ionicons name="search" size={16} color="#fff" />
                    </TouchableOpacity>
                  </View>
                </View>

                {error ? <Text style={[styles.errorText, { paddingHorizontal: 14 }]}>{error}</Text> : null}

                {loadingDir ? (
                  <View style={styles.center}>
                    <ActivityIndicator size="large" color="#38bdf8" />
                    <Text style={styles.muted}>Loading TeraBox files...</Text>
                  </View>
                ) : (
                  <FlatList
                    key={viewMode}
                    numColumns={viewMode === 'grid' ? 2 : 1}
                    columnWrapperStyle={viewMode === 'grid' ? { gap: 10 } : undefined}
                    data={pagedEntries}
                    keyExtractor={(item) => item.fsId || item.path}
                    contentContainerStyle={{ padding: 12, gap: 10 }}
                    ListEmptyComponent={
                      <View style={{ padding: 32, alignItems: 'center' }}>
                        <Text style={styles.muted}>No folders or videos found.</Text>
                      </View>
                    }
                    renderItem={({ item }) =>
                      viewMode === 'grid' ? (
                        item.isDir ? (
                          <TouchableOpacity
                            style={styles.gridFolderCard}
                            onPress={() => void loadFolder(item.path)}
                          >
                            <Ionicons name="folder" size={38} color="#f59e0b" />
                            <Text style={[styles.folderName, { textAlign: 'center' }]} numberOfLines={2}>
                              {item.name}
                            </Text>
                          </TouchableOpacity>
                        ) : (
                          <View style={styles.gridFileCard}>
                            <TouchableOpacity
                              style={styles.gridThumbWrap}
                              onPress={() => handlePlay(item)}
                            >
                              {item.thumbnailUrl ? (
                                <Image
                                  source={{ uri: item.thumbnailUrl }}
                                  style={styles.gridThumb}
                                  resizeMode="cover"
                                />
                              ) : (
                                <Ionicons name="videocam" size={30} color="#555" />
                              )}
                            </TouchableOpacity>
                            <Text style={styles.fileTitle} numberOfLines={2}>
                              {cleanTbTitle(item.name)}
                            </Text>
                            <Text style={styles.fileMeta}>{formatBytes(item.size)}</Text>
                            <View style={styles.gridActionRow}>
                              <TouchableOpacity
                                style={[styles.playPill, { flex: 1, borderRadius: 8 }]}
                                onPress={() => handlePlay(item)}
                              >
                                <Ionicons name="play" size={14} color="#fff" />
                              </TouchableOpacity>
                              <TouchableOpacity
                                style={[styles.addPill, { borderRadius: 8 }]}
                                onPress={() => void onAddMedia(item)}
                              >
                                <Ionicons name="add" size={18} color="#fff" />
                              </TouchableOpacity>
                            </View>
                          </View>
                        )
                      ) : item.isDir ? (
                        <TouchableOpacity
                          style={styles.folderRow}
                          onPress={() => void loadFolder(item.path)}
                        >
                          <Ionicons name="folder" size={22} color="#f59e0b" />
                          <Text style={styles.folderName} numberOfLines={1}>
                            {item.name}
                          </Text>
                          <Ionicons name="chevron-forward" size={18} color="#777" />
                        </TouchableOpacity>
                      ) : (
                        <View style={styles.fileCard}>
                          <TouchableOpacity
                            style={styles.fileThumbWrap}
                            onPress={() => handlePlay(item)}
                          >
                            {item.thumbnailUrl ? (
                              <Image
                                source={{ uri: item.thumbnailUrl }}
                                style={styles.fileThumb}
                                resizeMode="cover"
                              />
                            ) : (
                              <Ionicons name="videocam" size={22} color="#555" />
                            )}
                          </TouchableOpacity>
                          <View style={{ flex: 1, minWidth: 0 }}>
                            <Text style={styles.fileTitle} numberOfLines={1}>
                              {cleanTbTitle(item.name)}
                            </Text>
                            <Text style={styles.fileMeta}>{formatBytes(item.size)}</Text>
                          </View>
                          <TouchableOpacity
                            style={styles.playPill}
                            onPress={() => handlePlay(item)}
                          >
                            <Ionicons name="play" size={14} color="#fff" />
                          </TouchableOpacity>
                          <TouchableOpacity
                            style={styles.addPill}
                            onPress={() => void onAddMedia(item)}
                          >
                            <Ionicons name="add" size={18} color="#fff" />
                          </TouchableOpacity>
                        </View>
                      )
                    }
                  />
                )}

                {entries.length > PAGE_SIZE && (
                  <View style={styles.pagination}>
                    <TouchableOpacity
                      style={styles.smallBtn}
                      disabled={safePage <= 1}
                      onPress={() => setPage((p) => Math.max(1, p - 1))}
                    >
                      <Text style={styles.pageText}>Prev</Text>
                    </TouchableOpacity>
                    <Text style={styles.pageText}>
                      Page {safePage} / {totalPages}
                    </Text>
                    <TouchableOpacity
                      style={styles.smallBtn}
                      disabled={safePage >= totalPages}
                      onPress={() => setPage((p) => Math.min(totalPages, p + 1))}
                    >
                      <Text style={styles.pageText}>Next</Text>
                    </TouchableOpacity>
                  </View>
                )}
              </>
            )}
          </>
        )}

        {/* Persistent WebView Bridge: full-screen overlay when signing in, hidden 1x1 alive when browsing */}
        <View
          style={
            showLoginWebView
              ? StyleSheet.absoluteFill
              : { position: 'absolute', width: 1, height: 1, opacity: 0, overflow: 'hidden', top: -100, left: -100 }
          }
          pointerEvents={showLoginWebView ? 'auto' : 'none'}
        >
          <View style={styles.container}>
            {showLoginWebView && (
              <View style={styles.header}>
                <TouchableOpacity
                  onPress={() => setShowLoginWebView(false)}
                  style={styles.iconBtn}
                >
                  <Ionicons name="close" size={22} color="#fff" />
                </TouchableOpacity>
                <Text style={[styles.headerTitle, { flex: 1 }]}>Sign in to TeraBox</Text>
                <TouchableOpacity
                  style={styles.smallPrimaryBtn}
                  onPress={() => {
                    loginWebViewRef.current?.injectJavaScript(`
                      (function() {
                        fetch('/api/quota?checkexpire=1&checkfree=1', { credentials: 'include' })
                          .then(function(r) { return r.json(); })
                          .then(function(q) {
                            if (q && q.errno === 0) {
                              fetch('/api/list?dir=%2F&order=name&desc=0&num=100&page=1&web=1&clienttype=0&app_id=250528', { credentials: 'include' })
                                .then(function(r2) { return r2.json(); })
                                .then(function(l) {
                                  window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'logged_in', quota: q, list: l }));
                                });
                            } else {
                              window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'not_logged_in', errno: q ? q.errno : -1 }));
                            }
                          })
                          .catch(function(e) {
                            window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'not_logged_in', error: String(e) }));
                          });
                      })();
                      true;
                    `);
                  }}
                >
                  <Text style={{ color: '#fff', fontWeight: '700', fontSize: 12 }}>Done — Open</Text>
                </TouchableOpacity>
              </View>
            )}
            <WebView
              ref={loginWebViewRef}
              source={{ uri: 'https://www.1024terabox.com/main' }}
              userAgent="Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
              sharedCookiesEnabled
              thirdPartyCookiesEnabled
              javaScriptEnabled
              domStorageEnabled
              scalesPageToFit
              setSupportMultipleWindows={false}
              injectedJavaScriptBeforeContentLoaded={`
                (function() {
                  var meta = document.querySelector('meta[name="viewport"]');
                  if (!meta) {
                    meta = document.createElement('meta');
                    meta.name = 'viewport';
                    document.head && document.head.appendChild(meta);
                  }
                  if (meta) {
                    meta.content = 'width=1280, initial-scale=0.35, maximum-scale=3.0, user-scalable=yes';
                  }
                })();
                true;
              `}
              injectedJavaScript={`
                (function() {
                  var notified = false;
                  function checkSession() {
                    if (notified) return;
                    fetch('/api/quota?checkexpire=1&checkfree=1', { credentials: 'include' })
                      .then(function(r) { return r.json(); })
                      .then(function(q) {
                        if (q && q.errno === 0 && !notified) {
                          notified = true;
                          fetch('/api/list?dir=%2F&order=name&desc=0&num=100&page=1&web=1&clienttype=0&app_id=250528', { credentials: 'include' })
                            .then(function(r2) { return r2.json(); })
                            .then(function(l) {
                              window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'logged_in', quota: q, list: l }));
                            });
                        }
                      })
                      .catch(function() {});
                  }
                  setInterval(checkSession, 2000);
                  checkSession();
                })();
                true;
              `}
              onMessage={(ev: { nativeEvent: { data: string } }) => {
                try {
                  const data = JSON.parse(ev.nativeEvent.data);
                  if (data.type === 'logged_in') {
                    setWebViewConnected(true);
                    void setSetting(`terabox_wv_p${profileId}`, '1');
                    setStatus({
                      connected: true,
                      quotaUsed: data.quota?.used,
                      quotaTotal: data.quota?.total,
                    });
                    if (data.list?.errno === 0 && Array.isArray(data.list?.list)) {
                      setEntries(mapRawEntries(data.list.list));
                      setCurrentDir('/');
                    }
                    setShowLoginWebView(false);
                    setLoadingStatus(false);
                    setLoadingDir(false);
                    setError('');
                  } else if (data.type === 'list_result') {
                    if (data.data?.errno === 0 && Array.isArray(data.data?.list)) {
                      setEntries(mapRawEntries(data.data.list));
                      setCurrentDir(data.dir || '/');
                      setError('');
                    } else {
                      setError(
                        `Could not read TeraBox folder (errno ${data.data?.errno ?? '?'}). Tap "Login with TeraBox" again.`
                      );
                    }
                    setLoadingDir(false);
                  } else if (data.type === 'search_result') {
                    if (data.data?.errno === 0 && Array.isArray(data.data?.list)) {
                      setEntries(mapRawEntries(data.data.list.filter((i: Record<string, unknown>) => i.isdir !== 1)));
                      setError('');
                    } else {
                      setEntries([]);
                    }
                    setLoadingDir(false);
                  } else if (data.type === 'play_hls_result') {
                    setLoadingDir(false);
                    const entry = pendingPlayEntryRef.current;
                    pendingPlayEntryRef.current = null;
                    if (entry && data.m3u8) {
                      void writeM3u8AndPlay(data.m3u8, data.origin || 'https://www.1024terabox.com', data.ua || '', {
                        id: -Math.abs(entry.fsId.split('').reduce((a, c) => a + c.charCodeAt(0), 1000)),
                        title: cleanTbTitle(entry.name),
                        poster: entry.thumbnailUrl,
                      }).catch((err) => {
                        setError(err instanceof Error ? err.message : 'Failed to start HLS stream.');
                      });
                    } else {
                      setError('Could not get TeraBox HLS stream. Try re-connecting TeraBox.');
                    }
                  } else if (data.type === 'quick_result') {
                    setResolvingLink(false);
                    const saveToLib = pendingQuickSaveRef.current;
                    pendingQuickSaveRef.current = false;
                    const rawUrl = String(data.rawUrl || quickLink.trim());
                    const fileName = String(data.fileName || 'TeraBox Video');
                    const title = cleanTbTitle(fileName);
                    const thumb = data.thumb || null;
                    if (saveToLib) {
                      void onAddMedia({
                        fsId: rawUrl,
                        path: rawUrl,
                        name: fileName,
                        isDir: false,
                        size: Number(data.size || 0),
                        thumbnailUrl: thumb,
                      });
                    }
                    const id = -Math.abs(rawUrl.split('').reduce((a, c) => a + c.charCodeAt(0), 2000));
                    if (data.m3u8) {
                      void writeM3u8AndPlay(data.m3u8, data.origin || 'https://www.1024terabox.com', data.ua || '', {
                        id,
                        title,
                        poster: thumb,
                      }).catch((err) => {
                        setQuickError(err instanceof Error ? err.message : 'Failed to play TeraBox stream.');
                      });
                    } else if (data.dlink) {
                      onPlayMedia({
                        id,
                        profile_id: profileId,
                        title,
                        media_type: 'stream',
                        category: 'stream',
                        stream_url: data.dlink,
                        stream_headers: {
                          'User-Agent':
                            data.ua ||
                            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
                          Referer: `${data.origin || 'https://www.1024terabox.com'}/main`,
                        },
                        is_hls: String(data.dlink).toLowerCase().includes('.m3u8'),
                        poster_url: thumb,
                        backdrop_url: thumb,
                        duration: 0,
                        position: 0,
                        in_my_list: 0,
                      });
                    } else {
                      setQuickError('Could not resolve a playable stream from this TeraBox link.');
                    }
                  } else if (data.type === 'quick_error') {
                    setResolvingLink(false);
                    pendingQuickSaveRef.current = false;
                    setQuickError(data.error || 'Could not resolve this TeraBox link.');
                  } else if (data.type === 'play_result') {
                    setLoadingDir(false);
                    const entry = pendingPlayEntryRef.current;
                    pendingPlayEntryRef.current = null;
                    if (entry && data.dlink) {
                      onPlayMedia({
                        id: -Math.abs(entry.fsId.split('').reduce((a, c) => a + c.charCodeAt(0), 1000)),
                        profile_id: profileId,
                        title: cleanTbTitle(entry.name),
                        media_type: 'stream',
                        category: 'stream',
                        stream_url: data.dlink,
                        stream_headers: {
                          'User-Agent':
                            data.ua ||
                            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
                          Referer: `${data.origin || 'https://www.1024terabox.com'}/main`,
                          ...(data.cookie ? { Cookie: data.cookie } : {}),
                        },
                        is_hls: String(data.dlink).toLowerCase().includes('.m3u8'),
                        poster_url: entry.thumbnailUrl,
                        backdrop_url: entry.thumbnailUrl,
                        duration: 0,
                        position: 0,
                        in_my_list: 0,
                      });
                    } else {
                      setError(`Could not get TeraBox stream link (errno ${data.errno ?? '?'}).`);
                    }
                  } else if (data.type === 'list_error') {
                    setError(data.error || 'Failed to read TeraBox folder.');
                    setLoadingDir(false);
                  } else if (data.type === 'not_logged_in') {
                    Alert.alert(
                      'Not signed in yet',
                      'Finish signing in to TeraBox first, then tap "Done — Open".'
                    );
                  } else if (data.type === 'cookie' && data.cookie) {
                    void handleSaveCookie(data.cookie);
                  }
                } catch {
                  // Ignore non-JSON messages
                }
              }}
            />
          </View>
        </View>
      </View>
    </Modal>
  );
};

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#0a0a0a' },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 14,
    paddingTop: 46,
    paddingBottom: 12,
    backgroundColor: '#111',
    borderBottomWidth: 1,
    borderBottomColor: 'rgba(255,255,255,0.08)',
  },
  headerTitle: { color: '#fff', fontSize: 17, fontWeight: '800' },
  headerSub: { color: '#9ca3af', fontSize: 12, marginTop: 1 },
  iconBtn: { padding: 6, borderRadius: 8, backgroundColor: 'rgba(255,255,255,0.07)' },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24, gap: 10 },
  muted: { color: '#9ca3af', fontSize: 13 },
  mutedCenter: { color: '#9ca3af', fontSize: 13, textAlign: 'center', marginBottom: 8 },
  connectTitle: { color: '#fff', fontSize: 19, fontWeight: '800', marginTop: 6 },
  primaryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    backgroundColor: '#e50914',
    paddingVertical: 12,
    paddingHorizontal: 20,
    borderRadius: 10,
    minWidth: 220,
  },
  primaryBtnText: { color: '#fff', fontWeight: '700', fontSize: 14 },
  secondaryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    backgroundColor: 'rgba(255,255,255,0.08)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.12)',
    paddingVertical: 11,
    paddingHorizontal: 20,
    borderRadius: 10,
    minWidth: 220,
  },
  secondaryBtnText: { color: '#fff', fontWeight: '600', fontSize: 14 },
  panelBox: {
    margin: 12,
    padding: 12,
    borderRadius: 10,
    backgroundColor: 'rgba(255,255,255,0.05)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.1)',
    gap: 8,
  },
  panelTitle: { color: '#fff', fontSize: 13, fontWeight: '700' },
  row: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  input: {
    backgroundColor: '#181818',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.12)',
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 9,
    color: '#fff',
    fontSize: 13,
  },
  smallBtn: {
    paddingVertical: 8,
    paddingHorizontal: 12,
    borderRadius: 8,
    backgroundColor: 'rgba(255,255,255,0.08)',
  },
  smallPrimaryBtn: {
    paddingVertical: 9,
    paddingHorizontal: 14,
    borderRadius: 8,
    backgroundColor: '#e50914',
  },
  toolbar: {
    padding: 12,
    backgroundColor: '#111',
    borderBottomWidth: 1,
    borderBottomColor: 'rgba(255,255,255,0.06)',
  },
  pathText: { flex: 1, color: '#e5e5e5', fontWeight: '700', fontSize: 13 },
  folderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    padding: 14,
    borderRadius: 10,
    backgroundColor: 'rgba(255,255,255,0.04)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.08)',
  },
  folderName: { flex: 1, color: '#fff', fontSize: 14, fontWeight: '600' },
  fileCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    padding: 10,
    borderRadius: 10,
    backgroundColor: '#161616',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.08)',
  },
  fileThumbWrap: {
    width: 68,
    height: 42,
    borderRadius: 6,
    overflow: 'hidden',
    backgroundColor: '#0d0d0d',
    alignItems: 'center',
    justifyContent: 'center',
  },
  fileThumb: { width: '100%', height: '100%' },
  fileTitle: { color: '#fff', fontSize: 13, fontWeight: '700' },
  fileMeta: { color: '#9ca3af', fontSize: 11, marginTop: 2 },
  playPill: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: '#e50914',
    alignItems: 'center',
    justifyContent: 'center',
  },
  addPill: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: 'rgba(255,255,255,0.1)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  pagination: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderTopWidth: 1,
    borderTopColor: 'rgba(255,255,255,0.08)',
    backgroundColor: '#111',
  },
  pageText: { color: '#e5e5e5', fontSize: 12, fontWeight: '600' },
  pinGate: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 28, gap: 12 },
  pinTitle: { color: '#fff', fontSize: 22, fontWeight: '800' },
  pinSub: { color: '#9ca3af', fontSize: 13, textAlign: 'center', marginBottom: 4 },
  pinInput: {
    width: 160,
    textAlign: 'center',
    fontSize: 22,
    letterSpacing: 10,
    color: '#fff',
    backgroundColor: '#181818',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.15)',
    borderRadius: 10,
    paddingVertical: 10,
  },
  errorText: { color: '#f87171', fontSize: 12.5 },
  quickCard: {
    marginHorizontal: 12,
    marginTop: 12,
    marginBottom: 4,
    padding: 14,
    borderRadius: 16,
    backgroundColor: '#15151d',
    borderWidth: 1,
    borderColor: 'rgba(139,92,246,0.28)',
    gap: 10,
  },
  quickLabel: { color: '#e5e7eb', fontSize: 13, fontWeight: '700' },
  quickInputWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#0e0e14',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.12)',
    borderRadius: 12,
    paddingHorizontal: 12,
  },
  quickInput: {
    flex: 1,
    color: '#fff',
    fontSize: 13.5,
    paddingVertical: 11,
  },
  quickPasteBtn: { padding: 4 },
  quickStreamBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    backgroundColor: '#7c6cf0',
    paddingVertical: 12,
    borderRadius: 12,
  },
  quickStreamText: { color: '#fff', fontWeight: '700', fontSize: 14.5 },
  quickSaveBtn: {
    width: 44,
    height: 44,
    borderRadius: 12,
    backgroundColor: 'rgba(255,255,255,0.08)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.12)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  quickHosts: { color: '#9ca3af', fontSize: 11, textAlign: 'center' },
  gridFolderCard: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingVertical: 20,
    paddingHorizontal: 10,
    backgroundColor: '#161616',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.08)',
  },
  gridFileCard: {
    flex: 1,
    padding: 8,
    gap: 6,
    backgroundColor: '#161616',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.08)',
  },
  gridThumbWrap: {
    width: '100%',
    aspectRatio: 16 / 9,
    borderRadius: 8,
    overflow: 'hidden',
    backgroundColor: '#222',
    alignItems: 'center',
    justifyContent: 'center',
  },
  gridThumb: { width: '100%', height: '100%' },
  gridActionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginTop: 2,
  },
});
