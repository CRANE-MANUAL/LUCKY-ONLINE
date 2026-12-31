import { ItemRarity, PlayResult } from '../types';
import { getAssistKey } from './assistKey';

export const GUEST_STORAGE_KEY = 'lucky_online_guest_v1';
export const GUEST_INITIAL_FREE_COINS = 2000;
const GUEST_HISTORY_TTL_MS = 30 * 60 * 1000;
let memoryGuestState: GuestState | null = null;

export interface GuestPlayRecord {
  id: string;
  boothId: string;
  boothCode?: string;
  boothName: string;
  prizeName?: string;
  costCoins: number;
  result: PlayResult;
  sessionId: string;
  startedAtMs: number;
  endedAtMs?: number;
}

export interface GuestCoinRecord {
  id: string;
  type: 'consume' | 'grant' | 'refund' | 'adjust';
  amount: number;
  balanceAfter: number;
  reason: string;
  orderCode: string;
  boothId?: string;
  createdAtMs: number;
}

export interface GuestInventoryItem {
  itemId: string;
  name: string;
  imageUrl?: string;
  effectId: string;
  effectKind: string;
  effectValue: number;
  rarity: ItemRarity;
  description?: string;
  targetBoothIds?: string[];
  quantity: number;
  updatedAtMs: number;
}

export interface GuestPokedexEntry {
  characterId: string;
  name: string;
  series?: string;
  imageUrl?: string;
  rarity: ItemRarity;
  description?: string;
  obtainCount: number;
  firstObtainedAtMs: number;
  updatedAtMs: number;
}

export interface GuestState {
  uid: string;
  displayName: string;
  coins: number;
  freeCoins: number;
  paidCoins: number;
  rewardPoints: number;
  totalWonPoints: number;
  totalPlays: number;
  totalWins: number;
  initialBonusGranted?: boolean;
  transferredOut?: boolean;
  lastLoginBonusDate?: string;
  claimedCompensationIds?: string[];
  assistCounts?: Record<string, number>;
  inventory?: GuestInventoryItem[];
  pokedex?: GuestPokedexEntry[];
  playHistory: GuestPlayRecord[];
  coinHistory: GuestCoinRecord[];
}

function generateGuestUid(): string {
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().replace(/-/g, '')
      : `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 12)}`;
  return `guest_${rand}`.slice(0, 60);
}

function pruneHistory<T>(items: T[], getTs: (item: T) => number): T[] {
  const cutoff = Date.now() - GUEST_HISTORY_TTL_MS;
  return items.filter((item) => getTs(item) > cutoff).slice(0, 50);
}

export function generateDefaultUserName(): string {
  const num = Math.floor(100000 + Math.random() * 900000);
  return `user${num}`;
}

function createInitialGuestState(): GuestState {
  return {
    uid: generateGuestUid(),
    displayName: generateDefaultUserName(),
    coins: GUEST_INITIAL_FREE_COINS,
    freeCoins: GUEST_INITIAL_FREE_COINS,
    paidCoins: 0,
    rewardPoints: 0,
    totalWonPoints: 0,
    totalPlays: 0,
    totalWins: 0,
    initialBonusGranted: true,
    assistCounts: {},
    inventory: [],
    pokedex: [],
    playHistory: [],
    coinHistory: [],
  };
}

