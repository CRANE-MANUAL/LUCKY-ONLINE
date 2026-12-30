import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  where,
} from 'firebase/firestore';
import {
  AssistProgress,
  CoinHistory,
  InventoryItem,
  PlayHistory,
  PokedexEntry,
  UserProfile,
} from '../types';
import { db } from './firebase';
import {
  GuestCoinRecord,
  GuestInventoryItem,
  GuestPlayRecord,
  GuestPokedexEntry,
  GuestState,
  loadGuestState,
  restoreGuestStateFromTransfer,
} from './guestStore';
import { isRecordExpired } from './historyCleanup';

export const TRANSFER_CODE_TTL_MS = 10 * 60 * 1000;
export const ACTIVE_TRANSFER_STORAGE_KEY = 'lucky_online_active_transfer_v1';

const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

export type TransferSourceType = 'member' | 'guest';

export interface ActiveTransferCode {
  code: string;
  sourceUid: string;
  sourceType: TransferSourceType;
  expiresAtMs: number;
}

export function normalizeTransferCode(input: string): string {
  return input.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 10);
}

export function formatTransferCode(code: string): string {
  const clean = normalizeTransferCode(code);
  if (clean.length <= 5) return clean;
  return `${clean.slice(0, 5)}-${clean.slice(5)}`;
}

function generateTransferCode(): string {
  const bytes = new Uint8Array(10);
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < 10; i += 1) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  let out = '';
  for (let i = 0; i < 10; i += 1) {
    out += CODE_ALPHABET[bytes[i] % CODE_ALPHABET.length];
  }
  return out;
}

function generateMigratedGuestUid(): string {
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().replace(/-/g, '')
      : `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 12)}`;
  return `guest_${rand}`.slice(0, 60);
}

export function loadActiveTransfer(): ActiveTransferCode | null {
  if (typeof window === 'undefined' || !window.localStorage) return null;
  try {
    const raw = window.localStorage.getItem(ACTIVE_TRANSFER_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<ActiveTransferCode>;
    if (
      typeof parsed.code !== 'string' ||
      !/^[A-HJ-NP-Z2-9]{10}$/.test(parsed.code) ||
      typeof parsed.sourceUid !== 'string' ||
      !parsed.sourceUid ||
      typeof parsed.expiresAtMs !== 'number'
    ) {
      window.localStorage.removeItem(ACTIVE_TRANSFER_STORAGE_KEY);
      return null;
    }
    return {
      code: parsed.code,
      sourceUid: parsed.sourceUid,
      sourceType: parsed.sourceType === 'guest' ? 'guest' : 'member',
      expiresAtMs: parsed.expiresAtMs,
    };
  } catch {
    return null;
  }
}

export function saveActiveTransfer(entry: ActiveTransferCode | null): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    if (!entry) {
      window.localStorage.removeItem(ACTIVE_TRANSFER_STORAGE_KEY);
    } else {
      window.localStorage.setItem(ACTIVE_TRANSFER_STORAGE_KEY, JSON.stringify(entry));
    }
  } catch {
    // ignore storage errors
  }
}

async function allocateUniqueTransferCode(): Promise<string> {
  let code = generateTransferCode();
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const existing = await getDoc(doc(db, 'transferCodes', code)).catch(() => null);
    if (!existing || !existing.exists()) break;
    code = generateTransferCode();
  }
  return code;
}

