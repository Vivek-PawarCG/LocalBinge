import React, { useEffect, useState } from 'react';
import { ActivityIndicator, Modal, StatusBar, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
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
}

const MAX_TG_RETRIES = 2;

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
  onAutoRetry: (pos: number) => void;
  onClose: (position: number, duration: number) => void;
  onFallbackDownload?: () => void;
}> = ({
  media,
  source,
  initialPosition,
  isTg,
  canAutoRetry,
  onAutoRetry,
  onClose,
  onFallbackDownload,
}) => {
  const [pos, setPos] = useState(initialPosition || 0);
  const [dur, setDur] = useState(media.duration || 0);
  const [playerErr, setPlayerErr] = useState<string | null>(null);
  const [isLandscape, setIsLandscape] = useState(false);
  const lastPosRef = React.useRef(initialPosition || 0);
  const retriedRef = React.useRef(false);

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

  const player = useVideoPlayer(source, (p) => {
    p.loop = false;
    if (initialPosition > 1) {
      p.currentTime = initialPosition;
    }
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
        onAutoRetry(lastPosRef.current);
        return;
      }
      setPlayerErr(formatPlayerError(rawMsg, isTg));
    };

    const unsubProxyErr = streamId
      ? subscribeTelegramProxyError(streamId, (msg) => {
          handleStreamFailure(msg);
        })
      : () => {};

    const statusSub = player.addListener('statusChange', (ev) => {
      if (ev.status === 'error') {
        const proxyErr = streamId ? getTelegramProxyError(streamId) : undefined;
        handleStreamFailure(proxyErr || ev.error?.message);
      }
    });
    const sub = setInterval(() => {
      try {
        if (Number.isFinite(player.currentTime)) {
          lastPosRef.current = player.currentTime;
          setPos(player.currentTime);
        }
        if (Number.isFinite(player.duration) && player.duration > 0) setDur(player.duration);
      } catch {
        // Ignore disposed player
      }
    }, 1000);
    return () => {
      unsubProxyErr();
      statusSub.remove();
      clearInterval(sub);
      ScreenOrientation.unlockAsync().catch(() => {});
    };
  }, [player, media.stream_url, source, isTg, canAutoRetry, onAutoRetry]);

  const handleClose = () => {
    let finalPos = pos;
    let finalDur = dur;
    try {
      if (Number.isFinite(player.currentTime)) finalPos = player.currentTime;
      if (Number.isFinite(player.duration) && player.duration > 0) finalDur = player.duration;
      player.pause();
    } catch {
      // Ignore
    }
    ScreenOrientation.lockAsync(ScreenOrientation.OrientationLock.PORTRAIT_UP)
      .then(() => ScreenOrientation.unlockAsync())
      .catch(() => {});
    onClose(finalPos, finalDur);
  };

  return (
    <View style={styles.container}>
      <StatusBar hidden={isLandscape} />
      <View style={[styles.topBar, isLandscape && { paddingTop: 10, paddingBottom: 6 }]}>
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
      </View>

      <VideoView
        style={styles.video}
        player={player}
        contentFit="contain"
        fullscreenOptions={{ enable: false }}
        allowsPictureInPicture
        nativeControls
      />

      {playerErr ? (
        <View style={styles.errBanner}>
          <Text style={styles.errText}>{playerErr}</Text>
          {onFallbackDownload && (
            <TouchableOpacity
              style={[styles.stopBtn, { marginTop: 8, alignSelf: 'center', backgroundColor: '#2AABEE' }]}
              onPress={onFallbackDownload}
            >
              <Text style={[styles.stopText, { color: '#000' }]}>Download &amp; Play Locally</Text>
            </TouchableOpacity>
          )}
        </View>
      ) : null}
    </View>
  );
};

export const PlayerModal: React.FC<PlayerModalProps> = ({ media, onClose, onFallbackDownload }) => {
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

  const handleTgAutoRetry = React.useCallback((lastPos: number) => {
    setResumePosition(lastPos);
    setReconnecting(true);
    setResolvedSource(null);
    setResolveErr(null);
    setTgRetryCount((c) => c + 1);
    setTgRetryKey((k) => k + 1);
  }, []);

  useEffect(() => {
    setTgRetryCount(0);
    setTgRetryKey(0);
    setReconnecting(false);
    setResumePosition(media.position || 0);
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
        <PlayerBody
          key={tgRetryKey}
          media={media}
          source={resolvedSource}
          initialPosition={resumePosition}
          isTg={isTg}
          canAutoRetry={isTg && tgRetryCount < MAX_TG_RETRIES}
          onAutoRetry={handleTgAutoRetry}
          onClose={onClose}
          onFallbackDownload={onFallbackDownload}
        />
      ) : (
        <View style={[styles.container, { alignItems: 'center', justifyContent: 'center', padding: 24, gap: 12 }]}>
          {resolveErr ? (
            <>
              <Ionicons name="alert-circle-outline" size={38} color="#f87171" />
              <Text style={styles.errText}>{resolveErr}</Text>
              <View style={{ flexDirection: 'row', gap: 10 }}>
                {onFallbackDownload && (
                  <TouchableOpacity
                    style={[styles.stopBtn, { backgroundColor: '#2AABEE' }]}
                    onPress={onFallbackDownload}
                  >
                    <Text style={[styles.stopText, { color: '#000' }]}>Download &amp; Play Locally</Text>
                  </TouchableOpacity>
                )}
                <TouchableOpacity
                  style={styles.stopBtn}
                  onPress={() => onClose(resumePosition || 0, media.duration || 0)}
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
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 14,
    paddingTop: 42,
    paddingBottom: 10,
    backgroundColor: 'rgba(0,0,0,0.85)',
  },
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