export function loadGuestState(): GuestState {
  if (typeof window === 'undefined' || !window.localStorage) {
    if (!memoryGuestState) {
      memoryGuestState = createInitialGuestState();
    }
    return memoryGuestState;
  }
  try {
    const raw = window.localStorage.getItem(GUEST_STORAGE_KEY);
    if (!raw) {
      if (memoryGuestState) return memoryGuestState;
      const initial = createInitialGuestState();
      return saveGuestState(initial);
    }
    const parsed = JSON.parse(raw) as Partial<GuestState>;
    if (!parsed.uid || !/^guest_[a-zA-Z0-9_-]{8,64}$/.test(parsed.uid)) {
      if (memoryGuestState) return memoryGuestState;
      const initial = createInitialGuestState();
      return saveGuestState(initial);
    }
    let needsSave = false;
    let displayName =
      typeof parsed.displayName === 'string' && parsed.displayName.trim()
        ? parsed.displayName.trim().slice(0, 32)
        : '';
    if (!displayName || displayName === 'ゲスト') {
      displayName = generateDefaultUserName();
      needsSave = true;
    }
    let freeCoins =
      typeof parsed.freeCoins === 'number' && parsed.freeCoins >= 0
        ? parsed.freeCoins
        : GUEST_INITIAL_FREE_COINS;
    const paidCoins =
      typeof parsed.paidCoins === 'number' && parsed.paidCoins >= 0 ? parsed.paidCoins : 0;
    let initialBonusGranted = parsed.initialBonusGranted === true;
    if (!initialBonusGranted) {
      // One-time upgrade from legacy 500 initial bonus to 2000
      freeCoins += 1500;
      initialBonusGranted = true;
      needsSave = true;
    }
    const legacyRewardPoints =
      typeof parsed.rewardPoints === 'number' && parsed.rewardPoints > 0
        ? Math.round(parsed.rewardPoints)
        : 0;
    const coinHistoryBase = pruneHistory(
      Array.isArray(parsed.coinHistory) ? parsed.coinHistory : [],
      (r) => r.createdAtMs || 0
    );
    let nextCoinHistory = coinHistoryBase;
    if (legacyRewardPoints > 0) {
      freeCoins += legacyRewardPoints;
      const migNow = Date.now();
      nextCoinHistory = [
        {
          id: `g_mig_${migNow}`,
          type: 'grant' as const,
          amount: legacyRewardPoints,
          balanceAfter: freeCoins + paidCoins,
          reason: '獲得ポイント統合',
          orderCode: `MIG-${migNow.toString(36).toUpperCase()}`,
          createdAtMs: migNow,
        },
        ...coinHistoryBase,
      ];
      needsSave = true;
    }
    const prevWonPoints =
      typeof parsed.totalWonPoints === 'number' && parsed.totalWonPoints >= 0
        ? Math.round(parsed.totalWonPoints)
        : 0;
    const totalWonPoints = prevWonPoints + legacyRewardPoints;
    const state: GuestState = {
      uid: parsed.uid,
      displayName,
      coins: freeCoins + paidCoins,
      freeCoins,
      paidCoins,
      rewardPoints: 0,
      totalWonPoints,
      totalPlays:
        typeof parsed.totalPlays === 'number' && parsed.totalPlays >= 0 ? parsed.totalPlays : 0,
      totalWins:
        typeof parsed.totalWins === 'number' && parsed.totalWins >= 0 ? parsed.totalWins : 0,
      initialBonusGranted,
      ...(parsed.transferredOut ? { transferredOut: true } : {}),
      ...(typeof parsed.lastLoginBonusDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(parsed.lastLoginBonusDate)
        ? { lastLoginBonusDate: parsed.lastLoginBonusDate }
        : {}),
      ...(Array.isArray(parsed.claimedCompensationIds)
        ? {
            claimedCompensationIds: parsed.claimedCompensationIds.filter(
              (id): id is string => typeof id === 'string' && id.length > 0 && id.length <= 64
            ),
          }
        : {}),
      assistCounts:
        parsed.assistCounts && typeof parsed.assistCounts === 'object'
          ? Object.fromEntries(
              Object.entries(parsed.assistCounts).filter(
                ([k, v]) => typeof k === 'string' && typeof v === 'number' && v >= 0
              )
            )
          : {},
      inventory: Array.isArray(parsed.inventory)
        ? parsed.inventory.filter(
            (x): x is GuestInventoryItem =>
              Boolean(x && typeof x.itemId === 'string' && typeof x.name === 'string' && typeof x.quantity === 'number' && x.quantity > 0)
          )
        : [],
      pokedex: Array.isArray(parsed.pokedex)
        ? parsed.pokedex.filter(
            (x): x is GuestPokedexEntry =>
              Boolean(x && typeof x.characterId === 'string' && typeof x.name === 'string' && typeof x.obtainCount === 'number' && x.obtainCount > 0)
          )
        : [],
      playHistory: pruneHistory(
        Array.isArray(parsed.playHistory) ? parsed.playHistory : [],
        (r) => r.startedAtMs || 0
      ),
      coinHistory: nextCoinHistory,
    };
    if (needsSave) {
      return saveGuestState(state);
    }
    memoryGuestState = state;
    return state;
  } catch {
    if (memoryGuestState) return memoryGuestState;
    const initial = createInitialGuestState();
    return saveGuestState(initial);
  }
}

