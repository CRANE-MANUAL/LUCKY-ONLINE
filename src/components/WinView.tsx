import React, { useEffect, useMemo, useState } from 'react';
import { Award, ChevronRight, Coins, Home, Share2, Sparkles, Trophy } from 'lucide-react';
import { useApp } from '../context/AppContext';
import { playGetSfx } from '../lib/sound';
import { markFirstWinner2027Seen } from '../lib/firstWinner2027';
import { ADMAX_WIN_DEX_URL, AdMaxBanner } from './AdMaxBanner';
import { FirstWinner2027Overlay } from './FirstWinner2027Overlay';
import { PrizeWinVideoOverlay, sanitizeWinVideoUrl } from './PrizeWinVideoOverlay';

const COIN_BURST_SPECS = [
  { tx: -95, ty: -120, delay: 0.02, color: '#fde047' },
  { tx: -62, ty: -155, delay: 0.06, color: '#f59e0b' },
  { tx: -28, ty: -175, delay: 0.04, color: '#fef08a' },
  { tx: 0, ty: -185, delay: 0.0, color: '#fbbf24' },
  { tx: 30, ty: -172, delay: 0.05, color: '#fde047' },
  { tx: 66, ty: -152, delay: 0.08, color: '#ef4444' },
  { tx: 98, ty: -118, delay: 0.03, color: '#fbbf24' },
  { tx: -80, ty: -85, delay: 0.1, color: '#ef4444' },
  { tx: 82, ty: -88, delay: 0.09, color: '#fef08a' },
  { tx: -42, ty: -128, delay: 0.12, color: '#f59e0b' },
  { tx: 46, ty: -130, delay: 0.11, color: '#fde047' },
];

