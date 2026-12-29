import { ItemRarity } from '../types';

export type ItemEffectCategory =
  | 'discount'
  | 'win_bonus'
  | 'assist'
  | 'control'
  | 'queue'
  | 'insurance'
  | 'lp_grant'
  | 'special';

export type ItemEffectKind =
  | 'discount_pct'
  | 'discount_flat'
  | 'free_play'
  | 'win_lp_bonus'
  | 'win_lp_pct'
  | 'assist_plus'
  | 'assist_staff_call'
  | 'time_plus_sec'
  | 'consecutive_plus'
  | 'queue_priority'
  | 'loss_refund_pct'
  | 'grant_lp'
  | 'cosmetic_boost';

export interface ItemEffectDef {
  id: string;
  label: string;
  category: ItemEffectCategory;
  description: string;
  kind: ItemEffectKind;
  value: number;
  activeInPlay: boolean;
}

export const ITEM_EFFECT_CATEGORIES: { id: ItemEffectCategory; label: string }[] = [
  { id: 'discount', label: '割引・無料' },
  { id: 'win_bonus', label: '獲得LPボーナス' },
  { id: 'assist', label: 'アシスト強化' },
  { id: 'control', label: '時間・操作拡張' },
  { id: 'queue', label: '連戦・予約枠' },
  { id: 'insurance', label: '返還・保険' },
  { id: 'lp_grant', label: 'LP直接付与' },
  { id: 'special', label: '特殊・図鑑・コレクション' },
];

export const RARITY_META: Record<
  ItemRarity,
  { label: string; shortLabel: string; badgeClass: string; borderClass: string }
> = {
  common: {
    label: 'コモン',
    shortLabel: 'N',
    badgeClass: 'bg-zinc-700/70 text-zinc-200 border-zinc-500/40',
    borderClass: 'border-white/10',
  },
  rare: {
    label: 'レア',
    shortLabel: 'R',
    badgeClass: 'bg-sky-500/20 text-sky-300 border-sky-400/40',
    borderClass: 'border-sky-400/40',
  },
  sr: {
    label: 'スーパーレア',
    shortLabel: 'SR',
    badgeClass: 'bg-violet-500/25 text-violet-200 border-violet-400/50',
    borderClass: 'border-violet-400/50',
  },
  ssr: {
    label: 'レジェンド',
    shortLabel: 'SSR',
    badgeClass: 'bg-amber-500/20 text-amber-200 border-amber-400/50',
    borderClass: 'border-amber-400/50',
  },
};