export function saveGuestState(state: GuestState): GuestState {
  const cleaned: GuestState = {
    ...state,
    coins: Math.max(0, Math.round(state.freeCoins + state.paidCoins)),
    freeCoins: Math.max(0, Math.round(state.freeCoins)),
    paidCoins: Math.max(0, Math.round(state.paidCoins)),
    rewardPoints: Math.max(0, Math.round(state.rewardPoints)),
    totalWonPoints: Math.max(0, Math.round(state.totalWonPoints || 0)),
    playHistory: pruneHistory(state.playHistory, (r) => r.startedAtMs || 0),
    coinHistory: pruneHistory(state.coinHistory, (r) => r.createdAtMs || 0),
  };
  memoryGuestState = cleaned;
  if (typeof window !== 'undefined' && window.localStorage) {
    try {
      window.localStorage.setItem(GUEST_STORAGE_KEY, JSON.stringify(cleaned));
    } catch {
      // ignore storage quota / privacy mode errors (memory cache remains active)
    }
  }
  return cleaned;
}

export function recordGuestPlayStart(params: {
  boothId: string;
  boothCode?: string;
  boothName: string;
  prizeId?: string;
  prizeName?: string;
  costCoins: number;
  sessionId: string;
  historyId: string;
  orderCode: string;
  trackAssist?: boolean;
}): { ok: boolean; error?: string; state: GuestState; assistCount?: number } {
  const current = loadGuestState();
  if (current.coins < params.costCoins) {
    return {
      ok: false,
      error: `コインが不足しています（必要: ${params.costCoins} LP / 保有: ${current.coins} LP）。`,
      state: current,
    };
  }
  let remain = params.costCoins;
  const dFree = Math.min(current.freeCoins, remain);
  remain -= dFree;
  const dPaid = Math.min(current.paidCoins, remain);
  const newFree = current.freeCoins - dFree;
  const newPaid = current.paidCoins - dPaid;
  const balanceAfter = newFree + newPaid;
  const now = Date.now();
  const nextAssistCounts = { ...(current.assistCounts || {}) };
  const assistKey = getAssistKey(params.boothId, params.prizeId);
  let nextAssistCount = nextAssistCounts[assistKey] || 0;
  if (params.trackAssist && assistKey) {
    nextAssistCount += 1;
    nextAssistCounts[assistKey] = nextAssistCount;
  }

  const next = saveGuestState({
    ...current,
    freeCoins: newFree,
    paidCoins: newPaid,
    coins: balanceAfter,
    totalPlays: current.totalPlays + 1,
    assistCounts: nextAssistCounts,
    playHistory: [
      {
        id: params.historyId,
        boothId: params.boothId,
        boothCode: params.boothCode,
        boothName: params.boothName,
        prizeName: params.prizeName,
        costCoins: params.costCoins,
        result: 'playing',
        sessionId: params.sessionId,
        startedAtMs: now,
      },
      ...current.playHistory,
    ],
    coinHistory: [
      {
        id: `g_tx_${now}`,
        type: 'consume',
        amount: -params.costCoins,
        balanceAfter,
        reason: `${params.boothName} プレイ消費`,
        orderCode: params.orderCode,
        boothId: params.boothId,
        createdAtMs: now,
      },
      ...current.coinHistory,
    ],
  });

  return { ok: true, state: next, assistCount: nextAssistCount };
}

export function finishGuestPlayRecord(historyId: string, result: PlayResult): GuestState {
  const current = loadGuestState();
  const nextHistory = current.playHistory.map((item) =>
    item.id === historyId ? { ...item, result, endedAtMs: Date.now() } : item
  );
  return saveGuestState({ ...current, playHistory: nextHistory });
}

