import {
  collection,
  deleteDoc,
  doc,
  getDocs,
  limit,
  query,
  Timestamp,
  where,
} from 'firebase/firestore';
import { db } from './firebase';

/** Retention period for playHistory and coinHistory records: 30 minutes. */
export const HISTORY_TTL_MS = 30 * 60 * 1000;

export function createHistoryExpiresAt(nowMs: number = Date.now()): Timestamp {
  return Timestamp.fromMillis(nowMs + HISTORY_TTL_MS);
}

export function isRecordExpired(
  primaryTs?: Timestamp | null,
  expiresAt?: Timestamp | null,
  nowMs: number = Date.now()
): boolean {
  if (expiresAt?.toMillis) {
    return expiresAt.toMillis() <= nowMs;
  }
  if (primaryTs?.toMillis) {
    return primaryTs.toMillis() + HISTORY_TTL_MS <= nowMs;
  }
  return false;
}

/**
 * Deletes expired playHistory and coinHistory records (>= 30 min old) for the
 * signed-in user (or across all users when isAdmin is true). Uses bounded
 * queries to stay quota-friendly.
 */
export async function cleanupExpiredHistory(uid: string, isAdmin: boolean): Promise<void> {
  if (!uid) return;
  const nowMs = Date.now();

  const cleanCollection = async (
    colName: 'playHistory' | 'coinHistory',
    timeField: 'startedAt' | 'createdAt'
  ) => {
    try {
      const colRef = collection(db, colName);
      const q = isAdmin
        ? query(colRef, limit(50))
        : query(colRef, where('uid', '==', uid), limit(50));
      const snap = await getDocs(q);
      const deletions: Promise<void>[] = [];

      for (const d of snap.docs) {
        const data = d.data() as {
          expiresAt?: Timestamp | null;
          startedAt?: Timestamp | null;
          createdAt?: Timestamp | null;
        };
        const primaryTs = timeField === 'startedAt' ? data.startedAt : data.createdAt;
        if (isRecordExpired(primaryTs, data.expiresAt, nowMs)) {
          deletions.push(deleteDoc(doc(db, colName, d.id)).catch(() => {}));
        }
      }

      if (deletions.length > 0) {
        await Promise.all(deletions);
      }
    } catch {
      // Non-fatal: retry on next cleanup tick
    }
  };

  await Promise.all([
    cleanCollection('playHistory', 'startedAt'),
    cleanCollection('coinHistory', 'createdAt'),
  ]);
}