export function WinView() {
  const { lastWinInfo, navigate } = useApp();
  const isOtoshidama = Boolean(lastWinInfo?.isOtoshidama);
  const isFirstWinner2027 = Boolean(lastWinInfo?.isFirstWinner2027);
  const isTestPreview = Boolean(lastWinInfo?.isTestPreview);
  const prizeVideoUrl = sanitizeWinVideoUrl(lastWinInfo?.winVideoUrl);
  const hasPrizeVideo = Boolean(prizeVideoUrl);
  const [showFirstWinnerVideo, setShowFirstWinnerVideo] = useState(isFirstWinner2027);
  const [showPrizeVideo, setShowPrizeVideo] = useState(!isFirstWinner2027 && hasPrizeVideo);
  const [opening, setOpening] = useState(false);
  const [envelopeOpened, setEnvelopeOpened] = useState(!isOtoshidama);

  useEffect(() => {
    const nextIsOtoshi = Boolean(lastWinInfo?.isOtoshidama);
    const nextIsFirst2027 = Boolean(lastWinInfo?.isFirstWinner2027);
    const nextHasPrizeVideo = Boolean(sanitizeWinVideoUrl(lastWinInfo?.winVideoUrl));
    setShowFirstWinnerVideo(nextIsFirst2027);
    setShowPrizeVideo(!nextIsFirst2027 && nextHasPrizeVideo);
    setOpening(false);
    setEnvelopeOpened(!nextIsOtoshi);
    if (!nextIsFirst2027 && !nextHasPrizeVideo && !nextIsOtoshi) {
      playGetSfx();
    }
  }, [lastWinInfo?.awardedAt, lastWinInfo?.isOtoshidama, lastWinInfo?.isFirstWinner2027, lastWinInfo?.winVideoUrl]);

  const handleCloseFirstWinnerVideo = () => {
    if (!isTestPreview) {
      markFirstWinner2027Seen();
    }
    setShowFirstWinnerVideo(false);
    if (hasPrizeVideo) {
      setShowPrizeVideo(true);
    } else if (!isOtoshidama) {
      playGetSfx();
    }
  };

  const handleClosePrizeVideo = () => {
    setShowPrizeVideo(false);
    if (!isOtoshidama) {
      playGetSfx();
    }
  };

  const handleOpenEnvelope = () => {
    if (opening || envelopeOpened) return;
    setOpening(true);
    window.setTimeout(() => {
      setOpening(false);
      setEnvelopeOpened(true);
      playGetSfx();
    }, 520);
  };

  const prizeLabel = lastWinInfo?.prizeName || '景品';
  const rewardNum = useMemo(
    () => (typeof lastWinInfo?.rewardPoints === 'number' ? lastWinInfo.rewardPoints : 0),
    [lastWinInfo?.rewardPoints]
  );
  const rewardText = rewardNum > 0 ? `（+${rewardNum.toLocaleString()} LP獲得）` : '';
  const shareUrl = typeof window !== 'undefined' ? window.location.origin : '';
  const shareText = isFirstWinner2027
    ? `LUCKY ONLINEで【2027年初獲得者】を達成しました！！✨\n「${prizeLabel}」を獲得！${rewardText}\n#LUCKYONLINE #2027年初獲得 #初獲得 #オンラインクレーンゲーム`
    : isOtoshidama
      ? `LUCKY ONLINEでお年玉景品「${prizeLabel}」を開封しました！${rewardText}\n#LUCKYONLINE #お年玉 #オンラインクレーンゲーム`
      : `LUCKY ONLINEで「${prizeLabel}」を獲得しました！${rewardText}\n#LUCKYONLINE #オンラインクレーンゲーム`;
  const xShareHref = `https://twitter.com/intent/tweet?text=${encodeURIComponent(shareText)}${
    shareUrl ? `&url=${encodeURIComponent(shareUrl)}` : ''
  }`;

  if (showFirstWinnerVideo && isFirstWinner2027) {
    return (
      <FirstWinner2027Overlay
        prizeName={prizeLabel}
        rewardPoints={rewardNum}
        onContinue={handleCloseFirstWinnerVideo}
      />
    );
  }

  if (showPrizeVideo && hasPrizeVideo) {
    return (
      <PrizeWinVideoOverlay
        videoUrl={prizeVideoUrl}
        prizeName={prizeLabel}
        rewardPoints={rewardNum}
        isOtoshidama={isOtoshidama}
        isTestPreview={isTestPreview}
        onContinue={handleClosePrizeVideo}
      />
    );
  }

  if (isOtoshidama && !envelopeOpened) {
    return (
      <div className="max-w-lg mx-auto py-8 px-4 space-y-6 text-center">
        {isTestPreview && (
          <div className="px-3 py-2 rounded-xl bg-amber-500/20 border border-amber-400/50 text-amber-200 text-xs font-bold">
            テスト獲得画面プレビュー中（実データの獲得回数やLPは変動しません）
          </div>
        )}
        <div className="relative overflow-hidden bg-gradient-to-b from-[#450a0a] via-[#2b1114] to-[#1a1014] border-2 border-amber-400/60 rounded-3xl p-8 space-y-6 shadow-2xl shadow-red-950/60">
          <div className="pointer-events-none absolute -top-20 left-1/2 -translate-x-1/2 w-64 h-64 rounded-full bg-amber-400/20 blur-3xl" />

          <div className="relative space-y-1.5">
            <p className="text-[11px] font-black tracking-[0.22em] text-amber-300">
              SPECIAL OTOSHIDAMA
            </p>
            <h1 className="font-display text-2xl sm:text-3xl font-black text-white leading-tight">
              お年玉が届きました！
            </h1>
            <p className="text-xs text-amber-100/85">
              「{prizeLabel}」のポチ袋をタップして開封しましょう
            </p>
          </div>

          {/* Interactive Pochibukuro SVG Envelope */}
          <div className="relative py-2 flex items-center justify-center">
            <button
              type="button"
              onClick={handleOpenEnvelope}
              className={`group relative focus:outline-none transition-transform hover:scale-105 active:scale-95 ${
                opening ? 'pochy-opening' : ''
              }`}
              aria-label="ポチ袋を開ける"
            >
              <svg viewBox="0 0 180 240" className="w-44 h-60 drop-shadow-[0_18px_28px_rgba(0,0,0,0.6)]">
                <defs>
                  <linearGradient id="pochyBody" x1="0%" y1="0%" x2="100%" y2="100%">
                    <stop offset="0%" stopColor="#dc2626" />
                    <stop offset="55%" stopColor="#b91c1c" />
                    <stop offset="100%" stopColor="#7f1d1d" />
                  </linearGradient>
                  <linearGradient id="pochyGold" x1="0%" y1="0%" x2="100%" y2="100%">
                    <stop offset="0%" stopColor="#fef08a" />
                    <stop offset="50%" stopColor="#f59e0b" />
                    <stop offset="100%" stopColor="#b45309" />
                  </linearGradient>
                </defs>

                {/* Envelope main body */}
                <rect x="20" y="20" width="140" height="202" rx="10" fill="url(#pochyBody)" stroke="url(#pochyGold)" strokeWidth="4" />

                {/* Subtle Japanese wave pattern lines */}
                <g opacity="0.18" stroke="#fef08a" strokeWidth="1.5" fill="none">
                  <circle cx="48" cy="196" r="18" />
                  <circle cx="90" cy="206" r="22" />
                  <circle cx="132" cy="196" r="18" />
                  <circle cx="90" cy="176" r="18" />
                </g>

                {/* Inner gold frame */}
                <rect x="30" y="30" width="120" height="182" rx="6" fill="none" stroke="#fde047" strokeWidth="1.5" strokeDasharray="4 3" opacity="0.75" />

                {/* Top flap */}
                <path
                  d="M20,24 L90,82 L160,24"
                  fill="#991b1b"
                  stroke="url(#pochyGold)"
                  strokeWidth="3.5"
                  strokeLinejoin="round"
                />

                {/* White center label paper (Noshi) */}
                <rect x="64" y="92" width="52" height="106" rx="4" fill="#fffbeb" stroke="url(#pochyGold)" strokeWidth="2.5" />
                <text x="90" y="122" textAnchor="middle" fontSize="22" fontWeight="900" fill="#991b1b">お</text>
                <text x="90" y="148" textAnchor="middle" fontSize="22" fontWeight="900" fill="#991b1b">年</text>
                <text x="90" y="174" textAnchor="middle" fontSize="22" fontWeight="900" fill="#991b1b">玉</text>

                {/* Mizuhiki red & gold cords */}
                <path d="M20,82 Q90,94 160,82" stroke="#fde047" strokeWidth="3.5" fill="none" />
                <path d="M20,88 Q90,100 160,88" stroke="#fecaca" strokeWidth="2" fill="none" />
                {/* Decorative bow knot */}
                <ellipse cx="74" cy="84" rx="14" ry="8" fill="none" stroke="#fde047" strokeWidth="3" transform="rotate(-18 74 84)" />
                <ellipse cx="106" cy="84" rx="14" ry="8" fill="none" stroke="#fde047" strokeWidth="3" transform="rotate(18 106 84)" />
                <circle cx="90" cy="86" r="6" fill="url(#pochyGold)" stroke="#7f1d1d" strokeWidth="1.5" />
              </svg>
              <Sparkles className="w-6 h-6 text-amber-300 absolute -top-1 -right-2 motion-safe:animate-pulse" />
              <Sparkles className="w-5 h-5 text-yellow-200 absolute bottom-8 -left-3 motion-safe:animate-pulse" />
            </button>
          </div>

          <button
            type="button"
            onClick={handleOpenEnvelope}
            disabled={opening}
            className="w-full min-h-[52px] px-5 py-3 rounded-2xl bg-gradient-to-r from-amber-500 via-yellow-400 to-amber-500 hover:brightness-110 disabled:opacity-70 text-red-950 text-base font-black shadow-lg shadow-amber-900/50 inline-flex items-center justify-center gap-2 transition-all"
          >
            <Sparkles className="w-5 h-5" />
            {opening ? '開封中...' : 'ポチ袋を開ける！'}
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="max-w-lg mx-auto py-8 px-4 space-y-6 text-center">
      {isTestPreview && (
        <div className="px-3 py-2 rounded-xl bg-amber-500/20 border border-amber-400/50 text-amber-200 text-xs font-bold">
          テスト獲得画面プレビュー中（実データの獲得回数やLPは変動しません）
        </div>
      )}
      <div
        className={`relative overflow-hidden rounded-3xl p-8 space-y-6 shadow-2xl border ${
          isOtoshidama
            ? 'bg-gradient-to-b from-[#7f1d1d] via-[#351318] to-[#1a1014] border-amber-300/70 shadow-red-950/60'
            : 'bg-gradient-to-b from-[#2f2446] via-[#23232b] to-[#1e1d26] border-amber-400/40 shadow-violet-950/50'
        }`}
      >
        <div
          className={`pointer-events-none absolute -top-16 -left-16 w-44 h-44 rounded-full blur-3xl ${
            isOtoshidama ? 'bg-amber-300/25' : 'bg-amber-400/15'
          }`}
        />
        <div
          className={`pointer-events-none absolute -bottom-16 -right-16 w-44 h-44 rounded-full blur-3xl ${
            isOtoshidama ? 'bg-red-500/25' : 'bg-violet-500/20'
          }`}
        />

        {/* Golden coin burst when Otoshidama envelope opens */}
        {isOtoshidama && (
          <div className="pointer-events-none absolute inset-x-0 top-32 flex items-center justify-center">
            {COIN_BURST_SPECS.map((c, idx) => (
              <span
                key={idx}
                className="pochy-coin absolute w-4 h-4 rounded-full border border-white/60 shadow-lg"
                style={{
                  backgroundColor: c.color,
                  animationDelay: `${c.delay}s`,
                  ['--tx' as string]: `${c.tx}px`,
                  ['--ty' as string]: `${c.ty}px`,
                }}
              />
            ))}
          </div>
        )}

        <div className="relative space-y-4">
          <div className="relative w-24 h-24 mx-auto">
            <div
              className={`w-24 h-24 rounded-full border-2 flex items-center justify-center shadow-lg motion-safe:animate-bounce ${
                isOtoshidama
                  ? 'bg-gradient-to-br from-amber-300/40 to-red-600/40 border-amber-200 text-amber-200 shadow-amber-500/30'
                  : 'bg-gradient-to-br from-amber-400/30 to-violet-500/30 border-amber-300/70 text-amber-300 shadow-amber-500/20'
              }`}
            >
              <Trophy className="w-12 h-12" />
            </div>
            <Sparkles className="w-6 h-6 text-amber-300 absolute -top-1 -right-2 motion-safe:animate-pulse" />
            <Sparkles className="w-5 h-5 text-yellow-200 absolute bottom-0 -left-2 motion-safe:animate-pulse" />
          </div>

          <div className="space-y-2">
            {isFirstWinner2027 && (
              <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-gradient-to-r from-amber-500/30 via-yellow-400/35 to-amber-500/30 border border-amber-300/70 text-amber-200 text-[11px] font-black tracking-wider">
                <Sparkles className="w-3.5 h-3.5" />
                2027年初獲得者
              </div>
            )}
            <p className="text-xs font-bold tracking-[0.2em] text-amber-300">
              {isOtoshidama ? 'お年玉 開封完了！' : 'CONGRATULATIONS!'}
            </p>
            <h1 className="font-display text-2xl sm:text-3xl font-extrabold text-white leading-tight">
              {isOtoshidama ? 'おめでとうございます！' : '景品を獲得しました！'}
            </h1>
            <p className="text-base font-bold text-amber-50 pt-1">
              {lastWinInfo?.prizeName || '獲得した景品'}
            </p>
            {lastWinInfo?.boothName && (
              <p className="text-xs text-zinc-300/80 font-mono">
                ブース: {lastWinInfo.boothName}
                {lastWinInfo.sessionId ? ` · ID: ${lastWinInfo.sessionId}` : ''}
              </p>
            )}
          </div>

          {rewardNum > 0 && (
            <div
              className={`inline-flex items-center gap-2 px-6 py-3 rounded-2xl border font-mono font-extrabold tabular-nums ${
                isOtoshidama
                  ? 'bg-gradient-to-r from-amber-400/25 via-yellow-300/30 to-amber-400/25 border-amber-200 text-amber-100 text-2xl shadow-lg shadow-amber-500/25'
                  : 'bg-amber-400/15 border-amber-300/40 text-amber-200 text-lg'
              }`}
            >
              <Coins className={isOtoshidama ? 'w-6 h-6 text-amber-200' : 'w-5 h-5 text-amber-300'} />
              +{rewardNum.toLocaleString()} LP 獲得
            </div>
          )}

          <p className="text-xs text-zinc-200 leading-relaxed">
            {isOtoshidama
              ? 'お年玉ポイント（LP）は残高に反映されました。本年もLUCKY ONLINEをお楽しみください！'
              : 'おめでとうございます！獲得ポイント（LP）は残高に反映され、次のプレイでもそのまま使えます。'}
          </p>
        </div>

        <div className="relative space-y-2.5 pt-2">
          {isTestPreview && (
            <button
              type="button"
              onClick={() => navigate('admin')}
              className="w-full min-h-[48px] px-4 py-3 rounded-xl bg-amber-500 hover:bg-amber-400 text-[#231405] text-sm font-black inline-flex items-center justify-center gap-1.5 transition-colors"
            >
              管理者画面へ戻る
              <ChevronRight className="w-4 h-4" />
            </button>
          )}
          <a
            href={xShareHref}
            target="_blank"
            rel="noopener noreferrer"
            className="w-full min-h-[48px] px-4 py-3 rounded-xl bg-black hover:bg-zinc-900 border border-white/25 text-white text-sm font-bold inline-flex items-center justify-center gap-2 transition-colors"
          >
            <Share2 className="w-4 h-4" />
            Xでシェア
          </a>
          <button
            type="button"
            onClick={() => navigate('home')}
            className="w-full min-h-[48px] px-4 py-3 rounded-xl bg-violet-600 hover:bg-violet-500 text-white text-sm font-bold inline-flex items-center justify-center gap-1.5 transition-colors"
          >
            <Home className="w-4 h-4" />
            ホームへ戻る
            <ChevronRight className="w-4 h-4" />
          </button>
          <div className="grid grid-cols-2 gap-2.5">
            <button
              type="button"
              onClick={() => navigate('ranking')}
              className="min-h-[44px] px-3 py-2.5 rounded-xl bg-[#2f2f3b] hover:bg-[#3a3a48] text-amber-200 text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-colors"
            >
              <Trophy className="w-4 h-4" />
              ランキングを見る
            </button>
            <button
              type="button"
              onClick={() => navigate('play_history')}
              className="min-h-[44px] px-3 py-2.5 rounded-xl bg-[#2f2f3b] hover:bg-[#3a3a48] text-zinc-100 text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-colors"
            >
              <Award className="w-4 h-4" />
              プレイ履歴
            </button>
          </div>
        </div>
      </div>

      <AdMaxBanner
        scriptUrl={ADMAX_WIN_DEX_URL}
        compact
        slotKey={`win_${lastWinInfo?.awardedAt || 'default'}`}
      />
    </div>
  );
}
