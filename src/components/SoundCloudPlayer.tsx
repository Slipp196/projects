import { useEffect, useRef, useState } from 'react';
import type { CSSProperties, MutableRefObject, PointerEvent as ReactPointerEvent } from 'react';
import {
  ArrowDownWideNarrow,
  ArrowUpRight,
  Disc3,
  Loader2,
  Pause,
  Play,
  RefreshCw,
  Repeat,
  Repeat1,
  RotateCw,
  Search,
  Shuffle,
  SkipBack,
  SkipForward,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import type {
  RepeatMode,
  SoundCloudPlaylist,
  SoundCloudProfile,
  SoundCloudTrack,
  SortMode,
} from '../types/soundcloud';
import type { LiveAudioRefs } from './BlackFabricCanvas';

interface SoundCloudPlayerProps {
  profile: SoundCloudProfile | null;
  allTracksCount: number;
  displayTracks: SoundCloudTrack[];
  playlists: SoundCloudPlaylist[];
  selectedPlaylistId: number | null;
  onSelectPlaylist: (id: number | null) => void;
  sortMode: SortMode;
  onCycleSort: () => void;
  searchQuery: string;
  onSearchChange: (q: string) => void;
  isLoading: boolean;
  isRefreshing: boolean;
  error: string | null;
  onRefresh: () => void;
  currentTrack: SoundCloudTrack | null;
  isPlaying: boolean;
  isBuffering: boolean;
  playbackError: string | null;
  failedTrackId: number | null;
  currentTime: number;
  duration: number;
  bufferedRatio: number;
  volume: number;
  isMuted: boolean;
  isShuffle: boolean;
  repeatMode: RepeatMode;
  liveAudioRef: MutableRefObject<LiveAudioRefs>;
  pulseOriginRef: MutableRefObject<[number, number]>;
  accentColorCss: string;
  onSelectTrack: (track: SoundCloudTrack) => void;
  onTogglePlay: () => void;
  onRetryTrack: () => void;
  onPrev: () => void;
  onNext: () => void;
  onSeek: (ratio: number) => void;
  onVolumeChange: (val: number) => void;
  onToggleMute: () => void;
  onToggleShuffle: () => void;
  onCycleRepeat: () => void;
}

function formatDuration(secondsOrMs: number, isMs = false): string {
  const totalSec = Math.max(0, Math.floor(isMs ? secondsOrMs / 1000 : secondsOrMs));
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${mins}:${secs.toString().padStart(2, '0')}`;
}

function formatCompactCount(count: number): string {
  if (count <= 0) return '';
  if (count >= 1_000_000) return `${(count / 1_000_000).toFixed(1).replace(/\.0$/, '')}M`;
  if (count >= 1_000) return `${(count / 1_000).toFixed(1).replace(/\.0$/, '')}K`;
  return String(count);
}

const SORT_LABELS: Record<SortMode, string> = {
  newest: 'Новые',
  popular: 'Топ',
  title: 'А–Я',
};

function TrackArtwork({
  src,
  title,
  className,
  iconClassName = 'w-5 h-5',
}: {
  src: string | null;
  title: string;
  className: string;
  iconClassName?: string;
}) {
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
  }, [src]);

  if (!src || failed) {
    return (
      <div
        className={`${className} flex items-center justify-center bg-[#121216] text-white/25`}
        aria-hidden="true"
      >
        <Disc3 className={iconClassName} />
      </div>
    );
  }

  return (
    <img
      src={src}
      alt={title}
      loading="lazy"
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
      className={`${className} object-cover bg-[#121216]`}
    />
  );
}

