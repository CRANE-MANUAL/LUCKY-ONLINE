import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ChevronRight,
  Gift,
  Lock,
  Package,
  Search,
  Settings,
  Trophy,
} from 'lucide-react';
import { useApp } from '../context/AppContext';
import { buildOwnedCharacterIdSet, getPrizeCharacterUnlockInfo } from '../lib/characterUnlock';
import { isSafeHttpUrl } from '../lib/firebase';
import { formatRewardRange, getPrizeRewardRange } from '../lib/rewardPoints';
import { Booth, Prize } from '../types';
import { SeasonalBanner } from './SeasonalBackdrop';

interface PlayablePrizeItem {
  key: string;
  prizeId?: string;
  title: string;
  imageUrl?: string;
  category: string;
  sizeText?: string;
  stock?: number;
  priceCoins: number;
  winRewardPoints?: number;
  winRewardPointsMax?: number | null;
  boothId: string;
  boothCount: number;
  hasEmptyBooth: boolean;
  totalQueueCount: number;
  searchableText: string;
  charLocked?: boolean;
  charOrderNumber?: number;
  charPrevName?: string;
  isRestocking?: boolean;
  isOtoshidama?: boolean;
}

function isBoothOccupied(booth: Booth): boolean {
  return Boolean(
    booth.currentPlayerId && (!booth.turnExpiresAt || booth.turnExpiresAt > Date.now())
  );
}

function PrizePlayCard({
  item,
  onOpen,
  onLockedClick,
}: {
  item: PlayablePrizeItem;
  onOpen: (boothId: string, prizeId?: string) => void;
  onLockedClick: (item: PlayablePrizeItem) => void;
}) {
  const locked = Boolean(item.charLocked);
  return (
    <button
      type="button"
      onClick={() => {
        if (locked) {
          onLockedClick(item);
          return;
        }
        onOpen(item.boothId, item.prizeId);
      }}
      className={`group bg-[#23232b] border rounded-xl overflow-hidden flex flex-col text-left transition-colors ${
        locked
          ? 'border-white/5 opacity-80 cursor-not-allowed'
          : 'hover:bg-[#2a2a35] border-white/10 active:scale-[0.99]'
      }`}
    >
      <div className={`relative aspect-square w-full flex items-center justify-center overflow-hidden ${locked ? 'bg-black' : 'bg-[#2a2a35]'}`}>
        {locked ? (
          <div className="w-full h-full bg-black flex flex-col items-center justify-center gap-1.5 px-1 text-center">
            <Lock className="w-6 h-6 text-zinc-500" />
            <span className="text-[10px] font-bold text-zinc-400 leading-tight">
              未解放
            </span>
          </div>
        ) : isSafeHttpUrl(item.imageUrl) ? (
          <img
            src={item.imageUrl}
            alt={item.title}
            referrerPolicy="no-referrer"
            className="w-full h-full object-cover"
          />
        ) : (
          <Package className="w-8 h-8 text-violet-400/50" />
        )}

        {!locked && item.isOtoshidama && (
          <span className="absolute top-1.5 left-1.5 px-1.5 py-0.5 rounded bg-gradient-to-r from-red-700 to-red-600 border border-amber-300/80 text-[9px] sm:text-[10px] font-black text-amber-100 leading-none shadow">
            お年玉
          </span>
        )}

        {typeof item.charOrderNumber === 'number' && item.charOrderNumber > 0 && !item.isOtoshidama && (
          <span className="absolute top-1.5 left-1.5 px-1.5 py-0.5 rounded bg-black/80 text-[9px] sm:text-[10px] font-mono font-bold text-amber-300 leading-none tabular-nums">
            No.{item.charOrderNumber}
          </span>
        )}

        {!locked && item.sizeText && (
          <span className="absolute top-1.5 right-1.5 px-1.5 py-0.5 rounded bg-black/70 text-[9px] sm:text-[10px] font-medium text-zinc-100 leading-none">
            {item.sizeText}
          </span>
        )}

        {!locked && item.isRestocking && (
          <div className="absolute inset-0 bg-black/55 flex flex-col items-center justify-center gap-1 px-2 text-center">
            <Package className="w-5 h-5 text-amber-300" />
            <span className="text-[10px] sm:text-[11px] font-bold text-amber-200 leading-tight">
              景品補充中
            </span>
          </div>
        )}
      </div>

      <div className="p-2 sm:p-2.5 flex flex-col gap-1.5 flex-1 w-full">
        <p className={`text-[11px] sm:text-xs font-semibold line-clamp-2 leading-snug ${locked ? 'text-zinc-500' : 'text-white'}`}>
          {locked ? '???' : item.title}
        </p>

        <div className="mt-auto space-y-1.5">
          <div className="flex items-center justify-between gap-1 text-[10px] sm:text-[11px] tabular-nums">
            <span className="font-mono font-semibold text-violet-300">
              {item.priceCoins} LP
            </span>
            <span
              className={`font-semibold truncate ${
                locked
                  ? 'text-zinc-500'
                  : item.isRestocking
                    ? 'text-amber-300'
                    : item.hasEmptyBooth
                      ? 'text-emerald-400'
                      : 'text-violet-300'
              }`}
            >
              {locked
                ? 'ロック中'
                : item.isRestocking
                  ? '補充中'
                  : item.hasEmptyBooth
                    ? '空台'
                    : `待機 ${item.totalQueueCount}`}
            </span>
          </div>
          {locked && item.charOrderNumber && item.charOrderNumber > 1 ? (
            <p className="text-[9px] sm:text-[10px] text-amber-200/80 font-medium truncate leading-none">
              No.{item.charOrderNumber - 1} 獲得で解放
            </p>
          ) : (
            typeof item.winRewardPoints === 'number' && (
              <p className="text-[9px] sm:text-[10px] text-amber-300/90 font-medium tabular-nums leading-none">
                獲得 +
                {formatRewardRange(
                  getPrizeRewardRange(
                    {
                      winRewardPoints: item.winRewardPoints,
                      winRewardPointsMax: item.winRewardPointsMax,
                    },
                    item.winRewardPoints
                  )
                )}{' '}
                LP
              </p>
            )
          )}

          <span
            className={`w-full min-h-[30px] sm:min-h-[34px] px-2 py-1 rounded-lg text-[11px] sm:text-xs font-semibold flex items-center justify-center gap-1 whitespace-nowrap ${
              locked
                ? 'bg-zinc-700/80 text-zinc-300'
                : item.isRestocking
                  ? 'bg-amber-600/80 group-hover:bg-amber-600 text-white'
                  : 'bg-violet-600 group-hover:bg-violet-500 text-white'
            }`}
          >
            {locked ? (
              <>
                <Lock className="w-3 h-3" />
                未解放
              </>
            ) : item.isRestocking ? (
              '景品補充中'
            ) : item.hasEmptyBooth ? (
              'プレイ'
            ) : (
              '予約・観戦'
            )}
          </span>
        </div>
      </div>
    </button>
  );
}

