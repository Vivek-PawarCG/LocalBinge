import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Check,
  CheckSquare,
  Download,
  Film,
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
  Send,
  ShieldCheck,
  Square,
  Trash2,
  Tv,
  X,
} from 'lucide-react';
import { api } from '../api';
import {
  FolderCategory,
  MediaCategory,
  MediaItem,
  TelegramBrowseEntry,
  TelegramChannel,
  TelegramDialogItem,
  TelegramForwardRule,
  TelegramStatus,
} from '../types';

interface TelegramViewProps {
  profileId: number;
  profileName: string;
  telegramPin: string;
  isUnlocked: boolean;
  onUnlock: () => void;
  onLock: () => void;
  onSavePin: (nextPin: string) => Promise<void>;
  onPlayMedia: (item: MediaItem) => void;
  onLibraryChanged: () => Promise<void>;
}

function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return '';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let idx = 0;
  let val = bytes;
  while (val >= 1024 && idx < units.length - 1) {
    val /= 1024;
    idx += 1;
  }
  return `${val.toFixed(idx >= 2 ? 2 : 0)} ${units[idx]}`;
}

function formatDuration(seconds: number): string {
  if (!seconds || seconds <= 0) return '';
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = Math.floor(seconds % 60);
  if (h > 0) return `${h}h ${m}m`;
  if (m > 0) return `${m}m ${s}s`;
  return `${s}s`;
}

