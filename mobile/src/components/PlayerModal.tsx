import React, { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Animated,
  Modal,
  StatusBar,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { useVideoPlayer, VideoSource, VideoView } from 'expo-video';
import * as ScreenOrientation from 'expo-screen-orientation';
import { Ionicons } from '@expo/vector-icons';
import { MobileMediaItem } from '../types';
import {
  getTelegramProxyError,
  startMobileTelegramStream,
  subscribeTelegramProxyError,
} from '../telegram';
import { isTeraBoxShareUrl, resolveOwnTeraBoxStream, resolveTeraBoxShareUrl } from '../terabox';

interface PlayerModalProps {
  media: MobileMediaItem;
  onClose: (position: number, duration: number) => void;
  onFallbackDownload?: () => void;
  onClearProgress?: () => void;
}

const MAX_TG_RETRIES = 2;

function formatMmSs(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const rem = s % 60;
  if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
  return `${String(m).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
}

function formatPlayerError(raw: string | undefined, isTg: boolean): string {
  if (
    raw &&
    /java\.net|ProtocolException|unexpected end of stream|Source error/i.test(raw)
  ) {
    return isTg
      ? 'Connection interrupted — tap Download & Play Locally, or try again.'
      : 'Connection interrupted — please try again.';
  }
  return raw || 'Playback failed (unsupported codec or unreachable stream).';
}

function isRetryableTgSourceError(raw: string | undefined): boolean {
  if (!raw) return false;
  return /java\.net|ProtocolException|unexpected end of stream|Source error/i.test(raw);
}

const PlayerBody: React.FC<{
  media: MobileMediaItem;
  source: VideoSource;
  initialPosition: number;
  isTg: boolean;
  canAutoRetry: boolean;
  onAutoRetry: (pos: number, hadProgressed: boolean) => void;
  onStartFromBeginning: () => void;
  onClose: (position: number, duration: number) => void;
  onFallbackDownload?: () => void;
}> = ({
  media,
  source,
  initialPosition,
  isTg,
  canAutoRetry,
  onAutoRetry,
  onStartFromBeginning,
  onClose,
  onFallbackDownload,
}) => {
  const [dur, setDur] = useState(media.duration || 0);
  const [playerErr, setPlayerErr] = useState<string | null>(null);
  const [isLandscape, setIsLandscape] = useState(false);
  const [chromeVisible, setChromeVisible] = useState(true);
  const [isPlaying, setIsPlaying] = useState(true);
  const [isBuffering, setIsBuffering] = useState(initialPosition > 1);
  const chromeAnim = useRef(new Animated.Value(1)).current;
  const hideTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const suppressToggleRef = useRef(false);

  const lastConfirmedPosRef = useRef(0);
  const hasProgressedRef = useRef(false);
  const prevTickPosRef = useRef<number | null>(null);
  const pendingInitialSeekRef = useRef(initialPosition > 1);
  const retriedRef = useRef(false);

  const toggleLandscape = () => {
    const next = !isLandscape;
    setIsLandscape(next);
    if (next) {
      ScreenOrientation.lockAsync(ScreenOrientation.OrientationLock.LANDSCAPE).catch(() => {});
    } else {
      ScreenOrientation.lockAsync(ScreenOrientation.OrientationLock.PORTRAIT_UP)
        .then(() => ScreenOrientation.unlockAsync())
        .catch(() => {});
    }
  };

  useEffect(() => {
    Animated.timing(chromeAnim, {
      toValue: chromeVisible ? 1 : 0,
      duration: 200,
      useNativeDriver: true,
    }).start();
  }, [chromeVisible, chromeAnim]);

  useEffect(() => {
    if (hideTimerRef.current) {
      clearTimeout(hideTimerRef.current);
      hideTimerRef.current = null;
    }
    if (!isPlaying || isBuffering || playerErr) {
      setChromeVisible(true);
      return;
    }
    if (chromeVisible) {
      hideTimerRef.current = setTimeout(() => {
        setChromeVisible(false);
      }, 3000);
    }
    return () => {
      if (hideTimerRef.current) {
        clearTimeout(hideTimerRef.current);
        hideTimerRef.current = null;
      }
    };
  }, [chromeVisible, isPlaying, isBuffering, playerErr]);

  const player = useVideoPlayer(source, (p) => {
    p.loop = false;
    p.play();
  });

  useEffect(() => {
    const sourceUri =
      typeof source === 'object' && source !== null && 'uri' in source && typeof source.uri === 'string'
        ? source.uri
        : media.stream_url;
    const streamMatch = sourceUri.match(/^http:\/\/127\.0\.0\.1:\d+\/stream\/([^?]+)/);
    const streamId = streamMatch ? streamMatch[1] : null;
    const handleStreamFailure = (rawMsg: string | undefined) => {
      if (isTg && canAutoRetry && !retriedRef.current && isRetryableTgSourceError(rawMsg)) {
        retriedRef.current = true;
        onAutoRetry(
          hasProgressedRef.current ? lastConfirmedPosRef.current : initialPosition,
          hasProgressedRef.current
        );
        return;
      }
      setIsBuffering(false);
      setPlayerErr(formatPlayerError(rawMsg, isTg));
    };

    const unsubProxyErr = streamId
      ? subscribeTelegramProxyError(streamId, (msg) => {
          handleStreamFailure(msg);
        })
      : () => {};

    const applyPendingInitialSeek = () => {
      if (!pendingInitialSeekRef.current) return;
      try {
        if (Number.isFinite(player.duration) && player.duration > 0) {
          pendingInitialSeekRef.current = false;
          player.currentTime = initialPosition;
          prevTickPosRef.current = initialPosition;
          player.play();
        }
      } catch {
        // ignore
      }
    };

    const statusSub = player.addListener('statusChange', (ev) => {
      if (ev.status === 'loading') {
        setIsBuffering(true);
      } else if (ev.status === 'readyToPlay') {
        applyPendingInitialSeek();
        if (!pendingInitialSeekRef.current) {
          setIsBuffering(false);
        }
      } else if (ev.status === 'error') {
        const proxyErr = streamId ? getTelegramProxyError(streamId) : undefined;
        handleStreamFailure(proxyErr || ev.error?.message);
      }
    });

    const sourceLoadSub = player.addListener('sourceLoad', (ev) => {
      if (ev.duration && ev.duration > 0) {
        setDur(ev.duration);
        applyPendingInitialSeek();
      }
    });

    const playingSub = player.addListener('playingChange', (ev) => {
      setIsPlaying(ev.isPlaying);
      if (ev.isPlaying && !pendingInitialSeekRef.current) {
        setIsBuffering(false);
      }
    });

    const sub = setInterval(() => {
      try {
        if (pendingInitialSeekRef.current) {
          applyPendingInitialSeek();
        }
        if (Number.isFinite(player.duration) && player.duration > 0) {
          setDur(player.duration);
        }
        if (Number.isFinite(player.currentTime)) {
          const t = player.currentTime;
          const prev = prevTickPosRef.current;
          if (prev !== null) {
            const delta = t - prev;
            if (Math.abs(delta) > 3.0) {
              // User sought to a new position: wait for playback to actually progress before persisting
              setIsBuffering(true);
            } else if (player.playing && delta > 0.1) {
              hasProgressedRef.current = true;
              lastConfirmedPosRef.current = t;
              setIsBuffering(false);
            }
          }
          prevTickPosRef.current = t;
        }
      } catch {
        // Ignore disposed player
      }
    }, 1000);
    return () => {
      unsubProxyErr();
      statusSub.remove();
      sourceLoadSub.remove();
      playingSub.remove();
      clearInterval(sub);
      ScreenOrientation.unlockAsync().catch(() => {});
    };
  }, [player, media.stream_url, source, initialPosition, isTg, canAutoRetry, onAutoRetry]);

  const handleClose = () => {
    let finalDur = dur;
    try {
      if (Number.isFinite(player.duration) && player.duration > 0) finalDur = player.duration;
      player.pause();
    } catch {
      // Ignore
    }
    const finalPos = hasProgressedRef.current
      ? lastConfirmedPosRef.current
      : playerErr
        ? 0
        : initialPosition;
    ScreenOrientation.lockAsync(ScreenOrientation.OrientationLock.PORTRAIT_UP)
      .then(() => ScreenOrientation.unlockAsync())
      .catch(() => {});
    onClose(finalPos, finalDur);
  };

  const handleContainerTouchEnd = () => {
    if (suppressToggleRef.current) {
      suppressToggleRef.current = false;
      return;
    }
    if (!chromeVisible) {
      setChromeVisible(true);
    } else if (isPlaying && !isBuffering && !playerErr) {
      setChromeVisible(false);
    }
  };

  const headerOpacity = chromeAnim;
  const headerTranslateY = chromeAnim.interpolate({
    inputRange: [0, 1],
    outputRange: [-24, 0],
  });

  return (
    <View style={styles.container} onTouchEnd={handleContainerTouchEnd}>
      <StatusBar hidden={isLandscape || !chromeVisible} />

      <VideoView
        style={styles.video}
        player={player}
        contentFit="contain"
        fullscreenOptions={{ enable: false }}
        allowsPictureInPicture
        nativeControls
      />

      <Animated.View
        pointerEvents={chromeVisible ? 'auto' : 'none'}
        onTouchStart={() => {
          suppressToggleRef.current = true;
        }}
        style={[
          styles.topBar,
          isLandscape && { paddingTop: 10, paddingBottom: 6 },
          { opacity: headerOpacity, transform: [{ translateY: headerTranslateY }] },
        ]}
      >
        <TouchableOpacity onPress={handleClose} style={styles.backBtn}>
          <Ionicons name="arrow-back" size={24} color="#fff" />
          <Text style={styles.title} numberOfLines={1}>
            {media.title}
          </Text>
        </TouchableOpacity>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <TouchableOpacity onPress={toggleLandscape} style={styles.stopBtn}>
            <Ionicons name={isLandscape ? 'contract' : 'expand'} size={18} color="#fff" />
          </TouchableOpacity>
          <TouchableOpacity onPress={handleClose} style={styles.stopBtn}>
            <Text style={styles.stopText}>Stop</Text>
          </TouchableOpacity>
        </View>
      </Animated.View>

      {isBuffering && !playerErr ? (
        <View pointerEvents="none" style={styles.bufferingOverlay}>
          <ActivityIndicator size="large" color={isTg ? '#2AABEE' : '#fff'} />
          <Text style={{ color: '#fff', fontSize: 13, fontWeight: '600', marginTop: 8 }}>
            {initialPosition > 1 && !hasProgressedRef.current
              ? `Resuming at ${formatMmSs(initialPosition)}…`
              : 'Buffering…'}
          </Text>
        </View>
      ) : null}

      {playerErr ? (
        <View
          style={styles.errBanner}
          onTouchStart={() => {
            suppressToggleRef.current = true;
          }}
        >
          <Text style={styles.errText}>{playerErr}</Text>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', gap: 8, marginTop: 10 }}>
            {onFallbackDownload && (
              <TouchableOpacity
                style={[styles.stopBtn, { backgroundColor: '#2AABEE' }]}
                onPress={onFallbackDownload}
              >
                <Text style={[styles.stopText, { color: '#000' }]}>Download &amp; Play Locally</Text>
              </TouchableOpacity>
            )}
            <TouchableOpacity
              style={[styles.stopBtn, { backgroundColor: '#262626', borderWidth: 1, borderColor: '#555' }]}
              onPress={onStartFromBeginning}
            >
              <Text style={styles.stopText}>Start from beginning</Text>
            </TouchableOpacity>
          </View>
        </View>
      ) : null}
    </View>
  );
};

export const PlayerModal: React.FC<PlayerModalProps> = ({
  media,
  onClose,
  onFallbackDownload,
  onClearProgress,
}) => {
  const isTbOwn = media.stream_url.startsWith('terabox-own://');
  const isTbShare =
    media.stream_url.startsWith('terabox://') || isTeraBoxShareUrl(media.stream_url);
  const isTg = media.stream_url.startsWith('tg://');
  const needsTbResolve = !media.offline_uri && (isTbOwn || isTbShare || isTg);

  const buildDirectSource = (): VideoSource => {
    if (media.offline_uri) return media.offline_uri;
    if (media.stream_url.startsWith('http://127.0.0.1:')) {
      return {
        uri: media.stream_url,
        contentType: 'progressive',
      };
    }
    if (media.stream_headers || media.is_hls) {
      return {
        uri: media.stream_url,
        headers: media.stream_headers,
        contentType: media.is_hls ? 'hls' : 'auto',
      };
    }
    return media.stream_url;
  };

  const [resolvedSource, setResolvedSource] = useState<VideoSource | null>(
    needsTbResolve ? null : buildDirectSource()
  );
  const [resolveErr, setResolveErr] = useState<string | null>(null);
  const [tgRetryCount, setTgRetryCount] = useState(0);
  const [tgRetryKey, setTgRetryKey] = useState(0);
  const [reconnecting, setReconnecting] = useState(false);
  const [resumePosition, setResumePosition] = useState(media.position || 0);
  const [toastMsg, setToastMsg] = useState<string | null>(null);

  const showToast = React.useCallback((msg: string) => {
    setToastMsg(msg);
    setTimeout(() => {
      setToastMsg((prev) => (prev === msg ? null : prev));
    }, 3500);
  }, []);

  const handleTgAutoRetry = React.useCallback(
    (lastPos: number, hadProgressed: boolean) => {
      let nextPos = lastPos;
      if (!hadProgressed && resumePosition > 5) {
        if (tgRetryCount === 1) {
          nextPos = Math.max(0, resumePosition - 60);
        } else if (tgRetryCount >= 2) {
          nextPos = 0;
          onClearProgress?.();
          showToast("Couldn't resume — starting from the beginning.");
        }
      }
      setResumePosition(nextPos);
      setReconnecting(true);
      setResolvedSource(null);
      setResolveErr(null);
      setTgRetryCount((c) => c + 1);
      setTgRetryKey((k) => k + 1);
    },
    [resumePosition, tgRetryCount, onClearProgress, showToast]
  );

  const handleStartFromBeginning = React.useCallback(() => {
    onClearProgress?.();
    setResumePosition(0);
    setTgRetryCount(0);
    setReconnecting(false);
    setResolveErr(null);
    setResolvedSource(null);
    setTgRetryKey((k) => k + 1);
  }, [onClearProgress]);

  useEffect(() => {
    setTgRetryCount(0);
    setTgRetryKey(0);
    setReconnecting(false);
    setResumePosition(media.position || 0);
    setToastMsg(null);
  }, [media.stream_url, media.offline_uri]);

  useEffect(() => {
    if (!needsTbResolve) {
      setResolvedSource(buildDirectSource());
      setResolveErr(null);
      setReconnecting(false);
      return;
    }
    let cancelled = false;
    let tgStop: (() => void) | null = null;
    setResolvedSource(null);
    setResolveErr(null);
    const pid = media.profile_id || '1';
    if (isTg) {
      startMobileTelegramStream(media.stream_url)
        .then((res) => {
          if (cancelled) {
            res?.stop();
            return;
          }
          if (!res) {
            setReconnecting(false);
            if (onFallbackDownload) {
              onFallbackDownload();
              return;
            }
            setResolveErr('Telegram local stream proxy unavailable.');
            return;
          }
          tgStop = res.stop;
          setReconnecting(false);
          setResolvedSource({ uri: res.streamUrl, contentType: 'progressive' });
        })
        .catch((err: unknown) => {
          if (cancelled) return;
          setReconnecting(false);
          if (
            err instanceof Error &&
            err.name === 'TelegramUnsupportedStreamError' &&
            onFallbackDownload
          ) {
            onFallbackDownload();
            return;
          }
          const raw = err instanceof Error ? err.message : '';
          setResolveErr(
            raw
              ? formatPlayerError(`Telegram stream failed: ${raw}`, true)
              : 'Could not stream Telegram video.'
          );
        });
      return () => {
        cancelled = true;
        tgStop?.();
      };
    }
    const promise = isTbOwn
      ? resolveOwnTeraBoxStream(pid, media.stream_url)
      : resolveTeraBoxShareUrl(
          pid,
          media.stream_url.startsWith('terabox://')
            ? media.stream_url.slice('terabox://'.length)
            : media.stream_url
        );
    promise
      .then((res) => {
        if (cancelled) return;
        if (!res) {
          setResolveErr('Could not resolve TeraBox stream. Reconnect My Cloud or update your ndus cookie.');
          return;
        }
        setResolvedSource({
          uri: res.uri,
          headers: res.headers,
          contentType: res.isHls ? 'hls' : 'auto',
        });
      })
      .catch(() => {
        if (!cancelled) setResolveErr('Failed to reach TeraBox.');
      });
    return () => {
      cancelled = true;
    };
  }, [media.offline_uri, media.stream_url, media.profile_id, needsTbResolve, tgRetryKey]);

  return (
    <Modal
      visible
      animationType="fade"
      supportedOrientations={['portrait', 'landscape']}
      onRequestClose={() => onClose(resumePosition || 0, media.duration || 0)}
    >
      {resolvedSource ? (
        <View style={{ flex: 1 }}>
          <PlayerBody
            key={tgRetryKey}
            media={media}
            source={resolvedSource}
            initialPosition={resumePosition}
            isTg={isTg}
            canAutoRetry={isTg && tgRetryCount < (resumePosition > 5 ? 3 : MAX_TG_RETRIES)}
            onAutoRetry={handleTgAutoRetry}
            onStartFromBeginning={handleStartFromBeginning}
            onClose={onClose}
            onFallbackDownload={onFallbackDownload}
          />
          {toastMsg ? (
            <View pointerEvents="none" style={styles.toast}>
              <Text style={styles.toastText}>{toastMsg}</Text>
            </View>
          ) : null}
        </View>
      ) : (
        <View style={[styles.container, { alignItems: 'center', justifyContent: 'center', padding: 24, gap: 12 }]}>
          {resolveErr ? (
            <>
              <Ionicons name="alert-circle-outline" size={38} color="#f87171" />
              <Text style={styles.errText}>{resolveErr}</Text>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', gap: 10 }}>
                {onFallbackDownload && (
                  <TouchableOpacity
                    style={[styles.stopBtn, { backgroundColor: '#2AABEE' }]}
                    onPress={onFallbackDownload}
                  >
                    <Text style={[styles.stopText, { color: '#000' }]}>Download &amp; Play Locally</Text>
                  </TouchableOpacity>
                )}
                <TouchableOpacity
                  style={[styles.stopBtn, { backgroundColor: '#262626', borderWidth: 1, borderColor: '#555' }]}
                  onPress={handleStartFromBeginning}
                >
                  <Text style={styles.stopText}>Start from beginning</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={styles.stopBtn}
                  onPress={() => onClose(0, media.duration || 0)}
                >
                  <Text style={styles.stopText}>Close</Text>
                </TouchableOpacity>
              </View>
            </>
          ) : (
            <>
              <ActivityIndicator size="large" color={isTg ? '#2AABEE' : '#38bdf8'} />
              <Text style={{ color: '#ccc', fontSize: 13 }}>
                {reconnecting
                  ? 'Reconnecting…'
                  : isTg
                    ? 'Connecting to Telegram...'
                    : 'Resolving TeraBox stream...'}
              </Text>
            </>
          )}
        </View>
      )}
    </Modal>
  );
};

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#000' },
  topBar: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    zIndex: 20,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 14,
    paddingTop: 42,
    paddingBottom: 10,
    backgroundColor: 'rgba(0,0,0,0.72)',
  },
  bufferingOverlay: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(0,0,0,0.45)',
    zIndex: 15,
  },
  toast: {
    position: 'absolute',
    top: 64,
    alignSelf: 'center',
    backgroundColor: 'rgba(20,20,20,0.92)',
    borderRadius: 999,
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderWidth: 1,
    borderColor: '#333',
    zIndex: 30,
  },
  toastText: { color: '#f5f5f5', fontSize: 12.5, fontWeight: '600' },
  backBtn: { flexDirection: 'row', alignItems: 'center', gap: 10, flex: 1, marginRight: 12 },
  title: { color: '#fff', fontSize: 16, fontWeight: '700', flex: 1 },
  stopBtn: {
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderRadius: 8,
    backgroundColor: '#e50914',
  },
  stopText: { color: '#fff', fontWeight: '700', fontSize: 13 },
  video: { flex: 1, width: '100%' },
  errBanner: {
    position: 'absolute',
    bottom: 24,
    left: 16,
    right: 16,
    backgroundColor: 'rgba(220,38,38,0.9)',
    borderRadius: 8,
    padding: 12,
  },
  errText: { color: '#fff', fontSize: 13, textAlign: 'center' },
});