export function applyGuestWinReward(params: {
  sessionId?: string | null;
  boothId?: string | null;
  prizeId?: string | null;
  points: number;
  orderCode?: string;
}): GuestState {
  const current = loadGuestState();
  const reward = Math.max(0, Math.min(100_000, Math.round(params.points)));
  const orderCode = params.orderCode || `WIN-${Date.now().toString(36).toUpperCase()}`;
  if (
    params.orderCode &&
    current.coinHistory.some((c) => c.type === 'grant' && c.orderCode === orderCode)
  ) {
    return current;
  }
  const now = Date.now();
  const nextFree = current.freeCoins + reward;
  const balanceAfter = nextFree + current.paidCoins;
  const target = params.sessionId
    ? current.playHistory.find((item) => item.sessionId === params.sessionId)
    : undefined;
  const resetBoothId = params.boothId || target?.boothId || '';
  const assistKey = getAssistKey(resetBoothId, params.prizeId);
  const nextAssistCounts = { ...(current.assistCounts || {}) };
  if (assistKey && assistKey in nextAssistCounts) {
    nextAssistCounts[assistKey] = 0;
  }
  const nextHistory = params.sessionId
    ? current.playHistory.map((item) =>
        item.sessionId === params.sessionId ? { ...item, result: 'won' as PlayResult } : item
      )
    : current.playHistory;
  const nextCoinHistory =
    reward > 0
      ? [
          {
            id: `g_win_${now}_${Math.random().toString(16).slice(2, 6)}`,
            type: 'grant' as const,
            amount: reward,
            balanceAfter,
            reason: '獲得報酬',
            orderCode,
            boothId: target?.boothId,
            createdAtMs: now,
          },
          ...current.coinHistory,
        ]
      : current.coinHistory;
  return saveGuestState({
    ...current,
    freeCoins: nextFree,
    coins: balanceAfter,
    totalWins: current.totalWins + 1,
    totalWonPoints: (current.totalWonPoints || 0) + reward,
    rewardPoints: 0,
    assistCounts: nextAssistCounts,
    playHistory: nextHistory,
    coinHistory: nextCoinHistory,
  });
}

export function applyGuestRefund(params: {
  historyId?: string;
  sessionId?: string | null;
  coins: number;
  reason?: string;
  orderCode?: string;
  result?: PlayResult;
}): GuestState {
  const current = loadGuestState();
  const refund = Math.max(0, Math.min(100_000, Math.round(params.coins)));
  if (refund <= 0) return current;

  const targetIndex = current.playHistory.findIndex((item) =>
    params.historyId
      ? item.id === params.historyId
      : params.sessionId
        ? item.sessionId === params.sessionId
        : false
  );
  const target = targetIndex >= 0 ? current.playHistory[targetIndex] : null;
  if (target && target.result === 'cancelled') {
    return current;
  }
  const orderCode = params.orderCode || `RFD-${Date.now().toString(36).toUpperCase()}`;
  if (
    params.sessionId &&
    current.coinHistory.some((c) => c.type === 'refund' && c.orderCode === orderCode)
  ) {
    return current;
  }

  const nextFree = current.freeCoins + refund;
  const balanceAfter = nextFree + current.paidCoins;
  const now = Date.now();
  const nextResult: PlayResult = params.result || 'cancelled';
  const nextHistory = target
    ? current.playHistory.map((item, idx) =>
        idx === targetIndex ? { ...item, result: nextResult, endedAtMs: now } : item
      )
    : current.playHistory;

  return saveGuestState({
    ...current,
    freeCoins: nextFree,
    coins: balanceAfter,
    playHistory: nextHistory,
    coinHistory: [
      {
        id: `g_rfd_${now}_${Math.random().toString(16).slice(2, 6)}`,
        type: 'refund',
        amount: refund,
        balanceAfter,
        reason: (params.reason || '返金対応').slice(0, 160),
        orderCode,
        boothId: target?.boothId,
        createdAtMs: now,
      },
      ...current.coinHistory,
    ],
  });
}

export function updateGuestDisplayName(displayName: string): GuestState {
  const current = loadGuestState();
  const nextName = displayName.trim().slice(0, 32);
  if (!nextName) return current;
  return saveGuestState({
    ...current,
    displayName: nextName,
  });
}

export function resetGuestAssistCount(boothId?: string | null, prizeId?: string | null): GuestState {
  const current = loadGuestState();
  const assistKey = getAssistKey(boothId, prizeId);
  if (!assistKey) return current;
  const nextAssistCounts = { ...(current.assistCounts || {}) };
  if (!(assistKey in nextAssistCounts) || nextAssistCounts[assistKey] === 0) {
    return current;
  }
  nextAssistCounts[assistKey] = 0;
  return saveGuestState({
    ...current,
    assistCounts: nextAssistCounts,
  });
}

