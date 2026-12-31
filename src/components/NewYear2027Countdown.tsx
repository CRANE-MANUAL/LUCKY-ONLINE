import React, { useEffect, useRef, useState } from 'react';
import { RotateCcw, Share2, SkipForward, Sparkles, Volume2, VolumeX, X } from 'lucide-react';
import { FIRST_WINNER_2027_START_MS } from '../lib/firstWinner2027';
import { setBgmSuppressed } from '../lib/sound';

const HAPPY_NEW_YEAR_2027_VIDEO_URL =
  '/assets/aistudio/LUCKY_ONLINE_2027_HAPPY_NEW_YEAR_312206ba.mp4';
const SEEN_STORAGE_KEY = 'lucky_online_hny2027_seen_v1';
const GRACE_WINDOW_MS = 24 * 60 * 60 * 1000; // Also show once to users opening on 2027-01-01 JST

// Rising golden sparkles around the bottom-right timer during the final 60 seconds
const CORNER_SPARK_SPECS = [
  { cx: -32, cy: -54, left: '16%', delay: '0s', size: 5, color: '#fde047' },
  { cx: 10, cy: -68, left: '34%', delay: '0.28s', size: 6, color: '#fbbf24' },
  { cx: 28, cy: -58, left: '72%', delay: '0.14s', size: 4, color: '#fef08a' },
  { cx: -14, cy: -74, left: '54%', delay: '0.45s', size: 5, color: '#f87171' },
  { cx: -46, cy: -48, left: '8%', delay: '0.62s', size: 4, color: '#fde047' },
  { cx: 42, cy: -52, left: '86%', delay: '0.35s', size: 5, color: '#fb923c' },
  { cx: -4, cy: -84, left: '42%', delay: '0.78s', size: 6, color: '#fef08a' },
  { cx: 20, cy: -82, left: '66%', delay: '0.52s', size: 4, color: '#fde047' },
  { cx: -28, cy: -76, left: '26%', delay: '0.92s', size: 5, color: '#ef4444' },
  { cx: 36, cy: -72, left: '82%', delay: '0.18s', size: 6, color: '#fde047' },
  { cx: -52, cy: -66, left: '12%', delay: '0.4s', size: 5, color: '#fef08a' },
  { cx: 8, cy: -94, left: '50%', delay: '0.68s', size: 7, color: '#fbbf24' },
];

// Radial confetti/spark burst for each tick of the final 10-second fullscreen countdown
const FINAL_BURST_SPECS = [
  { angle: 0, dist: 165, size: 10, color: '#fde047', delay: '0s' },
  { angle: 24, dist: 195, size: 8, color: '#f59e0b', delay: '0.03s' },
  { angle: 48, dist: 175, size: 11, color: '#fef08a', delay: '0.02s' },
  { angle: 72, dist: 210, size: 9, color: '#ef4444', delay: '0.05s' },
  { angle: 96, dist: 160, size: 8, color: '#fde047', delay: '0.01s' },
  { angle: 120, dist: 200, size: 12, color: '#fbbf24', delay: '0.04s' },
  { angle: 144, dist: 178, size: 9, color: '#fef08a', delay: '0.02s' },
  { angle: 168, dist: 215, size: 10, color: '#f97316', delay: '0.06s' },
  { angle: 192, dist: 170, size: 8, color: '#fde047', delay: '0.01s' },
  { angle: 216, dist: 205, size: 11, color: '#ef4444', delay: '0.04s' },
  { angle: 240, dist: 175, size: 9, color: '#fef08a', delay: '0.03s' },
  { angle: 264, dist: 210, size: 10, color: '#fbbf24', delay: '0.05s' },
  { angle: 288, dist: 168, size: 8, color: '#fde047', delay: '0.02s' },
  { angle: 312, dist: 198, size: 11, color: '#fb923c', delay: '0.04s' },
  { angle: 336, dist: 185, size: 9, color: '#fef08a', delay: '0.01s' },
  { angle: 15, dist: 140, size: 7, color: '#ffffff', delay: '0.03s' },
  { angle: 105, dist: 145, size: 7, color: '#ffffff', delay: '0.05s' },
  { angle: 195, dist: 140, size: 7, color: '#ffffff', delay: '0.02s' },
  { angle: 285, dist: 145, size: 7, color: '#ffffff', delay: '0.04s' },
];

