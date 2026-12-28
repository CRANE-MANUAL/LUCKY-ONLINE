import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ChevronRight,
  Package,
  Search,
  Settings,
} from 'lucide-react';
import { useApp } from '../context/AppContext';
import { isSafeHttpUrl } from '../lib/firebase';
import {
  INITIAL_SERVER_MQTT_STATUS,
  ServerMqttBridge,
  ServerMqttStatus,
} from '../lib/mqttClient';
import { Booth, Prize } from '../types';

function isFresh(lastSeenAt?: number | null): boolean {
  return typeof lastSeenAt === 'number' && Date.now() - lastSeenAt < 15000;
}

type ServerCameraMap = Record<
  string,
  { cameraOnline: boolean; viewerCount: number; lastSeenAt: number | null }
>;

function isBoothFullyOnline(
  booth: Booth,
  camMap: ServerCameraMap | null,
  mqttStatus: ServerMqttStatus
): boolean {
  const camOnline =
    camMap !== null
      ? Boolean(camMap[booth.id]?.cameraOnline)
      : booth.cameraOnline && isFresh(booth.cameraLastSeenAt);

  const normalizedPrefix = (booth.mqttTopicPrefix || '').replace(/\/+$/, '');
  const statusTopic = (mqttStatus.statusTopic || '').trim();
  const matchesServerTopic =
    normalizedPrefix.length > 0 &&
    (statusTopic === `${normalizedPrefix}/status` ||
      statusTopic.startsWith(`${normalizedPrefix}/`));

  const espOnline = matchesServerTopic
    ? mqttStatus.brokerState === 'connected' &&
      (mqttStatus.esp32Status === 'ONLINE' ||
        mqttStatus.esp32Status === 'DROP_SENT_SIMULATION')
    : booth.esp32Online && isFresh(booth.esp32LastSeenAt);

  return camOnline && espOnline;
}

interface PlayablePrizeItem {
  key: string;
  title: string;
  imageUrl?: string;
  category: string;
  sizeText?: string;
  stock?: number;
  priceCoins: number;
  boothId: string;
  boothCount: number;
  hasEmptyBooth: boolean;
  totalQueueCount: number;
  searchableText: string;
}

function isBoothOccupied(booth: Booth): boolean {
  return Boolean(
    booth.currentPlayerId && (!booth.turnExpiresAt || booth.turnExpiresAt > Date.now())
  );
}

function PrizePlayCard({
  item,
  onOpen,
}: {
  item: PlayablePrizeItem;
  onOpen: (boothId: string) => void;
}) {
  return (
    <button
      type="button"
      onClick={() => onOpen(item.boothId)}
      className="group bg-[#23232b] hover:bg-[#2a2a35] border border-white/10 rounded-xl overflow-hidden flex flex-col text-left transition-colors active:scale-[0.99]"
    >
      <div className="relative aspect-square w-full bg-[#2a2a35] flex items-center justify-center overflow-hidden">
        {isSafeHttpUrl(item.imageUrl) ? (
          <img
            src={item.imageUrl}
            alt={item.title}
            referrerPolicy="no-referrer"
            className="w-full h-full object-cover"
          />
        ) : (
          <Package className="w-8 h-8 text-violet-400/50" />
        )}

        {item.sizeText && (
          <span className="absolute top-1.5 right-1.5 px-1.5 py-0.5 rounded bg-black/70 text-[9px] sm:text-[10px] font-medium text-zinc-100 leading-none">
            {item.sizeText}
          </span>
        )}
      </div>

      <div className="p-2 sm:p-2.5 flex flex-col gap-1.5 flex-1 w-full">
        <p className="text-[11px] sm:text-xs font-semibold text-white line-clamp-2 leading-snug">
          {item.title}
        </p>

        <div className="mt-auto space-y-1.5">
          <div className="flex items-center justify-between gap-1 text-[10px] sm:text-[11px] tabular-nums">
            <span className="font-mono font-semibold text-violet-300">
              {item.priceCoins} CP
            </span>
            <span
              className={`font-semibold truncate ${
                item.hasEmptyBooth ? 'text-emerald-400' : 'text-violet-300'
              }`}
            >
              {item.hasEmptyBooth ? '空台' : `待機 ${item.totalQueueCount}`}
            </span>
          </div>

          <span className="w-full min-h-[30px] sm:min-h-[34px] px-2 py-1 rounded-lg bg-violet-600 group-hover:bg-violet-500 text-white text-[11px] sm:text-xs font-semibold flex items-center justify-center whitespace-nowrap">
            {item.hasEmptyBooth ? 'プレイ' : '予約・観戦'}
          </span>
        </div>
      </div>
    </button>
  );
}

