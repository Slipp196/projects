import { useEffect, useState } from 'react';
import { Loader2, Pause, Play, SkipForward } from 'lucide-react';
import type { SoundCloudTrack } from '../types/soundcloud';

interface DynamicIslandProps {
  nickname: string;
  avatarUrl: string | null;
  currentTrack: SoundCloudTrack | null;
  isPlaying: boolean;
  isBuffering: boolean;
  progress: number;
  accentColorCss: string;
  onTogglePlay: () => void;
  onNext: () => void;
}

export function DynamicIsland({
  nickname,
  avatarUrl,
  currentTrack,
  isPlaying,
  isBuffering,
  progress,
  accentColorCss,
  onTogglePlay,
  onNext,
}: DynamicIslandProps) {
  const [imgFailed, setImgFailed] = useState(false);

  useEffect(() => {
    setImgFailed(false);
  }, [avatarUrl]);

  const showImage = Boolean(avatarUrl) && !imgFailed;
  const clampedProgress = Math.max(0, Math.min(1, progress));

  return (
    <header className="fixed top-4 sm:top-5 inset-x-0 z-30 flex justify-center px-3 pointer-events-none">
      <div
        role="banner"
        className="pointer-events-auto animate-top-island-in max-w-full relative overflow-hidden flex items-center gap-3 h-[58px] pl-2.5 pr-2.5 sm:pr-3 rounded-full bg-[#050507]/90 border transition-[border-color,box-shadow,transform] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] hover:border-white/[0.24]"
        style={{
          borderColor: isPlaying ? 'rgba(255,255,255,0.20)' : 'rgba(255,255,255,0.13)',
          boxShadow: isPlaying
            ? `0 20px 54px rgba(0,0,0,0.72), 0 0 28px -12px ${accentColorCss}, inset 0 1px 0 rgba(255,255,255,0.12)`
            : '0 18px 48px rgba(0,0,0,0.68), inset 0 1px 0 rgba(255,255,255,0.10)',
        }}
      >
        <div
          className="relative w-10 h-10 rounded-full overflow-hidden shrink-0 ring-1 ring-white/[0.18] bg-[#121216]"
        >
          {showImage ? (
            <img
              src={avatarUrl!}
              alt={`Аватар ${nickname}`}
              referrerPolicy="no-referrer"
              onError={() => setImgFailed(true)}
              className="w-full h-full object-cover object-right scale-[1.12] origin-[65%_72%]"
            />
          ) : (
            <span className="w-full h-full flex items-center justify-center font-display text-sm font-semibold text-white/90 select-none">
              {nickname.slice(0, 1).toUpperCase()}
            </span>
          )}
        </div>

        <div className={`flex flex-col min-w-0 justify-center ${currentTrack ? 'pr-1' : 'pr-3'}`}>
          <span className="font-display text-[15.5px] font-semibold tracking-tight text-[#f7f7f8] leading-none whitespace-nowrap">
            {nickname}
          </span>
          {currentTrack && (
            <span
              key={currentTrack.id}
              className={`text-[11px] leading-none mt-1.5 truncate max-w-[120px] sm:max-w-[170px] animate-text-in transition-colors duration-200 ${
                isPlaying ? 'text-white/62' : 'text-white/40'
              }`}
            >
              {currentTrack.title}
            </span>
          )}
        </div>

        {currentTrack && (
          <div className="flex items-center gap-1.5 pl-2.5 border-l border-white/[0.10] shrink-0">
            <div
              className="hidden sm:flex items-end gap-[2.5px] h-3.5 w-3.5 justify-center mr-0.5"
              aria-hidden="true"
            >
              <span
                className={`w-[2px] h-full rounded-full bg-white/85 transition-opacity duration-200 ${
                  isPlaying ? 'eq-bar-1 animate-eq-bar' : 'scale-y-[0.26] opacity-35'
                }`}
              />
              <span
                className={`w-[2px] h-full rounded-full bg-white/85 transition-opacity duration-200 ${
                  isPlaying ? 'eq-bar-2 animate-eq-bar' : 'scale-y-[0.55] opacity-35'
                }`}
              />
              <span
                className={`w-[2px] h-full rounded-full bg-white/85 transition-opacity duration-200 ${
                  isPlaying ? 'eq-bar-3 animate-eq-bar' : 'scale-y-[0.34] opacity-35'
                }`}
              />
            </div>

            <button
              type="button"
              onClick={onTogglePlay}
              aria-label={isPlaying ? 'Пауза' : 'Воспроизвести'}
              className="w-8 h-8 rounded-full flex items-center justify-center text-white/90 hover:text-white hover:bg-white/[0.13] active:scale-90 transition-[transform,background-color,color] duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white/70 cursor-pointer"
            >
              {isBuffering ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : isPlaying ? (
                <Pause className="w-3.5 h-3.5 fill-current" />
              ) : (
                <Play className="w-3.5 h-3.5 fill-current translate-x-[0.5px]" />
              )}
            </button>

            <button
              type="button"
              onClick={onNext}
              aria-label="Следующий трек"
              className="hidden sm:flex w-7 h-7 rounded-full items-center justify-center text-white/55 hover:text-white hover:bg-white/[0.10] active:scale-90 transition-[transform,background-color,color] duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white/70 cursor-pointer"
            >
              <SkipForward className="w-3.5 h-3.5 fill-current" />
            </button>
          </div>
        )}

        {/* Hairline progress bar hugging the bottom edge of the island */}
        {currentTrack && (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute left-4 right-4 bottom-0 h-[1.5px] bg-white/[0.06] overflow-hidden rounded-full"
          >
            <div
              className="h-full w-full origin-left transition-transform duration-150 ease-linear"
              style={{
                transform: `scaleX(${clampedProgress})`,
                backgroundColor: isPlaying ? accentColorCss : 'rgba(255,255,255,0.35)',
              }}
            />
          </div>
        )}
      </div>
    </header>
  );
}
