import React, { useEffect, useRef, useState } from 'react';
import { AlertCircle, ChevronRight, RotateCcw, Share2, SkipForward, Volume2, VolumeX } from 'lucide-react';
import { setBgmSuppressed } from '../lib/sound';

export function sanitizeWinVideoUrl(raw?: string | null): string {
  if (typeof raw !== 'string') return '';
  const trimmed = raw.trim().slice(0, 500);
  if (!trimmed) return '';
  if (trimmed.startsWith('/assets/')) return trimmed;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString();
    }
  } catch {
    return '';
  }
  return '';
}

interface PrizeWinVideoOverlayProps {
  videoUrl: string;
  prizeName: string;
  rewardPoints?: number;
  isOtoshidama?: boolean;
  isTestPreview?: boolean;
  onContinue: () => void;
}

export function PrizeWinVideoOverlay({
  videoUrl,
  prizeName,
  rewardPoints = 0,
  isOtoshidama = false,
  isTestPreview = false,
  onContinue,
}: PrizeWinVideoOverlayProps) {
  const safeUrl = sanitizeWinVideoUrl(videoUrl);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [muted, setMuted] = useState(false);
  const [needsTapToPlay, setNeedsTapToPlay] = useState(false);
  const [videoEnded, setVideoEnded] = useState(false);
  const [loadError, setLoadError] = useState(false);

  // Suppress site BGM while the prize video is open
  useEffect(() => {
    setBgmSuppressed(true);
    return () => {
      setBgmSuppressed(false);
    };
  }, []);

  // Attempt autoplay with sound; gracefully fall back on mobile Safari/Chrome
  useEffect(() => {
    if (!safeUrl) {
      setLoadError(true);
      return;
    }
    setLoadError(false);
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
  }, [safeUrl]);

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
    setLoadError(false);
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

  const rewardText = rewardPoints > 0 ? `（+${rewardPoints.toLocaleString()} LP獲得）` : '';
  const shareUrl = typeof window !== 'undefined' ? window.location.origin : '';
  const shareText = isOtoshidama
    ? `LUCKY ONLINEでお年玉景品「${prizeName}」を獲得しました！${rewardText}\n#LUCKYONLINE #お年玉 #オンラインクレーンゲーム`
    : `LUCKY ONLINEで「${prizeName}」を獲得しました！${rewardText}\n#LUCKYONLINE #オンラインクレーンゲーム`;
  const xShareHref = `https://twitter.com/intent/tweet?text=${encodeURIComponent(shareText)}${
    shareUrl ? `&url=${encodeURIComponent(shareUrl)}` : ''
  }`;

  return (
    <div
      className="fixed inset-0 z-[120] bg-black overflow-hidden flex items-center justify-center"
      role="dialog"
      aria-modal="true"
      aria-label={`${prizeName} 獲得ムービー`}
    >
      {/* Fullscreen edge-to-edge video (or error state) */}
      {loadError ? (
        <div className="p-6 max-w-sm text-center space-y-2.5 text-zinc-200">
          <AlertCircle className="w-10 h-10 text-amber-300 mx-auto" />
          <p className="text-base font-bold">動画を読み込めませんでした</p>
          <p className="text-xs text-zinc-400 leading-relaxed">
            MP4などの直接再生できる動画URL（https://...）をご指定ください。CORS制限のある外部サイトは再生できない場合があります。
          </p>
        </div>
      ) : (
        <video
          ref={videoRef}
          src={safeUrl}
          playsInline
          preload="auto"
          onEnded={() => setVideoEnded(true)}
          onPlay={() => setVideoEnded(false)}
          onError={() => setLoadError(true)}
          className="absolute inset-0 w-full h-full object-contain bg-black"
        />
      )}

      {/* Floating top controls */}
      <div className="absolute inset-x-0 top-0 z-10 px-4 pt-[max(1rem,env(safe-area-inset-top))] pb-8 bg-gradient-to-b from-black/80 via-black/40 to-transparent space-y-2">
        {isTestPreview && (
          <div className="max-w-md mx-auto px-3 py-1 rounded-full bg-amber-500/25 border border-amber-400/50 text-amber-200 text-[11px] font-bold text-center backdrop-blur-sm">
            テスト獲得画面プレビュー中（実データの獲得回数やLPは変動しません）
          </div>
        )}
        <div className="flex items-center justify-between gap-2">
          <div className="min-w-0">
            <p className="text-[11px] font-black tracking-[0.18em] text-amber-300 leading-none drop-shadow">
              SPECIAL WIN MOVIE
            </p>
            <p className="text-xs font-bold text-white/95 mt-1 truncate drop-shadow">
              {prizeName}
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
              onClick={onContinue}
              aria-label="動画をスキップ"
              className="h-9 px-3 rounded-full bg-black/55 hover:bg-black/75 backdrop-blur-sm border border-white/35 text-white text-xs font-bold inline-flex items-center gap-1 whitespace-nowrap transition-colors"
            >
              スキップ
              <SkipForward className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </div>

      {/* Floating bottom actions */}
      <div className="absolute inset-x-0 bottom-0 z-10 px-4 pt-12 pb-[max(1.25rem,env(safe-area-inset-bottom))] bg-gradient-to-t from-black/90 via-black/55 to-transparent">
        <div className="max-w-sm mx-auto w-full space-y-2">
          {!loadError && needsTapToPlay && (
            <button
              type="button"
              onClick={handleEnableSoundAndPlay}
              className="w-full min-h-[46px] px-4 py-2.5 rounded-xl bg-amber-400/95 hover:bg-amber-300 text-[#1b1206] text-sm font-black shadow-lg flex items-center justify-center gap-2 transition-colors"
            >
              <Volume2 className="w-4 h-4" />
              タップして音声付きで再生
            </button>
          )}
          {!isTestPreview && (
            <a
              href={xShareHref}
              target="_blank"
              rel="noopener noreferrer"
              className="w-full min-h-[46px] px-4 py-2.5 rounded-xl bg-black/80 hover:bg-black backdrop-blur-sm border border-white/30 text-white text-sm font-bold inline-flex items-center justify-center gap-2 shadow-lg transition-colors"
            >
              <Share2 className="w-4 h-4" />
              Xでシェア
            </a>
          )}
          <button
            type="button"
            onClick={onContinue}
            className="w-full min-h-[46px] px-4 py-2.5 rounded-xl bg-gradient-to-r from-violet-600 to-fuchsia-600 hover:brightness-110 text-white text-sm font-black inline-flex items-center justify-center gap-1.5 shadow-lg transition-all"
          >
            {isOtoshidama ? 'お年玉ポチ袋へ進む' : '獲得結果へ進む'}
            <ChevronRight className="w-4 h-4" />
          </button>
        </div>
      </div>
    </div>
  );
}
