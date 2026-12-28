import {
  collection,
  deleteDoc,
  doc,
  getDocs,
  limit,
  query,
  Timestamp,
} from 'firebase/firestore';
import { db } from './firebase';

export const WIN_JUDGMENT_TTL_MS = 5 * 60 * 1000;

export function createWinJudgmentExpiresAt(): Timestamp {
  return Timestamp.fromMillis(Date.now() + WIN_JUDGMENT_TTL_MS);
}

export function isWinJudgmentExpired(
  createdAt?: Timestamp | null,
  expiresAt?: Timestamp | null,
  nowMs = Date.now()
): boolean {
  if (expiresAt?.toMillis) {
    return expiresAt.toMillis() <= nowMs;
  }
  if (createdAt?.toMillis) {
    return createdAt.toMillis() + WIN_JUDGMENT_TTL_MS <= nowMs;
  }
  return false;
}

export async function cleanupExpiredWinJudgments(): Promise<number> {
  const nowMs = Date.now();
  let deleted = 0;
  try {
    const snap = await getDocs(query(collection(db, 'winJudgments'), limit(50)));
    for (const d of snap.docs) {
      const data = d.data() as { createdAt?: Timestamp; expiresAt?: Timestamp };
      if (isWinJudgmentExpired(data.createdAt, data.expiresAt, nowMs)) {
        try {
          await deleteDoc(doc(db, 'winJudgments', d.id));
          deleted += 1;
        } catch {
          // ignore concurrent deletes or permission errors
        }
      }
    }
  } catch {
    // ignore transient read errors
  }
  return deleted;
}