export async function issueMemberTransferCode(params: {
  uid: string;
  profile: UserProfile;
  inventory: InventoryItem[];
  pokedex: PokedexEntry[];
}): Promise<ActiveTransferCode> {
  const { uid, profile, inventory, pokedex } = params;
  const prev = loadActiveTransfer();
  if (prev) {
    await deleteDoc(doc(db, 'transferCodes', prev.code)).catch(() => {});
    saveActiveTransfer(null);
  }

  const nowMs = Date.now();
  const [assistSnap, playSnap, coinSnap] = await Promise.all([
    getDocs(collection(db, 'users', uid, 'assistProgress')).catch(() => null),
    getDocs(query(collection(db, 'playHistory'), where('uid', '==', uid), limit(50))).catch(() => null),
    getDocs(query(collection(db, 'coinHistory'), where('uid', '==', uid), limit(50))).catch(() => null),
  ]);

  const assistCounts: Record<string, number> = {};
  if (assistSnap) {
    for (const d of assistSnap.docs) {
      const data = d.data() as AssistProgress;
      if (typeof data.count === 'number' && data.count > 0) {
        assistCounts[d.id] = Math.round(data.count);
      }
    }
  }

  const guestInventory: GuestInventoryItem[] = inventory
    .filter((it) => (it.quantity || 0) > 0)
    .map((it) => ({
      itemId: it.itemId,
      name: it.name,
      ...(it.imageUrl ? { imageUrl: it.imageUrl } : {}),
      effectId: it.effectId,
      effectKind: it.effectKind,
      effectValue: it.effectValue,
      rarity: it.rarity,
      ...(it.description ? { description: it.description } : {}),
      ...(it.targetBoothIds ? { targetBoothIds: it.targetBoothIds } : {}),
      quantity: Math.round(it.quantity),
      updatedAtMs: it.updatedAt?.toMillis?.() || nowMs,
    }));

  const guestPokedex: GuestPokedexEntry[] = pokedex
    .filter((px) => (px.obtainCount || 0) > 0)
    .map((px) => ({
      characterId: px.characterId,
      name: px.name,
      ...(px.series ? { series: px.series } : {}),
      ...(px.imageUrl ? { imageUrl: px.imageUrl } : {}),
      rarity: px.rarity,
      ...(px.description ? { description: px.description } : {}),
      obtainCount: Math.round(px.obtainCount),
      firstObtainedAtMs: px.firstObtainedAt?.toMillis?.() || nowMs,
      updatedAtMs: px.updatedAt?.toMillis?.() || nowMs,
    }));

  const playHistory: GuestPlayRecord[] = [];
  if (playSnap) {
    for (const d of playSnap.docs) {
      const r = { ...(d.data() as PlayHistory), id: d.id };
      if (isRecordExpired(r.startedAt, r.expiresAt, nowMs)) continue;
      playHistory.push({
        id: r.id,
        boothId: r.boothId,
        ...(r.boothCode ? { boothCode: r.boothCode } : {}),
        boothName: r.boothName,
        ...(r.prizeName ? { prizeName: r.prizeName } : {}),
        costCoins: r.costCoins,
        result: r.result,
        sessionId: r.sessionId,
        startedAtMs: r.startedAt?.toMillis?.() || nowMs,
        ...(r.endedAt?.toMillis?.() ? { endedAtMs: r.endedAt.toMillis() } : {}),
      });
    }
    playHistory.sort((a, b) => b.startedAtMs - a.startedAtMs);
  }

  const coinHistory: GuestCoinRecord[] = [];
  if (coinSnap) {
    for (const d of coinSnap.docs) {
      const r = { ...(d.data() as CoinHistory), id: d.id };
      if (isRecordExpired(r.createdAt, r.expiresAt, nowMs)) continue;
      coinHistory.push({
        id: r.id,
        type: r.type,
        amount: r.amount,
        balanceAfter: r.balanceAfter,
        reason: r.reason,
        orderCode: r.orderCode,
        ...(r.boothId ? { boothId: r.boothId } : {}),
        createdAtMs: r.createdAt?.toMillis?.() || nowMs,
      });
    }
    coinHistory.sort((a, b) => b.createdAtMs - a.createdAtMs);
  }

  const freeCoins = Math.max(0, Math.round(profile.freeCoins || 0));
  const paidCoins = Math.max(0, Math.round(profile.paidCoins || 0));
  const migratedState: GuestState = {
    uid: generateMigratedGuestUid(),
    displayName: (profile.displayName || 'user').trim().slice(0, 32) || 'user',
    coins: freeCoins + paidCoins,
    freeCoins,
    paidCoins,
    rewardPoints: 0,
    totalWonPoints: Math.max(0, Math.round(profile.totalWonPoints || 0)),
    totalPlays: Math.max(0, Math.round(profile.totalPlays || 0)),
    totalWins: Math.max(0, Math.round(profile.totalWins || 0)),
    initialBonusGranted: true,
    assistCounts,
    inventory: guestInventory,
    pokedex: guestPokedex,
    playHistory: playHistory.slice(0, 50),
    coinHistory: coinHistory.slice(0, 50),
  };

  const payload = JSON.stringify(migratedState);
  if (payload.length > 195_000) {
    throw new Error('データサイズが大きすぎるため引き継ぎコードを発行できません。');
  }

  const code = await allocateUniqueTransferCode();
  const expiresAtMs = nowMs + TRANSFER_CODE_TTL_MS;

  await setDoc(doc(db, 'transferCodes', code), {
    code,
    sourceUid: uid,
    sourceType: 'member',
    status: 'active',
    payload,
    createdAt: serverTimestamp(),
    expiresAtMs,
  });

  const entry: ActiveTransferCode = {
    code,
    sourceUid: uid,
    sourceType: 'member',
    expiresAtMs,
  };
  saveActiveTransfer(entry);
  return entry;
}

