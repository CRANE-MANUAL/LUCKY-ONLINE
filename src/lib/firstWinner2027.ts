import { doc, getDoc, runTransaction, serverTimestamp, Timestamp } from 'firebase/firestore';
import { db } from './firebase';

export const FIRST_WINNER_2027_EVENT_ID = 'first_winner_2027';
export const FIRST_WINNER_2027_VIDEO_URL =
  '/assets/aistudio/LUCKY_ONLINE_2027_FIRST_WINNER_cf33ad10.mp4';

// 2027-01-01 00:00:00 JST === 2026-12-31 15:00:00 UTC
export const FIRST_WINNER_2027_START_MS = Date.UTC(2026, 11, 31, 15, 0, 0);

const SEEN_STORAGE_KEY = 'lucky_online_fw2027_seen_v1';

export interface FirstWinner2027Record {
  winnerUid: string;
  winnerDisplayName: string;
  isGuest: boolean;
  sessionId: string;
  boothId: string;
  boothName: string;
  prizeName: string;
  claimedAt?: Timestamp;
}

export interface ClaimFirstWinner2027Params {
  winnerUid: string;
  winnerDisplayName: string;
  isGuest: boolean;
  sessionId?: string;
  boothId?: string;
  boothName?: string;
  prizeName?: string;
}

export function isAfter2027StartJst(nowMs: number = Date.now()): boolean {
  return nowMs >= FIRST_WINNER_2027_START_MS;
}

export function hasSeenFirstWinner2027(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.localStorage.getItem(SEEN_STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}

export function markFirstWinner2027Seen(): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(SEEN_STORAGE_KEY, '1');
  } catch {
    // ignore storage restriction errors
  }
}

/**
 * Atomically claims the single write-once /events/first_winner_2027 lock doc.
 * Firestore security rules strictly enforce:
 *  - request.time >= 2027-01-01 00:00:00 JST (server time, tamper-proof)
 *  - broadcaster/admin caller only
 *  - create only (update/delete forbidden forever)
 * Returns true ONLY for the single winning transaction that creates the doc.
 */
export async function tryClaimFirstWinner2027(
  params: ClaimFirstWinner2027Params
): Promise<boolean> {
  // Fast client-side pre-check so wins before 2027 JST don't incur extra writes
  if (!isAfter2027StartJst()) {
    return false;
  }
  const winnerUid = params.winnerUid.trim().slice(0, 128);
  if (!winnerUid || !/^[a-zA-Z0-9_\-]+$/.test(winnerUid)) {
    return false;
  }
  const eventRef = doc(db, 'events', FIRST_WINNER_2027_EVENT_ID);
  try {
    const claimed = await runTransaction(db, async (trx) => {
      const snap = await trx.get(eventRef);
      if (snap.exists()) {
        return false;
      }
      trx.set(eventRef, {
        winnerUid,
        winnerDisplayName: (params.winnerDisplayName || 'user').trim().slice(0, 64) || 'user',
        isGuest: Boolean(params.isGuest),
        sessionId: (params.sessionId || '').trim().slice(0, 128),
        boothId: (params.boothId || '').trim().slice(0, 64),
        boothName: (params.boothName || '').trim().slice(0, 80),
        prizeName: (params.prizeName || '').trim().slice(0, 100),
        claimedAt: serverTimestamp(),
      });
      return true;
    });
    return claimed;
  } catch {
    // Expected on simultaneous race, already claimed, or clock slightly ahead of server time
    return false;
  }
}

/**
 * Verifies against Firestore's immutable /events/first_winner_2027 document
 * whether this exact user & winning session is the sole 2027 first winner.
 */
export async function checkIsMyFirstWinner2027(
  uid: string,
  sessionId?: string | null,
  expectGuest = false
): Promise<boolean> {
  if (!uid || hasSeenFirstWinner2027()) {
    return false;
  }
  // Allow tiny 10s skew on player client; server time is already enforced in Firestore doc creation
  if (Date.now() < FIRST_WINNER_2027_START_MS - 10_000) {
    return false;
  }
  try {
    const snap = await getDoc(doc(db, 'events', FIRST_WINNER_2027_EVENT_ID));
    if (!snap.exists()) return false;
    const data = snap.data() as Partial<FirstWinner2027Record>;
    if (data.winnerUid !== uid) return false;
    if (Boolean(data.isGuest) !== expectGuest) return false;
    const docSession = typeof data.sessionId === 'string' ? data.sessionId.trim() : '';
    const clientSession = typeof sessionId === 'string' ? sessionId.trim() : '';
    if (docSession && clientSession && docSession !== clientSession) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}