export const TelegramView: React.FC<TelegramViewProps> = ({
  profileId,
  profileName,
  telegramPin,
  isUnlocked,
  onUnlock,
  onLock,
  onSavePin,
  onPlayMedia,
  onLibraryChanged,
}) => {
  const [pinInput, setPinInput] = useState('');
  const [confirmPinInput, setConfirmPinInput] = useState('');
  const [pinError, setPinError] = useState('');
  const [savingPin, setSavingPin] = useState(false);
  const [showChangePin, setShowChangePin] = useState(false);
  const [newPinInput, setNewPinInput] = useState('');
  const [status, setStatus] = useState<TelegramStatus | null>(null);
  const [loadingStatus, setLoadingStatus] = useState(true);

  // Auth states
  const [apiId, setApiId] = useState(() => localStorage.getItem('tg_api_id') || '');
  const [apiHash, setApiHash] = useState(() => localStorage.getItem('tg_api_hash') || '');
  const [phone, setPhone] = useState(() => localStorage.getItem('tg_phone') || '');
  const [code, setCode] = useState('');
  const [password, setPassword] = useState('');
  const [step, setStep] = useState<'credentials' | 'code' | 'password'>('credentials');
  const [authBusy, setAuthBusy] = useState(false);

  // Directory states
  const [channels, setChannels] = useState<TelegramChannel[]>([]);
  const [joinedDialogs, setJoinedDialogs] = useState<TelegramDialogItem[]>([]);
  const [loadingDialogs, setLoadingDialogs] = useState(false);
  const [dialogFilter, setDialogFilter] = useState('');
  const [quickChannelInput, setQuickChannelInput] = useState('');
  const [quickCategory, setQuickCategory] = useState<FolderCategory>('auto');

  // Active Channel Explorer states
  const [selectedChannel, setSelectedChannel] = useState<{
    channel: string;
    title: string;
    category: FolderCategory;
  } | null>(null);
  const [items, setItems] = useState<TelegramBrowseEntry[]>([]);
  const [loadingItems, setLoadingItems] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [nextOffsetId, setNextOffsetId] = useState<number | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [channelSearch, setChannelSearch] = useState('');
  const [activeSearchQuery, setActiveSearchQuery] = useState('');
  const [viewMode, setViewMode] = useState<'grid' | 'list'>('grid');
  const [selectedIds, setSelectedIds] = useState<Set<number>>(new Set());
  const [importing, setImporting] = useState(false);
  const [fetchingIds, setFetchingIds] = useState<Set<number>>(new Set());
  const [fetchedIds, setFetchedIds] = useState<Set<number>>(new Set());
  const [streamingMsgId, setStreamingMsgId] = useState<number | null>(null);
  const [fetchPrompt, setFetchPrompt] = useState<{
    msgIds: number[];
    label: string;
    suggested: MediaCategory;
  } | null>(null);
  const [scanningFull, setScanningFull] = useState(false);
  const [banner, setBanner] = useState<{ type: 'info' | 'error'; text: string } | null>(null);

  // Auto-Forwarder states
  const [forwardRules, setForwardRules] = useState<TelegramForwardRule[]>([]);
  const [forwardSource, setForwardSource] = useState('');
  const [forwardTarget, setForwardTarget] = useState('@LocalBingeBot');
  const [forwardingBusy, setForwardingBusy] = useState(false);

  const loadDirectory = useCallback(async () => {
    setLoadingStatus(true);
    try {
      const [st, chs, rules] = await Promise.all([
        api.tgStatus(),
        api.tgGetChannels(),
        api.tgForwardRules(),
      ]);
      setStatus(st);
      setChannels(chs);
      setForwardRules(rules);
      if (st.authorized) {
        setLoadingDialogs(true);
        try {
          const dlgs = await api.tgListDialogs();
          setJoinedDialogs(dlgs);
        } finally {
          setLoadingDialogs(false);
        }
      }
    } catch (err: unknown) {
      setBanner({
        type: 'error',
        text: err instanceof Error ? err.message : 'Failed to load Telegram status',
      });
    } finally {
      setLoadingStatus(false);
    }
  }, []);

  useEffect(() => {
    void loadDirectory();
  }, [loadDirectory]);

  const hydrateThumbs = useCallback(async (channel: string, entries: TelegramBrowseEntry[]) => {
    const missing = entries.filter((i) => !i.thumbnailUrl).map((i) => i.msgId);
    if (missing.length === 0) return;
    try {
      const thumbMap = await api.tgFetchThumbs(channel, missing);
      if (Object.keys(thumbMap).length === 0) return;
      setItems((prev) =>
        prev.map((item) =>
          thumbMap[item.msgId] ? { ...item, thumbnailUrl: thumbMap[item.msgId] } : item
        )
      );
    } catch {
      // ignore background thumbnail fetch errors
    }
  }, []);

  const openChannelExplorer = useCallback(
    async (
      channel: string,
      title?: string,
      category: FolderCategory = 'auto',
      query = ''
    ) => {
      setSelectedChannel({
        channel,
        title: title || channel,
        category,
      });
      setChannelSearch(query);
      setActiveSearchQuery(query);
      setSelectedIds(new Set());
      setFetchedIds(new Set());
      setBanner(null);
      setLoadingItems(true);
      try {
        const res = await api.tgBrowseChannel(channel, {
          query: query || undefined,
          limit: 12,
          category,
        });
        setSelectedChannel({
          channel: res.channel,
          title: res.title || title || channel,
          category,
        });
        setItems(res.items);
        setNextOffsetId(res.nextOffsetId);
        setHasMore(res.hasMore);
        void hydrateThumbs(res.channel, res.items);
      } catch (err: unknown) {
        setItems([]);
        setHasMore(false);
        setNextOffsetId(null);
        setBanner({
          type: 'error',
          text: err instanceof Error ? err.message : 'Failed to load channel posts',
        });
      } finally {
        setLoadingItems(false);
      }
    },
    [hydrateThumbs]
  );

  const lazyLoadRef = useRef<HTMLDivElement | null>(null);

  const handleLoadMore = useCallback(async () => {
    if (!selectedChannel || !nextOffsetId || loadingMore) return;
    setLoadingMore(true);
    try {
      const res = await api.tgBrowseChannel(selectedChannel.channel, {
        query: activeSearchQuery || undefined,
        offsetId: nextOffsetId,
        limit: 12,
        category: selectedChannel.category,
      });
      setItems((prev) => {
        const seen = new Set(prev.map((i) => i.msgId));
        return [...prev, ...res.items.filter((i) => !seen.has(i.msgId))];
      });
      setNextOffsetId(res.nextOffsetId);
      setHasMore(res.hasMore);
      void hydrateThumbs(selectedChannel.channel, res.items);
    } catch (err: unknown) {
      setBanner({
        type: 'error',
        text: err instanceof Error ? err.message : 'Failed to load more posts',
      });
    } finally {
      setLoadingMore(false);
    }
  }, [selectedChannel, nextOffsetId, loadingMore, activeSearchQuery, hydrateThumbs]);

  useEffect(() => {
    if (!selectedChannel || loadingItems || loadingMore || !hasMore || items.length === 0 || items.length >= 24) {
      return;
    }
    const el = lazyLoadRef.current;
    if (!el) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting) {
          void handleLoadMore();
        }
      },
      { rootMargin: '250px' }
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [selectedChannel, loadingItems, loadingMore, hasMore, items.length, handleLoadMore]);

  const handleImportIds = async (msgIds: number[], targetCategory?: FolderCategory | MediaCategory) => {
    if (!selectedChannel || msgIds.length === 0 || importing) return;
    setImporting(true);
    setFetchingIds((prev) => new Set([...prev, ...msgIds]));
    setBanner(null);
    try {
      const res = await api.tgImportMessages(
        selectedChannel.channel,
        msgIds,
        targetCategory ?? selectedChannel.category
      );
      setSelectedIds(new Set());
      setFetchedIds((prev) => new Set([...prev, ...msgIds]));
      const chs = await api.tgGetChannels();
      setChannels(chs);
      await onLibraryChanged();
      setBanner({
        type: 'info',
        text: `Fetched ${res.added} ${res.added === 1 ? 'item' : 'items'} from ${res.title} into your library.`,
      });
    } catch (err: unknown) {
      setBanner({
        type: 'error',
        text: err instanceof Error ? err.message : 'Failed to fetch selected items',
      });
    } finally {
      setImporting(false);
      setFetchingIds((prev) => {
        const next = new Set(prev);
        msgIds.forEach((id) => next.delete(id));
        return next;
      });
    }
  };

  const handleFullScan = async (channel: string, category: FolderCategory) => {
    setScanningFull(true);
    setBanner(null);
    try {
      const res = await api.tgAddChannel(channel, category);
      const chs = await api.tgGetChannels();
      setChannels(chs);
      await onLibraryChanged();
      setBanner({
        type: 'info',
        text: `Full scan complete for ${res.title}: added ${res.added} videos.`,
      });
    } catch (err: unknown) {
      setBanner({
        type: 'error',
        text: err instanceof Error ? err.message : 'Full channel scan failed',
      });
    } finally {
      setScanningFull(false);
    }
  };

  const handlePlayEntry = async (entry: TelegramBrowseEntry) => {
    const pseudoId = -Math.abs(entry.msgId + 10000);
    let streamUrl = entry.streamUrl;
    let filePath = `${selectedChannel?.title || 'Telegram'}/${entry.fileName}`;
    let poster = entry.thumbnailUrl;

    if (entry.sourceType === 'terabox' && entry.teraboxUrl) {
      setStreamingMsgId(entry.msgId);
      setBanner(null);
      try {
        const resolved = await api.tgResolveTeraBox(entry.teraboxUrl);
        if (!resolved) {
          setBanner({
            type: 'error',
            text: 'Could not resolve TeraBox link. Try connecting TeraBox in My Cloud for full access.',
          });
          return;
        }
        streamUrl = resolved.tbUri;
        filePath = resolved.tbUri;
        if (!poster && resolved.thumbnailUrl) poster = resolved.thumbnailUrl;
      } catch (err: unknown) {
        setBanner({
          type: 'error',
          text: err instanceof Error ? err.message : 'Failed to resolve TeraBox stream',
        });
        return;
      } finally {
        setStreamingMsgId(null);
      }
    }

    onPlayMedia({
      id: pseudoId,
      series_id: null,
      folder_id: null,
      file_path: filePath,
      stream_url: streamUrl,
      title: entry.title,
      media_type: entry.mediaType,
      category: entry.category,
      season_number: entry.seasonNumber,
      episode_number: entry.episodeNumber,
      duration: entry.duration,
      video_codec: entry.videoCodec,
      audio_codec: entry.audioCodec,
      width: entry.width,
      height: entry.height,
      thumbnail_path: null,
      poster_url: poster,
      backdrop_url: poster,
      overview: null,
      genres: null,
      year: entry.year,
      subtitles_json: '[]',
      added_at: new Date().toISOString(),
      position: 0,
      completed: 0,
    });
  };

  const filteredDialogs = useMemo(() => {
    const q = dialogFilter.trim().toLowerCase();
    if (!q) return joinedDialogs;
    return joinedDialogs.filter(
      (d) =>
        d.title.toLowerCase().includes(q) ||
        (d.username && d.username.toLowerCase().includes(q)) ||
        d.id.includes(q)
    );
  }, [joinedDialogs, dialogFilter]);

  const toggleSelect = (msgId: number) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(msgId)) next.delete(msgId);
      else next.add(msgId);
      return next;
    });
  };

  // Auth handlers
  const handleSendCode = async (e: React.FormEvent) => {
    e.preventDefault();
    setBanner(null);
    setAuthBusy(true);
    try {
      const parsedId = Number(apiId.trim());
      if (!parsedId || !apiHash.trim() || !phone.trim()) {
        throw new Error('Please fill API ID, API Hash, and Phone Number.');
      }
      localStorage.setItem('tg_api_id', apiId.trim());
      localStorage.setItem('tg_api_hash', apiHash.trim());
      localStorage.setItem('tg_phone', phone.trim());
      const res = await api.tgSendCode(parsedId, apiHash.trim(), phone.trim());
      if (!res.ok) throw new Error(res.error || 'Failed to send code');
      setStep('code');
    } catch (err: unknown) {
      setBanner({
        type: 'error',
        text: err instanceof Error ? err.message : 'Failed to send Telegram code',
      });
    } finally {
      setAuthBusy(false);
    }
  };

  const handleSignIn = async (e: React.FormEvent) => {
    e.preventDefault();
    setBanner(null);
    setAuthBusy(true);
    try {
      const res = await api.tgSignIn(code.trim(), password || undefined);
      if (res.needsPassword) {
        setStep('password');
        return;
      }
      if (!res.ok) throw new Error(res.error || 'Sign in failed');
      setCode('');
      setPassword('');
      setStep('credentials');
      await loadDirectory();
    } catch (err: unknown) {
      setBanner({
        type: 'error',
        text: err instanceof Error ? err.message : 'Sign in failed',
      });
    } finally {
      setAuthBusy(false);
    }
  };

  if (!telegramPin) {
    return (
      <div style={{ padding: '100px 4vw 60px', maxWidth: 460, margin: '0 auto' }}>
        <div
          style={{
            background: '#16161d',
            border: '1px solid rgba(255,255,255,0.1)',
            borderRadius: 16,
            padding: 28,
            textAlign: 'center',
          }}
        >
          <div
            style={{
              width: 52,
              height: 52,
              borderRadius: '50%',
              background: 'rgba(42,171,238,0.15)',
              color: '#2AABEE',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              margin: '0 auto 14px',
            }}
          >
            <ShieldCheck size={24} />
          </div>
          <h2 style={{ margin: '0 0 6px', fontSize: 21, fontWeight: 800 }}>
            Set Telegram Tab Password
          </h2>
          <p style={{ margin: '0 0 18px', fontSize: 13, color: '#9ca3af', lineHeight: 1.5 }}>
            Create a 6-digit password for <strong style={{ color: '#fff' }}>{profileName}</strong> to protect your Telegram channels and explorer.
          </p>
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              setPinError('');
              if (!/^\d{6}$/.test(pinInput)) {
                setPinError('Password must be exactly 6 digits.');
                return;
              }
              if (pinInput !== confirmPinInput) {
                setPinError('Passwords do not match.');
                return;
              }
              setSavingPin(true);
              try {
                await onSavePin(pinInput);
                setPinInput('');
                setConfirmPinInput('');
              } finally {
                setSavingPin(false);
              }
            }}
            style={{ display: 'flex', flexDirection: 'column', gap: 10 }}
          >
            <input
              type="password"
              inputMode="numeric"
              maxLength={6}
              className="form-input"
              style={{ textAlign: 'center', letterSpacing: 6, fontSize: 18 }}
              placeholder="6-digit password"
              value={pinInput}
              onChange={(e) => {
                setPinInput(e.target.value.replace(/\D/g, '').slice(0, 6));
                if (pinError) setPinError('');
              }}
              autoFocus
            />
            <input
              type="password"
              inputMode="numeric"
              maxLength={6}
              className="form-input"
              style={{ textAlign: 'center', letterSpacing: 6, fontSize: 18 }}
              placeholder="Confirm 6-digit password"
              value={confirmPinInput}
              onChange={(e) => {
                setConfirmPinInput(e.target.value.replace(/\D/g, '').slice(0, 6));
                if (pinError) setPinError('');
              }}
            />
            {pinError && <p style={{ margin: 0, fontSize: 12.5, color: '#f87171' }}>{pinError}</p>}
            <button type="submit" className="btn-primary" disabled={savingPin} style={{ justifyContent: 'center', marginTop: 4 }}>
              <Lock size={15} />
              <span>{savingPin ? 'Saving...' : 'Save 6-Digit Password & Open'}</span>
            </button>
          </form>
        </div>
      </div>
    );
  }

  if (!isUnlocked) {
    return (
      <div style={{ padding: '110px 4vw 60px', maxWidth: 420, margin: '0 auto' }}>
        <div
          style={{
            background: '#16161d',
            border: '1px solid rgba(255,255,255,0.1)',
            borderRadius: 16,
            padding: 28,
            textAlign: 'center',
          }}
        >
          <div
            style={{
              width: 52,
              height: 52,
              borderRadius: '50%',
              background: 'rgba(42,171,238,0.15)',
              color: '#2AABEE',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              margin: '0 auto 14px',
            }}
          >
            <Lock size={24} />
          </div>
          <h2 style={{ margin: '0 0 6px', fontSize: 21, fontWeight: 800 }}>Telegram Locked</h2>
          <p style={{ margin: '0 0 18px', fontSize: 13, color: '#9ca3af' }}>
            Enter your 6-digit password for <strong style={{ color: '#fff' }}>{profileName}</strong> to unlock.
          </p>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (pinInput === telegramPin) {
                setPinInput('');
                setPinError('');
                onUnlock();
              } else {
                setPinError('Incorrect 6-digit password.');
              }
            }}
            style={{ display: 'flex', flexDirection: 'column', gap: 10 }}
          >
            <input
              type="password"
              inputMode="numeric"
              maxLength={6}
              className="form-input"
              style={{ textAlign: 'center', letterSpacing: 8, fontSize: 20 }}
              placeholder="••••••"
              value={pinInput}
              onChange={(e) => {
                setPinInput(e.target.value.replace(/\D/g, '').slice(0, 6));
                if (pinError) setPinError('');
              }}
              autoFocus
            />
            {pinError && <p style={{ margin: 0, fontSize: 12.5, color: '#f87171' }}>{pinError}</p>}
            <button type="submit" className="btn-primary" style={{ justifyContent: 'center', marginTop: 4 }}>
              <KeyRound size={15} />
              <span>Unlock Telegram</span>
            </button>
          </form>
        </div>
      </div>
    );
  }

  if (loadingStatus) {
    return (
      <div style={{ padding: '100px 4vw', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 14 }}>
        <Loader2 size={32} className="spin" color="#2AABEE" />
        <p style={{ color: '#9ca3af', fontSize: 14 }}>Connecting to Telegram...</p>
      </div>
    );
  }

  if (!status?.authorized) {
    return (
      <div style={{ padding: '96px 4vw 60px', maxWidth: 520, margin: '0 auto' }}>
        <div
          style={{
            background: '#16161d',
            border: '1px solid rgba(255,255,255,0.1)',
            borderRadius: 16,
            padding: 28,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 14 }}>
            <div
              style={{
                width: 42,
                height: 42,
                borderRadius: 12,
                background: 'rgba(42,171,238,0.15)',
                color: '#2AABEE',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <Send size={20} />
            </div>
            <div>
              <h2 style={{ margin: 0, fontSize: 20, fontWeight: 800 }}>Connect Telegram</h2>
              <p style={{ margin: '2px 0 0', fontSize: 12.5, color: '#9ca3af' }}>
                Browse channels, search movies/series, and stream directly.
              </p>
            </div>
          </div>

          {banner && (
            <div
              style={{
                padding: '10px 12px',
                borderRadius: 8,
                marginBottom: 14,
                fontSize: 13,
                background: banner.type === 'error' ? 'rgba(229,9,20,0.16)' : 'rgba(42,171,238,0.15)',
                color: banner.type === 'error' ? '#fca5a5' : '#bae6fd',
              }}
            >
              {banner.text}
            </div>
          )}

          {step === 'credentials' ? (
            <form onSubmit={handleSendCode} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <p style={{ fontSize: 12.5, color: '#9ca3af', lineHeight: 1.5, margin: 0 }}>
                Get your free API ID &amp; API Hash from{' '}
                <strong style={{ color: '#fff' }}>my.telegram.org</strong> under API development tools.
              </p>
              <input
                className="form-input"
                placeholder="API ID (e.g. 12345678)"
                value={apiId}
                onChange={(e) => setApiId(e.target.value)}
                required
              />
              <input
                className="form-input"
                placeholder="API Hash"
                value={apiHash}
                onChange={(e) => setApiHash(e.target.value)}
                required
              />
              <input
                className="form-input"
                placeholder="Phone Number (with country code, e.g. +919876543210)"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                required
              />
              <button type="submit" className="btn-primary" disabled={authBusy} style={{ justifyContent: 'center' }}>
                {authBusy ? 'Sending Code...' : 'Send Verification Code'}
              </button>
            </form>
          ) : (
            <form onSubmit={handleSignIn} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              {step === 'code' ? (
                <input
                  className="form-input"
                  placeholder="Enter the 5-digit code from Telegram"
                  value={code}
                  onChange={(e) => setCode(e.target.value)}
                  required
                />
              ) : (
                <input
                  type="password"
                  className="form-input"
                  placeholder="Enter your Telegram 2FA password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  required
                />
              )}
              <div style={{ display: 'flex', gap: 10 }}>
                <button
                  type="button"
                  className="btn-secondary"
                  onClick={() => setStep('credentials')}
                >
                  Back
                </button>
                <button type="submit" className="btn-primary" disabled={authBusy} style={{ flex: 1, justifyContent: 'center' }}>
                  {authBusy ? 'Signing In...' : 'Verify & Sign In'}
                </button>
              </div>
            </form>
          )}
        </div>
      </div>
    );
  }

  // Channel Explorer View
  if (selectedChannel) {
    return (
      <div style={{ padding: '86px 4vw 60px' }}>
        {/* Top Breadcrumb + Actions */}
        <div
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 12,
            marginBottom: 18,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 12, minWidth: 0 }}>
            <button
              className="btn-secondary"
              style={{ padding: '8px 12px' }}
              onClick={() => {
                setSelectedChannel(null);
                setItems([]);
                setBanner(null);
              }}
            >
              <ArrowLeft size={16} />
              <span>Channels</span>
            </button>
            <div style={{ minWidth: 0 }}>
              <h1 style={{ margin: 0, fontSize: 22, fontWeight: 800, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                {selectedChannel.title}
              </h1>
              <div style={{ fontSize: 12, color: '#9ca3af' }}>
                @{selectedChannel.channel} • Browse, search, or fetch individual movies &amp; episodes
              </div>
            </div>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
            <select
              className="form-input"
              style={{ width: 130, padding: '8px 10px', fontSize: 13 }}
              value={selectedChannel.category}
              onChange={(e) =>
                setSelectedChannel((prev) =>
                  prev ? { ...prev, category: e.target.value as FolderCategory } : null
                )
              }
              title="Category when fetching items"
            >
              <option value="auto">Auto Detect</option>
              <option value="movie">Movies</option>
              <option value="series">Series</option>
              <option value="anime">Anime</option>
            </select>

            <button
              className="btn-secondary"
              disabled={scanningFull}
              onClick={() => void handleFullScan(selectedChannel.channel, selectedChannel.category)}
              title="Scan and import the entire channel into your library"
            >
              {scanningFull ? <Loader2 size={15} className="spin" /> : <Download size={15} />}
              <span>{scanningFull ? 'Scanning Channel...' : 'Full Channel Scan'}</span>
            </button>
          </div>
        </div>

        {/* In-channel Search & Selection Bar */}
        <div
          style={{
            position: 'sticky',
            top: 72,
            zIndex: 40,
            display: 'flex',
            flexWrap: 'wrap',
            alignItems: 'center',
            gap: 10,
            padding: 12,
            borderRadius: 12,
            background: 'rgba(22, 22, 29, 0.94)',
            backdropFilter: 'blur(12px)',
            border: '1px solid rgba(255,255,255,0.12)',
            boxShadow: '0 8px 24px rgba(0,0,0,0.45)',
            marginBottom: 16,
          }}
        >
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void openChannelExplorer(
                selectedChannel.channel,
                selectedChannel.title,
                selectedChannel.category,
                channelSearch
              );
            }}
            style={{ display: 'flex', alignItems: 'center', gap: 8, flex: '1 1 280px' }}
          >
            <div style={{ position: 'relative', flex: 1 }}>
              <Search
                size={15}
                style={{ position: 'absolute', left: 12, top: '50%', transform: 'translateY(-50%)', color: '#9ca3af' }}
              />
              <input
                className="form-input"
                style={{ paddingLeft: 36, paddingRight: activeSearchQuery ? 32 : 12, fontSize: 13.5 }}
                placeholder={`Search inside ${selectedChannel.title}...`}
                value={channelSearch}
                onChange={(e) => setChannelSearch(e.target.value)}
              />
              {(channelSearch || activeSearchQuery) && (
                <button
                  type="button"
                  onClick={() =>
                    void openChannelExplorer(
                      selectedChannel.channel,
                      selectedChannel.title,
                      selectedChannel.category,
                      ''
                    )
                  }
                  style={{
                    position: 'absolute',
                    right: 8,
                    top: '50%',
                    transform: 'translateY(-50%)',
                    background: 'transparent',
                    border: 'none',
                    color: '#9ca3af',
                    cursor: 'pointer',
                  }}
                >
                  <X size={14} />
                </button>
              )}
            </div>
            <button type="submit" className="btn-primary" style={{ padding: '9px 16px' }}>
              Search
            </button>
          </form>

          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            {items.length > 0 && (
              <>
                <button
                  type="button"
                  className="btn-secondary"
                  style={{ padding: '8px 12px', fontSize: 12.5 }}
                  onClick={() => {
                    if (selectedIds.size === items.length) setSelectedIds(new Set());
                    else setSelectedIds(new Set(items.map((i) => i.msgId)));
                  }}
                >
                  {selectedIds.size === items.length ? <CheckSquare size={14} /> : <Square size={14} />}
                  <span>{selectedIds.size === items.length ? 'Deselect All' : 'Select All'}</span>
                </button>

                {selectedIds.size > 0 && (
                  <>
                    <button
                      type="button"
                      className="btn-primary"
                      disabled={importing}
                      style={{ padding: '8px 14px', fontSize: 12.5, background: '#2AABEE', color: '#000' }}
                      onClick={() => {
                        const ids = Array.from(selectedIds);
                        const first = items.find((i) => i.msgId === ids[0]);
                        setFetchPrompt({
                          msgIds: ids,
                          label: `${ids.length} selected ${ids.length === 1 ? 'item' : 'items'}`,
                          suggested: first?.category || 'movie',
                        });
                      }}
                    >
                      {importing ? <Loader2 size={14} className="spin" /> : <Plus size={14} />}
                      <span>
                        {importing ? 'Fetching...' : `Fetch Selected (${selectedIds.size})`}
                      </span>
                    </button>
                    <button
                      type="button"
                      className="btn-secondary"
                      disabled={forwardingBusy}
                      style={{ padding: '8px 12px', fontSize: 12.5 }}
                      onClick={async () => {
                        setForwardingBusy(true);
                        try {
                          const res = await api.tgForwardMessages(
                            selectedChannel.channel,
                            Array.from(selectedIds),
                            forwardTarget
                          );
                          setBanner({
                            type: res.error ? 'error' : 'info',
                            text: res.error
                              ? `Forwarded ${res.forwarded} items. Note: ${res.error}`
                              : `Forwarded ${res.forwarded} selected videos to ${forwardTarget}.`,
                          });
                        } finally {
                          setForwardingBusy(false);
                        }
                      }}
                      title={`Forward selected to ${forwardTarget}`}
                    >
                      <Send size={13} />
                      <span>{forwardingBusy ? 'Forwarding...' : `Forward (${selectedIds.size})`}</span>
                    </button>
                  </>
                )}

                <button
                  type="button"
                  className="btn-secondary"
                  disabled={forwardingBusy}
                  style={{ padding: '8px 12px', fontSize: 12.5 }}
                  onClick={async () => {
                    setForwardingBusy(true);
                    setBanner({ type: 'info', text: `Forwarding channel videos to ${forwardTarget}...` });
                    try {
                      const res = await api.tgForwardHistory(selectedChannel.channel, forwardTarget, 200);
                      setBanner({
                        type: res.error ? 'error' : 'info',
                        text: res.error
                          ? `Forwarded ${res.forwarded} videos. Note: ${res.error}`
                          : `Forwarded ${res.forwarded} videos from ${selectedChannel.title} to ${forwardTarget}.`,
                      });
                    } finally {
                      setForwardingBusy(false);
                    }
                  }}
                  title="Forward old & recent videos in 1 click"
                >
                  <Send size={13} />
                  <span>Forward All Old</span>
                </button>
              </>
            )}

            <select
              className="form-select"
              style={{ width: 200, padding: '6px 10px', fontSize: 12 }}
              value={
                forwardTarget === 'me' ||
                forwardTarget === '@LocalBingeBot' ||
                joinedDialogs.some((d) => (d.username ? `@${d.username}` : d.id) === forwardTarget)
                  ? forwardTarget
                  : '__custom__'
              }
              onChange={(e) => {
                if (e.target.value !== '__custom__') setForwardTarget(e.target.value);
              }}
              title="Forward destination"
            >
              <option value="me">Saved Messages (me)</option>
              <option value="@LocalBingeBot">@LocalBingeBot</option>
              {joinedDialogs.map((d) => {
                const val = d.username ? `@${d.username}` : d.id;
                return (
                  <option key={d.id} value={val}>
                    {d.title} {d.username ? `(@${d.username})` : '(Private)'}
                  </option>
                );
              })}
              <option value="__custom__">Custom...</option>
            </select>
            <input
              className="form-input"
              style={{ width: 140, padding: '6px 10px', fontSize: 12 }}
              value={forwardTarget}
              onChange={(e) => setForwardTarget(e.target.value)}
              placeholder="@LocalBingeBot or me"
              title="Forward destination (@bot, me, or private channel ID)"
            />

            <button
              type="button"
              className="icon-btn"
              onClick={() => setViewMode((m) => (m === 'grid' ? 'list' : 'grid'))}
              title={viewMode === 'grid' ? 'Switch to List View' : 'Switch to Grid View'}
            >
              {viewMode === 'grid' ? <ListIcon size={16} /> : <LayoutGrid size={16} />}
            </button>
          </div>
        </div>

        {banner && (
          <div
            style={{
              padding: '10px 14px',
              borderRadius: 10,
              marginBottom: 16,
              fontSize: 13.5,
              background: banner.type === 'error' ? 'rgba(229,9,20,0.16)' : 'rgba(34,197,94,0.14)',
              border: `1px solid ${banner.type === 'error' ? 'rgba(229,9,20,0.35)' : 'rgba(34,197,94,0.3)'}`,
              color: banner.type === 'error' ? '#fca5a5' : '#86efac',
            }}
          >
            {banner.text}
          </div>
        )}

        {loadingItems ? (
          <div style={{ padding: 60, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 12 }}>
            <Loader2 size={28} className="spin" color="#2AABEE" />
            <p style={{ color: '#9ca3af', fontSize: 14 }}>
              {activeSearchQuery
                ? `Searching "${activeSearchQuery}" in ${selectedChannel.title}...`
                : `Loading videos from ${selectedChannel.title}...`}
            </p>
          </div>
        ) : items.length === 0 ? (
          <div style={{ padding: 60, textAlign: 'center', color: '#9ca3af' }}>
            <Film size={36} style={{ opacity: 0.4, marginBottom: 10 }} />
            <p style={{ margin: 0, fontSize: 15 }}>
              {activeSearchQuery
                ? `No videos found matching "${activeSearchQuery}".`
                : 'No video posts found in this channel.'}
            </p>
          </div>
        ) : viewMode === 'grid' ? (
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fill, minmax(260px, 1fr))',
              gap: 14,
            }}
          >
            {items.map((item) => {
              const checked = selectedIds.has(item.msgId);
              return (
                <div
                  key={item.msgId}
                  style={{
                    background: checked ? 'rgba(42,171,238,0.12)' : '#16161d',
                    border: `1px solid ${checked ? '#2AABEE' : 'rgba(255,255,255,0.09)'}`,
                    borderRadius: 12,
                    padding: 14,
                    display: 'flex',
                    flexDirection: 'column',
                    justifyContent: 'space-between',
                    gap: 12,
                  }}
                >
                  <div>
                    <div
                      onClick={() => handlePlayEntry(item)}
                      style={{
                        position: 'relative',
                        width: '100%',
                        aspectRatio: '16 / 9',
                        borderRadius: 8,
                        overflow: 'hidden',
                        background: '#0d0d12',
                        marginBottom: 10,
                        cursor: 'pointer',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                      }}
                    >
                      {item.thumbnailUrl ? (
                        <img
                          src={item.thumbnailUrl}
                          alt={item.title}
                          style={{ width: '100%', height: '100%', objectFit: 'cover' }}
                        />
                      ) : (
                        <Film size={28} color="#4b5563" />
                      )}
                      <div
                        style={{
                          position: 'absolute',
                          top: 8,
                          left: 8,
                          display: 'flex',
                          flexWrap: 'wrap',
                          gap: 5,
                        }}
                      >
                        <span
                          style={{
                            fontSize: 10.5,
                            fontWeight: 700,
                            padding: '2px 7px',
                            borderRadius: 6,
                            background:
                              item.sourceType === 'terabox'
                                ? 'rgba(139,92,246,0.92)'
                                : item.mediaType === 'episode'
                                ? 'rgba(139,92,246,0.88)'
                                : 'rgba(42,171,238,0.88)',
                            color: '#fff',
                          }}
                        >
                          {item.sourceType === 'terabox'
                            ? 'TERABOX'
                            : item.mediaType === 'episode'
                            ? `S${String(item.seasonNumber ?? 1).padStart(2, '0')} E${String(item.episodeNumber ?? 1).padStart(2, '0')}`
                            : item.category.toUpperCase()}
                        </span>
                        {item.quality > 0 && (
                          <span
                            style={{
                              fontSize: 10.5,
                              fontWeight: 700,
                              padding: '2px 7px',
                              borderRadius: 6,
                              background: 'rgba(0,0,0,0.75)',
                              color: '#e5e7eb',
                            }}
                          >
                            {item.quality === 2160 ? '4K' : `${item.quality}p`}
                          </span>
                        )}
                      </div>
                    </div>

                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 8, marginBottom: 6 }}>
                      <div style={{ fontSize: 11, color: '#9ca3af' }}>
                        {item.year ? `${item.year}` : item.videoCodec.toUpperCase()}
                      </div>

                      <button
                        type="button"
                        aria-label={checked ? `Deselect ${item.title}` : `Select ${item.title}`}
                        onClick={() => toggleSelect(item.msgId)}
                        style={{
                          width: 30,
                          height: 30,
                          borderRadius: 6,
                          border: `1px solid ${checked ? '#2AABEE' : 'rgba(255,255,255,0.25)'}`,
                          background: checked ? '#2AABEE' : 'transparent',
                          color: '#000',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          cursor: 'pointer',
                          flexShrink: 0,
                        }}
                      >
                        {checked && <Check size={14} strokeWidth={3} />}
                      </button>
                    </div>

                    <div
                      style={{
                        fontSize: 14.5,
                        fontWeight: 700,
                        lineHeight: 1.35,
                        marginBottom: 4,
                        display: '-webkit-box',
                        WebkitLineClamp: 2,
                        WebkitBoxOrient: 'vertical',
                        overflow: 'hidden',
                      }}
                      title={item.fileName}
                    >
                      {item.title}
                      {item.year ? ` (${item.year})` : ''}
                    </div>
                    <div
                      style={{
                        fontSize: 11.5,
                        color: '#9ca3af',
                        whiteSpace: 'nowrap',
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                      }}
                      title={item.fileName}
                    >
                      {item.fileName}
                    </div>
                  </div>

                  <div>
                    <div style={{ fontSize: 11.5, color: '#9ca3af', marginBottom: 10 }}>
                      {[formatBytes(item.size), formatDuration(item.duration), item.videoCodec.toUpperCase()]
                        .filter(Boolean)
                        .join(' • ')}
                    </div>
                    <div style={{ display: 'flex', gap: 8 }}>
                      <button
                        type="button"
                        className="btn-primary"
                        disabled={streamingMsgId === item.msgId}
                        style={{
                          flex: 1,
                          padding: '8px 10px',
                          fontSize: 12.5,
                          justifyContent: 'center',
                          ...(item.sourceType === 'terabox' ? { background: '#7c3aed' } : {}),
                        }}
                        onClick={() => void handlePlayEntry(item)}
                      >
                        {streamingMsgId === item.msgId ? (
                          <>
                            <Loader2 size={13} className="spin" />
                            <span>Resolving...</span>
                          </>
                        ) : (
                          <>
                            <Play size={13} fill="currentColor" />
                            <span>{item.sourceType === 'terabox' ? 'Stream TeraBox' : 'Stream'}</span>
                          </>
                        )}
                      </button>
                      <button
                        type="button"
                        className="btn-secondary"
                        disabled={importing}
                        style={{
                          padding: '8px 12px',
                          fontSize: 12.5,
                          ...(fetchedIds.has(item.msgId)
                            ? { borderColor: 'rgba(34,197,94,0.45)', color: '#86efac', background: 'rgba(34,197,94,0.12)' }
                            : {}),
                        }}
                        onClick={() =>
                          setFetchPrompt({
                            msgIds: [item.msgId],
                            label: item.title,
                            suggested: item.category,
                          })
                        }
                        title="Fetch this video & poster to your library"
                      >
                        {fetchingIds.has(item.msgId) ? (
                          <>
                            <Loader2 size={14} className="spin" />
                            <span>Fetching</span>
                          </>
                        ) : fetchedIds.has(item.msgId) ? (
                          <>
                            <Check size={14} />
                            <span>Fetched</span>
                          </>
                        ) : (
                          <>
                            <Plus size={14} />
                            <span>Fetch</span>
                          </>
                        )}
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {items.map((item) => {
              const checked = selectedIds.has(item.msgId);
              return (
                <div
                  key={item.msgId}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 12,
                    padding: '10px 14px',
                    borderRadius: 10,
                    background: checked ? 'rgba(42,171,238,0.12)' : '#16161d',
                    border: `1px solid ${checked ? '#2AABEE' : 'rgba(255,255,255,0.08)'}`,
                  }}
                >
                  <button
                    type="button"
                    aria-label={checked ? `Deselect ${item.title}` : `Select ${item.title}`}
                    onClick={() => toggleSelect(item.msgId)}
                    style={{
                      width: 30,
                      height: 30,
                      borderRadius: 6,
                      border: `1px solid ${checked ? '#2AABEE' : 'rgba(255,255,255,0.25)'}`,
                      background: checked ? '#2AABEE' : 'transparent',
                      color: '#000',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      cursor: 'pointer',
                      flexShrink: 0,
                    }}
                  >
                    {checked && <Check size={13} strokeWidth={3} />}
                  </button>
                  <div
                    onClick={() => handlePlayEntry(item)}
                    style={{
                      width: 72,
                      height: 42,
                      borderRadius: 6,
                      overflow: 'hidden',
                      background: '#0d0d12',
                      flexShrink: 0,
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      cursor: 'pointer',
                    }}
                  >
                    {item.thumbnailUrl ? (
                      <img
                        src={item.thumbnailUrl}
                        alt={item.title}
                        style={{ width: '100%', height: '100%', objectFit: 'cover' }}
                      />
                    ) : (
                      <Film size={16} color="#4b5563" />
                    )}
                  </div>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontSize: 14, fontWeight: 700, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                      {item.title}
                      {item.year ? ` (${item.year})` : ''}
                      {item.mediaType === 'episode'
                        ? ` • S${String(item.seasonNumber ?? 1).padStart(2, '0')}E${String(item.episodeNumber ?? 1).padStart(2, '0')}`
                        : ''}
                    </div>
                    <div style={{ fontSize: 11.5, color: '#9ca3af', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                      {[
                        item.quality > 0 ? (item.quality === 2160 ? '4K' : `${item.quality}p`) : '',
                        formatBytes(item.size),
                        formatDuration(item.duration),
                        item.fileName,
                      ]
                        .filter(Boolean)
                        .join(' • ')}
                    </div>
                  </div>
                  <button
                    type="button"
                    className="btn-primary"
                    disabled={streamingMsgId === item.msgId}
                    style={{
                      padding: '7px 14px',
                      fontSize: 12.5,
                      ...(item.sourceType === 'terabox' ? { background: '#7c3aed' } : {}),
                    }}
                    onClick={() => void handlePlayEntry(item)}
                  >
                    {streamingMsgId === item.msgId ? (
                      <>
                        <Loader2 size={13} className="spin" />
                        <span>Resolving...</span>
                      </>
                    ) : (
                      <>
                        <Play size={13} fill="currentColor" />
                        <span>{item.sourceType === 'terabox' ? 'Stream TeraBox' : 'Stream'}</span>
                      </>
                    )}
                  </button>
                  <button
                    type="button"
                    className="btn-secondary"
                    disabled={importing}
                    style={{
                      padding: '7px 12px',
                      fontSize: 12.5,
                      ...(fetchedIds.has(item.msgId)
                        ? { borderColor: 'rgba(34,197,94,0.45)', color: '#86efac', background: 'rgba(34,197,94,0.12)' }
                        : {}),
                    }}
                    onClick={() =>
                      setFetchPrompt({
                        msgIds: [item.msgId],
                        label: item.title,
                        suggested: item.category,
                      })
                    }
                  >
                    {fetchingIds.has(item.msgId) ? (
                      <>
                        <Loader2 size={14} className="spin" />
                        <span>Fetching</span>
                      </>
                    ) : fetchedIds.has(item.msgId) ? (
                      <>
                        <Check size={14} />
                        <span>Fetched</span>
                      </>
                    ) : (
                      <>
                        <Plus size={14} />
                        <span>Fetch</span>
                      </>
                    )}
                  </button>
                </div>
              );
            })}
          </div>
        )}

        {hasMore && !loadingItems && items.length < 24 && (
          <div ref={lazyLoadRef} style={{ marginTop: 22, display: 'flex', justifyContent: 'center', alignItems: 'center', gap: 8, color: '#9ca3af', fontSize: 13 }}>
            {loadingMore ? (
              <>
                <Loader2 size={15} className="spin" />
                <span>Loading next 12 videos...</span>
              </>
            ) : (
              <span>Scroll for next 12 videos</span>
            )}
          </div>
        )}

        {hasMore && !loadingItems && items.length >= 24 && (
          <div style={{ marginTop: 22, display: 'flex', justifyContent: 'center' }}>
            <button
              type="button"
              className="btn-secondary"
              disabled={loadingMore}
              onClick={() => void handleLoadMore()}
              style={{ padding: '10px 24px' }}
            >
              {loadingMore ? <Loader2 size={15} className="spin" /> : null}
              <span>{loadingMore ? 'Loading more...' : 'Load More Videos'}</span>
            </button>
          </div>
        )}

        {fetchPrompt && (
          <div
            onClick={() => setFetchPrompt(null)}
            style={{
              position: 'fixed',
              inset: 0,
              background: 'rgba(0,0,0,0.72)',
              backdropFilter: 'blur(6px)',
              zIndex: 500,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              padding: 20,
            }}
          >
            <div
              onClick={(e) => e.stopPropagation()}
              style={{
                width: '100%',
                maxWidth: 420,
                background: '#16161d',
                border: '1px solid rgba(255,255,255,0.12)',
                borderRadius: 16,
                padding: 22,
                boxShadow: '0 24px 60px rgba(0,0,0,0.75)',
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
                <h3 style={{ margin: 0, fontSize: 17, fontWeight: 800 }}>Where to add?</h3>
                <button
                  type="button"
                  className="icon-btn"
                  style={{ padding: 6 }}
                  onClick={() => setFetchPrompt(null)}
                >
                  <X size={16} />
                </button>
              </div>
              <p
                style={{
                  margin: '0 0 16px',
                  fontSize: 13,
                  color: '#9ca3af',
                  whiteSpace: 'nowrap',
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                }}
                title={fetchPrompt.label}
              >
                Choose a category for <strong style={{ color: '#fff' }}>{fetchPrompt.label}</strong>:
              </p>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
                {(
                  [
                    { id: 'movie' as MediaCategory, label: 'Movies', icon: Film, accent: '#2AABEE' },
                    { id: 'series' as MediaCategory, label: 'Series', icon: Tv, accent: '#8b5cf6' },
                    { id: 'anime' as MediaCategory, label: 'Anime', icon: Film, accent: '#f59e0b' },
                    { id: 'private' as MediaCategory, label: 'Private', icon: Lock, accent: '#e50914' },
                  ] as const
                ).map((opt) => {
                  const Icon = opt.icon;
                  const isSuggested = fetchPrompt.suggested === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => {
                        const target = fetchPrompt;
                        setFetchPrompt(null);
                        void handleImportIds(target.msgIds, opt.id);
                      }}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: 10,
                        padding: '12px 14px',
                        borderRadius: 10,
                        background: isSuggested ? 'rgba(255,255,255,0.08)' : '#1e1e28',
                        border: `1px solid ${isSuggested ? opt.accent : 'rgba(255,255,255,0.1)'}`,
                        color: '#fff',
                        fontSize: 14,
                        fontWeight: 700,
                        cursor: 'pointer',
                      }}
                    >
                      <Icon size={17} color={opt.accent} />
                      <span>{opt.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        )}
      </div>
    );
  }

  // Channel Directory View (Default)
  return (
    <div style={{ padding: '86px 4vw 60px' }}>
      <div
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 12,
          marginBottom: 20,
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
          <div
            style={{
              width: 42,
              height: 42,
              borderRadius: 12,
              background: 'rgba(42,171,238,0.15)',
              color: '#2AABEE',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <Send size={20} />
          </div>
          <div>
            <h1 style={{ margin: 0, fontSize: 24, fontWeight: 800 }}>Telegram Channels</h1>
            <div style={{ fontSize: 12.5, color: '#9ca3af' }}>
              Signed in as <strong style={{ color: '#e5e7eb' }}>{status.user}</strong>
            </div>
          </div>
        </div>

        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button
            type="button"
            className="btn-secondary"
            onClick={() => {
              setShowChangePin((v) => !v);
              setPinError('');
              setNewPinInput('');
            }}
          >
            <KeyRound size={15} />
            <span>Change Password</span>
          </button>
          <button
            type="button"
            className="btn-secondary"
            onClick={onLock}
          >
            <Lock size={15} />
            {/* <span>Lock</span> */}
          </button>
          <button
            type="button"
            className="btn-secondary"
            onClick={() => void loadDirectory()}
            disabled={loadingDialogs}
          >
            <RefreshCw size={15} className={loadingDialogs ? 'spin' : ''} />
            {/* <span>Refresh</span> */}
          </button>
          <button
            type="button"
            className="btn-secondary"
            onClick={async () => {
              await api.tgLogout();
              await loadDirectory();
            }}
          >
            <LogOut size={15} />
            {/* <span>Sign Out</span> */}
          </button>
        </div>
      </div>

      {showChangePin && (
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            if (!/^\d{6}$/.test(newPinInput)) {
              setPinError('New password must be exactly 6 digits.');
              return;
            }
            setSavingPin(true);
            try {
              await onSavePin(newPinInput);
              setNewPinInput('');
              setPinError('');
              setShowChangePin(false);
            } finally {
              setSavingPin(false);
            }
          }}
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 10,
            padding: 12,
            borderRadius: 10,
            background: '#16161d',
            border: '1px solid rgba(255,255,255,0.1)',
            marginBottom: 18,
            flexWrap: 'wrap',
          }}
        >
          <input
            type="password"
            inputMode="numeric"
            maxLength={6}
            className="form-input"
            style={{ width: 200, letterSpacing: 4 }}
            placeholder="New 6-digit password"
            value={newPinInput}
            onChange={(e) => {
              setNewPinInput(e.target.value.replace(/\D/g, '').slice(0, 6));
              if (pinError) setPinError('');
            }}
          />
          <button type="submit" className="btn-primary" disabled={savingPin} style={{ padding: '8px 14px', fontSize: 13 }}>
            {savingPin ? 'Saving...' : 'Update Password'}
          </button>
          {pinError && <span style={{ fontSize: 12.5, color: '#f87171' }}>{pinError}</span>}
        </form>
      )}

      {banner && (
        <div
          style={{
            padding: '10px 14px',
            borderRadius: 10,
            marginBottom: 18,
            fontSize: 13.5,
            background: banner.type === 'error' ? 'rgba(229,9,20,0.16)' : 'rgba(34,197,94,0.14)',
            border: `1px solid ${banner.type === 'error' ? 'rgba(229,9,20,0.35)' : 'rgba(34,197,94,0.3)'}`,
            color: banner.type === 'error' ? '#fca5a5' : '#86efac',
          }}
        >
          {banner.text}
        </div>
      )}

      {/* Quick Open / Add Channel Bar */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (!quickChannelInput.trim()) return;
          void openChannelExplorer(quickChannelInput.trim(), undefined, quickCategory);
        }}
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          gap: 10,
          padding: 14,
          borderRadius: 12,
          background: '#16161d',
          border: '1px solid rgba(255,255,255,0.08)',
          marginBottom: 24,
        }}
      >
        <input
          className="form-input"
          style={{ flex: '1 1 260px' }}
          placeholder="Enter @channel, t.me/link, or 'me' for Saved Messages..."
          value={quickChannelInput}
          onChange={(e) => setQuickChannelInput(e.target.value)}
        />
        <select
          className="form-input"
          style={{ width: 130 }}
          value={quickCategory}
          onChange={(e) => setQuickCategory(e.target.value as FolderCategory)}
        >
          <option value="auto">Auto Detect</option>
          <option value="movie">Movies</option>
          <option value="series">Series</option>
          <option value="anime">Anime</option>
        </select>
        <button type="submit" className="btn-primary" disabled={!quickChannelInput.trim()}>
          <Tv size={15} />
          <span>Open Channel</span>
        </button>
        <button
          type="button"
          className="btn-secondary"
          disabled={!quickChannelInput.trim() || scanningFull}
          onClick={() => void handleFullScan(quickChannelInput.trim(), quickCategory)}
        >
          <Download size={15} />
          <span>{scanningFull ? 'Scanning...' : 'Add & Full Scan'}</span>
        </button>
      </form>

      {/* Connected Channels */}
      <div style={{ marginBottom: 28 }}>
        <h2 style={{ fontSize: 16, fontWeight: 700, marginBottom: 12 }}>
          Connected Channels ({channels.length})
        </h2>
        {channels.length === 0 ? (
          <p style={{ color: '#9ca3af', fontSize: 13.5 }}>
            No channels connected yet. Open any joined channel below to browse or fetch media.
          </p>
        ) : (
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fill, minmax(280px, 1fr))',
              gap: 12,
            }}
          >
            {channels.map((ch) => (
              <div
                key={ch.id}
                style={{
                  background: '#16161d',
                  border: '1px solid rgba(255,255,255,0.09)',
                  borderRadius: 12,
                  padding: 14,
                  display: 'flex',
                  alignItems: 'center',
                  gap: 12,
                }}
              >
                <div
                  onClick={() => void openChannelExplorer(ch.channel, ch.title, ch.category)}
                  style={{
                    width: 40,
                    height: 40,
                    borderRadius: '50%',
                    background: 'rgba(42,171,238,0.18)',
                    color: '#2AABEE',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    fontWeight: 800,
                    fontSize: 14,
                    flexShrink: 0,
                    cursor: 'pointer',
                  }}
                >
                  {ch.title.slice(0, 2).toUpperCase()}
                </div>
                <div
                  onClick={() => void openChannelExplorer(ch.channel, ch.title, ch.category)}
                  style={{ flex: 1, minWidth: 0, cursor: 'pointer' }}
                >
                  <div style={{ fontSize: 14, fontWeight: 700, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                    {ch.title}
                  </div>
                  <div style={{ fontSize: 11.5, color: '#9ca3af', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                    {ch.channel} • {ch.category.toUpperCase()}
                  </div>
                </div>
                <button
                  type="button"
                  className="btn-primary"
                  style={{ padding: '6px 10px', fontSize: 12 }}
                  onClick={() => void openChannelExplorer(ch.channel, ch.title, ch.category)}
                >
                  Browse
                </button>
                <button
                  type="button"
                  className="icon-btn"
                  style={{ padding: 6 }}
                  onClick={async () => {
                    await api.tgRemoveChannel(ch.id, ch.channel);
                    const chs = await api.tgGetChannels();
                    setChannels(chs);
                    await onLibraryChanged();
                  }}
                  title="Remove channel"
                >
                  <Trash2 size={14} color="#ff6b72" />
                </button>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Telegram Auto-Forwarder (to Saved Messages or @LocalBingeBot) */}
      <div
        style={{
          marginBottom: 24,
          padding: 16,
          borderRadius: 12,
          background: '#14141b',
          border: '1px solid rgba(42,171,238,0.22)',
        }}
      >
        <div
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 10,
            marginBottom: 12,
          }}
        >
          <div>
            <h2 style={{ fontSize: 16, fontWeight: 700, margin: 0, display: 'flex', alignItems: 'center', gap: 8 }}>
              <Send size={15} color="#2AABEE" />
              <span>Telegram Auto-Forwarder</span>
            </h2>
            <p style={{ fontSize: 12, color: '#9ca3af', margin: '4px 0 0' }}>
              Automatically forward new videos posted in any channel to <strong>Saved Messages (me)</strong> or <strong>@LocalBingeBot</strong> every 15 minutes while LocalBinge is open.
            </p>
          </div>
          <button
            type="button"
            className="btn-secondary"
            disabled={forwardingBusy || forwardRules.length === 0}
            style={{ padding: '7px 12px', fontSize: 12.5 }}
            onClick={async () => {
              setForwardingBusy(true);
              try {
                const res = await api.tgRunAutoForward();
                setBanner({
                  type: 'info',
                  text: `Auto-Forwarder checked ${res.rulesChecked} rule(s), forwarded ${res.forwarded} new video(s).`,
                });
                setForwardRules(await api.tgForwardRules());
              } finally {
                setForwardingBusy(false);
              }
            }}
          >
            <RefreshCw size={13} className={forwardingBusy ? 'spin' : ''} />
            <span>Run Now</span>
          </button>
        </div>

        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', marginBottom: 12 }}>
          <select
            className="form-select"
            style={{ flex: 1, minWidth: 200 }}
            value={forwardSource}
            onChange={(e) => setForwardSource(e.target.value)}
          >
            <option value="">Select source channel...</option>
            {joinedDialogs.map((d) => (
              <option key={d.id} value={d.username || d.id}>
                {d.title} {d.username ? `(@${d.username})` : ''}
              </option>
            ))}
          </select>
          <select
            className="form-select"
            style={{ width: 220 }}
            value={
              forwardTarget === 'me' ||
              forwardTarget === '@LocalBingeBot' ||
              joinedDialogs.some((d) => (d.username ? `@${d.username}` : d.id) === forwardTarget)
                ? forwardTarget
                : '__custom__'
            }
            onChange={(e) => {
              if (e.target.value !== '__custom__') setForwardTarget(e.target.value);
            }}
          >
            <option value="me">Saved Messages (me)</option>
            <option value="@LocalBingeBot">@LocalBingeBot</option>
            {joinedDialogs.map((d) => {
              const val = d.username ? `@${d.username}` : d.id;
              return (
                <option key={d.id} value={val}>
                  {d.title} {d.username ? `(@${d.username})` : '(Private)'}
                </option>
              );
            })}
            <option value="__custom__">Custom (@username / ID)</option>
          </select>
          <input
            className="form-input"
            style={{ width: 170 }}
            value={forwardTarget}
            onChange={(e) => setForwardTarget(e.target.value)}
            placeholder="@LocalBingeBot or me"
          />
          <button
            type="button"
            className="btn-primary"
            style={{ background: '#2AABEE', color: '#000', padding: '9px 14px', fontSize: 13 }}
            disabled={!forwardSource}
            onClick={async () => {
              const dlg = joinedDialogs.find((d) => (d.username || d.id) === forwardSource);
              await api.tgAddForwardRule(
                forwardSource,
                dlg?.title || forwardSource,
                forwardTarget || 'me'
              );
              setForwardRules(await api.tgForwardRules());
              setForwardSource('');
            }}
          >
            <Plus size={14} />
            <span>Add Auto-Forward Rule</span>
          </button>
        </div>

        {forwardRules.length > 0 && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {forwardRules.map((rule) => (
              <div
                key={rule.id}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 10,
                  padding: '8px 12px',
                  borderRadius: 8,
                  background: 'rgba(255,255,255,0.04)',
                  fontSize: 12.5,
                }}
              >
                <div style={{ flex: 1, minWidth: 0 }}>
                  <strong>{rule.source_title}</strong> → <span style={{ color: '#2AABEE' }}>{rule.target_peer}</span>
                  <span style={{ color: '#9ca3af', marginLeft: 8 }}>
                    • {rule.forwarded_count} forwarded
                  </span>
                </div>
                <div style={{ display: 'flex', gap: 6 }}>
                  <button
                    type="button"
                    className="btn-secondary"
                    style={{ padding: '4px 10px', fontSize: 11.5 }}
                    onClick={async () => {
                      await api.tgToggleForwardRule(rule.id, rule.enabled !== 1);
                      setForwardRules(await api.tgForwardRules());
                    }}
                  >
                    {rule.enabled === 1 ? 'Active' : 'Paused'}
                  </button>
                  <button
                    type="button"
                    className="icon-btn"
                    onClick={async () => {
                      await api.tgDeleteForwardRule(rule.id);
                      setForwardRules(await api.tgForwardRules());
                    }}
                  >
                    <Trash2 size={13} color="#ef4444" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Joined Channels & Groups */}
      <div>
        <div
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 10,
            marginBottom: 12,
          }}
        >
          <h2 style={{ fontSize: 16, fontWeight: 700, margin: 0 }}>
            Joined Channels &amp; Groups ({filteredDialogs.length})
          </h2>
          <input
            className="form-input"
            style={{ width: 260, padding: '7px 12px', fontSize: 13 }}
            placeholder="Filter joined channels..."
            value={dialogFilter}
            onChange={(e) => setDialogFilter(e.target.value)}
          />
        </div>

        {loadingDialogs ? (
          <div style={{ padding: 30, display: 'flex', alignItems: 'center', gap: 10, color: '#9ca3af' }}>
            <Loader2 size={18} className="spin" />
            <span>Loading your joined Telegram channels...</span>
          </div>
        ) : (
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fill, minmax(250px, 1fr))',
              gap: 10,
            }}
          >
            {filteredDialogs.map((d) => (
              <button
                key={d.id}
                type="button"
                onClick={() => void openChannelExplorer(d.username || d.id, d.title, quickCategory)}
                style={{
                  textAlign: 'left',
                  padding: '12px 14px',
                  borderRadius: 10,
                  background: '#16161d',
                  border: '1px solid rgba(255,255,255,0.08)',
                  color: '#fff',
                  cursor: 'pointer',
                  display: 'flex',
                  alignItems: 'center',
                  gap: 10,
                }}
              >
                <div
                  style={{
                    width: 34,
                    height: 34,
                    borderRadius: '50%',
                    background: 'rgba(255,255,255,0.08)',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    fontWeight: 700,
                    fontSize: 12.5,
                    flexShrink: 0,
                  }}
                >
                  {d.title.slice(0, 2).toUpperCase()}
                </div>
                <div style={{ minWidth: 0, flex: 1 }}>
                  <div style={{ fontSize: 13.5, fontWeight: 700, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                    {d.title}
                  </div>
                  <div style={{ fontSize: 11.5, color: '#9ca3af', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                    {d.username ? `@${d.username}` : `ID: ${d.id}`}
                  </div>
                </div>
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