function buildItemEffects(): ItemEffectDef[] {
  const list: ItemEffectDef[] = [];

  // 1. Discount & Free Play (20 effects)
  for (const pct of [5, 10, 15, 20, 25, 30, 35, 40, 50, 60, 70, 75, 80, 90]) {
    list.push({
      id: `discount_pct_${pct}`,
      label: `${pct}%OFFチケット`,
      category: 'discount',
      description: `対象台の1回プレイ消費LPを${pct}%割引します。`,
      kind: 'discount_pct',
      value: pct,
      activeInPlay: true,
    });
  }
  for (const flat of [20, 50, 100, 150, 200]) {
    list.push({
      id: `discount_flat_${flat}`,
      label: `${flat}LP割引クーポン`,
      category: 'discount',
      description: `対象台の1回プレイ消費LPから${flat}LPを値引きします。`,
      kind: 'discount_flat',
      value: flat,
      activeInPlay: true,
    });
  }
  list.push({
    id: 'free_play_once',
    label: '1回無料プレイチケット',
    category: 'discount',
    description: '対象台を1回だけ消費0LPでプレイできます。',
    kind: 'free_play',
    value: 100,
    activeInPlay: true,
  });

  // 2. Win LP / Cashback Bonus (20 effects)
  for (const bonus of [20, 30, 50, 80, 100, 120, 150, 200, 250, 300, 400, 500]) {
    list.push({
      id: `win_lp_bonus_${bonus}`,
      label: `獲得時+${bonus}LPボーナス`,
      category: 'win_bonus',
      description: `このプレイで景品獲得すると通常報酬に加えて+${bonus}LP付与します（配信者反映）。`,
      kind: 'win_lp_bonus',
      value: bonus,
      activeInPlay: true,
    });
  }
  for (const pct of [10, 20, 30, 50, 75, 100, 150, 200]) {
    list.push({
      id: `win_lp_pct_${pct}`,
      label: `獲得報酬+${pct}%アップ`,
      category: 'win_bonus',
      description: `獲得時の報酬LPが+${pct}%増加するお守り効果です。`,
      kind: 'win_lp_pct',
      value: pct,
      activeInPlay: true,
    });
  }

  // 3. Assist Gauge (15 effects)
  for (const plus of [1, 2, 3, 4, 5, 6, 8, 10]) {
    list.push({
      id: `assist_plus_${plus}`,
      label: `アシストゲージ+${plus}`,
      category: 'assist',
      description: `対象台で使用するとアシスト進捗通知に+${plus}回分のブーストを適用します。`,
      kind: 'assist_plus',
      value: plus,
      activeInPlay: true,
    });
  }
  const assistSpecials: { id: string; label: string; desc: string; kind: ItemEffectKind; value: number }[] = [
    { id: 'assist_staff_call_now', label: '即スタッフ移動コール', desc: '配信者画面に初期位置・取りやすい位置へのアシスト移動依頼を即時通知します。', kind: 'assist_staff_call', value: 1 },
    { id: 'assist_staff_vip', label: 'VIPアシスト相談券', desc: 'スタッフに優先的なアシスト位置調整をリクエストします。', kind: 'assist_staff_call', value: 2 },
    { id: 'assist_gauge_keep_charm', label: 'ゲージ保護のお守り', desc: '対象台の挑戦時にスタッフへアシスト保護を通知します。', kind: 'assist_plus', value: 1 },
    { id: 'assist_half_boost', label: 'アシスト加速チャーム', desc: 'アシスト到達を早める+2回相当の加速リクエストを送ります。', kind: 'assist_plus', value: 2 },
    { id: 'assist_turbo_boost', label: 'アシストターボ券', desc: 'アシスト到達を大幅に早める+3回相当の加速リクエストを送ります。', kind: 'assist_plus', value: 3 },
    { id: 'assist_ultra_boost', label: 'アシストウルトラ券', desc: '一気に近づける+5回相当のアシストブースト通知を送ります。', kind: 'assist_plus', value: 5 },
    { id: 'assist_reset_confirm', label: '初期位置チェック券', desc: '配信者に景品位置の確認と調整を依頼できます。', kind: 'assist_staff_call', value: 1 },
  ];
  for (const s of assistSpecials) {
    list.push({
      id: s.id,
      label: s.label,
      category: 'assist',
      description: s.desc,
      kind: s.kind,
      value: s.value,
      activeInPlay: true,
    });
  }

  // 4. Time & Control Extension (15 effects)
  for (const sec of [5, 10, 15, 20, 25, 30, 40, 45, 60]) {
    list.push({
      id: `time_plus_${sec}`,
      label: `操作時間+${sec}秒`,
      category: 'control',
      description: `対象台のこの1プレイの操作制限時間を+${sec}秒延長します。`,
      kind: 'time_plus_sec',
      value: sec,
      activeInPlay: true,
    });
  }
  const controlExtras: { id: string; label: string; desc: string; value: number }[] = [
    { id: 'control_calm_5', label: 'じっくり狙い券(+8秒)', desc: '落ち着いて位置合わせできるよう操作時間を+8秒延長します。', value: 8 },
    { id: 'control_focus_12', label: '集中モード券(+12秒)', desc: '精密な微調整向けに操作時間を+12秒延長します。', value: 12 },
    { id: 'control_pro_18', label: 'プロ狙い券(+18秒)', desc: '長めの横・奥移動に便利な+18秒延長チケットです。', value: 18 },
    { id: 'control_sniper_22', label: 'スナイパー券(+22秒)', desc: 'シビアな台向けに操作時間を+22秒延長します。', value: 22 },
    { id: 'control_master_35', label: 'マスタータイム券(+35秒)', desc: '大幅な時間余裕を得る+35秒延長チケットです。', value: 35 },
    { id: 'control_infinity_90', label: '超延長タイム券(+90秒)', desc: '最大級の+90秒延長でじっくり挑戦できます。', value: 90 },
  ];
  for (const c of controlExtras) {
    list.push({
      id: c.id,
      label: c.label,
      category: 'control',
      description: c.desc,
      kind: 'time_plus_sec',
      value: c.value,
      activeInPlay: true,
    });
  }

  // 5. Consecutive & Queue (12 effects)
  for (const plus of [1, 2, 3, 4, 5, 8, 10]) {
    list.push({
      id: `consecutive_plus_${plus}`,
      label: `連続プレイ上限+${plus}回`,
      category: 'queue',
      description: `対象台での連続プレイ可能回数を+${plus}回増やします。`,
      kind: 'consecutive_plus',
      value: plus,
      activeInPlay: true,
    });
  }
  const queueExtras: { id: string; label: string; desc: string; value: number }[] = [
    { id: 'queue_priority_pass', label: '優先パス(連続+1)', desc: 'このブースで続けて1回多く遊べる優先パスです。', value: 1 },
    { id: 'queue_vip_pass', label: 'VIP連戦パス(連続+2)', desc: '人気台でも続けて2回多く挑戦できます。', value: 2 },
    { id: 'queue_streak_3', label: '連戦チケット(連続+3)', desc: '流れを切らさず+3回連続プレイ可能にします。', value: 3 },
    { id: 'queue_marathon_6', label: 'マラソン券(連続+6)', desc: 'じっくり攻略できる+6回連続プレイ枠を追加します。', value: 6 },
    { id: 'queue_endless_15', label: '挑戦者パス(連続+15)', desc: '最大15回分の連続プレイ枠を上乗せします。', value: 15 },
  ];
  for (const q of queueExtras) {
    list.push({
      id: q.id,
      label: q.label,
      category: 'queue',
      description: q.desc,
      kind: 'consecutive_plus',
      value: q.value,
      activeInPlay: true,
    });
  }

  // 6. Loss Refund / Insurance (12 effects)
  for (const pct of [10, 15, 20, 25, 30, 40, 50, 60, 70, 75, 80, 100]) {
    list.push({
      id: `loss_refund_pct_${pct}`,
      label: `ハズレ時${pct}%LP返還保険`,
      category: 'insurance',
      description: `未獲得だった場合に消費LPの${pct}%返還対象として配信者・運営へマークします。`,
      kind: 'loss_refund_pct',
      value: pct,
      activeInPlay: true,
    });
  }

  // 7. Direct LP Grants (12 effects — verified atomically in Firestore rules!)
  for (const lp of [50, 100, 150, 200, 300, 500, 750, 1000, 1500, 2000, 3000, 5000]) {
    list.push({
      id: `grant_lp_${lp}`,
      label: `+${lp}LPパック`,
      category: 'lp_grant',
      description: `アイテム画面で「使う」を押すとプレイ可能な無償LPを即座に+${lp}LP受け取れます。`,
      kind: 'grant_lp',
      value: lp,
      activeInPlay: false,
    });
  }

  // 8. Special / Collection / Dex / Social (14 effects -> Total = 20+20+15+15+12+12+12+14 = 120!)
  const specials: { id: string; label: string; desc: string; value: number }[] = [
    { id: 'special_lucky_clover', label: '幸運の四つ葉', desc: 'プレイ時に幸運の加護をまとえるお守りアイテムです。', value: 1 },
    { id: 'special_golden_bell', label: '黄金の呼び鈴', desc: 'ブース内で輝く特別コレクションアイテムです。', value: 2 },
    { id: 'special_rainbow_star', label: '虹色スター', desc: '獲得記念としてコレクションに残るレアスターです。', value: 3 },
    { id: 'special_crown_emblem', label: '王者エンブレム', desc: '上位ランカーや達成者に贈られる栄誉の紋章です。', value: 4 },
    { id: 'special_dex_radar', label: '図鑑レーダー', desc: '未獲得キャラクター景品の目印になる探索アイテムです。', value: 5 },
    { id: 'special_rare_magnet', label: 'レアマグネット', desc: 'レア景品との出会いを祈願するお守りです。', value: 6 },
    { id: 'special_ssr_charm', label: 'SSR祈願札', desc: 'レジェンド級景品チャレンジ用の勝負札です。', value: 7 },
    { id: 'special_party_cracker', label: '祝福クラッカー', desc: '獲得時に気分を盛り上げるパーティーアイテムです。', value: 8 },
    { id: 'special_confetti_cannon', label: '紙吹雪キャノン', desc: 'ブースの雰囲気を華やかにする演出アイテムです。', value: 9 },
    { id: 'special_vip_badge', label: 'VIPバッジ', desc: '特別会員の証となるプレミアムバッジです。', value: 10 },
    { id: 'special_collector_seal', label: 'コレクターシール', desc: '図鑑コンプリートを目指す人の記念シールです。', value: 11 },
    { id: 'special_event_stamp', label: 'イベントスタンプ', desc: '期間限定イベント参加の証となるスタンプです。', value: 12 },
    { id: 'special_lucky_cat', label: '招き猫チャーム', desc: '景品獲得を呼び込むとされる縁起物アイテムです。', value: 13 },
    { id: 'special_mythic_key', label: '神秘の鍵', desc: '特別なイベントや限定景品と交換可能な記念鍵です。', value: 14 },
  ];
  for (const sp of specials) {
    list.push({
      id: sp.id,
      label: sp.label,
      category: 'special',
      description: sp.desc,
      kind: 'cosmetic_boost',
      value: sp.value,
      activeInPlay: true,
    });
  }

  return list;
}

export const ITEM_EFFECTS: ItemEffectDef[] = buildItemEffects();

export const ITEM_EFFECT_MAP: Record<string, ItemEffectDef> = Object.fromEntries(
  ITEM_EFFECTS.map((e) => [e.id, e])
);

export function getItemEffect(effectId?: string | null): ItemEffectDef | undefined {
  if (!effectId) return undefined;
  return ITEM_EFFECT_MAP[effectId];
}

export function formatItemTargetBooths(
  targetBoothIds: string[] | undefined,
  booths: { id: string; code?: string; name: string }[]
): string {
  if (!targetBoothIds || targetBoothIds.length === 0) return '全台対象';
  const labels = targetBoothIds.map((id) => {
    const b = booths.find((x) => x.id === id);
    return b ? (b.code ? `${b.code}` : b.name) : id;
  });
  return `対象台: ${labels.slice(0, 4).join(' / ')}${labels.length > 4 ? ` 他${labels.length - 4}台` : ''}`;
}
