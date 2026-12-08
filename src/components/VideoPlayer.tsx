import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Hls from 'hls.js';
import {
  ArrowLeft,
  AudioLines,
  Captions,
  FastForward,
  Maximize,
  Minimize,
  Pause,
  Play,
  RotateCcw,
  RotateCw,
  SkipForward,
  Upload,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { api, getMediaOrigin } from '../api';
import { AudioTrack, MediaItem, SubtitleTrack, formatTime } from '../types';

interface VideoPlayerProps {
  media: MediaItem;
  profileId: number;
  queue?: MediaItem[];
  serverPort: number;
  autoPlayNext: boolean;
  onClose: () => void;
  onSelectMedia: (nextMedia: MediaItem) => void;
  onProgressSaved: () => void;
}

const IMAGE_SUB_CODECS = new Set(['hdmv_pgs_subtitle', 'pgssub', 'dvd_subtitle', 'vobsub']);

function isImageSub(track?: SubtitleTrack): boolean {
  return Boolean(track && track.codec && IMAGE_SUB_CODECS.has(track.codec.toLowerCase()));
}

function isGoogleDriveUrl(url: string | null): boolean {
  if (!url) return false;
  return /drive\.google\.com|drive\.usercontent\.google\.com/i.test(url);
}

function isTranscodedFormat(media: MediaItem): boolean {
  if (media.media_type === 'stream') {
    return isGoogleDriveUrl(media.stream_url);
  }
  const lower = media.file_path.toLowerCase();
  if (
    lower.endsWith('.avi') ||
    lower.endsWith('.wmv') ||
    lower.endsWith('.flv') ||
    lower.endsWith('.ts')
  ) {
    return true;
  }
  const v = (media.video_codec || '').toLowerCase();
  const a = (media.audio_codec || '').toLowerCase();
  const nativeV = new Set(['h264', 'avc1', 'hevc', 'h265', 'vp8', 'vp9', 'av1', '']);
  const nativeA = new Set(['aac', 'mp3', 'opus', 'vorbis', 'flac', '']);
  return !nativeV.has(v) || !nativeA.has(a);
}

function srtToVtt(srtText: string): string {
  const clean = srtText.replace(/\r+/g, '').replace(/(\d{2}:\d{2}:\d{2}),(\d{3})/g, '$1.$2');
  return `WEBVTT\n\n${clean}`;
}

export const VideoPlayer: React.FC<VideoPlayerProps> = ({
  media,
  profileId,
  queue = [],
  serverPort,
  autoPlayNext,
  onClose,
  onSelectMedia,
  onProgressSaved,
}) => {
  const origin = getMediaOrigin(serverPort);
  const containerRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const hideTimerRef = useRef<number | null>(null);

  const embeddedSubtitles = useMemo<SubtitleTrack[]>(() => {
    try {
      return JSON.parse(media.subtitles_json || '[]');
    } catch {
      return [];
    }
  }, [media.subtitles_json]);

  const [customSubs, setCustomSubs] = useState<Array<SubtitleTrack & { blobUrl: string }>>([]);
  const subtitles = useMemo<Array<SubtitleTrack & { blobUrl?: string }>>(
    () => [...embeddedSubtitles, ...customSubs],
    [embeddedSubtitles, customSubs]
  );

  const audioTracks = useMemo<AudioTrack[]>(() => {
    try {
      return JSON.parse(media.audio_tracks_json || '[]');
    } catch {
      return [];
    }
  }, [media.audio_tracks_json]);

  const firstTextSub = useMemo(() => subtitles.find((s) => !isImageSub(s)), [subtitles]);

  const [activeSubId, setActiveSubId] = useState<string>(firstTextSub ? firstTextSub.id : 'off');
  const [subOffsetSec, setSubOffsetSec] = useState<number>(0);
  const [activeAudioIdx, setActiveAudioIdx] = useState<number | null>(null);
  const [showSubMenu, setShowSubMenu] = useState<boolean>(false);
  const [showAudioMenu, setShowAudioMenu] = useState<boolean>(false);
  const [cueLines, setCueLines] = useState<string[]>([]);
  const [upNextDismissed, setUpNextDismissed] = useState<boolean>(false);

  const activeImageSub = useMemo(() => {
    const found = subtitles.find((s) => s.id === activeSubId);
    return isImageSub(found) ? found : null;
  }, [subtitles, activeSubId]);

  const [forceTranscode, setForceTranscode] = useState<boolean>(false);
  const transcoded = useMemo(
    () =>
      forceTranscode ||
      Boolean(activeImageSub) ||
      activeAudioIdx !== null ||
      isTranscodedFormat(media),
    [forceTranscode, activeImageSub, activeAudioIdx, media]
  );

  const initialPos =
    media.position && media.position > 5 && !media.completed ? Math.floor(media.position) : 0;

  const [streamOffset, setStreamOffset] = useState<number>(transcoded ? initialPos : 0);
  const [currentTime, setCurrentTime] = useState<number>(initialPos);
  const [duration, setDuration] = useState<number>(media.duration || 0);
  const [isPlaying, setIsPlaying] = useState<boolean>(true);
  const [isBuffering, setIsBuffering] = useState<boolean>(true);
  const [isMuted, setIsMuted] = useState<boolean>(false);
  const [volume, setVolume] = useState<number>(1);
  const [playbackRate, setPlaybackRate] = useState<number>(1);
  const [isFullscreen, setIsFullscreen] = useState<boolean>(false);
  const [showUi, setShowUi] = useState<boolean>(true);
  const [toast, setToast] = useState<string | null>(
    initialPos > 5 ? `Resumed from ${formatTime(initialPos)}` : null
  );

  const nextEpisode = useMemo(() => {
    if (queue.length === 0) return null;
    const idx = queue.findIndex((q) => q.id === media.id);
    if (idx >= 0 && idx + 1 < queue.length) return queue[idx + 1];
    return null;
  }, [queue, media.id]);

  // Reset state when media changes
  useEffect(() => {
    const startPos =
      media.position && media.position > 5 && !media.completed ? Math.floor(media.position) : 0;
    setForceTranscode(false);
    setActiveAudioIdx(null);
    setCustomSubs([]);
    setSubOffsetSec(0);
    setUpNextDismissed(false);
    setStreamOffset(isTranscodedFormat(media) ? startPos : 0);
    setCurrentTime(startPos);
    setDuration(media.duration || 0);
    setIsBuffering(true);
    setToast(startPos > 5 ? `Resumed from ${formatTime(startPos)}` : null);
    setActiveSubId(firstTextSub ? firstTextSub.id : 'off');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [media.id]);

  useEffect(() => {
    if (!toast) return;
    const t = window.setTimeout(() => setToast(null), 3000);
    return () => window.clearTimeout(t);
  }, [toast]);

  const saveCurrentProgress = useCallback(
    (pos: number, dur: number) => {
      if (pos > 1) {
        api.updateProgress(media.id, pos, dur, profileId);
      }
    },
    [media.id, profileId]
  );

  // Setup video source
  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;

    let hls: Hls | null = null;

    if (media.media_type === 'stream' && media.stream_url) {
      if (isGoogleDriveUrl(media.stream_url) && origin) {
        const params = new URLSearchParams({
          url: media.stream_url,
          start: String(streamOffset),
          vcodec: media.video_codec || '',
          acodec: media.audio_codec || '',
        });
        video.src = `${origin}/proxy?${params.toString()}`;
        video.onloadedmetadata = () => {
          video.play().catch(() => {});
        };
      } else if (media.stream_url.includes('.m3u8') && Hls.isSupported()) {
        hls = new Hls();
        hls.loadSource(media.stream_url);
        hls.attachMedia(video);
        hls.on(Hls.Events.MANIFEST_PARSED, () => {
          if (initialPos > 0) video.currentTime = initialPos;
          video.play().catch(() => {});
        });
      } else {
        video.src = media.stream_url;
        video.onloadedmetadata = () => {
          if (initialPos > 0) video.currentTime = initialPos;
          video.play().catch(() => {});
        };
      }
    } else if (origin) {
      const burnParam =
        activeImageSub && activeImageSub.streamIndex !== undefined
          ? `&burnSub=${activeImageSub.streamIndex}`
          : '';
      const audioParam = activeAudioIdx !== null ? `&audio=${activeAudioIdx}` : '';
      const src = transcoded
        ? `${origin}/stream/${media.id}?start=${streamOffset}&transcode=1${burnParam}${audioParam}`
        : `${origin}/stream/${media.id}`;
      video.src = src;
      video.onloadedmetadata = () => {
        if (!transcoded && initialPos > 0 && video.currentTime < 2) {
          video.currentTime = initialPos;
        }
        if (!transcoded && video.duration && Number.isFinite(video.duration)) {
          setDuration(video.duration);
        }
        video.play().catch(() => {});
      };
    }

    return () => {
      if (hls) hls.destroy();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [media.id, media.stream_url, media.media_type, origin, transcoded, streamOffset, activeImageSub, activeAudioIdx]);

  // Periodic progress save every 3 seconds
  useEffect(() => {
    const interval = window.setInterval(() => {
      const video = videoRef.current;
      if (!video || video.paused) return;
      const actualPos = transcoded ? streamOffset + video.currentTime : video.currentTime;
      const totalDur = duration || (Number.isFinite(video.duration) ? video.duration : 0);
      saveCurrentProgress(actualPos, totalDur);
    }, 3000);

    return () => window.clearInterval(interval);
  }, [duration, saveCurrentProgress, streamOffset, transcoded]);

  // Sync subtitle track selection & custom cue rendering
  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    const tracks = video.textTracks;
    let activeTrack: TextTrack | null = null;

    for (let i = 0; i < tracks.length; i++) {
      const track = tracks[i];
      if (track.id === activeSubId) {
        track.mode = 'hidden';
        activeTrack = track;
      } else {
        track.mode = 'disabled';
      }
    }

    const updateCues = () => {
      if (!activeTrack || !activeTrack.activeCues) {
        setCueLines([]);
        return;
      }
      const lines: string[] = [];
      for (let i = 0; i < activeTrack.activeCues.length; i++) {
        const cue = activeTrack.activeCues[i] as VTTCue;
        const clean = (cue.text || '')
          .replace(/<[^>]+>/g, '')
          .replace(/\{\\[^}]+\}/g, '')
          .trim();
        if (clean) {
          lines.push(...clean.split('\n').map((l) => l.trim()).filter(Boolean));
        }
      }
      setCueLines(lines);
    };

    updateCues();
    if (activeTrack) {
      activeTrack.addEventListener('cuechange', updateCues);
      return () => activeTrack?.removeEventListener('cuechange', updateCues);
    }
    setCueLines([]);
  }, [activeSubId, subtitles]);

  const shiftSubtitles = (deltaSec: number) => {
    const video = videoRef.current;
    if (!video) return;
    const tracks = video.textTracks;
    for (let i = 0; i < tracks.length; i++) {
      const track = tracks[i];
      if (track.id === activeSubId && track.cues) {
        for (let j = 0; j < track.cues.length; j++) {
          const cue = track.cues[j] as VTTCue;
          cue.startTime = Math.max(0, cue.startTime + deltaSec);
          cue.endTime = Math.max(0.1, cue.endTime + deltaSec);
        }
      }
    }
    setSubOffsetSec((prev) => Number((prev + deltaSec).toFixed(1)));
  };

  const handleLoadSubFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const text = await file.text();
    const vtt = file.name.toLowerCase().endsWith('.vtt') ? text : srtToVtt(text);
    const blobUrl = URL.createObjectURL(new Blob([vtt], { type: 'text/vtt' }));
    const id = `custom-${Date.now()}`;
    setCustomSubs((prev) => [
      ...prev,
      {
        id,
        label: `Loaded: ${file.name}`,
        language: 'custom',
        source: 'external',
        codec: 'vtt',
        blobUrl,
      },
    ]);
    setActiveSubId(id);
    setShowSubMenu(false);
    setToast(`Loaded subtitle: ${file.name}`);
  };

  const handleClose = useCallback(() => {
    const video = videoRef.current;
    if (video) {
      const actualPos = transcoded ? streamOffset + video.currentTime : video.currentTime;
      const totalDur = duration || (Number.isFinite(video.duration) ? video.duration : 0);
      saveCurrentProgress(actualPos, totalDur);
    }
    onProgressSaved();
    onClose();
  }, [duration, onClose, onProgressSaved, saveCurrentProgress, streamOffset, transcoded]);

  const togglePlay = useCallback(() => {
    const video = videoRef.current;
    if (!video) return;
    if (video.paused) {
      video.play().catch(() => {});
    } else {
      video.pause();
      const actualPos = transcoded ? streamOffset + video.currentTime : video.currentTime;
      saveCurrentProgress(actualPos, duration);
    }
  }, [duration, saveCurrentProgress, streamOffset, transcoded]);

  const seekTo = useCallback(
    (targetSec: number) => {
      const clamped = Math.max(0, Math.min(targetSec, duration || targetSec));
      const video = videoRef.current;
      if (!video) return;
      if (transcoded) {
        setStreamOffset(Math.floor(clamped));
        setCurrentTime(Math.floor(clamped));
      } else {
        video.currentTime = clamped;
        setCurrentTime(clamped);
      }
    },
    [duration, transcoded]
  );

  const toggleFullscreen = useCallback(async () => {
    const el = containerRef.current;
    const video = videoRef.current as (HTMLVideoElement & { webkitEnterFullscreen?: () => void }) | null;
    if (!el) return;
    if (!document.fullscreenElement) {
      try {
        if (el.requestFullscreen) {
          await el.requestFullscreen();
          await (
            screen.orientation as unknown as { lock?: (o: string) => Promise<void> }
          )?.lock?.('landscape')?.catch(() => {});
        } else if (video?.webkitEnterFullscreen) {
          video.webkitEnterFullscreen();
        }
      } catch {
        if (video?.webkitEnterFullscreen) {
          video.webkitEnterFullscreen();
        }
      }
    } else {
      try {
        (screen.orientation as unknown as { unlock?: () => void })?.unlock?.();
        await document.exitFullscreen();
      } catch {
        // Ignore
      }
    }
  }, []);

  useEffect(() => {
    const onFs = () => {
      const active = Boolean(document.fullscreenElement);
      setIsFullscreen(active);
      if (!active) {
        try {
          (screen.orientation as unknown as { unlock?: () => void })?.unlock?.();
        } catch {
          // Ignore
        }
      }
    };
    document.addEventListener('fullscreenchange', onFs);
    return () => document.removeEventListener('fullscreenchange', onFs);
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (document.fullscreenElement) {
          document.exitFullscreen().catch(() => {});
        } else {
          handleClose();
        }
      } else if (e.key === ' ' || e.key.toLowerCase() === 'k') {
        e.preventDefault();
        togglePlay();
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        seekTo(currentTime + 10);
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        seekTo(currentTime - 10);
      } else if (e.key.toLowerCase() === 'f') {
        e.preventDefault();
        toggleFullscreen();
      } else if (e.key.toLowerCase() === 'm') {
        e.preventDefault();
        setIsMuted((m) => !m);
      } else if (e.key.toLowerCase() === 's' && media.media_type === 'episode') {
        e.preventDefault();
        seekTo(currentTime + 85);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [currentTime, handleClose, media.media_type, seekTo, toggleFullscreen, togglePlay]);

  const bumpUi = () => {
    setShowUi(true);
    if (hideTimerRef.current) window.clearTimeout(hideTimerRef.current);
    hideTimerRef.current = window.setTimeout(() => {
      if (isPlaying) setShowUi(false);
    }, 3000);
  };

  const displayTitle =
    media.media_type === 'episode'
      ? `${media.series_title || ''} • S${String(media.season_number ?? 1).padStart(
          2,
          '0'
        )}E${String(media.episode_number ?? 1).padStart(2, '0')} — ${media.title}`
      : media.title;

  const remainingSec = duration > 30 ? Math.max(0, Math.ceil(duration - currentTime)) : 999;
  const showUpNext = Boolean(nextEpisode && !upNextDismissed && remainingSec <= 15 && remainingSec > 0);
  const showSkipIntro = media.media_type === 'episode' && currentTime < 300 && !showUpNext;

  return (
    <div
      ref={containerRef}
      className="player-overlay"
      onMouseMove={bumpUi}
      onClick={() => {
        setShowSubMenu(false);
        setShowAudioMenu(false);
      }}
    >
      <input
        ref={fileInputRef}
        type="file"
        accept=".srt,.vtt"
        style={{ display: 'none' }}
        onChange={handleLoadSubFile}
      />

      <video
        ref={videoRef}
        className="player-video"
        crossOrigin="anonymous"
        muted={isMuted}
        onClick={togglePlay}
        onLoadStart={() => setIsBuffering(true)}
        onWaiting={() => setIsBuffering(true)}
        onSeeking={() => setIsBuffering(true)}
        onCanPlay={() => setIsBuffering(false)}
        onPlaying={() => {
          setIsPlaying(true);
          setIsBuffering(false);
        }}
        onSeeked={() => setIsBuffering(false)}
        onPause={() => setIsPlaying(false)}
        onError={() => {
          if (!transcoded && media.media_type !== 'stream') {
            setForceTranscode(true);
            setStreamOffset(Math.floor(currentTime));
            setIsBuffering(true);
            setToast('Switching to FFmpeg stream...');
          } else {
            setIsBuffering(false);
            setToast('Playback error');
          }
        }}
        onTimeUpdate={() => {
          const video = videoRef.current;
          if (!video) return;
          setIsBuffering(false);
          const actual = transcoded ? streamOffset + video.currentTime : video.currentTime;
          setCurrentTime(actual);
          if (!transcoded && video.duration && Number.isFinite(video.duration)) {
            setDuration(video.duration);
          }
        }}
        onEnded={() => {
          saveCurrentProgress(duration || currentTime, duration || currentTime);
          onProgressSaved();
          if (autoPlayNext && nextEpisode && !upNextDismissed) {
            onSelectMedia(nextEpisode);
          }
        }}
      >
        {subtitles
          .filter((sub) => !isImageSub(sub))
          .map((sub) => (
            <track
              key={sub.id}
              id={sub.id}
              kind="subtitles"
              label={sub.label}
              srcLang={sub.language}
              src={
                sub.blobUrl
                  ? sub.blobUrl
                  : `${origin}/subtitle/${media.id}/${encodeURIComponent(sub.id)}`
              }
              default={sub.id === activeSubId}
            />
          ))}
      </video>

      {cueLines.length > 0 && (
        <div className={`player-subtitles ${showUi || !isPlaying ? 'controls-up' : ''}`}>
          {cueLines.map((line, i) => (
            <span key={i} className="player-subtitle-line">
              {line}
            </span>
          ))}
        </div>
      )}

      {showSkipIntro && (
        <button
          className="player-skip-intro"
          onClick={(e) => {
            e.stopPropagation();
            seekTo(currentTime + 85);
            setToast('Skipped +85s');
          }}
        >
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            <FastForward size={15} /> Skip Intro (+85s)
          </span>
        </button>
      )}

      {showUpNext && nextEpisode && (
        <div className="player-up-next" onClick={(e) => e.stopPropagation()}>
          <div style={{ fontSize: 11, fontWeight: 700, color: '#b3b3b3', marginBottom: 6 }}>
            UP NEXT IN {remainingSec}S
          </div>
          <div style={{ fontSize: 14, fontWeight: 700, marginBottom: 10 }}>
            S{String(nextEpisode.season_number ?? 1).padStart(2, '0')}E
            {String(nextEpisode.episode_number ?? 1).padStart(2, '0')} — {nextEpisode.title}
          </div>
          <div style={{ display: 'flex', gap: 8 }}>
            <button
              className="btn-play"
              style={{ padding: '7px 14px', fontSize: 13 }}
              onClick={() => {
                saveCurrentProgress(duration || currentTime, duration || currentTime);
                onSelectMedia(nextEpisode);
              }}
            >
              <Play size={14} fill="black" />
              <span>Play Now</span>
            </button>
            <button
              className="icon-btn"
              style={{ fontSize: 12 }}
              onClick={() => setUpNextDismissed(true)}
            >
              Cancel
            </button>
          </div>
        </div>
      )}

      {isBuffering && (
        <div className="player-buffering">
          <div className="player-spinner" />
          <div className="player-buffering-text">
            {transcoded ? 'Preparing stream...' : 'Buffering...'}
          </div>
        </div>
      )}

      {toast && <div className="player-toast">{toast}</div>}

      <div className={`player-top-bar ${!showUi && isPlaying && !isBuffering ? 'player-hidden-ui' : ''}`}>
        <button className="player-btn" onClick={handleClose}>
          <ArrowLeft size={22} />
          <span style={{ fontWeight: 600, fontSize: 16 }}>{displayTitle}</span>
        </button>

        {transcoded && (
          <span
            style={{
              fontSize: 11,
              background: 'rgba(255,255,255,0.14)',
              padding: '4px 8px',
              borderRadius: 4,
              color: '#ddd',
            }}
          >
            FFmpeg Stream
          </span>
        )}
      </div>

      <div className={`player-bottom-bar ${!showUi && isPlaying && !isBuffering ? 'player-hidden-ui' : ''}`}>
        <input
          type="range"
          className="seek-bar"
          min={0}
          max={duration || 100}
          value={Math.min(currentTime, duration || 100)}
          onChange={(e) => seekTo(Number(e.target.value))}
        />

        <div className="player-controls">
          <div className="controls-left">
            <button className="player-btn" onClick={togglePlay} title="Play/Pause (Space)">
              {isPlaying ? <Pause size={22} /> : <Play size={22} fill="white" />}
            </button>
            <button className="player-btn" onClick={() => seekTo(currentTime - 10)} title="-10s">
              <RotateCcw size={18} />
            </button>
            <button className="player-btn" onClick={() => seekTo(currentTime + 10)} title="+10s">
              <RotateCw size={18} />
            </button>

            <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <button className="player-btn" onClick={() => setIsMuted(!isMuted)}>
                {isMuted || volume === 0 ? <VolumeX size={19} /> : <Volume2 size={19} />}
              </button>
              <input
                type="range"
                min={0}
                max={1}
                step={0.05}
                value={isMuted ? 0 : volume}
                style={{ width: 75, accentColor: '#e50914' }}
                onChange={(e) => {
                  const v = Number(e.target.value);
                  setVolume(v);
                  setIsMuted(v === 0);
                  if (videoRef.current) videoRef.current.volume = v;
                }}
              />
            </div>

            <span style={{ fontSize: 13, color: '#ddd', marginLeft: 6 }}>
              {formatTime(currentTime)} / {formatTime(duration)}
            </span>
          </div>

          <div className="controls-right">
            {nextEpisode && (
              <button
                className="player-btn"
                onClick={() => {
                  saveCurrentProgress(currentTime, duration);
                  onSelectMedia(nextEpisode);
                }}
                title={`Next: ${nextEpisode.title}`}
              >
                <SkipForward size={18} />
                <span style={{ fontSize: 13 }}>Next Ep</span>
              </button>
            )}

            <button
              className="player-btn"
              onClick={() => {
                const rates = [1, 1.25, 1.5, 2, 0.75];
                const next = rates[(rates.indexOf(playbackRate) + 1) % rates.length];
                setPlaybackRate(next);
                if (videoRef.current) videoRef.current.playbackRate = next;
              }}
              title="Playback Speed"
            >
              <span style={{ fontSize: 13, fontWeight: 600 }}>{playbackRate}x</span>
            </button>

            {audioTracks.length > 1 && (
              <div style={{ position: 'relative' }} onClick={(e) => e.stopPropagation()}>
                <button
                  className="player-btn"
                  onClick={() => {
                    setShowAudioMenu((s) => !s);
                    setShowSubMenu(false);
                  }}
                  title="Audio Track"
                >
                  <AudioLines size={19} color={activeAudioIdx !== null ? '#e50914' : 'white'} />
                </button>
                {showAudioMenu && (
                  <div
                    style={{
                      position: 'absolute',
                      bottom: 42,
                      right: 0,
                      background: '#1c1c1c',
                      border: '1px solid rgba(255,255,255,0.15)',
                      borderRadius: 8,
                      padding: 6,
                      minWidth: 210,
                      zIndex: 20,
                    }}
                  >
                    {audioTracks.map((tr, idx) => {
                      const selected =
                        activeAudioIdx === tr.index || (activeAudioIdx === null && idx === 0);
                      return (
                        <div
                          key={tr.index}
                          style={{
                            padding: '6px 10px',
                            fontSize: 13,
                            cursor: 'pointer',
                            borderRadius: 4,
                            background: selected ? '#e50914' : 'transparent',
                          }}
                          onClick={() => {
                            setStreamOffset(Math.floor(currentTime));
                            setIsBuffering(true);
                            setActiveAudioIdx(tr.index);
                            setShowAudioMenu(false);
                          }}
                        >
                          {tr.label}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}

            <div style={{ position: 'relative' }} onClick={(e) => e.stopPropagation()}>
              <button
                className="player-btn"
                onClick={() => {
                  setShowSubMenu((s) => !s);
                  setShowAudioMenu(false);
                }}
                title="Subtitles"
              >
                <Captions size={20} color={activeSubId !== 'off' ? '#e50914' : 'white'} />
              </button>
              {showSubMenu && (
                <div
                  style={{
                    position: 'absolute',
                    bottom: 42,
                    right: 0,
                    background: '#1c1c1c',
                    border: '1px solid rgba(255,255,255,0.15)',
                    borderRadius: 8,
                    padding: 8,
                    minWidth: 220,
                    zIndex: 20,
                  }}
                >
                  <div
                    style={{
                      padding: '6px 10px',
                      fontSize: 13,
                      cursor: 'pointer',
                      borderRadius: 4,
                      background: activeSubId === 'off' ? '#e50914' : 'transparent',
                    }}
                    onClick={() => {
                      if (activeImageSub) setStreamOffset(Math.floor(currentTime));
                      setActiveSubId('off');
                      setShowSubMenu(false);
                    }}
                  >
                    Off
                  </div>
                  {subtitles.map((sub) => (
                    <div
                      key={sub.id}
                      style={{
                        padding: '6px 10px',
                        fontSize: 13,
                        cursor: 'pointer',
                        borderRadius: 4,
                        background: activeSubId === sub.id ? '#e50914' : 'transparent',
                      }}
                      onClick={() => {
                        if (isImageSub(sub) || isImageSub(activeImageSub ?? undefined)) {
                          setStreamOffset(Math.floor(currentTime));
                          setIsBuffering(true);
                        }
                        setActiveSubId(sub.id);
                        setShowSubMenu(false);
                      }}
                    >
                      {sub.label}
                    </div>
                  ))}

                  {activeSubId !== 'off' && !activeImageSub && (
                    <div
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        marginTop: 6,
                        paddingTop: 6,
                        borderTop: '1px solid rgba(255,255,255,0.12)',
                        fontSize: 12,
                      }}
                    >
                      <span style={{ color: '#b3b3b3' }}>Sync ({subOffsetSec}s)</span>
                      <div style={{ display: 'flex', gap: 4 }}>
                        <button className="icon-btn" style={{ padding: '2px 7px' }} onClick={() => shiftSubtitles(-0.5)}>
                          -0.5s
                        </button>
                        <button className="icon-btn" style={{ padding: '2px 7px' }} onClick={() => shiftSubtitles(0.5)}>
                          +0.5s
                        </button>
                      </div>
                    </div>
                  )}

                  <button
                    className="icon-btn"
                    style={{
                      width: '100%',
                      justifyContent: 'center',
                      marginTop: 8,
                      fontSize: 12,
                      padding: '6px 8px',
                    }}
                    onClick={() => fileInputRef.current?.click()}
                  >
                    <Upload size={13} />
                    <span>Load .srt / .vtt File</span>
                  </button>
                </div>
              )}
            </div>

            <button className="player-btn" onClick={toggleFullscreen} title="Fullscreen (F)">
              {isFullscreen ? <Minimize size={20} /> : <Maximize size={20} />}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
