import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { ArrowUpRight, Maximize2, X } from 'lucide-react';

function GitHubMark({ className = 'w-4 h-4' }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="currentColor"
      aria-hidden="true"
      className={className}
    >
      <path d="M12 2C6.477 2 2 6.59 2 12.253c0 4.53 2.865 8.372 6.839 9.728.5.095.682-.223.682-.495 0-.244-.009-.89-.014-1.747-2.782.619-3.369-1.374-3.369-1.374-.455-1.183-1.11-1.498-1.11-1.498-.908-.636.069-.623.069-.623 1.004.072 1.532 1.057 1.532 1.057.892 1.568 2.341 1.115 2.91.853.091-.663.349-1.115.635-1.371-2.221-.259-4.555-1.139-4.555-5.069 0-1.12.39-2.035 1.03-2.752-.103-.26-.447-1.304.098-2.718 0 0 .84-.276 2.75 1.051A9.38 9.38 0 0 1 12 6.844c.85.004 1.705.118 2.504.345 1.909-1.327 2.748-1.051 2.748-1.051.546 1.414.202 2.458.1 2.718.64.717 1.028 1.632 1.028 2.752 0 3.94-2.338 4.807-4.566 5.061.359.317.678.943.678 1.901 0 1.372-.012 2.479-.012 2.816 0 .275.18.595.688.494C19.138 20.621 22 16.78 22 12.253 22 6.59 17.523 2 12 2Z" />
    </svg>
  );
}

/** Pure code logo for VERTEX: monochrome rounded squircle with inset capsule pill and crisp ">_" glyph */
export function VertexLogo({ size = 'md' }: { size?: 'sm' | 'md' }) {
  const outer =
    size === 'sm'
      ? 'w-8 h-8 rounded-[9px]'
      : 'w-[74px] h-[74px] sm:w-[82px] sm:h-[82px] rounded-[22px]';
  const pill =
    size === 'sm'
      ? 'w-[22px] h-[14px] rounded-full'
      : 'w-[48px] h-[30px] sm:w-[52px] sm:h-[32px] rounded-full';
  const glyph = size === 'sm' ? 'w-3 h-3' : 'w-[26px] h-[26px] sm:w-[28px] sm:h-[28px]';

  return (
    <div
      aria-hidden="true"
      className={`${outer} relative shrink-0 flex items-center justify-center bg-[#1c1c1f] border border-white/[0.13] shadow-[0_14px_30px_rgba(0,0,0,0.78),inset_0_1px_0_rgba(255,255,255,0.10)] select-none`}
    >
      <div
        className={`${pill} flex items-center justify-center bg-[#070709] border border-white/[0.08] shadow-[inset_0_1px_3px_rgba(0,0,0,0.9)]`}
      >
        <svg viewBox="0 0 24 24" fill="none" className={glyph}>
          <path
            d="M5.5 7.5L10.5 12L5.5 16.5"
            stroke="#c9c9cf"
            strokeWidth="2.4"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path
            d="M13 16.5H18.5"
            stroke="#a8a8b0"
            strokeWidth="2.4"
            strokeLinecap="round"
          />
        </svg>
      </div>
    </div>
  );
}

interface ProjectShowcaseProps {
  id: string;
  title: string;
  tag: string;
  version: string;
  platform: string;
  description: string;
  githubUrl: string;
  previewUrl: string;
  previewAspect: string;
  previewAlt: string;
  logoUrl?: string;
  customLogo?: ReactNode;
  customSmallLogo?: ReactNode;
  glowColor?: string;
  tagColorClass?: string;
  isLast?: boolean;
}

