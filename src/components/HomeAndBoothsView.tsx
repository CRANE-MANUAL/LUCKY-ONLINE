import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Camera,
  ChevronRight,
  Coins,
  Cpu,
  Gamepad2,
  Package,
  Search,
  Settings,
  Users,
  VideoOff,
} from 'lucide-react';
import { useApp } from '../context/AppContext';
import { isSafeHttpUrl } from '../lib/firebase';
import { Booth } from '../types';
import { Logo } from './Logo';

function isFresh(lastSeenAt?: number | null): boolean {
  return typeof lastSeenAt === 'number' && Date.now() - lastSeenAt < 15000;
}

export function BoothCard({ booth, onOpen }: { booth: Booth; onOpen: (id: string) => void }) {
  const espOnline = booth.esp32Online && isFresh(booth.esp32LastSeenAt);
  const camOnline = booth.cameraOnline && isFresh(booth.cameraLastSeenAt);
  const isOccupied = Boolean(
    booth.currentPlayerId && (!booth.turnExpiresAt || booth.turnExpiresAt > Date.now())
  );
  const statusLabel = booth.emergencyStopped
    ? '緊急停止'
    : booth.status === 'maintenance'
      ? 'メンテナンス'
      : booth.status === 'stopped'
        ? '停止中'
        : isOccupied
          ? 'プレイ中'
          : '空台';

  const statusClass = booth.emergencyStopped
    ? 'text-red-400'
    : booth.status !== 'active'
      ? 'text-amber-300'
      : isOccupied
        ? 'text-violet-300'
        : 'text-emerald-400';

  return (
    <div className="bg-[#23232b] border border-white/10 rounded-2xl overflow-hidden flex flex-col">
      <div className="relative aspect-[4/3] bg-[#2a2a35] flex items-center justify-center overflow-hidden">
        {isSafeHttpUrl(booth.prizeImageUrl) ? (
          <img
            src={booth.prizeImageUrl}
            alt={booth.prizeName || booth.name}
            referrerPolicy="no-referrer"
            className="w-full h-full object-cover"
          />
        ) : (
          <div className="flex flex-col items-center justify-center gap-2 text-zinc-500 p-4 text-center">
            <Package className="w-9 h-9 text-violet-400/50" />
            <span className="text-xs font-medium text-zinc-400">{booth.code}</span>
          </div>
        )}
        <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/85 via-black/45 to-transparent p-3 flex items-end justify-between gap-2">
          <div className="min-w-0">
            <p className="text-xs font-semibold text-white truncate">{booth.name}</p>
            <p className="text-[11px] text-zinc-300 truncate">{booth.prizeName || '景品未設定'}</p>
          </div>
          <span className="text-xs font-mono font-semibold text-violet-200 tabular-nums shrink-0">
            {booth.priceCoins} CP
          </span>
        </div>
      </div>

      <div className="p-3.5 flex flex-col gap-3 flex-1">
        <div className="flex items-center justify-between gap-2 text-[11px] text-zinc-400">
          <span className={`font-semibold ${statusClass}`}>{statusLabel}</span>
          <span aria-hidden="true">·</span>
          <span className="inline-flex items-center gap-1 whitespace-nowrap">
            <Cpu className="w-3.5 h-3.5" />
            {espOnline ? '実機接続' : '実機未接続'}
          </span>
          <span aria-hidden="true">·</span>
          <span className="inline-flex items-center gap-1 whitespace-nowrap">
            {camOnline ? <Camera className="w-3.5 h-3.5 text-emerald-400" /> : <VideoOff className="w-3.5 h-3.5" />}
            {camOnline ? '映像あり' : '映像なし'}
          </span>
        </div>

        <div className="flex items-center justify-between text-xs text-zinc-400">
          <span className="font-mono text-zinc-500">{booth.code}</span>
          <span className="inline-flex items-center gap-1 tabular-nums">
            <Users className="w-3.5 h-3.5" />
            待機 {booth.queueCount}人
          </span>
        </div>

        <button
          type="button"
          onClick={() => onOpen(booth.id)}
          className="mt-auto w-full min-h-[42px] px-4 py-2 rounded-xl bg-violet-600 hover:bg-violet-500 active:scale-[0.99] text-white text-sm font-semibold transition-all flex items-center justify-center gap-1.5"
        >
          {booth.status !== 'active' || booth.emergencyStopped ? '状態を確認' : isOccupied ? '順番待ち / 観戦' : 'ブースに入る'}
          <ChevronRight className="w-4 h-4" />
        </button>
      </div>
    </div>
  );
}

