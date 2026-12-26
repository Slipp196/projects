import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown } from 'lucide-react';
import Hls from 'hls.js';
import { LocalBeatEngine, SPECTRUM_BANDS } from './audio/beatEngine';
import { BlackFabricCanvas } from './components/BlackFabricCanvas';
import type { LiveAudioRefs } from './components/BlackFabricCanvas';
import { DynamicIsland } from './components/DynamicIsland';
import { PageLoader } from './components/PageLoader';
import { ProjectShowcase, VertexLogo } from './components/ProjectShowcase';
import { SoundCloudPlayer } from './components/SoundCloudPlayer';
import type {
  RepeatMode,
  SoundCloudFeedResponse,
  SoundCloudPlaylist,
  SoundCloudProfile,
  SoundCloudTrack,
  SortMode,
} from './types/soundcloud';

const DEFAULT_AVATAR_URL = '/assets/aistudio/9a4c33b553903ceb573ababd77fd718a_23855cd7.jpg';
const DEFAULT_BANNER_URL = '/assets/aistudio/edbb59a9c1ffeaf7db2bfe2a8c75268c_30ee0617.jpg';
const VOLUME_STORAGE_KEY = 'slipp_volume_v1';
const SHUFFLE_STORAGE_KEY = 'slipp_shuffle_v1';
const REPEAT_STORAGE_KEY = 'slipp_repeat_v1';

const BACKLIGHT_PALETTE: Array<[number, number, number]> = [
  [0.86, 0.88, 0.94],
  [0.94, 0.84, 0.74],
  [0.74, 0.82, 0.96],
  [0.92, 0.78, 0.84],
  [0.76, 0.9, 0.86],
];

function readStoredVolume(): number {
  try {
    const raw = Number(localStorage.getItem(VOLUME_STORAGE_KEY));
    if (Number.isFinite(raw) && raw >= 0 && raw <= 1) return raw;
  } catch {
    // Ignore storage access errors
  }
  return 0.75;
}