export function addGuestInventoryItem(item: {
  itemId: string;
  name: string;
  imageUrl?: string;
  effectId: string;
  effectKind: string;
  effectValue: number;
  rarity: ItemRarity;
  description?: string;
  targetBoothIds?: string[];
  amount?: number;
}): GuestState {
  const current = loadGuestState();
  const list = [...(current.inventory || [])];
  const amount = Math.max(1, Math.round(item.amount || 1));
  const now = Date.now();
  const idx = list.findIndex((x) => x.itemId === item.itemId);
  if (idx >= 0) {
    list[idx] = {
      ...list[idx],
      name: item.name,
      imageUrl: item.imageUrl,
      effectId: item.effectId,
      effectKind: item.effectKind,
      effectValue: item.effectValue,
      rarity: item.rarity,
      description: item.description,
      targetBoothIds: item.targetBoothIds,
      quantity: Math.min(9999, list[idx].quantity + amount),
      updatedAtMs: now,
    };
  } else {
    list.unshift({
      itemId: item.itemId,
      name: item.name,
      imageUrl: item.imageUrl,
      effectId: item.effectId,
      effectKind: item.effectKind,
      effectValue: item.effectValue,
      rarity: item.rarity,
      description: item.description,
      targetBoothIds: item.targetBoothIds,
      quantity: Math.min(9999, amount),
      updatedAtMs: now,
    });
  }
  return saveGuestState({ ...current, inventory: list });
}

export function consumeGuestInventoryItem(itemId: string): { ok: boolean; state: GuestState; item?: GuestInventoryItem } {
  const current = loadGuestState();
  const list = [...(current.inventory || [])];
  const idx = list.findIndex((x) => x.itemId === itemId);
  if (idx < 0 || list[idx].quantity < 1) {
    return { ok: false, state: current };
  }
  const target = list[idx];
  if (target.quantity <= 1) {
    list.splice(idx, 1);
  } else {
    list[idx] = { ...target, quantity: target.quantity - 1, updatedAtMs: Date.now() };
  }
  return { ok: true, state: saveGuestState({ ...current, inventory: list }), item: target };
}

export function claimGuestLpItem(itemId: string): { ok: boolean; lpGranted: number; state: GuestState } {
  const current = loadGuestState();
  const list = [...(current.inventory || [])];
  const idx = list.findIndex((x) => x.itemId === itemId);
  if (idx < 0 || list[idx].quantity < 1 || list[idx].effectKind !== 'grant_lp') {
    return { ok: false, lpGranted: 0, state: current };
  }
  const target = list[idx];
  const lp = Math.max(0, Math.min(100_000, Math.round(target.effectValue || 0)));
  if (target.quantity <= 1) {
    list.splice(idx, 1);
  } else {
    list[idx] = { ...target, quantity: target.quantity - 1, updatedAtMs: Date.now() };
  }
  const now = Date.now();
  const nextFree = current.freeCoins + lp;
  const balanceAfter = nextFree + current.paidCoins;
  const state = saveGuestState({
    ...current,
    freeCoins: nextFree,
    coins: balanceAfter,
    inventory: list,
    coinHistory: [
      {
        id: `g_item_${now}_${Math.random().toString(16).slice(2, 6)}`,
        type: 'grant',
        amount: lp,
        balanceAfter,
        reason: `アイテム使用: ${target.name}`,
        orderCode: `ITM-${now.toString(36).toUpperCase()}`,
        createdAtMs: now,
      },
      ...current.coinHistory,
    ],
  });
  return { ok: true, lpGranted: lp, state };
}

export function unlockGuestCharacter(character: {
  characterId: string;
  name: string;
  series?: string;
  imageUrl?: string;
  rarity: ItemRarity;
  description?: string;
}): GuestState {
  const current = loadGuestState();
  const list = [...(current.pokedex || [])];
  const now = Date.now();
  const idx = list.findIndex((x) => x.characterId === character.characterId);
  if (idx >= 0) {
    list[idx] = {
      ...list[idx],
      name: character.name,
      series: character.series,
      imageUrl: character.imageUrl,
      rarity: character.rarity,
      description: character.description,
      obtainCount: Math.min(99999, list[idx].obtainCount + 1),
      updatedAtMs: now,
    };
  } else {
    list.unshift({
      characterId: character.characterId,
      name: character.name,
      series: character.series,
      imageUrl: character.imageUrl,
      rarity: character.rarity,
      description: character.description,
      obtainCount: 1,
      firstObtainedAtMs: now,
      updatedAtMs: now,
    });
  }
  return saveGuestState({ ...current, pokedex: list });
}

