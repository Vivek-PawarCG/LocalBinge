import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Hls from 'hls.js';
import {
  ArrowLeft,
  AudioLines,
  Captions,
  Download,
  FastForward,
  Maximize,
  Minimize,
  Pause,
  PictureInPicture2,
  Play,
  RotateCcw,
  RotateCw,
  Scan,
  Search,
  SkipForward,
  Sparkles,
  Upload,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { api, getMediaOrigin, isElectron } from '../api';
import {
  createGpuUpscaler,
  getCssFilterForMode,
  GpuUpscalerHandle,
  UpscaleBackend,
  UpscaleMode,
} from '../utils/gpuUpscaler';
import { AudioTrack, ChapterMarker, MediaItem, OnlineSubtitle, SubtitleTrack, formatTime } from '../types';

interface VideoPlayerProps {
  media: MediaItem;
  profileId: number;
  queue?: MediaItem[];
  serverPort: number;
  autoPlayNext: boolean;
  onClose: () => void;
  onSelectMedia: (nextMedia: MediaItem) => void;
  onProgressSaved: () => void;
  onRequestDownload?: (item: MediaItem) => void;
}

const IMAGE_SUB_CODECS = new Set(['hdmv_pgs_subtitle', 'pgssub', 'dvd_subtitle', 'vobsub']);

function isImageSub(track?: SubtitleTrack): boolean {
  return Boolean(track && track.codec && IMAGE_SUB_CODECS.has(track.codec.toLowerCase()));
}

function isGoogleDriveUrl(url: string | null): boolean {
  if (!url) return false;
  return /drive\.google\.com|drive\.usercontent\.google\.com/i.test(url);
}

function parseTelegramUri(uri: string | null | undefined): { channel: string; msgId: string } | null {
  if (!uri || !uri.startsWith('tg://')) return null;
  const parts = uri.slice(5).split('/');
  if (parts.length < 2) return null;
  return { channel: parts[0], msgId: parts[1] };
}

function isTranscodedFormat(media: MediaItem): boolean {
  const v = (media.video_codec || '').toLowerCase();
  const a = (media.audio_codec || '').toLowerCase();
  const incompatibleVideo = new Set(['hevc', 'h265', 'av1', 'mpeg4', 'mpeg2video', 'wmv3', 'vc1']).has(v);
  const incompatibleAudio = Boolean(a && !new Set(['aac', 'mp3', 'opus', 'vorbis', 'flac']).has(a));

  if (parseTelegramUri(media.stream_url || media.file_path)) {
    return incompatibleVideo || incompatibleAudio;
  }
  if (media.media_type === 'stream') {
    return isGoogleDriveUrl(media.stream_url) || incompatibleVideo || incompatibleAudio;
  }
  const lower = media.file_path.toLowerCase();
  if (
    lower.endsWith('.avi') ||
    lower.endsWith('.wmv') ||
    lower.endsWith('.flv') ||
    lower.endsWith('.ts') ||
    lower.endsWith('.m2ts') ||
    incompatibleVideo ||
    incompatibleAudio
  ) {
    return true;
  }
  const nativeV = new Set(['h264', 'avc1', 'vp8', 'vp9', '']);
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
  onRequestDownload,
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

  const [customSubs, setCustomSubs] = useState<Array<SubtitleTrack & { blobUrl?: string }>>([]);
  const [extraServerSubs, setExtraServerSubs] = useState<SubtitleTrack[]>([]);
  const subtitles = useMemo<Array<SubtitleTrack & { blobUrl?: string }>>(
    () => [
      ...embeddedSubtitles,
      ...extraServerSubs.filter((es) => !embeddedSubtitles.some((em) => em.id === es.id)),
      ...customSubs,
    ],
    [embeddedSubtitles, extraServerSubs, customSubs]
  );

  const audioTracks = useMemo<AudioTrack[]>(() => {
    try {
      return JSON.parse(media.audio_tracks_json || '[]');
    } catch {
      return [];
    }
  }, [media.audio_tracks_json]);

  const chapters = useMemo<ChapterMarker[]>(() => {
    try {
      return JSON.parse(media.chapters_json || '[]');
    } catch {
      return [];
    }
  }, [media.chapters_json]);

  const firstTextSub = useMemo(() => subtitles.find((s) => !isImageSub(s)), [subtitles]);

  const [activeSubId, setActiveSubId] = useState<string>(firstTextSub ? firstTextSub.id : 'off');
  const [subOffsetSec, setSubOffsetSec] = useState<number>(0);
  const [subStyle, setSubStyle] = useState<{ size: 'sm' | 'md' | 'lg'; bg: 'none' | 'dim' | 'solid' }>(() => {
    try {
      const raw = localStorage.getItem('lb_sub_style');
      if (raw) {
        const parsed = JSON.parse(raw);
        return {
          size: parsed.size === 'sm' || parsed.size === 'lg' ? parsed.size : 'md',
          bg: parsed.bg === 'none' || parsed.bg === 'solid' ? parsed.bg : 'dim',
        };
      }
    } catch {
      // ignore
    }
    return { size: 'md', bg: 'dim' };
  });

  const updateSubStyle = useCallback(
    (patch: Partial<{ size: 'sm' | 'md' | 'lg'; bg: 'none' | 'dim' | 'solid' }>) => {
      setSubStyle((prev) => {
        const next = { ...prev, ...patch };
        try {
          localStorage.setItem('lb_sub_style', JSON.stringify(next));
        } catch {
          // ignore
        }
        return next;
      });
    },
    []
  );

  const seriesTrackPrefKey = useMemo(() => {
    const sKey = media.series_id ? `id_${media.series_id}` : media.series_title ? `t_${media.series_title.toLowerCase()}` : null;
    return sKey ? `lb_series_tracks_p${profileId}_${sKey}` : null;
  }, [media.series_id, media.series_title, profileId]);
  const [activeAudioIdx, setActiveAudioIdx] = useState<number | null>(null);
  const [quality, setQuality] = useState<'original' | '720' | '480'>('original');
  const [coverFit, setCoverFit] = useState<boolean>(false);
  const [tapRipple, setTapRipple] = useState<'left' | 'right' | null>(null);
  const lastTapRef = useRef<{ time: number; side: 'left' | 'right' } | null>(null);

  const [showSubMenu, setShowSubMenu] = useState<boolean>(false);
  const [showAudioMenu, setShowAudioMenu] = useState<boolean>(false);
  const [showQualityMenu, setShowQualityMenu] = useState<boolean>(false);
  const [onlineSubs, setOnlineSubs] = useState<OnlineSubtitle[] | null>(null);
  const [searchingSubs, setSearchingSubs] = useState<boolean>(false);
  const [subSearchQuery, setSubSearchQuery] = useState<string>(
    media.series_title || media.title
  );
  const [cueLines, setCueLines] = useState<string[]>([]);
  const [upNextDismissed, setUpNextDismissed] = useState<boolean>(false);
  const [downloadPct, setDownloadPct] = useState<number | null>(null);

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
      quality !== 'original' ||
      isTranscodedFormat(media),
    [forceTranscode, activeImageSub, activeAudioIdx, quality, media]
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
  const [centerFlash, setCenterFlash] = useState<'play' | 'pause' | null>(null);
  const flashTimerRef = useRef<number | null>(null);
  const [isFullscreen, setIsFullscreen] = useState<boolean>(false);
  const [upscaleMode, setUpscaleMode] = useState<UpscaleMode>(() => {
    try {
      const saved = localStorage.getItem('lb_upscale_mode');
      return saved === 'balanced' || saved === 'anime' ? saved : 'off';
    } catch {
      return 'off';
    }
  });
  const [upscaleBackend, setUpscaleBackend] = useState<UpscaleBackend>('webgl2');
  const upscaleCanvasRef = useRef<HTMLCanvasElement>(null);
  const upscalerRef = useRef<GpuUpscalerHandle | null>(null);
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
    setQuality('original');
    setCustomSubs([]);
    setExtraServerSubs([]);
    setOnlineSubs(null);
    setSubSearchQuery(media.series_title || media.title);
    setSubOffsetSec(0);
    setUpNextDismissed(false);
    setDownloadPct(null);
    setStreamOffset(isTranscodedFormat(media) ? startPos : 0);
    setCurrentTime(startPos);
    setDuration(media.duration || 0);
    setIsBuffering(true);
    setToast(startPos > 5 ? `Resumed from ${formatTime(startPos)}` : null);

    let restoredSubId: string | null = null;
    if (seriesTrackPrefKey) {
      try {
        const raw = localStorage.getItem(seriesTrackPrefKey);
        if (raw) {
          const pref = JSON.parse(raw) as {
            audioLang?: string;
            audioLabel?: string;
            subMode?: 'off' | 'on';
            subLang?: string;
            subLabel?: string;
          };
          if (pref.audioLang || pref.audioLabel) {
            const matchedAudio = audioTracks.find(
              (t) =>
                (pref.audioLang && t.language && t.language.toLowerCase() === pref.audioLang.toLowerCase()) ||
                (pref.audioLabel && t.label === pref.audioLabel)
            );
            if (matchedAudio) setActiveAudioIdx(matchedAudio.index);
          }
          if (pref.subMode === 'off') {
            restoredSubId = 'off';
          } else if (pref.subMode === 'on') {
            const matchedSub = subtitles.find(
              (s) =>
                (pref.subLang && s.language && s.language.toLowerCase() === pref.subLang.toLowerCase()) ||
                (pref.subLabel && s.label === pref.subLabel)
            );
            if (matchedSub) restoredSubId = matchedSub.id;
          }
        }
      } catch {
        // ignore
      }
    }
    setActiveSubId(restoredSubId ?? (firstTextSub ? firstTextSub.id : 'off'));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [media.id]);

  const saveSeriesTrackPref = useCallback(
    (patch: {
      audioTrack?: AudioTrack | null;
      subTrackId?: string;
    }) => {
      if (!seriesTrackPrefKey) return;
      try {
        const existing = JSON.parse(localStorage.getItem(seriesTrackPrefKey) || '{}');
        if (patch.audioTrack) {
          existing.audioLang = patch.audioTrack.language;
          existing.audioLabel = patch.audioTrack.label;
        }
        if (patch.subTrackId !== undefined) {
          if (patch.subTrackId === 'off') {
            existing.subMode = 'off';
          } else {
            const found = subtitles.find((s) => s.id === patch.subTrackId);
            existing.subMode = 'on';
            existing.subLang = found?.language;
            existing.subLabel = found?.label;
          }
        }
        localStorage.setItem(seriesTrackPrefKey, JSON.stringify(existing));
      } catch {
        // ignore
      }
    },
    [seriesTrackPrefKey, subtitles]
  );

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
    const tgTarget = parseTelegramUri(media.stream_url || media.file_path);

    if (tgTarget && origin) {
      const useTranscode = quality !== 'original' || forceTranscode || isTranscodedFormat(media);
      const params = new URLSearchParams();
      if (useTranscode) {
        params.set('transcode', '1');
        params.set('start', String(streamOffset));
        if (media.video_codec) params.set('vcodec', media.video_codec);
        if (forceTranscode) params.set('forceVideo', '1');
        if (quality !== 'original') params.set('quality', quality);
      }
      const qs = params.toString();
      video.src = `${origin}/tg-stream/${encodeURIComponent(tgTarget.channel)}/${tgTarget.msgId}${qs ? `?${qs}` : ''
        }`;
      video.onloadedmetadata = () => {
        if (!useTranscode && video.videoWidth === 0) {
          setToast('Switching to compatible video stream...');
          setStreamOffset(Math.floor(initialPos));
          setForceTranscode(true);
          return;
        }
        if (!useTranscode && initialPos > 0 && video.currentTime < 2) {
          video.currentTime = initialPos;
        }
        video.play().catch(() => { });
      };
    } else if (media.media_type === 'stream' && media.stream_url) {
      const hlsConfig = {
        maxBufferLength: 60,
        maxMaxBufferLength: 120,
        backBufferLength: 30,
        startFragPrefetch: true,
        fragLoadingMaxRetry: 6,
        fragLoadingRetryDelay: 1000,
        manifestLoadingMaxRetry: 4,
        levelLoadingMaxRetry: 4,
      };

      if (
        (media.stream_url.startsWith('terabox://') || media.stream_url.startsWith('terabox-own://')) &&
        origin
      ) {
        const tbStreamUrl = `${origin}/terabox-stream?uri=${encodeURIComponent(media.stream_url)}`;
        let cancelled = false;
        const attachHls = () => {
          if (cancelled || hls || !Hls.isSupported()) return;
          hls = new Hls(hlsConfig);
          hls.loadSource(tbStreamUrl);
          hls.attachMedia(video);
          hls.on(Hls.Events.MANIFEST_PARSED, () => {
            if (initialPos > 0) video.currentTime = initialPos;
            video.play().catch(() => { });
          });
        };

        fetch(tbStreamUrl, { method: 'HEAD' })
          .then((res) => {
            if (cancelled) return;
            const isHls = res.headers.get('x-localbinge-hls') === '1';
            if (isHls && Hls.isSupported()) {
              attachHls();
            } else {
              video.src = tbStreamUrl;
              video.onloadedmetadata = () => {
                if (initialPos > 0) video.currentTime = initialPos;
                video.play().catch(() => { });
              };
              video.onerror = () => attachHls();
            }
          })
          .catch(() => {
            if (cancelled) return;
            video.src = tbStreamUrl;
            video.onloadedmetadata = () => {
              if (initialPos > 0) video.currentTime = initialPos;
              video.play().catch(() => { });
            };
            video.onerror = () => attachHls();
          });

        return () => {
          cancelled = true;
          if (hls) {
            hls.destroy();
            hls = null;
          }
        };
      } else if (isGoogleDriveUrl(media.stream_url) && origin) {
        const params = new URLSearchParams({
          url: media.stream_url,
          start: String(streamOffset),
          vcodec: media.video_codec || '',
          acodec: media.audio_codec || '',
          quality,
        });
        video.src = `${origin}/proxy?${params.toString()}`;
        video.onloadedmetadata = () => {
          video.play().catch(() => { });
        };
      } else if (media.stream_url.includes('.m3u8') && Hls.isSupported()) {
        hls = new Hls(hlsConfig);
        hls.loadSource(media.stream_url);
        hls.attachMedia(video);
        hls.on(Hls.Events.MANIFEST_PARSED, () => {
          if (initialPos > 0) video.currentTime = initialPos;
          video.play().catch(() => { });
        });
      } else {
        video.src = media.stream_url;
        video.onloadedmetadata = () => {
          if (initialPos > 0) video.currentTime = initialPos;
          video.play().catch(() => { });
        };
      }
    } else if (origin) {
      const burnParam =
        activeImageSub && activeImageSub.streamIndex !== undefined
          ? `&burnSub=${activeImageSub.streamIndex}`
          : '';
      const audioParam = activeAudioIdx !== null ? `&audio=${activeAudioIdx}` : '';
      const qualityParam = quality !== 'original' ? `&quality=${quality}` : '';
      const src = transcoded
        ? `${origin}/stream/${media.id}?start=${streamOffset}&transcode=1${burnParam}${audioParam}${qualityParam}`
        : `${origin}/stream/${media.id}`;
      video.src = src;
      video.onloadedmetadata = () => {
        if (!transcoded && video.videoWidth === 0) {
          setToast('Switching to compatible video stream...');
          setStreamOffset(Math.floor(initialPos));
          setForceTranscode(true);
          return;
        }
        if (!transcoded && initialPos > 0 && video.currentTime < 2) {
          video.currentTime = initialPos;
        }
        if (!transcoded && video.duration && Number.isFinite(video.duration)) {
          setDuration(video.duration);
        }
        video.play().catch(() => { });
      };
    }

    return () => {
      if (hls) hls.destroy();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [media.id, media.stream_url, media.media_type, origin, transcoded, streamOffset, activeImageSub, activeAudioIdx, quality]);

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

  // Sync subtitle track selection & compute cues using actual stream-offset-aware time
  const syncCuesAtTime = useCallback(
    (actualTimeSec: number) => {
      const video = videoRef.current;
      if (!video || activeSubId === 'off') {
        setCueLines([]);
        return;
      }
      const tracks = video.textTracks;
      let activeTrack: TextTrack | null = null;
      for (let i = 0; i < tracks.length; i++) {
        const track = tracks[i];
        if (track.id === activeSubId) {
          if (track.mode !== 'hidden') track.mode = 'hidden';
          activeTrack = track;
        } else if (track.mode !== 'disabled') {
          track.mode = 'disabled';
        }
      }
      if (!activeTrack || !activeTrack.cues) {
        setCueLines([]);
        return;
      }
      const lookupTime = actualTimeSec - subOffsetSec;
      const lines: string[] = [];
      for (let i = 0; i < activeTrack.cues.length; i++) {
        const cue = activeTrack.cues[i] as VTTCue;
        if (lookupTime >= cue.startTime && lookupTime <= cue.endTime) {
          const clean = (cue.text || '')
            .replace(/<[^>]+>/g, '')
            .replace(/\{\\[^}]+\}/g, '')
            .trim();
          if (clean) {
            lines.push(...clean.split('\n').map((l) => l.trim()).filter(Boolean));
          }
        }
      }
      setCueLines(lines);
    },
    [activeSubId, subOffsetSec]
  );

  useEffect(() => {
    syncCuesAtTime(currentTime);
  }, [activeSubId, subtitles, subOffsetSec, currentTime, syncCuesAtTime]);

  const shiftSubtitles = (deltaSec: number) => {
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
      video.pause();
      video.removeAttribute('src');
      video.load();
    }
    if (document.fullscreenElement) {
      document.exitFullscreen().catch(() => { });
    }
    onProgressSaved();
    onClose();
  }, [duration, onClose, onProgressSaved, saveCurrentProgress, streamOffset, transcoded]);

  useEffect(() => {
    return () => {
      const video = videoRef.current;
      if (video) {
        video.pause();
        video.removeAttribute('src');
        video.load();
      }
    };
  }, []);

  const triggerCenterFlash = useCallback((kind: 'play' | 'pause') => {
    setCenterFlash(kind);
    if (flashTimerRef.current) window.clearTimeout(flashTimerRef.current);
    flashTimerRef.current = window.setTimeout(() => setCenterFlash(null), 500);
  }, []);

  const togglePlay = useCallback(() => {
    const video = videoRef.current;
    if (!video) return;
    if (video.paused) {
      video.play().catch(() => { });
      triggerCenterFlash('play');
    } else {
      video.pause();
      triggerCenterFlash('pause');
      const actualPos = transcoded ? streamOffset + video.currentTime : video.currentTime;
      saveCurrentProgress(actualPos, duration);
    }
  }, [duration, saveCurrentProgress, streamOffset, transcoded, triggerCenterFlash]);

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
          )?.lock?.('landscape')?.catch(() => { });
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

  const activeSkipChapter = useMemo(() => {
    return (
      chapters.find(
        (ch) =>
          /\b(intro|opening|op|recap|previously)\b/i.test(ch.title) &&
          currentTime >= ch.start &&
          currentTime < ch.end - 1.5
      ) ?? null
    );
  }, [chapters, currentTime]);

  const activeCreditsChapter = useMemo(() => {
    if (!nextEpisode) return null;
    return (
      chapters.find(
        (ch) =>
          /\b(credits|ending|ed|outro)\b/i.test(ch.title) &&
          currentTime >= ch.start &&
          currentTime < ch.end - 1.5
      ) ?? null
    );
  }, [chapters, currentTime, nextEpisode]);

  const togglePiP = useCallback(async () => {
    const video = videoRef.current;
    if (!video || !document.pictureInPictureEnabled) return;
    try {
      if (document.pictureInPictureElement) {
        await document.exitPictureInPicture();
      } else {
        await video.requestPictureInPicture();
      }
    } catch {
      // Ignore PiP rejection
    }
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (document.fullscreenElement) {
          document.exitFullscreen().catch(() => { });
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
      } else if (e.key.toLowerCase() === 'l') {
        e.preventDefault();
        seekTo(currentTime + 30);
        setToast('+30s');
      } else if (e.key.toLowerCase() === 'j') {
        e.preventDefault();
        seekTo(currentTime - 30);
        setToast('-30s');
      } else if (e.key === '[' || e.key === ']') {
        e.preventDefault();
        const rates = [0.5, 0.75, 1, 1.25, 1.5, 2];
        const idx = rates.indexOf(playbackRate);
        const nextIdx =
          e.key === ']'
            ? Math.min(rates.length - 1, (idx === -1 ? 2 : idx) + 1)
            : Math.max(0, (idx === -1 ? 2 : idx) - 1);
        const nextRate = rates[nextIdx];
        setPlaybackRate(nextRate);
        if (videoRef.current) videoRef.current.playbackRate = nextRate;
        setToast(`Speed: ${nextRate}x`);
      } else if (e.key.toLowerCase() === 'n' && nextEpisode) {
        e.preventDefault();
        onSelectMedia(nextEpisode);
      } else if (e.key.toLowerCase() === 'v') {
        e.preventDefault();
        const choices = ['off', ...subtitles.map((s) => s.id)];
        const curIdx = choices.indexOf(activeSubId);
        const nextId = choices[(curIdx + 1) % choices.length];
        setActiveSubId(nextId);
        saveSeriesTrackPref({ subTrackId: nextId });
        const label =
          nextId === 'off'
            ? 'Off'
            : subtitles.find((s) => s.id === nextId)?.label || 'On';
        setToast(`Subtitles: ${label}`);
      } else if (e.key.toLowerCase() === 'b' && audioTracks.length > 1) {
        e.preventDefault();
        const curIdx =
          activeAudioIdx === null
            ? 0
            : Math.max(0, audioTracks.findIndex((t) => t.index === activeAudioIdx));
        const nextTrack = audioTracks[(curIdx + 1) % audioTracks.length];
        if (nextTrack) {
          setActiveAudioIdx(nextTrack.index);
          saveSeriesTrackPref({ audioTrack: nextTrack });
          setToast(`Audio: ${nextTrack.label}`);
        }
      } else if (e.key.toLowerCase() === 'f') {
        e.preventDefault();
        toggleFullscreen();
      } else if (e.key.toLowerCase() === 'm') {
        e.preventDefault();
        setIsMuted((m) => !m);
      } else if (e.key.toLowerCase() === 's' && activeSkipChapter) {
        e.preventDefault();
        seekTo(activeSkipChapter.end);
      } else if (e.key.toLowerCase() === 'g' && activeSubId !== 'off' && !activeImageSub) {
        e.preventDefault();
        const next = Number((subOffsetSec - 0.1).toFixed(1));
        setSubOffsetSec(next);
        setToast(`Subtitle Delay: ${next >= 0 ? '+' : ''}${next}s`);
      } else if (e.key.toLowerCase() === 'h' && activeSubId !== 'off' && !activeImageSub) {
        e.preventDefault();
        const next = Number((subOffsetSec + 0.1).toFixed(1));
        setSubOffsetSec(next);
        setToast(`Subtitle Delay: ${next >= 0 ? '+' : ''}${next}s`);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [
    activeAudioIdx,
    activeImageSub,
    activeSkipChapter,
    activeSubId,
    audioTracks,
    currentTime,
    handleClose,
    nextEpisode,
    onSelectMedia,
    playbackRate,
    saveSeriesTrackPref,
    seekTo,
    subOffsetSec,
    subtitles,
    toggleFullscreen,
    togglePlay,
  ]);

  const bumpUi = () => {
    setShowUi(true);
    if (hideTimerRef.current) window.clearTimeout(hideTimerRef.current);
    hideTimerRef.current = window.setTimeout(() => {
      if (isPlaying) setShowUi(false);
    }, 3000);
  };

  const handleVideoTouchEnd = (e: React.TouchEvent<HTMLVideoElement>) => {
    const touch = e.changedTouches[0];
    if (!touch) return;
    const width = window.innerWidth || 1;
    const side: 'left' | 'right' = touch.clientX < width / 2 ? 'left' : 'right';
    const now = Date.now();
    if (lastTapRef.current && now - lastTapRef.current.time < 300 && lastTapRef.current.side === side) {
      lastTapRef.current = null;
      seekTo(currentTime + (side === 'right' ? 10 : -10));
      setTapRipple(side);
      window.setTimeout(() => setTapRipple(null), 650);
    } else {
      lastTapRef.current = { time: now, side };
    }
  };

  const handleSearchOnlineSubs = async (overrideQuery?: string) => {
    setSearchingSubs(true);
    try {
      const title = (overrideQuery ?? subSearchQuery).trim() || media.series_title || media.title;
      const list = await api.searchOnlineSubtitles(
        title,
        media.season_number,
        media.episode_number
      );
      setOnlineSubs(list);
    } finally {
      setSearchingSubs(false);
    }
  };

  const handleAttachOnlineSub = async (sub: OnlineSubtitle) => {
    const updated = await api.attachOnlineSubtitle(
      media.id,
      sub.url,
      sub.lang,
      `Online (${sub.lang}): ${sub.fileName}`
    );
    setExtraServerSubs(updated);
    const newest = updated[updated.length - 1];
    if (newest) setActiveSubId(newest.id);
    setOnlineSubs(null);
    setShowSubMenu(false);
    setToast(`Attached ${sub.lang.toUpperCase()} subtitle`);
  };

  useEffect(() => {
    return api.onDownloadProgress((p) => {
      if (p.mediaId !== media.id) return;
      if (p.status === 'downloading') setDownloadPct(p.percent);
      else if (p.status === 'done') {
        setDownloadPct(100);
        setToast('Downloaded for offline playback');
        onProgressSaved();
      } else if (p.status === 'error') {
        setDownloadPct(null);
        setToast(p.message || 'Download failed');
      }
    });
  }, [media.id, onProgressSaved]);

  useEffect(() => {
    try {
      localStorage.setItem('lb_upscale_mode', upscaleMode);
    } catch {
      // Ignore storage errors
    }
    if (upscaleMode === 'off') {
      if (upscalerRef.current) {
        upscalerRef.current.destroy();
        upscalerRef.current = null;
      }
      return;
    }
    const video = videoRef.current;
    const canvas = upscaleCanvasRef.current;
    if (!video || !canvas) return;

    if (!upscalerRef.current) {
      const handle = createGpuUpscaler(video, canvas, upscaleMode, coverFit);
      if (!handle) {
        setUpscaleBackend('filter');
        return;
      }
      setUpscaleBackend(handle.backend);
      upscalerRef.current = handle;
    } else {
      upscalerRef.current.setMode(upscaleMode);
      upscalerRef.current.setCoverFit(coverFit);
    }

    let stopped = false;
    let rafId = 0;
    let vfcId = 0;
    const rVFC = (
      video as HTMLVideoElement & {
        requestVideoFrameCallback?: (cb: () => void) => number;
        cancelVideoFrameCallback?: (id: number) => void;
      }
    ).requestVideoFrameCallback;
    const cVFC = (
      video as HTMLVideoElement & {
        cancelVideoFrameCallback?: (id: number) => void;
      }
    ).cancelVideoFrameCallback;

    const tick = () => {
      if (stopped) return;
      upscalerRef.current?.renderFrame();
      if (typeof rVFC === 'function') {
        vfcId = rVFC.call(video, tick);
      } else {
        rafId = window.requestAnimationFrame(tick);
      }
    };

    upscalerRef.current.renderFrame();
    if (typeof rVFC === 'function') {
      vfcId = rVFC.call(video, tick);
    } else {
      rafId = window.requestAnimationFrame(tick);
    }

    const onResize = () => upscalerRef.current?.renderFrame();
    window.addEventListener('resize', onResize);

    return () => {
      stopped = true;
      window.removeEventListener('resize', onResize);
      if (rafId) window.cancelAnimationFrame(rafId);
      if (vfcId && typeof cVFC === 'function') cVFC.call(video, vfcId);
    };
  }, [upscaleMode, coverFit]);

  useEffect(() => {
    return () => {
      upscalerRef.current?.destroy();
      upscalerRef.current = null;
    };
  }, []);

  const cycleUpscaleMode = () => {
    const order: UpscaleMode[] = ['off', 'balanced', 'anime'];
    const next = order[(order.indexOf(upscaleMode) + 1) % order.length];
    setUpscaleMode(next);
    const backendLabel =
      upscaleBackend === 'webgl2'
        ? 'WebGL2'
        : upscaleBackend === 'webgl1'
          ? 'WebGL1'
          : 'Filter';
    setToast(
      next === 'off'
        ? 'GPU Upscale: Off'
        : next === 'balanced'
          ? `GPU Upscale: HD+ (${backendLabel})`
          : `GPU Upscale: Anime4K Sharp (${backendLabel})`
    );
  };

  const isOnlineMedia = Boolean(
    media.id > 0 &&
    media.stream_url &&
    (media.stream_url.startsWith('tg://') ||
      media.stream_url.startsWith('terabox://') ||
      media.stream_url.startsWith('terabox-own://') ||
      /^https?:\/\//i.test(media.stream_url))
  );

  const handleDownloadOffline = async () => {
    if (onRequestDownload) {
      onRequestDownload(media);
      return;
    }
    setDownloadPct(0);
    try {
      await api.downloadMedia(media.id);
    } catch (err) {
      setDownloadPct(null);
      setToast(err instanceof Error ? err.message : 'Download failed');
    }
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
  const showSkipIntro = Boolean(activeSkipChapter && !showUpNext);

  return (
    <div
      ref={containerRef}
      className="player-overlay"
      onMouseMove={bumpUi}
      onClick={() => {
        setShowSubMenu(false);
        setShowAudioMenu(false);
        setShowQualityMenu(false);
      }}
    >
      <input
        ref={fileInputRef}
        type="file"
        accept=".srt,.vtt"
        style={{ display: 'none' }}
        onChange={handleLoadSubFile}
      />

      <svg width="0" height="0" style={{ position: 'absolute', pointerEvents: 'none' }} aria-hidden="true">
        <defs>
          <filter id="lb-sharpen-balanced">
            <feConvolveMatrix
              order="3"
              preserveAlpha="true"
              kernelMatrix="0 -0.35 0 -0.35 2.4 -0.35 0 -0.35 0"
            />
          </filter>
          <filter id="lb-sharpen-anime">
            <feConvolveMatrix
              order="3"
              preserveAlpha="true"
              kernelMatrix="0 -0.6 0 -0.6 3.4 -0.6 0 -0.6 0"
            />
          </filter>
        </defs>
      </svg>

      <video
        ref={videoRef}
        className="player-video"
        style={{
          objectFit: coverFit ? 'cover' : 'contain',
          opacity: upscaleMode !== 'off' && upscaleBackend !== 'filter' ? 0 : 1,
          filter:
            upscaleMode !== 'off' && upscaleBackend === 'filter'
              ? getCssFilterForMode(upscaleMode)
              : 'none',
        }}
        crossOrigin="anonymous"
        muted={isMuted}
        onClick={togglePlay}
        onDoubleClick={toggleFullscreen}
        onWheel={(e) => {
          const delta = e.deltaY < 0 ? 0.05 : -0.05;
          const nextVol = Math.max(0, Math.min(1, Math.round((volume + delta) * 20) / 20));
          setVolume(nextVol);
          if (videoRef.current) videoRef.current.volume = nextVol;
          if (nextVol > 0 && isMuted) setIsMuted(false);
          setToast(`Volume: ${Math.round(nextVol * 100)}%`);
        }}
        onTouchEnd={handleVideoTouchEnd}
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

      <canvas
        ref={upscaleCanvasRef}
        style={{
          position: 'absolute',
          inset: 0,
          width: '100%',
          height: '100%',
          pointerEvents: 'none',
          display: upscaleMode !== 'off' && upscaleBackend !== 'filter' ? 'block' : 'none',
        }}
      />

      {centerFlash && (
        <div
          style={{
            position: 'absolute',
            top: '50%',
            left: '50%',
            transform: 'translate(-50%, -50%)',
            width: 72,
            height: 72,
            borderRadius: '50%',
            background: 'rgba(0, 0, 0, 0.65)',
            border: '1px solid rgba(255, 255, 255, 0.25)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            pointerEvents: 'none',
            zIndex: 25,
          }}
        >
          {centerFlash === 'play' ? (
            <Play size={30} fill="#fff" color="#fff" />
          ) : (
            <Pause size={30} fill="#fff" color="#fff" />
          )}
        </div>
      )}

      {cueLines.length > 0 && (
        <div className={`player-subtitles ${showUi || !isPlaying ? 'controls-up' : ''}`}>
          {cueLines.map((line, i) => (
            <span
              key={i}
              className="player-subtitle-line"
              style={{
                fontSize: subStyle.size === 'sm' ? 16 : subStyle.size === 'lg' ? 28 : 21,
                background:
                  subStyle.bg === 'none'
                    ? 'transparent'
                    : subStyle.bg === 'solid'
                      ? 'rgba(0,0,0,0.92)'
                      : 'rgba(0,0,0,0.58)',
                textShadow: subStyle.bg === 'none' ? '0 2px 6px rgba(0,0,0,0.95), 0 0 2px #000' : undefined,
              }}
            >
              {line}
            </span>
          ))}
        </div>
      )}

      {showSkipIntro && activeSkipChapter && (
        <button
          className="player-skip-intro"
          onClick={(e) => {
            e.stopPropagation();
            seekTo(activeSkipChapter.end);
            setToast(`Skipped ${activeSkipChapter.title || 'Intro'}`);
          }}
        >
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            <FastForward size={15} />{' '}
            {/recap|previously/i.test(activeSkipChapter.title) ? 'Skip Recap' : 'Skip Intro'}
          </span>
        </button>
      )}

      {activeCreditsChapter && nextEpisode && (
        <button
          className="player-skip-intro"
          onClick={(e) => {
            e.stopPropagation();
            saveCurrentProgress(duration || currentTime, duration || currentTime);
            onSelectMedia(nextEpisode);
          }}
        >
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            <FastForward size={15} /> Skip Credits • Next Episode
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

      {tapRipple && (
        <div className={`player-tap-ripple ${tapRipple}`}>
          {tapRipple === 'left' ? '-10s' : '+10s'}
        </div>
      )}

      {isBuffering && (
        <div className="player-buffering">
          <div className="player-spinner" />
          <div className="player-buffering-text">
            {transcoded ? 'Preparing stream...' : 'Loading...'}
          </div>
        </div>
      )}

      {toast && <div className="player-toast">{toast}</div>}

      <div
        className={`player-top-bar ${!showUi && isPlaying && !isBuffering ? 'player-hidden-ui' : ''}`}
        onClick={(e) => e.stopPropagation()}
      >
        <button className="player-btn" onClick={handleClose} title="Stop & Go Back">
          <ArrowLeft size={22} />
          <span style={{ fontWeight: 600, fontSize: 16 }}>{displayTitle}</span>
        </button>

        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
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
          {isElectron() && isOnlineMedia && (
            <button
              className="player-btn"
              onClick={handleDownloadOffline}
              disabled={downloadPct !== null && downloadPct < 100}
              title="Download for Offline Viewing"
              style={{
                background: 'rgba(255,255,255,0.12)',
                border: '1px solid rgba(255,255,255,0.22)',
                padding: '5px 12px',
                borderRadius: 999,
                fontSize: 12,
                fontWeight: 700,
                color: downloadPct === 100 ? '#46d369' : '#fff',
                display: 'inline-flex',
                alignItems: 'center',
                gap: 6,
              }}
            >
              <Download size={13} />
              <span>
                {downloadPct === 100
                  ? 'Downloaded'
                  : downloadPct !== null
                    ? `${downloadPct}%`
                    : 'Download'}
              </span>
            </button>
          )}
          <button
            className="player-btn"
            onClick={handleClose}
            title="Stop Playback"
            style={{
              background: 'rgba(229,9,20,0.22)',
              border: '1px solid rgba(229,9,20,0.55)',
              padding: '5px 12px',
              borderRadius: 999,
              fontSize: 12,
              fontWeight: 700,
              color: '#fff',
            }}
          >
            Stop
          </button>
        </div>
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

            <button
              className="player-btn"
              onClick={() => setCoverFit((c) => !c)}
              title={coverFit ? 'Fit Screen' : 'Fill Screen (Zoom)'}
            >
              <Scan size={18} color={coverFit ? '#e50914' : 'white'} />
            </button>

            <div style={{ position: 'relative' }} onClick={(e) => e.stopPropagation()}>
              <button
                className="player-btn"
                onClick={() => {
                  setShowQualityMenu((q) => !q);
                  setShowAudioMenu(false);
                  setShowSubMenu(false);
                }}
                title="Stream Quality"
              >
                <span style={{ fontSize: 12, fontWeight: 700, color: quality !== 'original' ? '#e50914' : 'white' }}>
                  {quality === 'original' ? 'HD' : `${quality}p`}
                </span>
              </button>
              {showQualityMenu && (
                <div
                  style={{
                    position: 'absolute',
                    bottom: 42,
                    right: 0,
                    background: '#1c1c1c',
                    border: '1px solid rgba(255,255,255,0.15)',
                    borderRadius: 8,
                    padding: 6,
                    minWidth: 130,
                    zIndex: 20,
                  }}
                >
                  {media.versions && media.versions.length > 1 && (
                    <div style={{ borderBottom: '1px solid rgba(255,255,255,0.12)', marginBottom: 4, paddingBottom: 4 }}>
                      <div style={{ fontSize: 10.5, color: '#888', padding: '2px 10px', textTransform: 'uppercase' }}>
                        Source Version
                      </div>
                      {media.versions.map((ver) => {
                        const h = ver.height ?? 0;
                        const label = h >= 2000 ? '4K (2160p)' : h >= 1000 ? '1080p' : h >= 700 ? '720p' : h >= 400 ? '480p' : 'HD';
                        const isActive = ver.id === media.id;
                        return (
                          <div
                            key={ver.id}
                            style={{
                              padding: '6px 10px',
                              fontSize: 13,
                              cursor: 'pointer',
                              borderRadius: 4,
                              color: isActive ? '#e50914' : '#e5e5e5',
                              fontWeight: isActive ? 700 : 400,
                            }}
                            onClick={() => {
                              setShowQualityMenu(false);
                              if (!isActive) {
                                onSelectMedia({ ...ver, versions: media.versions, position: currentTime });
                              }
                            }}
                          >
                            {label}
                          </div>
                        );
                      })}
                    </div>
                  )}
                  {(['original', '720', '480'] as const).map((qOpt) => (
                    <div
                      key={qOpt}
                      style={{
                        padding: '6px 10px',
                        fontSize: 13,
                        cursor: 'pointer',
                        borderRadius: 4,
                        background: quality === qOpt ? '#e50914' : 'transparent',
                      }}
                      onClick={() => {
                        setStreamOffset(Math.floor(currentTime));
                        setIsBuffering(true);
                        setQuality(qOpt);
                        setShowQualityMenu(false);
                      }}
                    >
                      {qOpt === 'original' ? 'Original' : `${qOpt}p (Data Saver)`}
                    </div>
                  ))}
                </div>
              )}
            </div>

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
                            saveSeriesTrackPref({ audioTrack: tr });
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
                      saveSeriesTrackPref({ subTrackId: 'off' });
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
                        saveSeriesTrackPref({ subTrackId: sub.id });
                        setShowSubMenu(false);
                      }}
                    >
                      {sub.label}
                    </div>
                  ))}

                  <div
                    style={{
                      display: 'flex',
                      flexDirection: 'column',
                      gap: 6,
                      marginTop: 6,
                      paddingTop: 6,
                      borderTop: '1px solid rgba(255,255,255,0.12)',
                      fontSize: 11.5,
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                      <span style={{ color: '#b3b3b3' }}>Size</span>
                      <div style={{ display: 'flex', gap: 4 }}>
                        {(['sm', 'md', 'lg'] as const).map((sz) => (
                          <button
                            key={sz}
                            className="icon-btn"
                            style={{
                              padding: '2px 7px',
                              fontSize: 11,
                              background: subStyle.size === sz ? '#e50914' : undefined,
                            }}
                            onClick={() => updateSubStyle({ size: sz })}
                          >
                            {sz.toUpperCase()}
                          </button>
                        ))}
                      </div>
                    </div>
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                      <span style={{ color: '#b3b3b3' }}>BG</span>
                      <div style={{ display: 'flex', gap: 4 }}>
                        {(['none', 'dim', 'solid'] as const).map((bg) => (
                          <button
                            key={bg}
                            className="icon-btn"
                            style={{
                              padding: '2px 6px',
                              fontSize: 11,
                              background: subStyle.bg === bg ? '#e50914' : undefined,
                            }}
                            onClick={() => updateSubStyle({ bg })}
                          >
                            {bg}
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>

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

                  <div style={{ marginTop: 8, display: 'flex', flexDirection: 'column', gap: 6 }}>
                    <input
                      type="text"
                      value={subSearchQuery}
                      placeholder="Enter movie / series name..."
                      onChange={(e) => setSubSearchQuery(e.target.value)}
                      onClick={(e) => e.stopPropagation()}
                      onKeyDown={(e) => {
                        e.stopPropagation();
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          handleSearchOnlineSubs(subSearchQuery);
                        }
                      }}
                      style={{
                        width: '100%',
                        padding: '6px 8px',
                        fontSize: 12,
                        borderRadius: 6,
                        border: '1px solid rgba(255,255,255,0.18)',
                        background: 'rgba(0,0,0,0.5)',
                        color: '#fff',
                        outline: 'none',
                        boxSizing: 'border-box',
                      }}
                    />
                    <button
                      className="icon-btn"
                      style={{
                        width: '100%',
                        justifyContent: 'center',
                        fontSize: 12,
                        padding: '6px 8px',
                      }}
                      onClick={() => handleSearchOnlineSubs()}
                      disabled={searchingSubs}
                    >
                      <Search size={13} />
                      <span>{searchingSubs ? 'Searching...' : 'Search Online Subtitles'}</span>
                    </button>
                  </div>

                  {onlineSubs && (
                    <div
                      style={{
                        marginTop: 8,
                        maxHeight: 150,
                        overflowY: 'auto',
                        borderTop: '1px solid rgba(255,255,255,0.12)',
                        paddingTop: 6,
                      }}
                    >
                      {onlineSubs.length === 0 ? (
                        <div style={{ fontSize: 11, color: '#999', padding: 4 }}>
                          No online subtitles found. Edit the name above and search again.
                        </div>
                      ) : (
                        onlineSubs.map((os) => (
                          <div
                            key={os.id}
                            style={{
                              padding: '5px 8px',
                              fontSize: 11.5,
                              cursor: 'pointer',
                              borderRadius: 4,
                              whiteSpace: 'nowrap',
                              overflow: 'hidden',
                              textOverflow: 'ellipsis',
                            }}
                            onClick={() => handleAttachOnlineSub(os)}
                            title={os.fileName}
                          >
                            [{os.lang.toUpperCase()}] {os.fileName}
                          </div>
                        ))
                      )}
                    </div>
                  )}

                  <button
                    className="icon-btn"
                    style={{
                      width: '100%',
                      justifyContent: 'center',
                      marginTop: 6,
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

            <button
              className="player-btn"
              onClick={cycleUpscaleMode}
              title={`GPU AI Upscale: ${upscaleMode === 'off'
                  ? 'Off'
                  : upscaleMode === 'balanced'
                    ? 'Balanced (CAS)'
                    : 'Anime4K Sharp'
                }`}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 4,
                color: upscaleMode === 'off' ? '#ffffff' : '#38bdf8',
              }}
            >
              <Sparkles size={17} />
              {upscaleMode !== 'off' && (
                <span style={{ fontSize: 11, fontWeight: 700 }}>
                  {upscaleMode === 'anime' ? '4K+' : 'HD+'}
                </span>
              )}
            </button>

            {document.pictureInPictureEnabled && (
              <button className="player-btn" onClick={togglePiP} title="Picture-in-Picture">
                <PictureInPicture2 size={18} />
              </button>
            )}

            <button className="player-btn" onClick={toggleFullscreen} title="Fullscreen (F)">
              {isFullscreen ? <Minimize size={20} /> : <Maximize size={20} />}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