export async function deleteMigratedMemberData(uid: string): Promise<void> {
  const [assistSnap, invSnap, dexSnap] = await Promise.all([
    getDocs(collection(db, 'users', uid, 'assistProgress')).catch(() => null),
    getDocs(collection(db, 'users', uid, 'inventory')).catch(() => null),
    getDocs(collection(db, 'users', uid, 'pokedex')).catch(() => null),
  ]);

  const deletions: Promise<unknown>[] = [];
  if (assistSnap) {
    for (const d of assistSnap.docs) {
      deletions.push(deleteDoc(doc(db, 'users', uid, 'assistProgress', d.id)).catch(() => {}));
    }
  }
  if (invSnap) {
    for (const d of invSnap.docs) {
      deletions.push(deleteDoc(doc(db, 'users', uid, 'inventory', d.id)).catch(() => {}));
    }
  }
  if (dexSnap) {
    for (const d of dexSnap.docs) {
      deletions.push(deleteDoc(doc(db, 'users', uid, 'pokedex', d.id)).catch(() => {}));
    }
  }
  deletions.push(deleteDoc(doc(db, 'rankings', uid)).catch(() => {}));
  await Promise.all(deletions);
  await deleteDoc(doc(db, 'users', uid)).catch(() => {});
}

export async function issueGuestTransferCode(): Promise<ActiveTransferCode> {
  const prev = loadActiveTransfer();
  if (prev) {
    await deleteDoc(doc(db, 'transferCodes', prev.code)).catch(() => {});
    saveActiveTransfer(null);
  }

  const state = loadGuestState();
  const payload = JSON.stringify(state);
  if (payload.length > 195_000) {
    throw new Error('データサイズが大きすぎるため引き継ぎコードを発行できません。');
  }

  const now = Date.now();
  const expiresAtMs = now + TRANSFER_CODE_TTL_MS;
  const code = await allocateUniqueTransferCode();

  await setDoc(doc(db, 'transferCodes', code), {
    code,
    sourceUid: state.uid,
    sourceType: 'guest',
    status: 'active',
    payload,
    createdAt: serverTimestamp(),
    expiresAtMs,
  });

  const entry: ActiveTransferCode = {
    code,
    sourceUid: state.uid,
    sourceType: 'guest',
    expiresAtMs,
  };
  saveActiveTransfer(entry);
  return entry;
}

export async function cancelGuestTransferCode(code: string): Promise<void> {
  const clean = normalizeTransferCode(code);
  saveActiveTransfer(null);
  if (!/^[A-HJ-NP-Z2-9]{10}$/.test(clean)) return;
  await deleteDoc(doc(db, 'transferCodes', clean)).catch(() => {});
}

export async function redeemGuestTransferCode(
  inputCode: string
): Promise<
  | { ok: true; state: GuestState; sourceType: TransferSourceType }
  | { ok: false; error: string }
