export interface RewardRangeSource {
  winRewardPoints?: number | null;
  winRewardPointsMax?: number | null;
}

export interface RewardRange {
  min: number;
  max: number;
  isRange: boolean;
}

const MAX_REWARD_POINTS = 100_000;

function clampRewardInt(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(MAX_REWARD_POINTS, Math.floor(value)));
}

/**
 * 景品ごとの獲得時付与LP（固定値またはランダム範囲）を正規化して返す。
 * winRewardPoints が未設定の場合は fallback（グローバル設定値）を基準にする。
 */
export function getPrizeRewardRange(
  prize?: RewardRangeSource | null,
  fallback = 100
): RewardRange {
  const safeFallback = clampRewardInt(fallback);
  const rawMin =
    prize && typeof prize.winRewardPoints === 'number' && Number.isFinite(prize.winRewardPoints)
      ? clampRewardInt(prize.winRewardPoints)
      : safeFallback;

  const rawMax =
    prize &&
    typeof prize.winRewardPointsMax === 'number' &&
    Number.isFinite(prize.winRewardPointsMax)
      ? clampRewardInt(prize.winRewardPointsMax)
      : null;

  if (rawMax !== null && rawMax !== rawMin) {
    const min = Math.min(rawMin, rawMax);
    const max = Math.max(rawMin, rawMax);
    return { min, max, isRange: max > min };
  }

  return { min: rawMin, max: rawMin, isRange: false };
}

/**
 * 画面表示用のLP文字列（例: "100" / "100〜200"）。
 */
export function formatRewardRange(range: RewardRange): string {
  return range.isRange ? `${range.min}〜${range.max}` : `${range.min}`;
}

/**
 * ランダム範囲の場合は [min, max] の整数を一様乱数で抽選して返す。
 */
export function rollRewardPoints(range: RewardRange): number {
  const min = clampRewardInt(range.min);
  const max = clampRewardInt(Math.max(range.min, range.max));
  if (max <= min) return min;
  return min + Math.floor(Math.random() * (max - min + 1));
}
