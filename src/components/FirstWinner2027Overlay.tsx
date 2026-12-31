import React, { useEffect, useRef, useState } from 'react';
import { ChevronRight, RotateCcw, Share2, SkipForward, Volume2, VolumeX } from 'lucide-react';
import { FIRST_WINNER_2027_VIDEO_URL } from '../lib/firstWinner2027';
import { setBgmSuppressed } from '../lib/sound';

interface FirstWinner2027OverlayProps {
  prizeName: string;
  rewardPoints?: number;
  onContinue: () => void;
}

export function FirstWinner2027Overlay({
  prizeName,
  rewardPoints = 0,
  onContinue,
}: FirstWinner2027OverlayProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [muted, setMuted] = useState(false);
  const [needsTapToPlay, setNeedsTapToPlay] = useState(false);
  const [videoEnded, setVideoEnded] = useState(false);

  // Suppress site BGM while the celebratory 2027 video is playing
  useEffect(() => {
    setBgmSuppressed(true);
    return () => {
      setBgmSuppressed(false);
    };
  }, []);

  // Attempt autoplay with sound; gracefully fall back to muted or tap-to-play on mobile Safari/Chrome
  useEffect(() => {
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
  }, []);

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

  const rewardText = rewardPoints > 0 ? `（+${rewardPoints.toLocaleString()} LP獲得）` : '';
  const shareUrl = typeof window !== 'undefined' ? window.location.origin : '';
  const shareText = `LUCKY ONLINEで【2027年初獲得者】を達成しました！！✨\n「${prizeName}」を獲得！${rewardText}\n#LUCKYONLINE #2027年初獲得 #初獲得 #オンラインクレーンゲーム`;
  const xShareHref = `https://twitter.com/intent/tweet?text=${encodeURIComponent(shareText)}${
    shareUrl ? `&url=${encodeURIComponent(shareUrl)}` : ''
  }`;

  return (
    <div
      className="fixed inset-0 z-[120] bg-black overflow-hidden"
      role="dialog"
      aria-modal="true"
      aria-label="2027年初獲得おめでとうございます"
    >
      {/* Fullscreen edge-to-edge video */}
      <video
        ref={videoRef}
        src={FIRST_WINNER_2027_VIDEO_URL}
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
            FIRST WINNER 2027
          </p>
          <p className="text-xs font-bold text-white/95 mt-1 truncate drop-shadow">
            2027年 最初の獲得者限定ムービー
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

      {/* Floating bottom actions */}
      <div className="absolute inset-x-0 bottom-0 z-10 px-4 pt-12 pb-[max(1.25rem,env(safe-area-inset-bottom))] bg-gradient-to-t from-black/90 via-black/55 to-transparent">
        <div className="max-w-sm mx-auto w-full space-y-2">
          {needsTapToPlay && (
            <button
              type="button"
              onClick={handleEnableSoundAndPlay}
              className="w-full min-h-[46px] px-4 py-2.5 rounded-xl bg-amber-400/95 hover:bg-amber-300 text-[#2b1006] text-sm font-black shadow-lg flex items-center justify-center gap-2 transition-colors"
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
            Xでシェア（2027年初獲得！）
          </a>
          <button
            type="button"
            onClick={onContinue}
            className="w-full min-h-[46px] px-4 py-2.5 rounded-xl bg-gradient-to-r from-amber-500 via-yellow-400 to-amber-500 hover:brightness-110 text-[#2b1006] text-sm font-black inline-flex items-center justify-center gap-1.5 shadow-lg shadow-amber-900/40 transition-all"
          >
            獲得結果へ進む
            <ChevronRight className="w-4 h-4" />
          </button>
        </div>
      </div>
    </div>
  );
}
