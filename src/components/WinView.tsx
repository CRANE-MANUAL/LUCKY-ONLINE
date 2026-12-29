import React, { useEffect } from 'react';
import { Award, ChevronRight, Coins, Home, Share2, Sparkles, Trophy } from 'lucide-react';
import { useApp } from '../context/AppContext';
import { playGetSfx } from '../lib/sound';
import { ADMAX_WIN_DEX_URL, AdMaxBanner } from './AdMaxBanner';

export function WinView() {
  const { lastWinInfo, navigate } = useApp();

  useEffect(() => {
    playGetSfx();
  }, [lastWinInfo?.awardedAt]);

  const prizeLabel = lastWinInfo?.prizeName || '景品';
  const rewardText =
    typeof lastWinInfo?.rewardPoints === 'number' && lastWinInfo.rewardPoints > 0
      ? `（+${lastWinInfo.rewardPoints.toLocaleString()} LP獲得）`
      : '';
  const shareUrl = typeof window !== 'undefined' ? window.location.origin : '';
  const shareText = `LUCKY ONLINEで「${prizeLabel}」を獲得しました！${rewardText}\n#LUCKYONLINE #オンラインクレーンゲーム`;
  const xShareHref = `https://twitter.com/intent/tweet?text=${encodeURIComponent(shareText)}${
    shareUrl ? `&url=${encodeURIComponent(shareUrl)}` : ''
  }`;

  return (
    <div className="max-w-lg mx-auto py-8 px-4 space-y-6 text-center">
      <div className="relative overflow-hidden bg-gradient-to-b from-[#2f2446] via-[#23232b] to-[#1e1d26] border border-amber-400/40 rounded-3xl p-8 space-y-6 shadow-2xl shadow-violet-950/50">
        <div className="pointer-events-none absolute -top-16 -left-16 w-44 h-44 rounded-full bg-amber-400/15 blur-3xl" />
        <div className="pointer-events-none absolute -bottom-16 -right-16 w-44 h-44 rounded-full bg-violet-500/20 blur-3xl" />

        <div className="relative space-y-4">
          <div className="relative w-24 h-24 mx-auto">
            <div className="w-24 h-24 rounded-full bg-gradient-to-br from-amber-400/30 to-violet-500/30 border-2 border-amber-300/70 flex items-center justify-center text-amber-300 shadow-lg shadow-amber-500/20 motion-safe:animate-bounce">
              <Trophy className="w-12 h-12" />
            </div>
            <Sparkles className="w-6 h-6 text-amber-300 absolute -top-1 -right-2 motion-safe:animate-pulse" />
            <Sparkles className="w-5 h-5 text-violet-300 absolute bottom-0 -left-2 motion-safe:animate-pulse" />
          </div>

          <div className="space-y-2">
            <p className="text-xs font-bold tracking-[0.2em] text-amber-300">CONGRATULATIONS!</p>
            <h1 className="font-display text-2xl sm:text-3xl font-extrabold text-white leading-tight">
              景品を獲得しました！
            </h1>
            <p className="text-base font-bold text-violet-100 pt-1">
              {lastWinInfo?.prizeName || '獲得した景品'}
            </p>
            {lastWinInfo?.boothName && (
              <p className="text-xs text-zinc-400 font-mono">
                ブース: {lastWinInfo.boothName}
                {lastWinInfo.sessionId ? ` · ID: ${lastWinInfo.sessionId}` : ''}
              </p>
            )}
          </div>

          {typeof lastWinInfo?.rewardPoints === 'number' && lastWinInfo.rewardPoints > 0 && (
            <div className="inline-flex items-center gap-2 px-5 py-2.5 rounded-2xl bg-amber-400/15 border border-amber-300/40 text-amber-200 font-mono text-lg font-extrabold tabular-nums">
              <Coins className="w-5 h-5 text-amber-300" />
              +{lastWinInfo.rewardPoints.toLocaleString()} LP 獲得
            </div>
          )}

          <p className="text-xs text-zinc-300 leading-relaxed">
            おめでとうございます！獲得ポイント（LP）は残高に反映され、次のプレイでもそのまま使えます。
          </p>
        </div>

        <div className="relative space-y-2.5 pt-2">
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