export function clearGuestDataAfterTransfer(): GuestState {
  const wiped: GuestState = {
    uid: generateGuestUid(),
    displayName: generateDefaultUserName(),
    coins: 0,
    freeCoins: 0,
    paidCoins: 0,
    rewardPoints: 0,
    totalWonPoints: 0,
    totalPlays: 0,
    totalWins: 0,
    initialBonusGranted: true,
    transferredOut: true,
    assistCounts: {},
    inventory: [],
    pokedex: [],
    playHistory: [],
    coinHistory: [],
  };
  memoryGuestState = wiped;
  if (typeof window !== 'undefined' && window.localStorage) {
    try {
      window.localStorage.removeItem(GUEST_STORAGE_KEY);
      window.localStorage.setItem(GUEST_STORAGE_KEY, JSON.stringify(wiped));
    } catch {
      // ignore storage quota errors
    }
  }
  return wiped;
}

export function restoreGuestStateFromTransfer(raw: unknown): GuestState | null {
  if (!raw || typeof raw !== 'object') return null;
  const parsed = raw as Partial<GuestState>;
  if (!parsed.uid || !/^guest_[a-zA-Z0-9_-]{8,64}$/.test(parsed.uid)) {
    return null;
  }
  const freeCoins =
    typeof parsed.freeCoins === 'number' && Number.isFinite(parsed.freeCoins) && parsed.freeCoins >= 0
      ? Math.round(parsed.freeCoins)
      : 0;
  const paidCoins =
    typeof parsed.paidCoins === 'number' && Number.isFinite(parsed.paidCoins) && parsed.paidCoins >= 0
      ? Math.round(parsed.paidCoins)
      : 0;
  const displayName =
    typeof parsed.displayName === 'string' && parsed.displayName.trim()
      ? parsed.displayName.trim().slice(0, 32)
      : generateDefaultUserName();
  const next: GuestState = {
    uid: parsed.uid,
    displayName,
    coins: freeCoins + paidCoins,
    freeCoins,
    paidCoins,
    rewardPoints: 0,
    totalWonPoints:
      typeof parsed.totalWonPoints === 'number' && Number.isFinite(parsed.totalWonPoints) && parsed.totalWonPoints >= 0
        ? Math.round(parsed.totalWonPoints)
        : 0,
    totalPlays:
      typeof parsed.totalPlays === 'number' && Number.isFinite(parsed.totalPlays) && parsed.totalPlays >= 0
        ? Math.round(parsed.totalPlays)
        : 0,
    totalWins:
      typeof parsed.totalWins === 'number' && Number.isFinite(parsed.totalWins) && parsed.totalWins >= 0
        ? Math.round(parsed.totalWins)
        : 0,
    initialBonusGranted: true,
    transferredOut: false,
    ...(typeof parsed.lastLoginBonusDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(parsed.lastLoginBonusDate)
      ? { lastLoginBonusDate: parsed.lastLoginBonusDate }
      : {}),
    ...(Array.isArray(parsed.claimedCompensationIds)
      ? {
          claimedCompensationIds: parsed.claimedCompensationIds.filter(
            (id): id is string => typeof id === 'string' && id.length > 0 && id.length <= 64
          ),
        }
      : {}),
    assistCounts:
      parsed.assistCounts && typeof parsed.assistCounts === 'object'
        ? Object.fromEntries(
            Object.entries(parsed.assistCounts).filter(
              ([k, v]) => typeof k === 'string' && typeof v === 'number' && Number.isFinite(v) && v >= 0
            )
          )
        : {},
    inventory: Array.isArray(parsed.inventory)
      ? parsed.inventory.filter(
          (x): x is GuestInventoryItem =>
            Boolean(
              x &&
                typeof x.itemId === 'string' &&
                typeof x.name === 'string' &&
                typeof x.quantity === 'number' &&
                x.quantity > 0
            )
        )
      : [],
    pokedex: Array.isArray(parsed.pokedex)
      ? parsed.pokedex.filter(
          (x): x is GuestPokedexEntry =>
            Boolean(
              x &&
                typeof x.characterId === 'string' &&
                typeof x.name === 'string' &&
                typeof x.obtainCount === 'number' &&
                x.obtainCount > 0
            )
        )
      : [],
    playHistory: Array.isArray(parsed.playHistory) ? parsed.playHistory : [],
    coinHistory: Array.isArray(parsed.coinHistory) ? parsed.coinHistory : [],
  };
  return saveGuestState(next);
}

