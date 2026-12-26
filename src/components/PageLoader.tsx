import { useEffect, useState } from 'react';

interface PageLoaderProps {
  onDone?: () => void;
}

export function PageLoader({ onDone }: PageLoaderProps) {
  const [phase, setPhase] = useState<'enter' | 'exit' | 'done'>('enter');

  useEffect(() => {
    const prefersReducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (prefersReducedMotion) {
      setPhase('done');
      onDone?.();
      return;
    }

    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    // Quick, crisp timing (~0.98s total) so the page feels instant yet crafted
    const exitTimer = window.setTimeout(() => {
      setPhase('exit');
      document.body.style.overflow = prevOverflow;
    }, 640);

    const doneTimer = window.setTimeout(() => {
      setPhase('done');
      onDone?.();
    }, 1020);

    return () => {
      window.clearTimeout(exitTimer);
      window.clearTimeout(doneTimer);
      document.body.style.overflow = prevOverflow;
    };
  }, [onDone]);

  if (phase === 'done') return null;

  return (
    <div
      aria-hidden={phase === 'exit'}
      role="status"
      aria-label="Загрузка"
      className={`fixed inset-0 z-[120] flex flex-col items-center justify-center bg-[#030304] select-none transition-[opacity,transform] duration-[380ms] ease-[cubic-bezier(0.22,1,0.36,1)] ${
        phase === 'exit'
          ? 'opacity-0 scale-[1.025] pointer-events-none'
          : 'opacity-100 scale-100'
      }`}
    >
      {/* Subtle monochrome silk backlight behind wordmark */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute w-[320px] h-[180px] rounded-full opacity-55"
        style={{
          background:
            'radial-gradient(ellipse at center, rgba(220, 224, 240, 0.12) 0%, rgba(220, 224, 240, 0.03) 48%, transparent 74%)',
        }}
      />

      {/* Minimal brand lockup */}
      <div className="relative flex flex-col items-center">
        <span className="font-display text-[32px] sm:text-[38px] font-semibold tracking-tight text-[#f6f6f8] leading-none animate-loader-word">
          slipp
        </span>

        {/* Ultra-thin progress hairline */}
        <div className="mt-5 w-[112px] h-[1.5px] rounded-full bg-white/[0.12] overflow-hidden">
          <div className="w-full h-full bg-white/90 origin-left animate-loader-line" />
        </div>
      </div>
    </div>
  );
}