export function HomeAndBoothsView({ mode }: { mode: 'home' | 'booths' }) {
  const { booths, boothsLoading, prizes, notices, settings, isAdmin, profile, navigate } = useApp();
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState('ALL');

  const categories = useMemo(() => {
    const set = new Set<string>();
    booths.forEach((b) => {
      if (b.category) set.add(b.category);
    });
    prizes.forEach((p) => {
      if (p.category) set.add(p.category);
    });
    return ['ALL', ...Array.from(set)];
  }, [booths, prizes]);

  const filteredBooths = useMemo(() => {
    const kw = search.trim().toLowerCase();
    return booths.filter((b) => {
      const catOk = category === 'ALL' || b.category === category;
      if (!catOk) return false;
      if (!kw) return true;
      return (
        b.name.toLowerCase().includes(kw) ||
        b.code.toLowerCase().includes(kw) ||
        (b.prizeName || '').toLowerCase().includes(kw)
      );
    });
  }, [booths, search, category]);

  const filteredPrizes = useMemo(() => {
    const kw = search.trim().toLowerCase();
    return prizes.filter((p) => {
      const catOk = category === 'ALL' || p.category === category;
      if (!catOk) return false;
      if (!kw) return true;
      return p.title.toLowerCase().includes(kw) || (p.description || '').toLowerCase().includes(kw);
    });
  }, [prizes, search, category]);

  const onlineBooths = booths.filter((b) => b.esp32Online && isFresh(b.esp32LastSeenAt)).length;
  const latestNotice = notices[0];

  return (
    <div className="space-y-6">
      {settings?.maintenanceMode && (
        <div className="bg-amber-500/10 border border-amber-400/30 rounded-2xl p-4 flex items-start gap-3">
          <AlertTriangle className="w-5 h-5 text-amber-300 shrink-0 mt-0.5" />
          <div className="space-y-1 text-sm">
            <p className="font-semibold text-amber-200">現在メンテナンスモードが有効です</p>
            <p className="text-zinc-300 text-xs leading-relaxed">
              {settings.maintenanceMessage || '実機の調整作業中です。操作は管理者のみ許可されます。'}
            </p>
          </div>
        </div>
      )}

      {/* Search & Category Tabs inspired by the screenshot */}
      <div className="space-y-3">
        <div className="relative">
          <Search className="w-4 h-4 text-zinc-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="筐体名・コード・景品名で検索"
            className="w-full min-h-[44px] pl-10 pr-4 rounded-xl bg-[#292933] border border-white/10 text-sm text-white placeholder:text-zinc-500 focus:outline-none focus:border-violet-500"
          />
        </div>

        <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
          {categories.map((cat) => (
            <button
              key={cat}
              type="button"
              onClick={() => setCategory(cat)}
              className={`px-3.5 py-2 rounded-lg text-xs font-semibold whitespace-nowrap shrink-0 transition-colors ${
                category === cat
                  ? 'bg-violet-600 text-white'
                  : 'bg-[#25252e] text-zinc-400 hover:text-white border border-white/5'
              }`}
            >
              {cat === 'ALL' ? 'すべて' : cat}
            </button>
          ))}
        </div>
      </div>

      {/* Hero banner on Home */}
      {mode === 'home' && (
        <section className="rounded-2xl bg-gradient-to-br from-[#2d2542] via-[#23232c] to-[#1e1e26] border border-violet-500/25 p-5 sm:p-6 lg:p-8 flex flex-col lg:flex-row lg:items-center gap-6">
          <div className="flex items-center gap-4 shrink-0">
            <Logo size="lg" />
            <div className="lg:hidden">
              <h1 className="font-display text-2xl font-extrabold tracking-tight text-white">
                LUCKY ONLINE
              </h1>
              <p className="text-xs text-violet-300 mt-0.5">実機連動オンラインクレーン</p>
            </div>
          </div>

          <div className="flex-1 space-y-2.5 min-w-0">
            <h1 className="hidden lg:block font-display text-3xl font-extrabold tracking-tight text-white text-balance">
              実機のクレーンゲームを、そのままスマホで遠隔操作
            </h1>
            <p className="text-sm text-zinc-300 leading-relaxed max-w-2xl">
              WebRTC低遅延映像と認証付きMQTT over WebSocket制御により、ESP32＋8chリレーで実機クレーンを操作できます。ブースと景品はすべてデータベースで管理されています。
            </p>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-zinc-400 pt-1">
              <span className="tabular-nums">登録ブース {booths.length} 台</span>
              <span aria-hidden="true">·</span>
              <span className="tabular-nums">実機接続中 {onlineBooths} 台</span>
              <span aria-hidden="true">·</span>
              <span className="inline-flex items-center gap-1 tabular-nums text-violet-300">
                <Coins className="w-3.5 h-3.5" />
                保有 {profile ? profile.coins : 0} CP
              </span>
            </div>
          </div>

          <div className="flex flex-wrap gap-2.5 shrink-0">
            <button
              type="button"
              onClick={() => navigate('booths')}
              className="min-h-[44px] px-5 py-2.5 rounded-xl bg-violet-600 hover:bg-violet-500 text-white text-sm font-semibold transition-colors whitespace-nowrap"
            >
              筐体一覧を見る
            </button>
            {isAdmin && (
              <button
                type="button"
                onClick={() => navigate('admin')}
                className="min-h-[44px] px-4 py-2.5 rounded-xl bg-[#32323e] hover:bg-[#3c3c4a] text-zinc-100 text-sm font-semibold transition-colors inline-flex items-center gap-1.5 whitespace-nowrap"
              >
                <Settings className="w-4 h-4" />
                管理者画面
              </button>
            )}
          </div>
        </section>
      )}

      {/* Latest Notice Bar */}
      {mode === 'home' && latestNotice && (
        <button
          type="button"
          onClick={() => navigate('notices')}
          className="w-full text-left bg-[#23232b] hover:bg-[#2a2a35] border border-white/10 rounded-xl px-4 py-3 flex items-center justify-between gap-3 transition-colors"
        >
          <div className="flex items-center gap-3 min-w-0">
            <span className="text-[11px] font-semibold text-violet-300 whitespace-nowrap shrink-0">
              お知らせ
            </span>
            <span className="text-sm text-zinc-200 truncate">{latestNotice.title}</span>
          </div>
          <ChevronRight className="w-4 h-4 text-zinc-500 shrink-0" />
        </button>
      )}

      {/* Booths Section */}
      <section className="space-y-4">
        <div className="flex items-center justify-between gap-3 border-b border-white/10 pb-2.5">
          <h2 className="text-base font-bold text-white flex items-center gap-2">
            <Gamepad2 className="w-5 h-5 text-violet-400" />
            {mode === 'home' ? '稼働ブース一覧' : '筐体選択'}
          </h2>
          <span className="text-xs text-zinc-400 tabular-nums">{filteredBooths.length} 件</span>
        </div>

        {boothsLoading ? (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {[1, 2, 3].map((n) => (
              <div key={n} className="h-64 rounded-2xl bg-[#23232b] border border-white/5 animate-pulse" />
            ))}
          </div>
        ) : filteredBooths.length === 0 ? (
          <div className="bg-[#23232b] border border-white/10 rounded-2xl p-8 text-center space-y-3">
            <Gamepad2 className="w-10 h-10 text-zinc-600 mx-auto" />
            <div className="space-y-1">
              <p className="text-sm font-semibold text-zinc-200">
                登録されているブースがありません
              </p>
              <p className="text-xs text-zinc-400 leading-relaxed max-w-md mx-auto">
                このアプリはサンプルデータを自動追加しません。管理者が「管理者画面」から実機ブースと景品をデータベースに登録すると、ここに表示されます。
              </p>
            </div>
            {isAdmin ? (
              <button
                type="button"
                onClick={() => navigate('admin')}
                className="inline-flex items-center gap-2 min-h-[44px] px-5 py-2.5 rounded-xl bg-violet-600 hover:bg-violet-500 text-white text-sm font-semibold transition-colors"
              >
                <Settings className="w-4 h-4" />
                管理者画面でブースを登録する
              </button>
            ) : (
              <button
                type="button"
                onClick={() => navigate('support')}
                className="inline-flex items-center gap-2 min-h-[44px] px-5 py-2.5 rounded-xl bg-[#2e2e38] hover:bg-[#383846] text-zinc-200 text-sm font-semibold transition-colors"
              >
                セットアップ手順を確認
              </button>
            )}
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {filteredBooths.map((booth) => (
              <BoothCard key={booth.id} booth={booth} onOpen={(id) => navigate('play', id)} />
            ))}
          </div>
        )}
      </section>

      {/* Prize Catalog Section (only shown on Home when prizes exist or admin needs empty cue) */}
      {mode === 'home' && (
        <section className="space-y-4">
          <div className="flex items-center justify-between gap-3 border-b border-white/10 pb-2.5">
            <h2 className="text-base font-bold text-white flex items-center gap-2">
              <Package className="w-5 h-5 text-violet-400" />
              景品ラインナップ
            </h2>
            <span className="text-xs text-zinc-400 tabular-nums">{filteredPrizes.length} 件</span>
          </div>

          {filteredPrizes.length === 0 ? (
            <div className="bg-[#23232b] border border-white/10 rounded-xl p-6 text-center text-xs text-zinc-400">
              登録済みの景品はまだありません。管理者画面の「景品登録」タブから追加できます。
            </div>
          ) : (
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3">
              {filteredPrizes.map((prize) => (
                <div
                  key={prize.id}
                  className="bg-[#23232b] border border-white/10 rounded-xl overflow-hidden flex flex-col"
                >
                  <div className="aspect-square bg-[#2a2a35] flex items-center justify-center overflow-hidden">
                    {isSafeHttpUrl(prize.imageUrl) ? (
                      <img
                        src={prize.imageUrl}
                        alt={prize.title}
                        referrerPolicy="no-referrer"
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      <Package className="w-8 h-8 text-zinc-600" />
                    )}
                  </div>
                  <div className="p-3 space-y-1 flex-1 flex flex-col">
                    <p className="text-xs font-semibold text-white line-clamp-2">{prize.title}</p>
                    <p className="text-[11px] text-zinc-400 mt-auto tabular-nums">
                      {prize.category} · 在庫 {prize.stock}
                    </p>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      )}
    </div>
  );
}