export function claimGuestLoginBonus(amount: number, dateKey: string): GuestState {
  const current = loadGuestState();
  if (current.lastLoginBonusDate === dateKey) {
    return current;
  }
  const reward = Math.max(1, Math.min(500, Math.round(amount)));
  const now = Date.now();
  const nextFree = current.freeCoins + reward;
  const balanceAfter = nextFree + current.paidCoins;
  return saveGuestState({
    ...current,
    freeCoins: nextFree,
    coins: balanceAfter,
    lastLoginBonusDate: dateKey,
    coinHistory: [
      {
        id: `g_bonus_${now}_${Math.random().toString(16).slice(2, 6)}`,
        type: 'grant',
        amount: reward,
        balanceAfter,
        reason: `ログインボーナス (${dateKey})`,
        orderCode: `LGN-${dateKey.replace(/-/g, '')}`,
        createdAtMs: now,
      },
      ...current.coinHistory,
    ],
  });
}

export function claimGuestCompensation(
  compensationId: string,
  amount: number,
  reason: string
): { granted: boolean; state: GuestState } {
  const current = loadGuestState();
  if (current.transferredOut) {
    return { granted: false, state: current };
  }
  const claimed = Array.isArray(current.claimedCompensationIds)
    ? current.claimedCompensationIds
    : [];
  if (claimed.includes(compensationId)) {
    return { granted: false, state: current };
  }
  const reward = Math.max(0, Math.min(1_000_000, Math.round(amount)));
  if (reward <= 0) {
    return { granted: false, state: current };
  }
  const now = Date.now();
  const nextFree = current.freeCoins + reward;
  const balanceAfter = nextFree + current.paidCoins;
  const next = saveGuestState({
    ...current,
    freeCoins: nextFree,
    coins: balanceAfter,
    claimedCompensationIds: [...claimed, compensationId].slice(-20),
    coinHistory: [
      {
        id: `g_cmp_${now}_${Math.random().toString(16).slice(2, 6)}`,
        type: 'grant',
        amount: reward,
        balanceAfter,
        reason: reason.slice(0, 160),
        orderCode: `CMP-${compensationId.slice(0, 18).toUpperCase()}`,
        createdAtMs: now,
      },
      ...current.coinHistory,
    ],
  });
  return { granted: true, state: next };
}

export function applyGuestAdminGrant(params: {
  id: string;
  kind: 'free' | 'paid';
  amount: number;
  reason: string;
  orderCode: string;
}): { applied: boolean; state: GuestState } {
  const current = loadGuestState();
  const delta = Math.round(params.amount);
  if (!Number.isFinite(delta) || delta === 0) {
    return { applied: false, state: current };
  }
  if (
    params.orderCode &&
    current.coinHistory.some((c) => c.orderCode === params.orderCode)
  ) {
    return { applied: false, state: current };
  }
  const now = Date.now();
  const nextFree = params.kind === 'free' ? Math.max(0, current.freeCoins + delta) : current.freeCoins;
  const nextPaid = params.kind === 'paid' ? Math.max(0, current.paidCoins + delta) : current.paidCoins;
  const balanceAfter = nextFree + nextPaid;
  const next = saveGuestState({
    ...current,
    freeCoins: nextFree,
    paidCoins: nextPaid,
    coins: balanceAfter,
    coinHistory: [
      {
        id: `g_adm_${params.id.slice(-12)}_${now}`,
        type: delta >= 0 ? 'grant' : 'adjust',
        amount: delta,
        balanceAfter,
        reason: (params.reason || '管理者調整').slice(0, 160),
        orderCode: params.orderCode.slice(0, 64),
        createdAtMs: now,
      },
      ...current.coinHistory,
    ],
  });
  return { applied: true, state: next };
}