export function HomeAndBoothsView({ mode }: { mode: 'home' | 'booths' }) {
  const {
    firebaseUser,
    guestState,
    booths,
    boothsLoading,
    prizes,
    characters,
    pokedex,
    notices,
    settings,
    activeSiteTheme,
    winRewardPoints,
    isAdmin,
    loginBonusClaimedToday,
    setLoginBonusModalOpen,
    navigate,
    showToast,
  } = useApp();
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState('ALL');
  const ownedCharIds = useMemo(
    () => buildOwnedCharacterIdSet(firebaseUser ? pokedex : guestState.pokedex || []),
    [firebaseUser, pokedex, guestState.pokedex]
  );
  // Show all active booths (not stopped / emergency stopped), even if ESP32 or camera is offline
  const liveBooths = useMemo(
    () => booths.filter((b) => b.status === 'active' && !b.emergencyStopped),
    [booths]
  );

  // Build prize-centric catalog:
  // 1) Every prize explicitly linked to an active booth via prize.boothId gets its own card
  //    (so one booth can offer multiple prizes with individual prices & win rewards).
  // 2) Legacy active booths with no prize.boothId links fall back to booth.prizeId / booth.prizeName.
  const prizeItems = useMemo<PlayablePrizeItem[]>(() => {
    const liveBoothMap = new Map<string, Booth>();
    liveBooths.forEach((b) => liveBoothMap.set(b.id, b));

    const prizeById = new Map<string, Prize>();
    const prizeByTitle = new Map<string, Prize>();
    prizes.forEach((p) => {
      prizeById.set(p.id, p);
      if (p.title) prizeByTitle.set(p.title.trim().toLowerCase(), p);
    });

    const items: PlayablePrizeItem[] = [];
    const coveredBoothIds = new Set<string>();

    // Step 1: Explicitly linked prizes (prize.boothId -> active booth)
    for (const prize of prizes) {
      if (!prize.boothId) continue;
      const booth = liveBoothMap.get(prize.boothId);
      if (!booth) continue;
      coveredBoothIds.add(booth.id);

      const priceCoins =
        typeof prize.priceCoins === 'number' && prize.priceCoins >= 0
          ? prize.priceCoins
          : booth.priceCoins;
      const rewardRange = getPrizeRewardRange(prize, winRewardPoints);

      const unlockInfo = getPrizeCharacterUnlockInfo(prize, characters, ownedCharIds);

      items.push({
        key: `prize:${prize.id}:booth:${booth.id}`,
        prizeId: prize.id,
        title: prize.title.trim(),
        imageUrl: prize.imageUrl || booth.prizeImageUrl,
        category: prize.category || booth.category || '',
        sizeText: prize.sizeText,
        stock: prize.stock,
        priceCoins,
        winRewardPoints: rewardRange.min,
        winRewardPointsMax: rewardRange.isRange ? rewardRange.max : null,
        boothId: booth.id,
        boothCount: 1,
        hasEmptyBooth: !isBoothOccupied(booth),
        totalQueueCount: booth.queueCount || 0,
        isRestocking: Boolean(booth.restocking),
        isOtoshidama: Boolean(prize.isOtoshidama),
        charLocked: unlockInfo?.locked ?? false,
        charOrderNumber: unlockInfo?.orderNumber || undefined,
        charPrevName: unlockInfo?.prevCharacter?.name || undefined,
        searchableText: unlockInfo?.locked
          ? [prize.category, booth.name, booth.code].join(' ').toLowerCase()
          : [prize.title, prize.category, prize.description || '', booth.name, booth.code]
              .join(' ')
              .toLowerCase(),
      });
    }

    // Step 2: Legacy fallback for active booths that have no prizes linked via prize.boothId
    const grouped = new Map<
      string,
      {
        prizeId?: string;
        title: string;
        imageUrl?: string;
        category: string;
        sizeText?: string;
        stock?: number;
        priceOverride?: number;
        rewardOverride?: number;
        rewardMaxOverride?: number | null;
        booths: Booth[];
        extraTerms: string[];
      }
    >();

    for (const booth of liveBooths) {
      if (coveredBoothIds.has(booth.id)) continue;

      const matchedPrize =
        (booth.prizeId ? prizeById.get(booth.prizeId) : undefined) ||
        (booth.prizeName ? prizeByTitle.get(booth.prizeName.trim().toLowerCase()) : undefined);

      const title = (matchedPrize?.title || booth.prizeName || booth.name).trim();
      const key = matchedPrize ? `legacy:${matchedPrize.id}` : `title:${title.toLowerCase()}`;
      const imageUrl = matchedPrize?.imageUrl || booth.prizeImageUrl;
      const itemCategory = matchedPrize?.category || booth.category || '';

      const existing = grouped.get(key);
      if (existing) {
        existing.booths.push(booth);
        if (!existing.imageUrl && imageUrl) existing.imageUrl = imageUrl;
        existing.extraTerms.push(booth.name, booth.code);
      } else {
        grouped.set(key, {
          prizeId: matchedPrize?.id,
          title,
          imageUrl,
          category: itemCategory,
          sizeText: matchedPrize?.sizeText,
          stock: matchedPrize?.stock,
          priceOverride:
            typeof matchedPrize?.priceCoins === 'number' && matchedPrize.priceCoins >= 0
              ? matchedPrize.priceCoins
              : undefined,
          rewardOverride:
            typeof matchedPrize?.winRewardPoints === 'number' && matchedPrize.winRewardPoints >= 0
              ? matchedPrize.winRewardPoints
              : undefined,
          rewardMaxOverride:
            typeof matchedPrize?.winRewardPointsMax === 'number' &&
            matchedPrize.winRewardPointsMax >= 0
              ? matchedPrize.winRewardPointsMax
              : null,
          booths: [booth],
          extraTerms: [booth.name, booth.code, matchedPrize?.description || booth.prizeDescription || ''],
        });
      }
    }

    for (const [key, g] of grouped.entries()) {
      const sortedBooths = [...g.booths].sort((a, b) => {
        const aOcc = isBoothOccupied(a) ? 1 : 0;
        const bOcc = isBoothOccupied(b) ? 1 : 0;
        if (aOcc !== bOcc) return aOcc - bOcc;
        return (a.queueCount || 0) - (b.queueCount || 0);
      });
      const primary = sortedBooths[0];
      const hasEmptyBooth = g.booths.some((b) => !isBoothOccupied(b));
      const totalQueueCount = g.booths.reduce((sum, b) => sum + (b.queueCount || 0), 0);
      const minPrice = g.priceOverride ?? Math.min(...g.booths.map((b) => b.priceCoins));

      const matchedPrizeObj = g.prizeId ? prizeById.get(g.prizeId) : undefined;
      const unlockInfo = getPrizeCharacterUnlockInfo(matchedPrizeObj, characters, ownedCharIds);

      items.push({
        key,
        prizeId: g.prizeId,
        title: g.title,
        imageUrl: g.imageUrl,
        category: g.category,
        sizeText: g.sizeText,
        stock: g.stock,
        priceCoins: minPrice,
        ...(() => {
          const r = getPrizeRewardRange(
            {
              winRewardPoints: g.rewardOverride,
              winRewardPointsMax: g.rewardMaxOverride,
            },
            winRewardPoints
          );
          return {
            winRewardPoints: r.min,
            winRewardPointsMax: r.isRange ? r.max : null,
          };
        })(),
        boothId: primary.id,
        boothCount: g.booths.length,
        hasEmptyBooth,
        totalQueueCount,
        isRestocking: g.booths.length > 0 && g.booths.every((b) => Boolean(b.restocking)),
        isOtoshidama: Boolean(matchedPrizeObj?.isOtoshidama),
        charLocked: unlockInfo?.locked ?? false,
        charOrderNumber: unlockInfo?.orderNumber || undefined,
        charPrevName: unlockInfo?.prevCharacter?.name || undefined,
        searchableText: unlockInfo?.locked
          ? [g.category].join(' ').toLowerCase()
          : [g.title, g.category, ...g.extraTerms].join(' ').toLowerCase(),
      });
    }

    const prizeOrderIndex = new Map<string, number>();
    prizes.forEach((p, idx) => prizeOrderIndex.set(p.id, idx));
    items.sort((a, b) => {
      const ai = a.prizeId !== undefined ? (prizeOrderIndex.get(a.prizeId) ?? Number.MAX_SAFE_INTEGER) : Number.MAX_SAFE_INTEGER;
      const bi = b.prizeId !== undefined ? (prizeOrderIndex.get(b.prizeId) ?? Number.MAX_SAFE_INTEGER) : Number.MAX_SAFE_INTEGER;
      return ai - bi;
    });

    return items;
  }, [liveBooths, prizes, winRewardPoints, characters, ownedCharIds]);

  const categories = useMemo(() => {
    const set = new Set<string>();
    prizeItems.forEach((p) => {
      if (p.category) set.add(p.category);
    });
    return ['ALL', ...Array.from(set)];
  }, [prizeItems]);

  const filteredItems = useMemo(() => {
    const kw = search.trim().toLowerCase();
    return prizeItems.filter((item) => {
      const catOk = category === 'ALL' || item.category === category;
      if (!catOk) return false;
      if (!kw) return true;
      return item.searchableText.includes(kw);
    });
  }, [prizeItems, search, category]);

  const latestNotice = notices[0];

  return (
    <div className="space-y-5">
      {settings?.maintenanceMode && (
        <div className="bg-amber-500/10 border border-amber-400/30 rounded-2xl p-4 flex items-start gap-3">
          <AlertTriangle className="w-5 h-5 text-amber-300 shrink-0 mt-0.5" />
          <div className="space-y-1 text-sm">
            <p className="font-semibold text-amber-200">現在メンテナンスモードが有効です</p>
            <p className="text-zinc-300 text-xs leading-relaxed">
              {settings.maintenanceMessage || 'ただいまメンテナンス中です。しばらくお待ちください。'}
            </p>
          </div>
        </div>
      )}

      {mode === 'home' && (
        <SeasonalBanner
          themeId={activeSiteTheme}
          customTitle={settings?.themeBannerTitle}
          customSubtitle={settings?.themeBannerSubtitle}
        />
      )}

      {mode === 'home' && !loginBonusClaimedToday && (
        <button
          type="button"
          onClick={() => setLoginBonusModalOpen(true)}
          className="w-full rounded-2xl border border-amber-400/50 bg-gradient-to-r from-amber-500/20 via-rose-500/20 to-amber-500/20 hover:brightness-110 px-4 py-3 flex items-center justify-between gap-3 text-left transition-all"
        >
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-amber-400/20 border border-amber-300/60 flex items-center justify-center shrink-0 text-amber-300">
              <Gift className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <p className="text-xs sm:text-sm font-black text-amber-200 truncate">
                本日のログインボーナス！ガラガラを回す
              </p>
              <p className="text-[11px] text-amber-100/80 truncate">
                毎日1回・ランダムで 1〜500 LP が当たる！
              </p>
            </div>
          </div>
          <ChevronRight className="w-5 h-5 text-amber-300 shrink-0" />
        </button>
      )}

      {/* Search & Category Tabs */}
      <div className="space-y-3">
        <div className="relative">
          <Search className="w-4 h-4 text-zinc-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="景品名・カテゴリで検索"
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

      {/* Latest Notice Bar & Ranking Link */}
      <div className={`grid gap-2.5 ${mode === 'home' && latestNotice ? 'grid-cols-1 sm:grid-cols-[minmax(0,1fr)_auto]' : 'grid-cols-1'}`}>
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
        <button
          type="button"
          onClick={() => navigate('ranking')}
          className="min-h-[46px] px-4 rounded-xl bg-[#23232b] hover:bg-[#2a2a35] border border-amber-400/30 text-sm font-semibold text-amber-200 flex items-center justify-between sm:justify-center gap-2 whitespace-nowrap transition-colors"
        >
          <span className="flex items-center gap-2">
            <Trophy className="w-4 h-4 text-amber-300 shrink-0" />
            ランキング
          </span>
          <ChevronRight className="w-4 h-4 text-amber-300/70 sm:hidden shrink-0" />
        </button>
      </div>

      {/* 3-Column Prize List */}
      <section className="space-y-3.5">
        <div className="flex items-center justify-between gap-3 border-b border-white/10 pb-2.5">
          <h2 className="text-base font-bold text-white flex items-center gap-2">
            <Package className="w-5 h-5 text-violet-400" />
            景品一覧
          </h2>
          <span className="text-xs text-zinc-400 tabular-nums">{filteredItems.length} 件</span>
        </div>

        {boothsLoading ? (
          <div className="grid grid-cols-3 gap-2 sm:gap-3 lg:gap-4">
            {[1, 2, 3, 4, 5, 6].map((n) => (
              <div key={n} className="aspect-[3/4] rounded-xl bg-[#23232b] border border-white/5 animate-pulse" />
            ))}
          </div>
        ) : filteredItems.length === 0 ? (
          <div className="bg-[#23232b] border border-white/10 rounded-2xl p-8 text-center space-y-3">
            <Package className="w-10 h-10 text-zinc-600 mx-auto" />
            <div className="space-y-1">
              <p className="text-sm font-semibold text-zinc-200">
                現在プレイできる景品がありません
              </p>
              <p className="text-xs text-zinc-400 leading-relaxed max-w-md mx-auto">
                ただいま準備中です。稼働開始までしばらくお待ちください。
              </p>
            </div>
            {isAdmin && (
              <button
                type="button"
                onClick={() => navigate('admin')}
                className="inline-flex items-center gap-2 min-h-[44px] px-5 py-2.5 rounded-xl bg-violet-600 hover:bg-violet-500 text-white text-sm font-semibold transition-colors"
              >
                <Settings className="w-4 h-4" />
                管理者画面を開く
              </button>
            )}
          </div>
        ) : (
          <div className="grid grid-cols-3 gap-2 sm:gap-3 lg:gap-4">
            {filteredItems.map((item) => (
              <PrizePlayCard
                key={item.key}
                item={item}
                onOpen={(boothId, prizeId) => navigate('play', boothId, prizeId ?? null)}
                onLockedClick={(lockedItem) => {
                  showToast(
                    lockedItem.charOrderNumber && lockedItem.charOrderNumber > 1
                      ? `先に No.${lockedItem.charOrderNumber - 1} を獲得するとアンロックされます！`
                      : '前のキャラクターを獲得するとアンロックされます！',
                    'info'
                  );
                }}
              />
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