export function SoundCloudPlayer({
  profile,
  allTracksCount,
  displayTracks,
  playlists,
  selectedPlaylistId,
  onSelectPlaylist,
  sortMode,
  onCycleSort,
  searchQuery,
  onSearchChange,
  isLoading,
  isRefreshing,
  error,
  onRefresh,
  currentTrack,
  isPlaying,
  isBuffering,
  playbackError,
  failedTrackId,
  currentTime,
  duration,
  bufferedRatio,
  volume,
  isMuted,
  isShuffle,
  repeatMode,
  liveAudioRef,
  pulseOriginRef,
  accentColorCss,
  onSelectTrack,
  onTogglePlay,
  onRetryTrack,
  onPrev,
  onNext,
  onSeek,
  onVolumeChange,
  onToggleMute,
  onToggleShuffle,
  onCycleRepeat,
}: SoundCloudPlayerProps) {
  const [searchOpen, setSearchOpen] = useState(false);
  const [isDraggingSeek, setIsDraggingSeek] = useState(false);
  const [dragRatio, setDragRatio] = useState(0);
  const [hoverRatio, setHoverRatio] = useState<number | null>(null);

  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const listScrollRef = useRef<HTMLDivElement | null>(null);
  const activeRowRef = useRef<HTMLButtonElement | null>(null);
  const prevTrackIdRef = useRef<number | null>(null);

  const artworkContainerRef = useRef<HTMLDivElement | null>(null);
  const glowInnerRef = useRef<HTMLDivElement | null>(null);
  const glowOuterRef = useRef<HTMLDivElement | null>(null);
  const coverScaleRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (searchOpen) {
      searchInputRef.current?.focus();
    }
  }, [searchOpen]);

  // Gently scroll active track into view when switching songs
  useEffect(() => {
    if (!currentTrack) return;
    if (prevTrackIdRef.current !== null && prevTrackIdRef.current !== currentTrack.id) {
      activeRowRef.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    }
    prevTrackIdRef.current = currentTrack.id;
  }, [currentTrack]);

  // Reset playlist scroll to top when switching release tab or sort
  useEffect(() => {
    listScrollRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
  }, [selectedPlaylistId, sortMode]);

  // Continuously publish the album artwork center in WebGL UV coords & drive silky 60fps cover pulse
  useEffect(() => {
    let rafId = 0;
    let smoothLevel = 0;
    let smoothBeat = 0;

    const updateOrigin = () => {
      const el = artworkContainerRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      // Cancel scroll offset so the silk audio wave epicenter stays fixed instead of climbing off-screen
      const restCenterY = rect.top + window.scrollY + rect.height * 0.5;
      const cx = (rect.left + rect.width * 0.5) / Math.max(1, window.innerWidth);
      const cy = 1.0 - restCenterY / Math.max(1, window.innerHeight);
      pulseOriginRef.current = [
        Math.max(0.05, Math.min(0.95, cx)),
        Math.max(0.05, Math.min(0.95, cy)),
      ];
    };

    updateOrigin();
    window.addEventListener('resize', updateOrigin);

    const update = () => {
      const audio = liveAudioRef.current;
      smoothLevel += (audio.sub - smoothLevel) * 0.14;
      smoothBeat += (audio.kick - smoothBeat) * 0.2;

      const energy = Math.min(1, smoothLevel * 0.72 + smoothBeat * 0.52);

      if (glowInnerRef.current) {
        glowInnerRef.current.style.opacity = isPlaying ? String(0.18 + energy * 0.58) : '0';
        glowInnerRef.current.style.transform = `scale(${1 + energy * 0.18})`;
      }
      if (glowOuterRef.current) {
        glowOuterRef.current.style.opacity = isPlaying ? String(0.09 + energy * 0.38) : '0';
        glowOuterRef.current.style.transform = `scale(${1.02 + energy * 0.38})`;
      }
      if (coverScaleRef.current) {
        coverScaleRef.current.style.transform = `scale(${isPlaying ? 1 + smoothBeat * 0.022 : 1})`;
      }

      rafId = requestAnimationFrame(update);
    };

    rafId = requestAnimationFrame(update);
    return () => {
      cancelAnimationFrame(rafId);
      window.removeEventListener('resize', updateOrigin);
    };
  }, [liveAudioRef, pulseOriginRef, isPlaying]);

  const effectiveDuration =
    duration > 0 ? duration : currentTrack ? currentTrack.durationMs / 1000 : 0;
  const liveProgress =
    effectiveDuration > 0 ? Math.min(1, Math.max(0, currentTime / effectiveDuration)) : 0;
  const shownProgress = isDraggingSeek ? dragRatio : liveProgress;
  const shownTime = shownProgress * effectiveDuration;
  const volumePct = Math.round((isMuted ? 0 : volume) * 100);

  const getRatioFromEvent = (e: ReactPointerEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    return Math.max(0, Math.min(1, (e.clientX - rect.left) / Math.max(1, rect.width)));
  };

  const handleScrubPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!currentTrack || effectiveDuration <= 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    const ratio = getRatioFromEvent(e);
    setIsDraggingSeek(true);
    setDragRatio(ratio);
  };

  const handleScrubPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!currentTrack || effectiveDuration <= 0) return;
    const ratio = getRatioFromEvent(e);
    setHoverRatio(ratio);
    if (isDraggingSeek) {
      setDragRatio(ratio);
    }
  };

  const handleScrubPointerUp = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!isDraggingSeek) return;
    const ratio = getRatioFromEvent(e);
    setIsDraggingSeek(false);
    onSeek(ratio);
  };

  const activePlaylist =
    selectedPlaylistId !== null ? playlists.find((p) => p.id === selectedPlaylistId) : null;
  const countLabel =
    activePlaylist || searchQuery.trim()
      ? `${displayTracks.length} / ${allTracksCount}`
      : allTracksCount > 0
        ? String(allTracksCount)
        : '';

  const playsText = currentTrack ? formatCompactCount(currentTrack.playbackCount) : '';

  return (
    <section
      aria-label="Плеер и плейлист"
      className="w-full max-w-[960px] mx-auto px-4 sm:px-6 pt-28 pb-24 sm:pt-32 pointer-events-none"
    >
      <div className="flex flex-col lg:flex-row items-center lg:items-stretch justify-center gap-6 lg:gap-8">
        {/* Left: Sculptural Now-Playing Island */}
        <div
          className="w-full max-w-[360px] shrink-0 pointer-events-auto animate-island-in rounded-[28px] bg-[#060608]/78 border border-white/[0.11] p-5 sm:p-6 shadow-[0_30px_80px_rgba(0,0,0,0.68),inset_0_1px_0_rgba(255,255,255,0.08)] flex flex-col"
        >
          {/* Album Artwork with Live Pulsating Aura */}
          <div ref={artworkContainerRef} className="relative aspect-square w-full mb-5">
            <div
              ref={glowOuterRef}
              aria-hidden="true"
              className="pointer-events-none absolute -inset-5 rounded-[36px] opacity-0 transition-opacity duration-300"
              style={{
                background: `radial-gradient(circle, ${accentColorCss} 0%, transparent 68%)`,
              }}
            />
            <div
              ref={glowInnerRef}
              aria-hidden="true"
              className="pointer-events-none absolute -inset-1.5 rounded-[22px] opacity-0 transition-opacity duration-200"
              style={{
                background: `radial-gradient(circle, ${accentColorCss} 0%, transparent 74%)`,
              }}
            />

            <button
              type="button"
              onClick={onTogglePlay}
              disabled={!currentTrack}
              aria-label={isPlaying ? 'Поставить на паузу' : 'Включить трек'}
              className="group relative z-10 block w-full h-full rounded-2xl overflow-hidden border border-white/[0.13] bg-[#0c0c10] shadow-[0_20px_48px_rgba(0,0,0,0.62)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white/70 cursor-pointer disabled:cursor-default"
            >
              <div
                ref={coverScaleRef}
                className="w-full h-full will-change-transform"
              >
                {currentTrack ? (
                  <div key={currentTrack.id} className="w-full h-full animate-cover-in">
                    <TrackArtwork
                      src={currentTrack.artworkUrl}
                      title={currentTrack.title}
                      className="w-full h-full transition-transform duration-500 ease-[cubic-bezier(0.22,1,0.36,1)] group-hover:scale-[1.03]"
                      iconClassName="w-12 h-12"
                    />
                  </div>
                ) : (
                  <div className="w-full h-full flex items-center justify-center text-white/25">
                    {isLoading ? (
                      <div className="w-full h-full slipp-skeleton" />
                    ) : (
                      <Disc3 className="w-12 h-12" />
                    )}
                  </div>
                )}
              </div>

              {/* Subtle tactile play/pause veil on hover */}
              {currentTrack && (
                <span
                  aria-hidden="true"
                  className={`absolute inset-0 flex items-center justify-center bg-black/38 transition-opacity duration-200 ${
                    isBuffering ? 'opacity-100' : 'opacity-0 group-hover:opacity-100'
                  }`}
                >
                  <span className="w-12 h-12 rounded-full bg-black/60 border border-white/20 flex items-center justify-center text-white">
                    {isBuffering ? (
                      <Loader2 className="w-5 h-5 animate-spin" />
                    ) : isPlaying ? (
                      <Pause className="w-5 h-5 fill-current" />
                    ) : (
                      <Play className="w-5 h-5 fill-current translate-x-[1px]" />
                    )}
                  </span>
                </span>
              )}
            </button>
          </div>

          {/* Title & clean unboxed metadata */}
          <div className="min-w-0 text-center px-1 mb-5 min-h-[46px] flex flex-col justify-center">
            <h1
              key={currentTrack?.id ?? 'empty'}
              className="text-[18px] font-semibold tracking-tight text-white leading-snug truncate animate-text-in"
            >
              {currentTrack?.title || (isLoading ? 'Загрузка…' : 'Нет треков')}
            </h1>
            <div className="flex items-center justify-center gap-2 text-[12.5px] text-white/48 mt-1 min-w-0">
              <span className="truncate">{currentTrack?.artist || profile?.username || '916отрывок'}</span>
              {playsText && (
                <>
                  <span aria-hidden="true" className="text-white/25">·</span>
                  <span className="font-mono tabular-nums text-[11.5px] text-white/40 shrink-0">
                    {playsText} просл.
                  </span>
                </>
              )}
            </div>
          </div>

          {/* Interactive hairline scrubber with buffer track, drag & hover time */}
          <div className="mb-5 px-0.5">
            <div
              role="slider"
              tabIndex={currentTrack ? 0 : -1}
              aria-label="Позиция воспроизведения"
              aria-valuemin={0}
              aria-valuemax={Math.round(effectiveDuration)}
              aria-valuenow={Math.round(shownTime)}
              onPointerDown={handleScrubPointerDown}
              onPointerMove={handleScrubPointerMove}
              onPointerUp={handleScrubPointerUp}
              onPointerCancel={() => setIsDraggingSeek(false)}
              onPointerLeave={() => setHoverRatio(null)}
              onKeyDown={(e) => {
                if (!currentTrack) return;
                if (e.key === 'ArrowRight') onSeek(Math.min(1, liveProgress + 0.05));
                if (e.key === 'ArrowLeft') onSeek(Math.max(0, liveProgress - 0.05));
              }}
              className="group relative h-6 flex items-center cursor-pointer select-none touch-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white/60 rounded"
            >
              {hoverRatio !== null && effectiveDuration > 0 && (
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute -top-5 -translate-x-1/2 px-1.5 py-0.5 rounded bg-[#0c0c10] border border-white/[0.12] text-[10px] font-mono tabular-nums text-white/85 whitespace-nowrap"
                  style={{ left: `${Math.max(7, Math.min(93, hoverRatio * 100))}%` }}
                >
                  {formatDuration(hoverRatio * effectiveDuration)}
                </span>
              )}

              <div className="relative w-full h-[3.5px] group-hover:h-[4.5px] rounded-full bg-white/[0.12] overflow-hidden transition-[height] duration-150">
                {/* Buffered indicator */}
                <div
                  className="absolute inset-y-0 left-0 w-full origin-left bg-white/[0.18] transition-transform duration-300 ease-out"
                  style={{ transform: `scaleX(${Math.max(0, Math.min(1, bufferedRatio))})` }}
                />
                {/* Played line */}
                <div
                  className="absolute inset-y-0 left-0 w-full origin-left"
                  style={{
                    transform: `scaleX(${shownProgress})`,
                    background: isPlaying
                      ? `linear-gradient(to right, rgba(255,255,255,0.88), ${accentColorCss})`
                      : 'rgba(255,255,255,0.88)',
                  }}
                />
              </div>

              {/* Hover/drag handle */}
              <span
                aria-hidden="true"
                className={`pointer-events-none absolute w-3 h-3 rounded-full bg-white shadow-[0_0_12px_rgba(255,255,255,0.5)] -translate-x-1/2 transition-opacity duration-150 ${
                  isDraggingSeek ? 'opacity-100 scale-110' : 'opacity-0 group-hover:opacity-100'
                }`}
                style={{ left: `${shownProgress * 100}%` }}
              />
            </div>

            <div className="flex items-center justify-between text-[11px] font-mono tabular-nums text-white/42 mt-0.5">
              <span>{formatDuration(shownTime)}</span>
              <span>{formatDuration(effectiveDuration)}</span>
            </div>
          </div>

          {/* Balanced transport controls with Shuffle & Repeat */}
          <div className="flex items-center justify-between px-1 mb-5">
            <button
              type="button"
              onClick={onToggleShuffle}
              aria-label="Перемешивание"
              aria-pressed={isShuffle}
              title={isShuffle ? 'Перемешивание включено' : 'Перемешать треки'}
              className={`relative w-9 h-9 rounded-full flex items-center justify-center transition-[color,background-color,transform] duration-150 active:scale-90 cursor-pointer ${
                isShuffle
                  ? 'text-white bg-white/[0.10]'
                  : 'text-white/45 hover:text-white/85 hover:bg-white/[0.06]'
              }`}
            >
              <Shuffle className="w-[15px] h-[15px]" />
              {isShuffle && (
                <span
                  aria-hidden="true"
                  className="absolute bottom-1 w-1 h-1 rounded-full bg-white"
                />
              )}
            </button>

            <button
              type="button"
              onClick={onPrev}
              disabled={displayTracks.length < 2 && allTracksCount < 2}
              aria-label="Предыдущий трек"
              className="w-10 h-10 rounded-full flex items-center justify-center text-white/75 hover:text-white hover:bg-white/[0.09] active:scale-90 disabled:opacity-30 transition-[color,background-color,transform] duration-150 cursor-pointer disabled:cursor-default"
            >
              <SkipBack className="w-5 h-5 fill-current" />
            </button>

            <button
              type="button"
              onClick={onTogglePlay}
              disabled={!currentTrack}
              aria-label={isPlaying ? 'Пауза' : 'Воспроизвести'}
              className="relative w-14 h-14 rounded-full flex items-center justify-center bg-white text-[#060608] hover:bg-white/92 active:scale-95 disabled:opacity-35 transition-[transform,background-color,box-shadow] duration-150 cursor-pointer disabled:cursor-default"
              style={{
                boxShadow: isPlaying
                  ? `0 12px 34px rgba(255,255,255,0.22), 0 0 28px -4px ${accentColorCss}`
                  : '0 10px 28px rgba(255,255,255,0.16)',
              }}
            >
              {isBuffering ? (
                <Loader2 className="w-5 h-5 animate-spin" />
              ) : isPlaying ? (
                <Pause className="w-5 h-5 fill-current" />
              ) : (
                <Play className="w-5 h-5 fill-current translate-x-[1px]" />
              )}
            </button>

            <button
              type="button"
              onClick={onNext}
              disabled={displayTracks.length < 2 && allTracksCount < 2}
              aria-label="Следующий трек"
              className="w-10 h-10 rounded-full flex items-center justify-center text-white/75 hover:text-white hover:bg-white/[0.09] active:scale-90 disabled:opacity-30 transition-[color,background-color,transform] duration-150 cursor-pointer disabled:cursor-default"
            >
              <SkipForward className="w-5 h-5 fill-current" />
            </button>

            <button
              type="button"
              onClick={onCycleRepeat}
              aria-label={
                repeatMode === 'one'
                  ? 'Повтор одного трека'
                  : repeatMode === 'all'
                    ? 'Повтор плейлиста'
                    : 'Повтор выключен'
              }
              title={
                repeatMode === 'one'
                  ? 'Повтор текущего трека'
                  : repeatMode === 'all'
                    ? 'Повтор всего плейлиста'
                    : 'Включить повтор'
              }
              className={`relative w-9 h-9 rounded-full flex items-center justify-center transition-[color,background-color,transform] duration-150 active:scale-90 cursor-pointer ${
                repeatMode !== 'off'
                  ? 'text-white bg-white/[0.10]'
                  : 'text-white/45 hover:text-white/85 hover:bg-white/[0.06]'
              }`}
            >
              {repeatMode === 'one' ? (
                <Repeat1 className="w-[15px] h-[15px]" />
              ) : (
                <Repeat className="w-[15px] h-[15px]" />
              )}
              {repeatMode !== 'off' && (
                <span
                  aria-hidden="true"
                  className="absolute bottom-1 w-1 h-1 rounded-full bg-white"
                />
              )}
            </button>
          </div>

          {/* Volume + SoundCloud external link */}
          <div className="flex items-center justify-between gap-3 pt-1 mt-auto">
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onToggleMute}
                aria-label={isMuted || volume === 0 ? 'Включить звук' : 'Выключить звук'}
                className="w-8 h-8 rounded-full flex items-center justify-center text-white/55 hover:text-white hover:bg-white/[0.08] transition-colors cursor-pointer"
              >
                {isMuted || volume === 0 ? (
                  <VolumeX className="w-4 h-4" />
                ) : (
                  <Volume2 className="w-4 h-4" />
                )}
              </button>
              <input
                type="range"
                min={0}
                max={1}
                step={0.02}
                value={isMuted ? 0 : volume}
                aria-label="Громкость"
                onChange={(e) => onVolumeChange(Number(e.target.value))}
                style={{ '--range-pct': `${volumePct}%` } as CSSProperties}
                className="slipp-range w-28"
              />
            </div>

            <a
              href={
                currentTrack?.permalinkUrl ||
                profile?.permalinkUrl ||
                'https://soundcloud.com/916otryvok'
              }
              target="_blank"
              rel="noopener noreferrer"
              title="Открыть на SoundCloud"
              aria-label="Открыть на SoundCloud"
              className="w-8 h-8 rounded-full flex items-center justify-center text-white/50 hover:text-white hover:bg-white/[0.08] transition-colors shrink-0"
            >
              <ArrowUpRight className="w-4 h-4" />
            </a>
          </div>

          {/* Actionable playback error bar with Retry / Next */}
          {playbackError && (
            <div
              role="alert"
              className="mt-3.5 pt-3 border-t border-rose-400/20 flex items-center justify-between gap-2 text-[11.5px] animate-text-in"
            >
              <span className="text-rose-200/90 leading-snug">{playbackError}</span>
              <div className="flex items-center gap-1 shrink-0">
                <button
                  type="button"
                  onClick={onRetryTrack}
                  className="inline-flex items-center gap-1 h-7 px-2.5 rounded-lg bg-white/[0.10] hover:bg-white/[0.18] text-white transition-colors cursor-pointer whitespace-nowrap"
                >
                  <RotateCw className="w-3 h-3" />
                  <span>Ещё раз</span>
                </button>
                <button
                  type="button"
                  onClick={onNext}
                  aria-label="Следующий трек"
                  className="h-7 w-7 rounded-lg bg-white/[0.07] hover:bg-white/[0.15] text-white/80 hover:text-white flex items-center justify-center transition-colors cursor-pointer"
                >
                  <SkipForward className="w-3 h-3 fill-current" />
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Right: Refined Full-Catalog Playlist Island */}
        <div
          className="w-full max-w-[460px] lg:max-w-none lg:flex-1 pointer-events-auto animate-island-in-delayed rounded-[28px] bg-[#060608]/72 border border-white/[0.10] p-5 shadow-[0_28px_72px_rgba(0,0,0,0.58),inset_0_1px_0_rgba(255,255,255,0.07)] flex flex-col h-[540px] lg:h-[584px]"
        >
          {/* Header with Search, Sort & Refresh */}
          <div className="flex items-center justify-between gap-2 pb-3 border-b border-white/[0.08] shrink-0">
            {searchOpen ? (
              <div className="flex items-center gap-2 flex-1 h-8 animate-text-in">
                <Search className="w-4 h-4 text-white/40 shrink-0" />
                <input
                  ref={searchInputRef}
                  type="search"
                  value={searchQuery}
                  onChange={(e) => onSearchChange(e.target.value)}
                  placeholder="Поиск по всем трекам…"
                  aria-label="Поиск трека"
                  className="flex-1 bg-transparent text-[13.5px] text-white placeholder:text-white/35 focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => {
                    setSearchOpen(false);
                    onSearchChange('');
                  }}
                  aria-label="Закрыть поиск"
                  className="w-7 h-7 rounded-full flex items-center justify-center text-white/50 hover:text-white hover:bg-white/[0.08] transition-colors cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            ) : (
              <>
                <div className="flex items-baseline gap-2.5 min-w-0">
                  <h2 className="text-[15.5px] font-semibold tracking-tight text-white">
                    Плейлист
                  </h2>
                  {countLabel && (
                    <span className="text-[12px] font-mono tabular-nums text-white/42">
                      {countLabel}
                    </span>
                  )}
                </div>

                <div className="flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    onClick={onCycleSort}
                    title={`Сортировка: ${SORT_LABELS[sortMode]}`}
                    aria-label={`Сортировка: ${SORT_LABELS[sortMode]}`}
                    className="h-8 px-2.5 rounded-full flex items-center gap-1.5 text-[11.5px] text-white/55 hover:text-white hover:bg-white/[0.08] transition-colors cursor-pointer whitespace-nowrap"
                  >
                    <ArrowDownWideNarrow className="w-3.5 h-3.5" />
                    <span className="hidden sm:inline">{SORT_LABELS[sortMode]}</span>
                  </button>

                  <button
                    type="button"
                    onClick={onRefresh}
                    disabled={isRefreshing || isLoading}
                    title="Обновить треки с SoundCloud"
                    aria-label="Обновить треки"
                    className="w-8 h-8 rounded-full flex items-center justify-center text-white/50 hover:text-white hover:bg-white/[0.08] disabled:opacity-40 transition-colors cursor-pointer"
                  >
                    <RefreshCw
                      className={`w-3.5 h-3.5 ${isRefreshing ? 'animate-spin' : ''}`}
                    />
                  </button>

                  <button
                    type="button"
                    onClick={() => setSearchOpen(true)}
                    aria-label="Поиск по плейлисту"
                    className="w-8 h-8 rounded-full flex items-center justify-center text-white/50 hover:text-white hover:bg-white/[0.08] transition-colors cursor-pointer"
                  >
                    <Search className="w-4 h-4" />
                  </button>
                </div>
              </>
            )}
          </div>

          {/* Release / Album underline filter tabs (straight from SoundCloud playlists) */}
          {!isLoading && !error && playlists.length > 0 && (
            <div
              role="tablist"
              aria-label="Релизы"
              className="flex items-center gap-4 overflow-x-auto no-scrollbar border-b border-white/[0.06] shrink-0"
            >
              <button
                type="button"
                role="tab"
                aria-selected={selectedPlaylistId === null}
                onClick={() => onSelectPlaylist(null)}
                className={`relative py-2.5 text-[12px] font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                  selectedPlaylistId === null
                    ? 'text-white'
                    : 'text-white/44 hover:text-white/78'
                }`}
              >
                Все треки
                {selectedPlaylistId === null && (
                  <span
                    aria-hidden="true"
                    className="absolute left-0 right-0 bottom-0 h-[1.5px] bg-white rounded-full"
                  />
                )}
              </button>

              {playlists.map((pl) => {
                const active = selectedPlaylistId === pl.id;
                return (
                  <button
                    key={pl.id}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => onSelectPlaylist(pl.id)}
                    className={`relative py-2.5 text-[12px] font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                      active ? 'text-white' : 'text-white/44 hover:text-white/78'
                    }`}
                  >
                    {pl.title}
                    <span className="ml-1.5 font-mono tabular-nums text-[10.5px] opacity-55">
                      {pl.trackCount}
                    </span>
                    {active && (
                      <span
                        aria-hidden="true"
                        className="absolute left-0 right-0 bottom-0 h-[1.5px] bg-white rounded-full"
                      />
                    )}
                  </button>
                );
              })}
            </div>
          )}

          {/* Track List */}
          <div
            ref={listScrollRef}
            className="flex-1 overflow-y-auto pt-2.5 pb-2 pr-1 space-y-0.5 playlist-scroll-mask"
          >
            {isLoading && (
              <div className="space-y-1.5 py-1" aria-label="Загрузка треков">
                {Array.from({ length: 8 }).map((_, i) => (
                  <div key={i} className="flex items-center gap-3 p-2 rounded-xl">
                    <div className="w-5 h-3 rounded slipp-skeleton shrink-0" />
                    <div className="w-10 h-10 rounded-lg slipp-skeleton shrink-0" />
                    <div className="flex-1 space-y-2">
                      <div
                        className="h-3.5 rounded slipp-skeleton"
                        style={{ width: `${52 + ((i * 19) % 34)}%` }}
                      />
                      <div
                        className="h-2.5 rounded slipp-skeleton"
                        style={{ width: `${26 + ((i * 13) % 20)}%` }}
                      />
                    </div>
                    <div className="w-8 h-3 rounded slipp-skeleton shrink-0" />
                  </div>
                ))}
              </div>
            )}

            {!isLoading && error && (
              <div className="py-16 flex flex-col items-center justify-center gap-3 text-center px-4">
                <p className="text-[13px] text-rose-200/90">{error}</p>
                <button
                  type="button"
                  onClick={onRefresh}
                  className="inline-flex items-center gap-1.5 h-9 px-4 rounded-full bg-white/[0.11] hover:bg-white/[0.18] text-[12px] font-medium text-white transition-colors cursor-pointer"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  <span>Повторить</span>
                </button>
              </div>
            )}

            {!isLoading && !error && displayTracks.length === 0 && (
              <div className="py-16 text-center text-[13px] text-white/42">
                {searchQuery.trim() ? 'Ничего не найдено' : 'Треков пока нет'}
              </div>
            )}

            {!isLoading &&
              !error &&
              displayTracks.map((track, idx) => {
                const isActive = currentTrack?.id === track.id;
                const rowPlaying = isActive && isPlaying;
                const rowBuffering = isActive && isBuffering;
                const rowFailed = isActive && failedTrackId === track.id;
                const rowPlays = formatCompactCount(track.playbackCount);

                return (
                  <button
                    key={track.id}
                    ref={isActive ? activeRowRef : null}
                    type="button"
                    onClick={() => onSelectTrack(track)}
                    className={`group w-full flex items-center gap-3 px-2 py-2 rounded-xl text-left transition-[background-color,box-shadow,color] duration-150 cursor-pointer ${
                      isActive
                        ? 'bg-white/[0.095] text-white shadow-[inset_0_0_0_1px_rgba(255,255,255,0.09)]'
                        : 'hover:bg-white/[0.05] text-white/82'
                    }`}
                  >
                    {/* Index number / subtle play state */}
                    <span className="w-5 shrink-0 text-center text-[11px] font-mono tabular-nums text-white/32 flex items-center justify-center">
                      {rowPlaying ? (
                        <span className="flex items-end gap-[1.5px] h-3" aria-hidden="true">
                          <span className="w-[2px] h-full rounded-full bg-white eq-bar-1 animate-eq-bar" />
                          <span className="w-[2px] h-full rounded-full bg-white eq-bar-2 animate-eq-bar" />
                          <span className="w-[2px] h-full rounded-full bg-white eq-bar-3 animate-eq-bar" />
                        </span>
                      ) : rowBuffering ? (
                        <Loader2 className="w-3 h-3 animate-spin text-white/75" />
                      ) : (
                        <>
                          <span className="group-hover:hidden">
                            {String(idx + 1).padStart(2, '0')}
                          </span>
                          <Play className="w-3 h-3 fill-current text-white/85 hidden group-hover:block translate-x-[0.5px]" />
                        </>
                      )}
                    </span>

                    {/* Artwork */}
                    <div
                      className={`relative w-[42px] h-[42px] rounded-lg overflow-hidden shrink-0 border transition-[border-color,box-shadow] duration-200 ${
                        isActive ? 'border-white/25' : 'border-white/[0.08]'
                      }`}
                      style={
                        rowPlaying
                          ? { boxShadow: `0 0 18px -6px ${accentColorCss}` }
                          : undefined
                      }
                    >
                      <TrackArtwork
                        src={track.artworkUrl}
                        title={track.title}
                        className="w-full h-full"
                        iconClassName="w-4 h-4"
                      />
                    </div>

                    {/* Title + unboxed metadata */}
                    <div className="min-w-0 flex-1">
                      <p
                        className={`text-[13.5px] font-medium truncate leading-snug transition-colors ${
                          isActive ? 'text-white' : 'text-white/86 group-hover:text-white'
                        }`}
                      >
                        {track.title}
                      </p>
                      <div className="flex items-center gap-1.5 text-[11.5px] text-white/40 mt-0.5 min-w-0">
                        {rowFailed ? (
                          <span className="text-rose-300/90">Ошибка загрузки · нажми для повтора</span>
                        ) : (
                          <>
                            <span className="truncate">{track.artist}</span>
                            {rowPlays && (
                              <>
                                <span aria-hidden="true" className="text-white/22">·</span>
                                <span className="font-mono tabular-nums text-[11px] shrink-0">
                                  {rowPlays}
                                </span>
                              </>
                            )}
                          </>
                        )}
                      </div>
                    </div>

                    <span className="text-[11.5px] font-mono tabular-nums text-white/38 shrink-0 pr-1.5">
                      {formatDuration(track.durationMs, true)}
                    </span>
                  </button>
                );
              })}
          </div>
        </div>
      </div>
    </section>
  );
}
