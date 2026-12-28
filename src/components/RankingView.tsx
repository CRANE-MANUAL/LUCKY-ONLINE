import React, { useCallback, useEffect, useState } from 'react';
import { Award, Coins, Crown, RefreshCw, Trophy, User } from 'lucide-react';
import { collection, getDocs, limit, orderBy, query } from 'firebase/firestore';
import { useApp } from '../context/AppContext';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import { LeaderboardEntry } from '../types';

type RankingTab = 'wins' | 'points';

function getRankStyle(rank: number): {
  row: string;
  badge: string;
  icon: React.ReactNode;
} {
  if (rank === 1) {
    return {
      row: 'bg-amber-950/30 border-amber-400/50',
      badge: 'text-amber-300',
      icon: <Crown className="w-5 h-5 text-amber-300" />,
    };
  }
  if (rank === 2) {
    return {
      row: 'bg-zinc-800/70 border-zinc-300/40',
      badge: 'text-zinc-200',
      icon: <Award className="w-5 h-5 text-zinc-200" />,
    };
  }
  if (rank === 3) {
    return {
      row: 'bg-orange-950/25 border-orange-400/40',
      badge: 'text-orange-300',
      icon: <Award className="w-5 h-5 text-orange-300" />,
    };
  }
  return {
    row: 'bg-[#23232b] border-white/10',
    badge: 'text-zinc-400',
    icon: null,
  };
}