function hasSeenNewYear2027(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.localStorage.getItem(SEEN_STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}

function markNewYear2027Seen(): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(SEEN_STORAGE_KEY, '1');
  } catch {
    // ignore storage errors
  }
}

function pad2(n: number): string {
  return String(Math.max(0, Math.floor(n))).padStart(2, '0');
}

function formatRemainingJst(ms: number): string {
  const totalSec = Math.max(0, Math.ceil(ms / 1000));
  const days = Math.floor(totalSec / 86400);
  const hours = Math.floor((totalSec % 86400) / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  if (days > 0) {
    return `${days}日 ${pad2(hours)}時間${pad2(mins)}分${pad2(secs)}秒`;
  }
  return `${hours}時間${pad2(mins)}分${pad2(secs)}秒`;
}

interface NewYear2027CountdownProps {
  /** Lift above mobile BottomNav on standard pages */
  hasBottomNav?: boolean;
}

export function NewYear2027Countdown({ hasBottomNav = false }: NewYear2027CountdownProps) {
  const [remainingMs, setRemainingMs] = useState<number>(() =>
    FIRST_WINNER_2027_START_MS - Date.now()
  );
  const [showVideo, setShowVideo] = useState<boolean>(() => {
    const diff = FIRST_WINNER_2027_START_MS - Date.now();
    return diff <= 0 && -diff <= GRACE_WINDOW_MS && !hasSeenNewYear2027();
  });
  const triggeredRef = useRef(showVideo);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [muted, setMuted] = useState(false);
  const [needsTapToPlay, setNeedsTapToPlay] = useState(false);
  const [videoEnded, setVideoEnded] = useState(false);

  // High-precision countdown tick (syncs cleanly when returning from background tab)
  useEffect(() => {
    if (remainingMs <= 0 && triggeredRef.current) return;

    const tick = () => {
      const diff = FIRST_WINNER_2027_START_MS - Date.now();
      setRemainingMs(diff);
      if (diff <= 0 && !triggeredRef.current) {
        if (!hasSeenNewYear2027() && -diff <= GRACE_WINDOW_MS) {
          triggeredRef.current = true;
          setShowVideo(true);
        } else {
          triggeredRef.current = true;
        }
      }
    };

    tick();
    const timer = window.setInterval(tick, 100);
    const onVisibility = () => {
      if (document.visibilityState === 'visible') tick();
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [remainingMs <= 0]);

  // Suppress site BGM while the Happy New Year video is open
  useEffect(() => {
    if (!showVideo) return;
    setBgmSuppressed(true);
    return () => {
      setBgmSuppressed(false);
    };
  }, [showVideo]);

  // Attempt autoplay with sound when the video modal opens
  useEffect(() => {
    if (!showVideo) return;
    const el = videoRef.current;
    if (!el) return;
    let cancelled = false;

    const startPlayback = async () => {
      try {
        el.muted = false;
        setMuted(false);
        await el.play();
        if (!cancelled) setNeedsTapToPlay(false);
      } catch {
        try {
          el.muted = true;
          setMuted(true);
          await el.play();
          if (!cancelled) setNeedsTapToPlay(true);
        } catch {
          if (!cancelled) setNeedsTapToPlay(true);
        }
      }
    };

    void startPlayback();
    return () => {
      cancelled = true;
    };
  }, [showVideo]);

  const handleClose = () => {
    markNewYear2027Seen();
    setShowVideo(false);
  };

  const handleEnableSoundAndPlay = () => {
    const el = videoRef.current;
    if (!el) return;
    el.muted = false;
    setMuted(false);
    setNeedsTapToPlay(false);
    if (videoEnded) {
      el.currentTime = 0;
      setVideoEnded(false);
    }
    el.play().catch(() => {});
  };

  const handleToggleMute = () => {
    const el = videoRef.current;
    if (!el) return;
    const nextMuted = !muted;
    el.muted = nextMuted;
    setMuted(nextMuted);
    if (!nextMuted) {
      setNeedsTapToPlay(false);
      if (el.paused && !videoEnded) {
        el.play().catch(() => {});
      }
    }
  };

  const handleReplay = () => {
    const el = videoRef.current;
    if (!el) return;
    el.currentTime = 0;
    el.muted = false;
    setMuted(false);
    setVideoEnded(false);
    setNeedsTapToPlay(false);
    el.play().catch(() => {
      el.muted = true;
      setMuted(true);
      el.play().catch(() => {});
    });
  };

  const shareUrl = typeof window !== 'undefined' ? window.location.origin : '';
  const shareText = `あけましておめでとうございます！2027年もLUCKY ONLINEで楽しもう！✨\n#LUCKYONLINE #あけおめ2027 #2027年 #オンラインクレーンゲーム`;
  const xShareHref = `https://twitter.com/intent/tweet?text=${encodeURIComponent(shareText)}${
    shareUrl ? `&url=${encodeURIComponent(shareUrl)}` : ''
  }`;

  const totalSec = Math.max(0, Math.ceil(remainingMs / 1000));
  const isLastMinute = remainingMs > 10_000 && remainingMs <= 60_000;
  const isLast10Sec = remainingMs > 0 && remainingMs <= 10_000;
  const isFinal3Sec = isLast10Sec && totalSec <= 3;

  // Smoothly escalates 0 -> 1 between 60s remaining and 10s remaining
  const minuteProgress = isLastMinute ? Math.min(1, Math.max(0, (60_000 - remainingMs) / 50_000)) : 0;
  const visibleCornerSparks = isLastMinute ? Math.min(CORNER_SPARK_SPECS.length, 4 + Math.floor(minuteProgress * 8)) : 0;
  const badgeScale = isLastMinute ? 1 + minuteProgress * 0.24 : 1;
  const vignetteOpacity = isLastMinute ? 0.14 + minuteProgress * 0.42 : 0;
  const shimmerDurationSec = (2.2 - minuteProgress * 1.15).toFixed(2);

  return (
    <>
      {/* Subtle escalating screen-edge golden/crimson glow during the final 60s (11s..60s) */}
      {isLastMinute && !showVideo && (
        <div
          aria-hidden="true"
          className="fixed inset-0 z-[115] pointer-events-none transition-opacity duration-300"
          style={{
            opacity: vignetteOpacity,
            boxShadow: `inset 0 0 ${Math.round(50 + minuteProgress * 95)}px rgba(245, 158, 11, 0.72), inset 0 0 ${Math.round(
              24 + minuteProgress * 44
            )}px rgba(220, 38, 38, 0.55)`,
          }}
        />
      )}

      {/* Small floating countdown timer in the bottom-right corner (>10s remaining) */}
      {remainingMs > 10_000 && !showVideo && (
        <div
          aria-live="off"
          className={`fixed z-20 right-3 md:right-4 pointer-events-none select-none ${
            hasBottomNav
              ? 'bottom-[calc(4.5rem+env(safe-area-inset-bottom))] md:bottom-4'
              : 'bottom-3 md:bottom-4'
          }`}
          style={
            isLastMinute
              ? {
                  transform: `scale(${badgeScale.toFixed(3)})`,
                  transformOrigin: 'bottom right',
                }
              : undefined
          }
        >
          {/* Rising golden sparkles escalating across the final minute */}
          {isLastMinute && (
            <div aria-hidden="true" className="absolute inset-0 overflow-visible pointer-events-none">
              {CORNER_SPARK_SPECS.slice(0, visibleCornerSparks).map((sp, idx) => (
                <span
                  key={idx}
                  className="ny27-corner-spark absolute bottom-0 rounded-full"
                  style={{
                    left: sp.left,
                    width: sp.size,
                    height: sp.size,
                    backgroundColor: sp.color,
                    boxShadow: `0 0 8px ${sp.color}`,
                    animationDelay: sp.delay,
                    animationDuration: `${(1.35 - minuteProgress * 0.45).toFixed(2)}s`,
                    ['--cx' as string]: `${sp.cx}px`,
                    ['--cy' as string]: `${sp.cy}px`,
                  }}
                />
              ))}
            </div>
          )}

          <div
            key={isLastMinute ? `beat_${totalSec}` : 'normal'}
            className={`relative rounded-xl overflow-hidden ${isLastMinute ? 'p-[2px] ny27-badge-beat shadow-[0_0_28px_rgba(245,158,11,0.55)]' : ''}`}
          >
            {/* Spinning golden/crimson border shimmer during the final minute */}
            {isLastMinute && (
              <span
                aria-hidden="true"
                className="ny27-border-shimmer absolute -inset-[100%] pointer-events-none"
                style={{
                  animationDuration: `${shimmerDurationSec}s`,
                  background:
                    minuteProgress > 0.5
                      ? 'conic-gradient(from 0deg, #fde047, #ef4444, #fef08a, #f59e0b, #ef4444, #fde047)'
                      : 'conic-gradient(from 0deg, #fde047, #b45309, #fef08a, #f59e0b, #b45309, #fde047)',
                }}
              />
            )}

            <div
              className={`relative backdrop-blur-md transition-colors ${
                isLastMinute
                  ? 'px-3 py-2 rounded-[10px] bg-gradient-to-br from-[#450a0a]/95 via-[#2a1019]/95 to-[#140d1d]/95 border border-amber-200/40'
                  : 'px-2.5 py-1.5 rounded-xl bg-[#12111f]/85 border border-amber-400/40 shadow-lg shadow-black/50'
              }`}
            >
              <div
                className={`flex items-center gap-1 font-bold tracking-wider leading-none ${
                  isLastMinute ? 'text-[10px] text-amber-200' : 'text-[9px] text-amber-300'
                }`}
              >
                <Sparkles className={`shrink-0 ${isLastMinute ? 'w-3 h-3 animate-pulse text-yellow-300' : 'w-2.5 h-2.5'}`} />
                <span>{isLastMinute && minuteProgress > 0.4 ? 'まもなく2027年！' : '2027年まで'}</span>
              </div>
              <div
                className={`font-mono font-extrabold tabular-nums leading-tight mt-0.5 whitespace-nowrap ${
                  isLastMinute
                    ? 'text-xs sm:text-sm text-transparent bg-clip-text bg-gradient-to-r from-yellow-200 via-amber-300 to-yellow-100 drop-shadow-[0_0_8px_rgba(253,224,71,0.55)]'
                    : 'text-[11px] text-amber-50'
                }`}
              >
                あと {formatRemainingJst(remainingMs)}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Dramatic fullscreen BIG countdown for the final 10 seconds (10 -> 1) */}
      {isLast10Sec && !showVideo && (
        <div
          aria-live="assertive"
          className="fixed inset-0 z-[125] pointer-events-none select-none overflow-hidden flex flex-col items-center justify-center p-4"
          style={{
            background: isFinal3Sec
              ? 'radial-gradient(circle at center, rgba(153,27,27,0.88) 0%, rgba(28,10,18,0.92) 55%, rgba(7,6,14,0.96) 100%)'
              : 'radial-gradient(circle at center, rgba(69,26,3,0.80) 0%, rgba(18,12,28,0.88) 58%, rgba(7,6,14,0.93) 100%)',
          }}
        >
          {/* Rotating celebratory golden rays */}
          <div
            aria-hidden="true"
            className="ny27-rays-spin absolute w-[180vmax] h-[180vmax] opacity-30"
            style={{
              background: isFinal3Sec
                ? 'repeating-conic-gradient(from 0deg, rgba(253,224,71,0.55) 0deg 8deg, transparent 8deg 24deg)'
                : 'repeating-conic-gradient(from 0deg, rgba(245,158,11,0.4) 0deg 6deg, transparent 6deg 22deg)',
            }}
          />

          {/* Per-second expanding golden shockwave rings */}
          <div
            key={`wave_${totalSec}`}
            aria-hidden="true"
            className="absolute inset-0 flex items-center justify-center"
          >
            <span
              className="ny27-shockwave w-56 h-56 sm:w-72 sm:h-72 rounded-full border-4"
              style={{
                borderColor: isFinal3Sec ? '#fef08a' : '#fbbf24',
                boxShadow: isFinal3Sec
                  ? '0 0 50px rgba(239,68,68,0.85), inset 0 0 35px rgba(253,224,71,0.65)'
                  : '0 0 36px rgba(245,158,11,0.65)',
              }}
            />
            <span
              className="ny27-shockwave absolute w-40 h-40 sm:w-52 sm:h-52 rounded-full border-2 border-amber-300/80"
              style={{ animationDelay: '0.1s' }}
            />
          </div>

          {/* Per-second radial spark/confetti burst */}
          <div
            key={`burst_${totalSec}`}
            aria-hidden="true"
            className="absolute inset-0 flex items-center justify-center"
          >
            {FINAL_BURST_SPECS.map((s, idx) => {
              const rad = (s.angle * Math.PI) / 180;
              const sx = Math.round(Math.cos(rad) * s.dist * (isFinal3Sec ? 1.25 : 1));
              const sy = Math.round(Math.sin(rad) * s.dist * (isFinal3Sec ? 1.25 : 1));
              return (
                <span
                  key={idx}
                  className="ny27-spark-burst absolute rounded-full"
                  style={{
                    width: s.size,
                    height: s.size,
                    backgroundColor: s.color,
                    boxShadow: `0 0 10px ${s.color}`,
                    animationDelay: s.delay,
                    ['--sx' as string]: `${sx}px`,
                    ['--sy' as string]: `${sy}px`,
                  }}
                />
              );
            })}
          </div>

          {/* Top label */}
          <div className="relative z-10 text-center space-y-1 mb-2">
            <p className="text-xs sm:text-sm font-black tracking-[0.35em] text-amber-300 drop-shadow-[0_2px_10px_rgba(0,0,0,0.85)]">
              HAPPY NEW YEAR 2027
            </p>
            <p className="text-base sm:text-xl font-extrabold text-amber-50 drop-shadow-[0_2px_10px_rgba(0,0,0,0.85)]">
              2027年まで あと
            </p>
          </div>

          {/* Huge animated countdown numeral */}
          <div
            key={`num_${totalSec}`}
            className="ny27-num-pop relative z-10 font-display font-black tabular-nums leading-none"
            style={{
              fontSize: 'clamp(8.5rem, 38vw, 19rem)',
              background: isFinal3Sec
                ? 'linear-gradient(180deg, #ffffff 0%, #fef08a 38%, #f59e0b 72%, #dc2626 100%)'
                : 'linear-gradient(180deg, #fffbeb 0%, #fde047 42%, #f59e0b 85%, #b45309 100%)',
              WebkitBackgroundClip: 'text',
              WebkitTextFillColor: 'transparent',
              filter: isFinal3Sec
                ? 'drop-shadow(0 0 42px rgba(251,191,36,0.95)) drop-shadow(0 12px 24px rgba(127,29,29,0.85))'
                : 'drop-shadow(0 0 32px rgba(245,158,11,0.8)) drop-shadow(0 10px 22px rgba(0,0,0,0.75))',
            }}
          >
            {totalSec}
          </div>

          {/* Bottom hype text */}
          <p
            className={`relative z-10 mt-3 text-sm sm:text-base font-black tracking-[0.2em] drop-shadow-[0_2px_10px_rgba(0,0,0,0.85)] ${
              isFinal3Sec ? 'text-yellow-200 animate-pulse' : 'text-amber-200/90'
            }`}
          >
            {isFinal3Sec ? 'もうすぐ2027年！！' : 'COUNTDOWN TO 2027'}
          </p>
        </div>
      )}

      {/* Fullscreen Happy New Year 2027 video modal */}
      {showVideo && (
        <div
          className="fixed inset-0 z-[130] bg-black overflow-hidden"
          role="dialog"
          aria-modal="true"
          aria-label="2027年あけましておめでとうございます"
        >
          {/* Fullscreen edge-to-edge video */}
          <video
            ref={videoRef}
            src={HAPPY_NEW_YEAR_2027_VIDEO_URL}
            playsInline
            preload="auto"
            onEnded={() => setVideoEnded(true)}
            onPlay={() => setVideoEnded(false)}
            className="absolute inset-0 w-full h-full object-contain bg-black"
          />

          {/* Floating top controls */}
          <div className="absolute inset-x-0 top-0 z-10 flex items-center justify-between gap-2 px-4 pt-[max(1rem,env(safe-area-inset-top))] pb-8 bg-gradient-to-b from-black/80 via-black/40 to-transparent">
            <div className="min-w-0">
              <p className="text-[11px] font-black tracking-[0.2em] text-amber-300 leading-none drop-shadow">
                HAPPY NEW YEAR 2027
              </p>
              <p className="text-xs font-bold text-white/95 mt-1 truncate drop-shadow">
                あけましておめでとうございます！
              </p>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={handleToggleMute}
                aria-label={muted ? '音声をオンにする' : '音声をミュートにする'}
                className="w-9 h-9 rounded-full bg-black/50 hover:bg-black/70 backdrop-blur-sm border border-amber-300/50 text-amber-200 flex items-center justify-center transition-colors"
              >
                {muted ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
              </button>
              <button
                type="button"
                onClick={handleReplay}
                aria-label="最初から再生する"
                className="w-9 h-9 rounded-full bg-black/50 hover:bg-black/70 backdrop-blur-sm border border-amber-300/50 text-amber-200 flex items-center justify-center transition-colors"
              >
                <RotateCcw className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={handleClose}
                aria-label="動画をスキップ"
                className="h-9 px-3 rounded-full bg-black/55 hover:bg-black/75 backdrop-blur-sm border border-white/35 text-white text-xs font-bold inline-flex items-center gap-1 whitespace-nowrap transition-colors"
              >
                スキップ
                <SkipForward className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={handleClose}
                aria-label="閉じる"
                className="w-9 h-9 rounded-full bg-black/50 hover:bg-black/70 backdrop-blur-sm border border-white/25 text-white flex items-center justify-center transition-colors"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          {/* Floating bottom actions */}
          <div className="absolute inset-x-0 bottom-0 z-10 px-4 pt-12 pb-[max(1.25rem,env(safe-area-inset-bottom))] bg-gradient-to-t from-black/90 via-black/55 to-transparent">
            <div className="max-w-sm mx-auto w-full space-y-2">
              {needsTapToPlay && (
                <button
                  type="button"
                  onClick={handleEnableSoundAndPlay}
                  className="w-full min-h-[46px] px-4 py-2.5 rounded-xl bg-amber-400/95 hover:bg-amber-300 text-[#1b1206] text-sm font-black shadow-lg flex items-center justify-center gap-2 transition-colors"
                >
                  <Volume2 className="w-4 h-4" />
                  タップして音声付きで再生
                </button>
              )}
              <a
                href={xShareHref}
                target="_blank"
                rel="noopener noreferrer"
                className="w-full min-h-[46px] px-4 py-2.5 rounded-xl bg-black/80 hover:bg-black backdrop-blur-sm border border-amber-300/50 text-white text-sm font-bold inline-flex items-center justify-center gap-2 shadow-lg transition-colors"
              >
                <Share2 className="w-4 h-4 text-amber-300" />
                Xでシェア
              </a>
              <button
                type="button"
                onClick={handleClose}
                className="w-full min-h-[46px] px-4 py-2.5 rounded-xl bg-gradient-to-r from-amber-500 via-yellow-400 to-amber-500 hover:brightness-110 text-[#1b1206] text-sm font-black inline-flex items-center justify-center gap-1.5 shadow-lg shadow-amber-900/40 transition-all"
              >
                <SkipForward className="w-4 h-4" />
                スキップして閉じる
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
