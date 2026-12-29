/**
 * Build a stable Firestore document ID / guest map key for per-prize assist progress.
 * Uses prizeId when present so switching prizes on the same booth keeps each prize's gauge independent
 * and follows the prize even if it is reassigned to another booth.
 */
export function getAssistKey(boothId?: string | null, prizeId?: string | null): string {
  const safePrize = (prizeId || '').trim().replace(/[^a-zA-Z0-9_-]/g, '');
  if (safePrize) return `p_${safePrize}`.slice(0, 128);
  const safeBooth = (boothId || '').trim().replace(/[^a-zA-Z0-9_-]/g, '');
  return safeBooth.slice(0, 128);
}