function readStoredShuffle(): boolean {
  try {
    return localStorage.getItem(SHUFFLE_STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}

function readStoredRepeat(): RepeatMode {
  try {
    const val = localStorage.getItem(REPEAT_STORAGE_KEY);
    if (val === 'all' || val === 'one' || val === 'off') return val;
  } catch {
    // Ignore storage access errors
  }
  return 'all';
}

function extractArtworkTint(
  url: string,
  fallback: [number, number, number],
  onReady: (rgb: [number, number, number]) => void,
) {
  const img = new Image();
  img.crossOrigin = 'anonymous';
  img.referrerPolicy = 'no-referrer';
  img.onload = () => {
    try {
      const c = document.createElement('canvas');
      c.width = 16;
      c.height = 16;
      const ctx = c.getContext('2d');
      if (!ctx) {
        onReady(fallback);
        return;
      }
      ctx.drawImage(img, 0, 0, 16, 16);
      const data = ctx.getImageData(0, 0, 16, 16).data;
      let rSum = 0;
      let gSum = 0;
      let bSum = 0;
      let weight = 0;
      for (let i = 0; i < data.length; i += 4) {
        const r = data[i];
        const g = data[i + 1];
        const b = data[i + 2];
        const lum = (r + g + b) / 3;
        const sat = Math.max(r, g, b) - Math.min(r, g, b);
        const w = 0.25 + (lum / 255) * 0.65 + (sat / 255) * 1.4;
        rSum += r * w;
        gSum += g * w;
        bSum += b * w;
        weight += w;
      }
      if (weight <= 0) {
        onReady(fallback);
        return;
      }
      const nr = Math.min(1, Math.max(0.45, ((rSum / weight) / 255) * 1.25));
      const ng = Math.min(1, Math.max(0.45, ((gSum / weight) / 255) * 1.25));
      const nb = Math.min(1, Math.max(0.45, ((bSum / weight) / 255) * 1.25));
      onReady([nr, ng, nb]);
    } catch {
      onReady(fallback);
    }
  };
  img.onerror = () => onReady(fallback);
  img.src = url;
}

export default function App() {
  const [profile, setProfile] = useState<SoundCloudProfile | null>(null);
  const [tracks, setTracks] = useState<SoundCloudTrack[]>([]);
  const [playlists, setPlaylists] = useState<SoundCloudPlaylist[]>([]);
  const [selectedPlaylistId, setSelectedPlaylistId] = useState<number | null>(null);
  const [sortMode, setSortMode] = useState<SortMode>('newest');
  const [searchQuery, setSearchQuery] = useState('');
  const [isLoading, setIsLoading] = useState(true);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [fetchError, setFetchError] = useState<string | null>(null);

  const [currentTrack, setCurrentTrack] = useState<SoundCloudTrack | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [isBuffering, setIsBuffering] = useState(false);
  const [playbackError, setPlaybackError] = useState<string | null>(null);
  const [failedTrackId, setFailedTrackId] = useState<number | null>(null);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [bufferedRatio, setBufferedRatio] = useState(0);
  const [volume, setVolume] = useState<number>(readStoredVolume);
  const [isMuted, setIsMuted] = useState(false);
  const [isShuffle, setIsShuffle] = useState<boolean>(readStoredShuffle);
  const [repeatMode, setRepeatMode] = useState<RepeatMode>(readStoredRepeat);
  const [accentCss, setAccentCss] = useState<string>('rgba(220, 224, 240, 0.58)');

  const audioRef = useRef<HTMLAudioElement | null>(null);
  const hlsRef = useRef<Hls | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const sourceNodeRef = useRef<MediaElementAudioSourceNode | null>(null);
  const heroInnerRef = useRef<HTMLDivElement | null>(null);
  const [activeSection, setActiveSection] = useState<'player' | 'meow' | 'vertex'>('player');

  // Monotonic session token prevents stale HLS/play errors when switching tracks fast
  const loadSessionRef = useRef(0);
  const retryTimerRef = useRef<number | null>(null);
  const pendingSeekRef = useRef<number | null>(null);

  const liveAudioRef = useRef<LiveAudioRefs>({
    sub: 0,
    kick: 0,
    mid: 0,
    high: 0,
    energy: 0,
    kickCount: 0,
    spectrum: new Float32Array(SPECTRUM_BANDS),
  });
  const beatEngineRef = useRef<LocalBeatEngine>(new LocalBeatEngine());
  const pulseOriginRef = useRef<[number, number]>([0.32, 0.56]);
  const accentTintRef = useRef<[number, number, number]>(BACKLIGHT_PALETTE[0]);

  const loadFeed = useCallback(async (forceRefresh = false) => {
    if (forceRefresh) {
      setIsRefreshing(true);
    } else {
      setIsLoading(true);
      setFetchError(null);
    }

    try {
      const url = forceRefresh ? '/api/soundcloud/profile?refresh=1' : '/api/soundcloud/profile';
      const res = await fetch(url);
      if (!res.ok) {
        const body = await res.json().catch(() => null);
        throw new Error(body?.error || 'Не удалось подключиться к SoundCloud.');
      }
      const data = (await res.json()) as SoundCloudFeedResponse;
      setProfile(data.profile);
      setTracks(data.tracks);
      setPlaylists(Array.isArray(data.playlists) ? data.playlists : []);
      setFetchError(null);

      if (data.tracks.length > 0) {
        setCurrentTrack((prev) => prev ?? data.tracks[0]);
      }
    } catch (err) {
      setFetchError(err instanceof Error ? err.message : 'Ошибка загрузки плейлиста.');
    } finally {
      setIsLoading(false);
      setIsRefreshing(false);
    }
  }, []);

  useEffect(() => {
    void loadFeed(false);
  }, [loadFeed]);

  // Derived filtered + sorted playlist
  const displayTracks = useMemo(() => {
    let list = tracks;

    if (selectedPlaylistId !== null) {
      const pl = playlists.find((p) => p.id === selectedPlaylistId);
      if (pl) {
        const map = new Map(tracks.map((t) => [t.id, t]));
        list = pl.trackIds
          .map((id) => map.get(id))
          .filter((t): t is SoundCloudTrack => Boolean(t));
      }
    }

    const q = searchQuery.trim().toLowerCase();
    if (q) {
      list = list.filter(
        (t) =>
          t.title.toLowerCase().includes(q) ||
          t.artist.toLowerCase().includes(q),
      );
    }

    if (sortMode === 'popular') {
      return [...list].sort((a, b) => b.playbackCount - a.playbackCount);
    }
    if (sortMode === 'title') {
      return [...list].sort((a, b) => a.title.localeCompare(b.title, 'ru'));
    }
    return list;
  }, [tracks, playlists, selectedPlaylistId, searchQuery, sortMode]);

  // Update artwork halo tint smoothly when active track changes
  useEffect(() => {
    if (!currentTrack) return;
    const idx = tracks.findIndex((t) => t.id === currentTrack.id);
    const fallback =
      BACKLIGHT_PALETTE[Math.abs(idx >= 0 ? idx : currentTrack.id) % BACKLIGHT_PALETTE.length];
    const applyTint = (rgb: [number, number, number]) => {
      accentTintRef.current = rgb;
      setAccentCss(
        `rgba(${Math.round(rgb[0] * 255)}, ${Math.round(rgb[1] * 255)}, ${Math.round(rgb[2] * 255)}, 0.62)`,
      );
    };
    if (currentTrack.artworkUrl) {
      extractArtworkTint(currentTrack.artworkUrl, fallback, applyTint);
    } else {
      applyTint(fallback);
    }
  }, [currentTrack, tracks]);

  // Sync browser tab title with current track
  useEffect(() => {
    if (currentTrack && isPlaying) {
      document.title = `${currentTrack.title} · slipp`;
    } else {
      document.title = 'slipp';
    }
  }, [currentTrack, isPlaying]);

  const ensureAudioAnalyser = useCallback(() => {
    const audio = audioRef.current;
    if (!audio) return;
    if (!audioCtxRef.current) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return;
      try {
        const ctx = new AudioCtx();
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 2048;
        analyser.smoothingTimeConstant = 0.45;
        const source = ctx.createMediaElementSource(audio);
        source.connect(analyser);
        analyser.connect(ctx.destination);
        audioCtxRef.current = ctx;
        analyserRef.current = analyser;
        sourceNodeRef.current = source;
      } catch {
        // Ignore if browser disallows audio graph creation
      }
    }
    if (audioCtxRef.current?.state === 'suspended') {
      void audioCtxRef.current.resume().catch(() => undefined);
    }
  }, []);

  // Run high-res 64-band local DSP audio engine every frame
  useEffect(() => {
    let rafId = 0;
    const engine = beatEngineRef.current;

    const sample = (nowMs: number) => {
      const m = engine.update(analyserRef.current, isPlaying, nowMs);
      const ref = liveAudioRef.current;
      ref.sub = m.sub;
      ref.kick = m.kick;
      ref.mid = m.mid;
      ref.high = m.high;
      ref.energy = m.energy;
      ref.spectrum = m.spectrum;
      if (m.kickFired) {
        ref.kickCount += 1;
      }
      rafId = requestAnimationFrame(sample);
    };
    rafId = requestAnimationFrame(sample);
    return () => cancelAnimationFrame(rafId);
  }, [isPlaying]);

  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;
    audio.volume = isMuted ? 0 : volume;
  }, [volume, isMuted]);

  const clearPendingRetry = useCallback(() => {
    if (retryTimerRef.current !== null) {
      window.clearTimeout(retryTimerRef.current);
      retryTimerRef.current = null;
    }
  }, []);

  const attachAndPlayTrack = useCallback(
    async (
      track: SoundCloudTrack,
      autoPlay: boolean,
      options?: { resumeTime?: number; forceFresh?: boolean; reloadCount?: number },
    ) => {
      const audio = audioRef.current;
      if (!audio) return;

      const sessionId = ++loadSessionRef.current;
      clearPendingRetry();

      const resumeTime = options?.resumeTime ?? 0;
      const forceFresh = options?.forceFresh ?? false;
      const reloadCount = options?.reloadCount ?? 0;

      if (resumeTime <= 0) {
        setCurrentTime(0);
        setBufferedRatio(0);
        setDuration(track.durationMs / 1000);
        beatEngineRef.current.reset();
        pendingSeekRef.current = null;
      } else {
        pendingSeekRef.current = resumeTime;
      }

      setPlaybackError(null);
      setFailedTrackId(null);

      if (hlsRef.current) {
        hlsRef.current.destroy();
        hlsRef.current = null;
      }

      const streamUrl = forceFresh
        ? `/api/soundcloud/hls/${track.id}?fresh=1&t=${Date.now()}`
        : `/api/soundcloud/hls/${track.id}`;
      setIsBuffering(autoPlay);

      const safePlay = async () => {
        if (sessionId !== loadSessionRef.current) return;
        ensureAudioAnalyser();
        try {
          await audio.play();
        } catch (err) {
          if (sessionId !== loadSessionRef.current) return;
          if (err instanceof DOMException && err.name === 'AbortError') {
            return;
          }
          setIsPlaying(false);
          setIsBuffering(false);
          if (err instanceof DOMException && err.name === 'NotAllowedError') {
            setPlaybackError('Нажми Play ещё раз для запуска.');
          } else {
            setFailedTrackId(track.id);
            setPlaybackError('Не удалось включить трек.');
          }
        }
      };

      if (Hls.isSupported()) {
        const hls = new Hls({
          enableWorker: false,
          lowLatencyMode: false,
          maxBufferLength: 35,
          maxMaxBufferLength: 90,
          backBufferLength: 30,
          startFragPrefetch: true,
          manifestLoadingTimeOut: 15000,
          manifestLoadingMaxRetry: 3,
          manifestLoadingRetryDelay: 500,
          levelLoadingMaxRetry: 3,
          fragLoadingTimeOut: 15000,
          fragLoadingMaxRetry: 4,
          fragLoadingRetryDelay: 500,
        });
        hlsRef.current = hls;

        let networkRetries = 0;
        let mediaRetries = 0;

        hls.on(Hls.Events.MANIFEST_PARSED, () => {
          if (sessionId !== loadSessionRef.current) return;
          if (pendingSeekRef.current !== null && pendingSeekRef.current > 0) {
            try {
              audio.currentTime = pendingSeekRef.current;
            } catch {
              // Ignore seek before ready
            }
            pendingSeekRef.current = null;
          }
          if (autoPlay) {
            void safePlay();
          }
        });

        hls.on(Hls.Events.ERROR, (_event, data) => {
          if (sessionId !== loadSessionRef.current) return;
          if (!data.fatal) return;

          if (data.type === Hls.ErrorTypes.NETWORK_ERROR) {
            networkRetries += 1;
            const savedPos = Number.isFinite(audio.currentTime) ? audio.currentTime : resumeTime;

            if (networkRetries <= 2) {
              setIsBuffering(true);
              retryTimerRef.current = window.setTimeout(() => {
                if (sessionId !== loadSessionRef.current || hlsRef.current !== hls) return;
                hls.startLoad(savedPos > 0 ? savedPos : -1);
              }, 450 * networkRetries);
              return;
            }

            // If segments/manifest expired, re-resolve a completely fresh manifest once
            if (reloadCount < 1) {
              setIsBuffering(true);
              retryTimerRef.current = window.setTimeout(() => {
                if (sessionId !== loadSessionRef.current) return;
                void attachAndPlayTrack(track, true, {
                  resumeTime: savedPos,
                  forceFresh: true,
                  reloadCount: reloadCount + 1,
                });
              }, 350);
              return;
            }
          } else if (data.type === Hls.ErrorTypes.MEDIA_ERROR) {
            mediaRetries += 1;
            if (mediaRetries === 1) {
              hls.recoverMediaError();
              return;
            }
            if (mediaRetries === 2) {
              hls.swapAudioCodec();
              hls.recoverMediaError();
              return;
            }
          }

          setIsBuffering(false);
          setIsPlaying(false);
          setFailedTrackId(track.id);
          setPlaybackError('Сбой потока. Повтори или включи следующий.');
          hls.destroy();
          if (hlsRef.current === hls) hlsRef.current = null;
        });

        hls.loadSource(streamUrl);
        hls.attachMedia(audio);
      } else if (audio.canPlayType('application/vnd.apple.mpegurl')) {
        audio.src = streamUrl;
        audio.load();
        if (pendingSeekRef.current !== null && pendingSeekRef.current > 0) {
          audio.addEventListener(
            'loadedmetadata',
            () => {
              if (sessionId !== loadSessionRef.current) return;
              if (pendingSeekRef.current !== null) {
                audio.currentTime = pendingSeekRef.current;
                pendingSeekRef.current = null;
              }
            },
            { once: true },
          );
        }
        if (autoPlay) {
          void safePlay();
        }
      } else {
        setIsBuffering(false);
        setFailedTrackId(track.id);
        setPlaybackError('Браузер не поддерживает потоковое аудио HLS.');
      }
    },
    [ensureAudioAnalyser, clearPendingRetry],
  );

  const handleSelectTrack = useCallback(
    (track: SoundCloudTrack) => {
      if (currentTrack?.id === track.id) {
        const audio = audioRef.current;
        if (!audio) return;
        if (isPlaying) {
          audio.pause();
          return;
        }
        if (failedTrackId === track.id || (!hlsRef.current && !audio.src)) {
          void attachAndPlayTrack(track, true, { forceFresh: true });
          return;
        }
        ensureAudioAnalyser();
        void audio.play().catch((err) => {
          if (err instanceof DOMException && err.name === 'AbortError') return;
          void attachAndPlayTrack(track, true, { forceFresh: true });
        });
        return;
      }
      setCurrentTrack(track);
      void attachAndPlayTrack(track, true);
    },
    [currentTrack, isPlaying, failedTrackId, attachAndPlayTrack, ensureAudioAnalyser],
  );

  const handleTogglePlay = useCallback(() => {
    if (!currentTrack) return;
    handleSelectTrack(currentTrack);
  }, [currentTrack, handleSelectTrack]);

  const handleRetryTrack = useCallback(() => {
    if (!currentTrack) return;
    const savedPos =
      audioRef.current && Number.isFinite(audioRef.current.currentTime)
        ? audioRef.current.currentTime
        : 0;
    void attachAndPlayTrack(currentTrack, true, { resumeTime: savedPos, forceFresh: true });
  }, [currentTrack, attachAndPlayTrack]);

  const getActiveQueue = useCallback(
    () => (displayTracks.length > 0 ? displayTracks : tracks),
    [displayTracks, tracks],
  );

  const handleStepTrack = useCallback(
    (direction: -1 | 1, fromEnded = false) => {
      const queue = getActiveQueue();
      if (queue.length === 0) return;

      if (fromEnded && repeatMode === 'one' && currentTrack) {
        void attachAndPlayTrack(currentTrack, true, { resumeTime: 0 });
        return;
      }

      const idx = currentTrack ? queue.findIndex((t) => t.id === currentTrack.id) : 0;

      if (fromEnded && repeatMode === 'off' && !isShuffle && idx === queue.length - 1) {
        setIsPlaying(false);
        return;
      }

      let nextIdx: number;
      if (isShuffle && queue.length > 1 && direction === 1) {
        do {
          nextIdx = Math.floor(Math.random() * queue.length);
        } while (nextIdx === idx);
      } else {
        nextIdx = ((idx < 0 ? 0 : idx) + direction + queue.length) % queue.length;
      }

      const nextTrack = queue[nextIdx];
      setCurrentTrack(nextTrack);
      void attachAndPlayTrack(nextTrack, true);
    },
    [getActiveQueue, repeatMode, currentTrack, isShuffle, attachAndPlayTrack],
  );

  const handleSeek = useCallback(
    (ratio: number) => {
      const audio = audioRef.current;
      if (!audio || !currentTrack) return;
      const targetDur =
        Number.isFinite(audio.duration) && audio.duration > 0
          ? audio.duration
          : currentTrack.durationMs / 1000;
      if (targetDur <= 0) return;

      const nextTime = targetDur * Math.max(0, Math.min(1, ratio));
      if (audio.readyState >= 1 && (hlsRef.current || audio.src)) {
        try {
          audio.currentTime = nextTime;
        } catch {
          pendingSeekRef.current = nextTime;
        }
      } else {
        pendingSeekRef.current = nextTime;
      }
      setCurrentTime(nextTime);
    },
    [currentTrack],
  );

  const handleVolumeChange = useCallback((val: number) => {
    setVolume(val);
    setIsMuted(val === 0);
    try {
      localStorage.setItem(VOLUME_STORAGE_KEY, String(val));
    } catch {
      // Ignore storage errors
    }
  }, []);

  const handleToggleShuffle = useCallback(() => {
    setIsShuffle((prev) => {
      const next = !prev;
      try {
        localStorage.setItem(SHUFFLE_STORAGE_KEY, next ? '1' : '0');
      } catch {
        // Ignore storage errors
      }
      return next;
    });
  }, []);

  const handleCycleRepeat = useCallback(() => {
    setRepeatMode((prev) => {
      const next: RepeatMode = prev === 'off' ? 'all' : prev === 'all' ? 'one' : 'off';
      try {
        localStorage.setItem(REPEAT_STORAGE_KEY, next);
      } catch {
        // Ignore storage errors
      }
      return next;
    });
  }, []);

  const handleCycleSort = useCallback(() => {
    setSortMode((prev) => (prev === 'newest' ? 'popular' : prev === 'popular' ? 'title' : 'newest'));
  }, []);

  // Keyboard shortcuts (Space = Play/Pause, M = Mute) when not typing
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName?.toLowerCase();
      if (tag === 'input' || tag === 'textarea' || tag === 'select' || target?.isContentEditable) {
        return;
      }
      if (e.code === 'Space' && tag !== 'button' && tag !== 'a') {
        if (currentTrack) {
          e.preventDefault();
          handleTogglePlay();
        }
      } else if (e.key === 'm' || e.key === 'M' || e.key === 'ь' || e.key === 'Ь') {
        setIsMuted((m) => !m);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [currentTrack, handleTogglePlay]);

  // OS MediaSession integration (hardware media keys / lock screen artwork)
  useEffect(() => {
    if (!('mediaSession' in navigator) || !currentTrack) return;
    try {
      navigator.mediaSession.metadata = new MediaMetadata({
        title: currentTrack.title,
        artist: currentTrack.artist,
        album: 'slipp',
        artwork: currentTrack.artworkUrl
          ? [{ src: currentTrack.artworkUrl, sizes: '500x500', type: 'image/jpeg' }]
          : [],
      });
      navigator.mediaSession.setActionHandler('play', () => handleTogglePlay());
      navigator.mediaSession.setActionHandler('pause', () => audioRef.current?.pause());
      navigator.mediaSession.setActionHandler('previoustrack', () => handleStepTrack(-1));
      navigator.mediaSession.setActionHandler('nexttrack', () => handleStepTrack(1));
    } catch {
      // Ignore unsupported MediaSession actions
    }
  }, [currentTrack, handleTogglePlay, handleStepTrack]);

  // Audio element events
  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;

    const updateBuffered = () => {
      const dur =
        Number.isFinite(audio.duration) && audio.duration > 0
          ? audio.duration
          : currentTrack
            ? currentTrack.durationMs / 1000
            : 0;
      if (dur <= 0 || audio.buffered.length === 0) {
        setBufferedRatio(0);
        return;
      }
      const cur = audio.currentTime || 0;
      let end = 0;
      for (let i = 0; i < audio.buffered.length; i++) {
        if (audio.buffered.start(i) <= cur + 1 && audio.buffered.end(i) > end) {
          end = audio.buffered.end(i);
        }
      }
      if (end === 0) {
        end = audio.buffered.end(audio.buffered.length - 1);
      }
      setBufferedRatio(Math.min(1, end / dur));
    };

    const onPlay = () => {
      if (audioCtxRef.current?.state === 'suspended') {
        void audioCtxRef.current.resume().catch(() => undefined);
      }
      setIsPlaying(true);
      setIsBuffering(false);
    };
    const onPause = () => setIsPlaying(false);
    const onWaiting = () => setIsBuffering(true);
    const onPlaying = () => {
      setIsPlaying(true);
      setIsBuffering(false);
      setPlaybackError(null);
      setFailedTrackId(null);
    };
    const onTimeUpdate = () => {
      setCurrentTime(audio.currentTime || 0);
      updateBuffered();
    };
    const onProgress = () => updateBuffered();
    const onDurationChange = () => {
      if (Number.isFinite(audio.duration) && audio.duration > 0) {
        setDuration(audio.duration);
        updateBuffered();
      }
    };
    const onEnded = () => handleStepTrack(1, true);

    audio.addEventListener('play', onPlay);
    audio.addEventListener('pause', onPause);
    audio.addEventListener('waiting', onWaiting);
    audio.addEventListener('playing', onPlaying);
    audio.addEventListener('timeupdate', onTimeUpdate);
    audio.addEventListener('progress', onProgress);
    audio.addEventListener('durationchange', onDurationChange);
    audio.addEventListener('ended', onEnded);

    return () => {
      audio.removeEventListener('play', onPlay);
      audio.removeEventListener('pause', onPause);
      audio.removeEventListener('waiting', onWaiting);
      audio.removeEventListener('playing', onPlaying);
      audio.removeEventListener('timeupdate', onTimeUpdate);
      audio.removeEventListener('progress', onProgress);
      audio.removeEventListener('durationchange', onDurationChange);
      audio.removeEventListener('ended', onEnded);
    };
  }, [handleStepTrack, currentTrack]);

  useEffect(() => {
    return () => {
      clearPendingRetry();
      if (hlsRef.current) {
        hlsRef.current.destroy();
        hlsRef.current = null;
      }
      if (audioCtxRef.current) {
        void audioCtxRef.current.close().catch(() => undefined);
      }
    };
  }, [clearPendingRetry]);

  // Smooth compositor-only scroll transition for the music hero stage & active rail indicator
  useEffect(() => {
    const prefersReducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    let rafId = 0;

    const updateScrollFx = () => {
      rafId = 0;
      const vh = Math.max(1, window.innerHeight);
      const y = window.scrollY;
      const p = Math.max(0, Math.min(1, y / (vh * 0.85)));

      const meowEl = document.getElementById('meow');
      const vertexEl = document.getElementById('vertex');
      if (vertexEl && vertexEl.getBoundingClientRect().top <= vh * 0.55) {
        setActiveSection('vertex');
      } else if (meowEl && meowEl.getBoundingClientRect().top <= vh * 0.62) {
        setActiveSection('meow');
      } else {
        setActiveSection('player');
      }

      const hero = heroInnerRef.current;
      if (hero && !prefersReducedMotion) {
        const opacity = 1 - p * 0.28;
        hero.style.opacity = opacity.toFixed(3);
      }
    };

    const onScroll = () => {
      if (!rafId) rafId = requestAnimationFrame(updateScrollFx);
    };

    updateScrollFx();
    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', onScroll, { passive: true });
    return () => {
      if (rafId) cancelAnimationFrame(rafId);
      window.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', onScroll);
    };
  }, []);

  const scrollToSection = useCallback((section: 'player' | 'meow' | 'vertex') => {
    if (section === 'player') {
      window.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }
    const target = document.getElementById(section);
    target?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }, []);

  const effectiveDuration =
    duration > 0 ? duration : currentTrack ? currentTrack.durationMs / 1000 : 0;
  const progress =
    effectiveDuration > 0 ? Math.min(1, Math.max(0, currentTime / effectiveDuration)) : 0;

  return (
    <div className="relative min-h-screen w-full overflow-x-hidden">
      {/* Fast minimal intro veil revealing the live silk fabric */}
      <PageLoader />

      {/* Interactive sheer black woven WebGL fabric revealing fixed banner underneath */}
      <BlackFabricCanvas
        liveAudioRef={liveAudioRef}
        pulseOriginRef={pulseOriginRef}
        accentTintRef={accentTintRef}
        bannerUrl={DEFAULT_BANNER_URL}
        bannerVisibility={0.72}
      />

      {/* Top center floating Dynamic Island */}
      <DynamicIsland
        nickname="slipp"
        avatarUrl={DEFAULT_AVATAR_URL}
        currentTrack={currentTrack}
        isPlaying={isPlaying}
        isBuffering={isBuffering}
        progress={progress}
        accentColorCss={accentCss}
        onTogglePlay={handleTogglePlay}
        onNext={() => handleStepTrack(1)}
      />

      {/* Minimal vertical section indicator on wide screens */}
      <nav
        aria-label="Разделы"
        className="hidden xl:flex fixed right-6 top-1/2 -translate-y-1/2 z-20 flex-col items-center gap-3 pointer-events-auto"
      >
        <button
          type="button"
          onClick={() => scrollToSection('player')}
          aria-label="Плеер"
          title="Плеер"
          className="group p-1.5 cursor-pointer"
        >
          <span
            className={`block w-[3px] rounded-full transition-[height,background-color,opacity] duration-300 ${
              activeSection === 'player'
                ? 'h-7 bg-white'
                : 'h-3.5 bg-white/30 group-hover:bg-white/60'
            }`}
          />
        </button>
        <button
          type="button"
          onClick={() => scrollToSection('meow')}
          aria-label="MEOW"
          title="MEOW"
          className="group p-1.5 cursor-pointer"
        >
          <span
            className={`block w-[3px] rounded-full transition-[height,background-color,opacity] duration-300 ${
              activeSection === 'meow'
                ? 'h-7 bg-white'
                : 'h-3.5 bg-white/30 group-hover:bg-white/60'
            }`}
          />
        </button>
        <button
          type="button"
          onClick={() => scrollToSection('vertex')}
          aria-label="VERTEX"
          title="VERTEX"
          className="group p-1.5 cursor-pointer"
        >
          <span
            className={`block w-[3px] rounded-full transition-[height,background-color,opacity] duration-300 ${
              activeSection === 'vertex'
                ? 'h-7 bg-white'
                : 'h-3.5 bg-white/30 group-hover:bg-white/60'
            }`}
          />
        </button>
      </nav>

      {/* Clean floating islands feed; open space passes touch straight through to the fabric */}
      <main className="relative z-10 pointer-events-none">
        <div className="min-h-screen flex flex-col justify-center relative">
          <div ref={heroInnerRef} className="will-change-transform origin-center">
            <SoundCloudPlayer
              profile={profile}
              allTracksCount={tracks.length}
              displayTracks={displayTracks}
              playlists={playlists}
              selectedPlaylistId={selectedPlaylistId}
              onSelectPlaylist={setSelectedPlaylistId}
              sortMode={sortMode}
              onCycleSort={handleCycleSort}
              searchQuery={searchQuery}
              onSearchChange={setSearchQuery}
              isLoading={isLoading}
              isRefreshing={isRefreshing}
              error={fetchError}
              onRefresh={() => void loadFeed(true)}
              currentTrack={currentTrack}
              isPlaying={isPlaying}
              isBuffering={isBuffering}
              playbackError={playbackError}
              failedTrackId={failedTrackId}
              currentTime={currentTime}
              duration={duration}
              bufferedRatio={bufferedRatio}
              volume={volume}
              isMuted={isMuted}
              isShuffle={isShuffle}
              repeatMode={repeatMode}
              liveAudioRef={liveAudioRef}
              pulseOriginRef={pulseOriginRef}
              accentColorCss={accentCss}
              onSelectTrack={handleSelectTrack}
              onTogglePlay={handleTogglePlay}
              onRetryTrack={handleRetryTrack}
              onPrev={() => handleStepTrack(-1)}
              onNext={() => handleStepTrack(1)}
              onSeek={handleSeek}
              onVolumeChange={handleVolumeChange}
              onToggleMute={() => setIsMuted((m) => !m)}
              onToggleShuffle={handleToggleShuffle}
              onCycleRepeat={handleCycleRepeat}
            />
          </div>

          {/* Subtle scroll cue to the MEOW section below */}
          <div className="hidden sm:flex justify-center pb-7 -mt-12 pointer-events-none">
            <button
              type="button"
              onClick={() => scrollToSection('meow')}
              aria-label="Листать вниз к MEOW"
              className="pointer-events-auto inline-flex items-center gap-1.5 h-8 px-3.5 rounded-full text-[11.5px] font-medium text-white/45 hover:text-white/85 hover:bg-white/[0.06] transition-colors duration-200 cursor-pointer"
            >
              <span>MEOW</span>
              <ChevronDown className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        {/* Feed block 1: MEOW browser showcase */}
        <ProjectShowcase
          id="meow"
          title="MEOW"
          tag="beta"
          version="v1.0.0"
          platform="Windows"
          description="Экспериментальный браузер для Windows с собственным интерфейсом и индивидуальным подходом к дизайну. Разрабатывается с упором на производительность, удобство и минималистичный дизайн."
          githubUrl="https://github.com/Slipp196/MEOW-browser"
          logoUrl="/assets/aistudio/dark_b4c1dd73.png"
          previewUrl="/assets/aistudio/_____6dd98795.png"
          previewAspect="1281 / 821"
          previewAlt="Интерфейс браузера MEOW v1.0.0 beta"
          glowColor="rgba(186, 192, 240, 0.14)"
          tagColorClass="text-indigo-200/80"
        />

        {/* Feed block 2: VERTEX desktop diagnostics showcase */}
        <ProjectShowcase
          id="vertex"
          title="VERTEX"
          tag="beta"
          version="v1.0.0"
          platform="Windows"
          description="Десктопное приложение для диагностики и управления Windows. Карта диска, монитор CPU/RAM/GPU/сети, список программ с управлением автозагрузкой, оценка состояния системы и разбор ошибок журнала Windows с поиском в браузере. Electron + ванильный JS, всё работает локально и офлайн."
          githubUrl="https://github.com/Slipp196/VERTEX/tree/main"
          customLogo={<VertexLogo size="md" />}
          customSmallLogo={<VertexLogo size="sm" />}
          previewUrl="/assets/aistudio/image_fdc64045.png"
          previewAspect="1920 / 1055"
          previewAlt="Интерфейс приложения VERTEX v1.0.0 beta"
          glowColor="rgba(210, 212, 222, 0.12)"
          tagColorClass="text-white/55"
          isLast
        />
      </main>

      <audio ref={audioRef} preload="none" crossOrigin="anonymous" />
    </div>
  );
}