export function RankingView() {
  const { firebaseUser, profile, guestState, loginWithGoogle } = useApp();
  const [tab, setTab] = useState<RankingTab>('wins');
  const [entries, setEntries] = useState<LeaderboardEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  const loadRankings = useCallback(async (activeTab: RankingTab, isManual = false) => {
    if (isManual) {
      setRefreshing(true);
    } else {
      setLoading(true);
    }
    try {
      const sortField = activeTab === 'wins' ? 'totalWins' : 'totalWonPoints';
      const q = query(collection(db, 'rankings'), orderBy(sortField, 'desc'), limit(50));
      const snap = await getDocs(q);
      const rows = snap.docs
        .map((d) => ({ ...(d.data() as LeaderboardEntry), uid: d.id }))
        .filter((r) => (activeTab === 'wins' ? (r.totalWins || 0) > 0 : (r.totalWonPoints || 0) > 0));
      setEntries(rows);
    } catch (err) {
      handleFirestoreError(err, OperationType.LIST, 'rankings');
      setEntries([]);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    loadRankings(tab);
  }, [tab, loadRankings]);

  const isGuest = !firebaseUser || !profile;
  const myUid = firebaseUser?.uid || null;
  const myRankIndex = myUid ? entries.findIndex((e) => e.uid === myUid) : -1;
  const myWins = isGuest ? guestState.totalWins : profile.totalWins || 0;
  const myPoints = isGuest ? guestState.totalWonPoints || 0 : profile.totalWonPoints || 0;
  const myMetricValue = tab === 'wins' ? myWins : myPoints;
  const myMetricLabel = tab === 'wins' ? `${myMetricValue.toLocaleString('ja-JP')} 回` : `${myMetricValue.toLocaleString('ja-JP')} LP`;

  return (
    <div className="max-w-3xl mx-auto space-y-5">
      <div className="flex items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-bold text-white flex items-center gap-2">
            <Trophy className="w-5 h-5 text-amber-300" />
            ランキング
          </h1>
          <p className="text-xs text-zinc-400 mt-0.5">
            {tab === 'wins'
              ? '景品の獲得回数（累計）トップ50'
              : '獲得報酬の累計LP（プレイで使っても減りません）トップ50'}
          </p>
        </div>
        <button
          type="button"
          onClick={() => loadRankings(tab, true)}
          disabled={loading || refreshing}
          className="min-h-[40px] px-3.5 rounded-xl bg-[#25252e] hover:bg-[#30303b] border border-white/10 text-xs font-semibold text-zinc-200 inline-flex items-center gap-1.5 disabled:opacity-50 whitespace-nowrap shrink-0"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
          更新
        </button>
      </div>

      {/* Ranking type tabs */}
      <div className="grid grid-cols-2 gap-2 p-1 rounded-2xl bg-[#23232b] border border-white/10">
        <button
          type="button"
          onClick={() => setTab('wins')}
          className={`min-h-[44px] px-3 rounded-xl text-xs sm:text-sm font-bold inline-flex items-center justify-center gap-1.5 transition-colors ${
            tab === 'wins'
              ? 'bg-violet-600 text-white shadow'
              : 'text-zinc-400 hover:text-white'
          }`}
        >
          <Trophy className="w-4 h-4 shrink-0" />
          獲得数ランキング
        </button>
        <button
          type="button"
          onClick={() => setTab('points')}
          className={`min-h-[44px] px-3 rounded-xl text-xs sm:text-sm font-bold inline-flex items-center justify-center gap-1.5 transition-colors ${
            tab === 'points'
              ? 'bg-violet-600 text-white shadow'
              : 'text-zinc-400 hover:text-white'
          }`}
        >
          <Coins className="w-4 h-4 shrink-0" />
          獲得ポイントランキング
        </button>
      </div>

      {/* Current user summary card */}
      <div className="bg-[#23232b] border border-violet-400/30 rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-10 h-10 rounded-xl bg-violet-500/20 border border-violet-400/30 flex items-center justify-center shrink-0">
            <User className="w-5 h-5 text-violet-300" />
          </div>
          <div className="min-w-0">
            <p className="text-[11px] text-zinc-400">
              {isGuest ? 'あなたの記録（ログインなし）' : 'あなたの順位・記録'}
            </p>
            <p className="text-sm font-bold text-white truncate">
              {isGuest ? guestState.displayName : profile.displayName}
            </p>
          </div>
        </div>
        <div className="flex items-center justify-between sm:justify-end gap-4">
          {!isGuest && (
            <div className="text-left sm:text-right">
              <p className="text-[10px] text-zinc-400">順位</p>
              <p className="font-mono text-base font-bold text-violet-300 tabular-nums">
                {myRankIndex >= 0 ? `${myRankIndex + 1}位` : '圏外'}
              </p>
            </div>
          )}
          <div className="text-right">
            <p className="text-[10px] text-zinc-400">
              {tab === 'wins' ? '累計獲得数' : '累計獲得LP'}
            </p>
            <p className="font-mono text-base font-bold text-white tabular-nums">
              {myMetricLabel}
            </p>
          </div>
        </div>
      </div>

      {isGuest && (
        <div className="bg-[#1f1e27] border border-white/10 rounded-xl px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 text-xs">
          <p className="text-zinc-300">
            Googleアカウントでログインすると、全体ランキングに掲載されます。
          </p>
          <button
            type="button"
            onClick={loginWithGoogle}
            className="min-h-[38px] px-4 rounded-xl bg-violet-600 hover:bg-violet-500 text-white font-semibold whitespace-nowrap shrink-0"
          >
            Googleでログイン
          </button>
        </div>
      )}

      {/* Leaderboard list */}
      {loading ? (
        <div className="space-y-2.5">
          {[1, 2, 3, 4, 5].map((n) => (
            <div key={n} className="h-16 rounded-xl bg-[#23232b] border border-white/5 animate-pulse" />
          ))}
        </div>
      ) : entries.length === 0 ? (
        <div className="bg-[#23232b] border border-white/10 rounded-2xl p-10 text-center space-y-2">
          <Trophy className="w-9 h-9 text-zinc-600 mx-auto" />
          <p className="text-sm font-semibold text-zinc-300">まだランキングデータがありません</p>
          <p className="text-xs text-zinc-500">
            獲得判定が確定すると、ここに順位が表示されます。
          </p>
        </div>
      ) : (
        <div className="space-y-2">
          {entries.map((entry, idx) => {
            const rank = idx + 1;
            const style = getRankStyle(rank);
            const isMe = myUid !== null && entry.uid === myUid;
            const value = tab === 'wins' ? entry.totalWins || 0 : entry.totalWonPoints || 0;
            const unit = tab === 'wins' ? '回' : 'LP';

            return (
              <div
                key={entry.uid}
                className={`rounded-xl border px-4 py-3 flex items-center justify-between gap-3 ${style.row} ${
                  isMe ? 'ring-1 ring-violet-400/70' : ''
                }`}
              >
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-9 text-center shrink-0 flex items-center justify-center">
                    {style.icon ? (
                      style.icon
                    ) : (
                      <span className={`font-mono text-sm font-bold tabular-nums ${style.badge}`}>
                        {rank}
                      </span>
                    )}
                  </div>
                  <div className="min-w-0">
                    <p className="text-sm font-bold text-white truncate flex items-center gap-2">
                      <span className="truncate">{entry.displayName}</span>
                      {isMe && (
                        <span className="text-[10px] font-semibold text-violet-300 shrink-0">
                          あなた
                        </span>
                      )}
                    </p>
                    <p className="text-[11px] text-zinc-400 tabular-nums">
                      {tab === 'wins'
                        ? `累計獲得LP: ${(entry.totalWonPoints || 0).toLocaleString('ja-JP')} LP`
                        : `獲得数: ${(entry.totalWins || 0).toLocaleString('ja-JP')} 回`}
                    </p>
                  </div>
                </div>
                <div className="text-right shrink-0">
                  <p className="font-mono text-base sm:text-lg font-extrabold text-white tabular-nums">
                    {value.toLocaleString('ja-JP')}
                    <span className="text-xs font-semibold text-zinc-400 ml-1">{unit}</span>
                  </p>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