> {
  const code = normalizeTransferCode(inputCode);
  if (!/^[A-HJ-NP-Z2-9]{10}$/.test(code)) {
    return {
      ok: false,
      error: '引き継ぎコードは10文字の英数字で入力してください（ハイフンあり・なし可）。',
    };
  }

  const active = loadActiveTransfer();
  if (active && active.code === code && active.sourceType === 'guest') {
    return {
      ok: false,
      error: 'この端末で発行したコードは同じ端末では使用できません。別の端末で入力してください。',
    };
  }

  try {
    const result = await runTransaction(db, async (trx) => {
      const ref = doc(db, 'transferCodes', code);
      const snap = await trx.get(ref);
      if (!snap.exists()) {
        throw new Error('引き継ぎコードが見つかりません。コードを確認するか再発行してください。');
      }
      const data = snap.data() as {
        status?: string;
        payload?: string;
        expiresAtMs?: number;
        sourceUid?: string;
        sourceType?: string;
      };
      if (data.status !== 'active') {
        throw new Error('この引き継ぎコードはすでに使用済みです。');
      }
      if (!data.expiresAtMs || data.expiresAtMs <= Date.now()) {
        throw new Error('引き継ぎコードの有効期限（10分）が切れています。再発行してください。');
      }
      if (!data.payload || typeof data.payload !== 'string') {
        throw new Error('引き継ぎデータが破損しています。再発行してください。');
      }
      trx.update(ref, {
        status: 'used',
        payload: '',
        usedAt: serverTimestamp(),
      });
      return {
        payload: data.payload,
        sourceType: (data.sourceType === 'guest' ? 'guest' : 'member') as TransferSourceType,
      };
    });

    const parsed = JSON.parse(result.payload) as unknown;
    const restored = restoreGuestStateFromTransfer(parsed);
    if (!restored) {
      return { ok: false, error: '引き継ぎデータの読み込みに失敗しました。' };
    }
    saveActiveTransfer(null);
    return { ok: true, state: restored, sourceType: result.sourceType };
  } catch (err) {
    const msg = err instanceof Error ? err.message : '';
    if (msg.includes('permission') || msg.includes('PERMISSION_DENIED')) {
      return {
        ok: false,
        error: 'ログアウト状態（未ログイン）で実行してください。または有効期限切れ・使用済みのコードです。',
      };
    }
    return {
      ok: false,
      error: msg || '引き継ぎに失敗しました。時間をおいてお試しください。',
    };
  }
}

export async function syncGuestRanking(state: GuestState): Promise<void> {
  const wins = Math.max(0, Math.round(state.totalWins || 0));
  const wonPts = Math.max(0, Math.round(state.totalWonPoints || 0));
  if (wins <= 0 && wonPts <= 0) return;
  if (!/^guest_[a-zA-Z0-9_-]{8,64}$/.test(state.uid)) return;

  const rankRef = doc(db, 'rankings', state.uid);
  const displayName = (state.displayName || 'ゲスト').trim().slice(0, 64) || 'ゲスト';
  try {
    await runTransaction(db, async (trx) => {
      const snap = await trx.get(rankRef);
      if (snap.exists()) {
        const existing = snap.data() as {
          totalWins?: number;
          totalWonPoints?: number;
          displayName?: string;
        };
        const nextWins = Math.max(existing.totalWins || 0, wins);
        const nextWonPts = Math.max(existing.totalWonPoints || 0, wonPts);
        if (
          nextWins === (existing.totalWins || 0) &&
          nextWonPts === (existing.totalWonPoints || 0) &&
          existing.displayName === displayName
        ) {
          return;
        }
        trx.update(rankRef, {
          displayName,
          totalWins: nextWins,
          totalWonPoints: nextWonPts,
          updatedAt: serverTimestamp(),
        });
      } else {
        trx.set(rankRef, {
          uid: state.uid,
          displayName,
          totalWins: wins,
          totalWonPoints: wonPts,
          updatedAt: serverTimestamp(),
        });
      }
    });
  } catch {
    // non-blocking best-effort leaderboard sync for guests
  }
}