export function HomeAndBoothsView({ mode }: { mode: 'home' | 'booths' }) {
  const { booths, boothsLoading, prizes, notices, settings, isAdmin, navigate } = useApp();
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState('ALL');
  const [serverCamMap, setServerCamMap] = useState<ServerCameraMap | null>(null);
  const [mqttStatus, setMqttStatus] = useState<ServerMqttStatus>(INITIAL_SERVER_MQTT_STATUS);

  useEffect(() => {
    const bridge = new ServerMqttBridge((status) => {
      setMqttStatus(status);
    });
    bridge.startStream();

    let cancelled = false;
    const pollCameras = async () => {
      try {
        const res = await fetch('/api/webrtc/statuses');
        if (!res.ok) return;
        const json = (await res.json()) as { booths?: ServerCameraMap };
        if (!cancelled && json.booths) {
          setServerCamMap(json.booths);
        }
      } catch {
        // keep last known map on transient network error
      }
    };
    pollCameras();
    const timer = window.setInterval(pollCameras, 4000);

    return () => {
      cancelled = true;
      window.clearInterval(timer);
      bridge.dispose();
    };
  }, []);

  // Only consider booths where BOTH camera and ESP32 are currently online
  const liveBooths = useMemo(
    () =>
      booths.filter(
        (b) =>
          b.status === 'active' &&
          !b.emergencyStopped &&
          isBoothFullyOnline(b, serverCamMap, mqttStatus)
      ),
    [booths, serverCamMap, mqttStatus]
  );

  // Build prize-centric catalog from currently live booths (offline booths never appear)
  const prizeItems = useMemo<PlayablePrizeItem[]>(() => {
    const prizeById = new Map<string, Prize>();
    const prizeByTitle = new Map<string, Prize>();
    prizes.forEach((p) => {
      prizeById.set(p.id, p);
      if (p.title) prizeByTitle.set(p.title.trim().toLowerCase(), p);
    });

    const grouped = new Map<
      string,
      {
        title: string;
        imageUrl?: string;
        category: string;
        sizeText?: string;
        stock?: number;
        booths: Booth[];
        extraTerms: string[];
      }
    >();

    for (const booth of liveBooths) {
      const matchedPrize =
        (booth.prizeId ? prizeById.get(booth.prizeId) : undefined) ||
        (booth.prizeName ? prizeByTitle.get(booth.prizeName.trim().toLowerCase()) : undefined);

      const title = (matchedPrize?.title || booth.prizeName || booth.name).trim();
      const key = matchedPrize ? `prize:${matchedPrize.id}` : `title:${title.toLowerCase()}`;
      const imageUrl = matchedPrize?.imageUrl || booth.prizeImageUrl;
      const itemCategory = matchedPrize?.category || booth.category || '';

      const existing = grouped.get(key);
      if (existing) {
        existing.booths.push(booth);
        if (!existing.imageUrl && imageUrl) existing.imageUrl = imageUrl;
        existing.extraTerms.push(booth.name, booth.code);
      } else {
        grouped.set(key, {
          title,
          imageUrl,
          category: itemCategory,
          sizeText: matchedPrize?.sizeText,
          stock: matchedPrize?.stock,
          booths: [booth],
          extraTerms: [booth.name, booth.code, matchedPrize?.description || booth.prizeDescription || ''],
        });
      }
    }

    return Array.from(grouped.entries()).map(([key, g]) => {
      const sortedBooths = [...g.booths].sort((a, b) => {
        const aOcc = isBoothOccupied(a) ? 1 : 0;
        const bOcc = isBoothOccupied(b) ? 1 : 0;
        if (aOcc !== bOcc) return aOcc - bOcc;
        return (a.queueCount || 0) - (b.queueCount || 0);
      });
      const primary = sortedBooths[0];
      const hasEmptyBooth = g.booths.some((b) => !isBoothOccupied(b));
      const totalQueueCount = g.booths.reduce((sum, b) => sum + (b.queueCount || 0), 0);
      const minPrice = Math.min(...g.booths.map((b) => b.priceCoins));

      return {
        key,
        title: g.title,
        imageUrl: g.imageUrl,
        category: g.category,
        sizeText: g.sizeText,
        stock: g.stock,
        priceCoins: minPrice,
        boothId: primary.id,
        boothCount: g.booths.length,
        hasEmptyBooth,
        totalQueueCount,
        searchableText: [g.title, g.category, ...g.extraTerms].join(' ').toLowerCase(),
      };
    });
  }, [liveBooths, prizes]);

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
                onOpen={(boothId) => navigate('play', boothId)}
              />
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