export function ProjectShowcase({
  id,
  title,
  tag,
  version,
  platform,
  description,
  githubUrl,
  previewUrl,
  previewAspect,
  previewAlt,
  logoUrl,
  customLogo,
  customSmallLogo,
  glowColor = 'rgba(186, 192, 240, 0.14)',
  tagColorClass = 'text-indigo-200/80',
  isLast = false,
}: ProjectShowcaseProps) {
  const sectionRef = useRef<HTMLElement | null>(null);
  const cardRef = useRef<HTMLDivElement | null>(null);
  const previewWrapRef = useRef<HTMLDivElement | null>(null);
  const [lightboxOpen, setLightboxOpen] = useState(false);
  const [logoFailed, setLogoFailed] = useState(false);
  const [previewFailed, setPreviewFailed] = useState(false);

  // Smooth continuous scroll-driven choreography (compositor-only, zero React re-renders)
  useEffect(() => {
    const prefersReducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const card = cardRef.current;
    const section = sectionRef.current;
    if (!card || !section) return;

    if (prefersReducedMotion) {
      card.style.opacity = '1';
      card.style.transform = 'none';
      return;
    }

    let rafId = 0;
    const update = () => {
      rafId = 0;
      const rect = section.getBoundingClientRect();
      const vh = Math.max(1, window.innerHeight);
      const raw = (vh - rect.top) / (vh * 0.72);
      const p = Math.max(0, Math.min(1, raw));
      const ease = 1 - Math.pow(1 - p, 3);

      const yOffset = (1 - ease) * 44;
      const scale = 0.96 + ease * 0.04;
      const opacity = 0.15 + ease * 0.85;

      card.style.transform = `translate3d(0, ${yOffset.toFixed(2)}px, 0) scale(${scale.toFixed(4)})`;
      card.style.opacity = opacity.toFixed(3);

      if (previewWrapRef.current) {
        const previewShift = (1 - ease) * 18;
        previewWrapRef.current.style.transform = `translate3d(0, ${previewShift.toFixed(2)}px, 0)`;
      }
    };

    const schedule = () => {
      if (!rafId) rafId = requestAnimationFrame(update);
    };

    update();
    window.addEventListener('scroll', schedule, { passive: true });
    window.addEventListener('resize', schedule, { passive: true });
    return () => {
      if (rafId) cancelAnimationFrame(rafId);
      window.removeEventListener('scroll', schedule);
      window.removeEventListener('resize', schedule);
    };
  }, []);

  // Lightbox keyboard handling & scroll lock
  useEffect(() => {
    if (!lightboxOpen) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setLightboxOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);

    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [lightboxOpen]);

  return (
    <>
      <section
        id={id}
        ref={sectionRef}
        aria-label={`${title} ${tag}`}
        className={`w-full max-w-[1160px] mx-auto px-4 sm:px-6 lg:px-8 pt-10 sm:pt-14 pointer-events-none ${
          isLast ? 'pb-28 sm:pb-36' : 'pb-6 sm:pb-10'
        }`}
      >
        <div
          ref={cardRef}
          className="pointer-events-auto will-change-transform rounded-[30px] bg-[#060608]/82 border border-white/[0.11] p-6 sm:p-9 lg:p-11 shadow-[0_36px_92px_rgba(0,0,0,0.74),inset_0_1px_0_rgba(255,255,255,0.08)]"
        >
          <div className="flex flex-col lg:flex-row lg:items-center gap-9 lg:gap-12">
            {/* Left column: Identity, description, actions */}
            <div className="w-full lg:w-[370px] xl:w-[395px] shrink-0">
              <div className="flex items-center gap-4 sm:gap-5 mb-6">
                {customLogo ? (
                  customLogo
                ) : logoUrl && !logoFailed ? (
                  <img
                    src={logoUrl}
                    alt={`Логотип ${title}`}
                    referrerPolicy="no-referrer"
                    onError={() => setLogoFailed(true)}
                    className="w-[74px] h-[74px] sm:w-[82px] sm:h-[82px] object-contain shrink-0 drop-shadow-[0_16px_32px_rgba(0,0,0,0.78)] select-none"
                  />
                ) : (
                  <div className="w-[74px] h-[74px] sm:w-[82px] sm:h-[82px] rounded-[22px] bg-[#121218] border border-white/[0.12] flex items-center justify-center font-display text-2xl text-white/80 shrink-0">
                    {title.slice(0, 1)}
                  </div>
                )}

                <div className="min-w-0">
                  <div className="flex items-baseline gap-2.5 flex-wrap">
                    <h2 className="font-display text-[32px] sm:text-[40px] font-semibold tracking-tight text-white leading-none">
                      {title}
                    </h2>
                    <span className={`font-mono text-[13.5px] sm:text-[14.5px] tracking-wide ${tagColorClass}`}>
                      {tag}
                    </span>
                  </div>
                  <div className="flex items-center gap-2 text-[12.5px] font-mono tabular-nums text-white/44 mt-2.5">
                    <span>{version}</span>
                    <span aria-hidden="true" className="text-white/22">·</span>
                    <span>{platform}</span>
                  </div>
                </div>
              </div>

              <p className="text-[15px] sm:text-[15.5px] leading-[1.7] text-white/74 mb-8">
                {description}
              </p>

              <div className="flex flex-wrap items-center gap-3">
                <a
                  href={githubUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-2 h-11 px-5 rounded-full bg-white text-[#07070a] text-[13.5px] font-semibold hover:bg-white/90 active:scale-[0.97] transition-[transform,background-color] duration-150 shadow-[0_12px_30px_rgba(255,255,255,0.14)] whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white/75"
                >
                  <GitHubMark className="w-4 h-4" />
                  <span>GitHub</span>
                  <ArrowUpRight className="w-4 h-4 opacity-70" />
                </a>

                {!previewFailed && (
                  <button
                    type="button"
                    onClick={() => setLightboxOpen(true)}
                    className="inline-flex items-center gap-2 h-11 px-5 rounded-full bg-white/[0.06] hover:bg-white/[0.12] border border-white/[0.12] text-[13.5px] font-medium text-white/85 hover:text-white active:scale-[0.97] transition-[transform,background-color,color] duration-150 whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white/75"
                  >
                    <Maximize2 className="w-3.5 h-3.5 text-white/65" />
                    <span>Открыть скрин</span>
                  </button>
                )}
              </div>
            </div>

            {/* Right column: Crisp uncropped screenshot window (exact 7px corners) */}
            <div ref={previewWrapRef} className="flex-1 min-w-0 relative will-change-transform">
              <div
                aria-hidden="true"
                className="pointer-events-none absolute -inset-6 rounded-[24px] opacity-55"
                style={{
                  background: `radial-gradient(ellipse at center, ${glowColor} 0%, rgba(120, 125, 160, 0.03) 48%, transparent 74%)`,
                }}
              />

              {!previewFailed ? (
                <button
                  type="button"
                  onClick={() => setLightboxOpen(true)}
                  aria-label={`Открыть скриншот ${title} на весь экран`}
                  className="group relative z-10 block w-full text-left rounded-[7px] overflow-hidden ring-1 ring-white/[0.14] bg-[#08080a] shadow-[0_28px_72px_rgba(0,0,0,0.82)] transition-[transform,box-shadow,ring-color] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] hover:-translate-y-0.5 hover:ring-white/[0.28] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white/75 cursor-pointer"
                >
                  <div
                    className="relative w-full overflow-hidden rounded-[7px] bg-[#08080a]"
                    style={{ aspectRatio: previewAspect }}
                  >
                    <img
                      src={previewUrl}
                      alt={previewAlt}
                      loading="lazy"
                      referrerPolicy="no-referrer"
                      onError={() => setPreviewFailed(true)}
                      className="block w-full h-full object-contain rounded-[7px] transition-transform duration-500 ease-[cubic-bezier(0.22,1,0.36,1)] group-hover:scale-[1.015]"
                    />
                    <span
                      aria-hidden="true"
                      className="absolute inset-0 bg-black/0 group-hover:bg-black/32 transition-colors duration-200 flex items-center justify-center rounded-[7px]"
                    >
                      <span className="w-12 h-12 rounded-full bg-black/75 border border-white/25 text-white flex items-center justify-center opacity-0 scale-90 group-hover:opacity-100 group-hover:scale-100 transition-[opacity,transform] duration-200 shadow-[0_12px_28px_rgba(0,0,0,0.6)]">
                        <Maximize2 className="w-4 h-4" />
                      </span>
                    </span>
                  </div>
                </button>
              ) : (
                <div
                  className="w-full rounded-[7px] ring-1 ring-white/[0.10] bg-[#0c0c10] flex items-center justify-center text-[12.5px] text-white/35"
                  style={{ aspectRatio: previewAspect }}
                >
                  Скриншот недоступен
                </div>
              )}
            </div>
          </div>
        </div>
      </section>

      {/* Fullscreen Lightbox rendered into document.body with pointer-events-auto */}
      {lightboxOpen &&
        !previewFailed &&
        createPortal(
          <div
            role="dialog"
            aria-modal="true"
            aria-label={`Скриншот ${title}`}
            onClick={() => setLightboxOpen(false)}
            className="fixed inset-0 z-[100] pointer-events-auto flex flex-col items-center justify-center p-4 sm:p-8 bg-black/88 animate-lightbox-in"
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-[1220px] flex items-center justify-between gap-4 mb-4"
            >
              <div className="flex items-center gap-3 min-w-0">
                {customSmallLogo ? (
                  customSmallLogo
                ) : logoUrl && !logoFailed ? (
                  <img
                    src={logoUrl}
                    alt=""
                    aria-hidden="true"
                    referrerPolicy="no-referrer"
                    className="w-8 h-8 object-contain shrink-0"
                  />
                ) : null}
                <div className="flex items-baseline gap-2 min-w-0">
                  <span className="font-display text-[15px] font-semibold text-white truncate">
                    {title}
                  </span>
                  <span className={`font-mono text-[12px] ${tagColorClass}`}>{tag}</span>
                  <span aria-hidden="true" className="text-white/25 text-xs">·</span>
                  <span className="font-mono tabular-nums text-[12px] text-white/48">
                    {version}
                  </span>
                </div>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <a
                  href={githubUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="hidden sm:inline-flex items-center gap-1.5 h-9 px-4 rounded-full bg-white/[0.12] hover:bg-white/[0.20] text-[12.5px] font-medium text-white transition-colors whitespace-nowrap"
                >
                  <GitHubMark className="w-3.5 h-3.5" />
                  <span>GitHub</span>
                  <ArrowUpRight className="w-3.5 h-3.5 opacity-70" />
                </a>

                <button
                  type="button"
                  onClick={() => setLightboxOpen(false)}
                  aria-label="Закрыть просмотр"
                  className="w-9 h-9 rounded-full bg-white/[0.14] hover:bg-white/[0.26] text-white flex items-center justify-center transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white/75"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div
              onClick={(e) => e.stopPropagation()}
              className="relative max-w-[1220px] w-full flex items-center justify-center animate-lightbox-zoom"
            >
              <img
                src={previewUrl}
                alt={`Полноразмерный скриншот ${title} ${version} ${tag}`}
                referrerPolicy="no-referrer"
                className="w-auto h-auto max-w-full max-h-[82vh] rounded-[7px] ring-1 ring-white/[0.14] shadow-[0_32px_96px_rgba(0,0,0,0.92)] object-contain"
              />
            </div>
          </div>,
          document.body,
        )}
    </>
  );
}
