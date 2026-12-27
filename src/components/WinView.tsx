import React from 'react';
import { Award, ChevronRight, Home, Trophy } from 'lucide-react';
import { useApp } from '../context/AppContext';

export function WinView() {
  const { lastWinInfo, navigate } = useApp();

  return (
    <div className="max-w-lg mx-auto py-8 px-4 space-y-6 text-center">
      <div className="bg-[#23232b] border border-violet-500/30 rounded-3xl p-8 space-y-5">
        <div className="w-20 h-20 mx-auto rounded-full bg-violet-600/20 border border-violet-400/40 flex items-center justify-center text-violet-300">
          <Trophy className="w-10 h-10" />
        </div>
        <div className="space-y-2">
          <p className="text-xs font-semibold text-violet-300">PRIZE ACQUIRED</p>
          <h1 className="font-display text-2xl font-extrabold text-white">景品獲得画面</h1>
          <p className="text-sm text-zinc-300">
            {lastWinInfo ? lastWinInfo.prizeName : '獲得報告が選択されました'}
          </p>
          {lastWinInfo && (
            <p className="text-xs text-zinc-400 font-mono">
              ブース: {lastWinInfo.boothName} · ID: {lastWinInfo.sessionId}
            </p>
          )}
        </div>
        <p className="text-xs text-zinc-400 leading-relaxed">
          実機の落下確認は管理者が映像および履歴をもとに行います。獲得確定・在庫反映は管理者画面から処理されます。
        </p>
        <div className="flex flex-col sm:flex-row gap-2.5 pt-2">
          <button
            type="button"
            onClick={() => navigate('play_history')}
            className="flex-1 min-h-[44px] px-4 py-2.5 rounded-xl bg-[#2f2f3b] hover:bg-[#3a3a48] text-white text-sm font-semibold inline-flex items-center justify-center gap-1.5"
          >
            <Award className="w-4 h-4" />
            プレイ履歴を確認
          </button>
          <button
            type="button"
            onClick={() => navigate('home')}
            className="flex-1 min-h-[44px] px-4 py-2.5 rounded-xl bg-violet-600 hover:bg-violet-500 text-white text-sm font-semibold inline-flex items-center justify-center gap-1.5"
          >
            <Home className="w-4 h-4" />
            ホームへ戻る
            <ChevronRight className="w-4 h-4" />
          </button>
        </div>
      </div>
    </div>
  );
}
