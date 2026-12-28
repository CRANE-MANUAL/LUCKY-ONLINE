import { SupportRequestStatus, SupportRequestType } from '../types';

export type ActiveSupportStatus = 'unread' | 'checking' | 'delayed' | 'resolved';

export interface SupportStatusMeta {
  value: ActiveSupportStatus;
  label: string;
  badgeClass: string;
  activeButtonClass: string;
  rank: number;
}

export const SUPPORT_STATUS_OPTIONS: SupportStatusMeta[] = [
  {
    value: 'unread',
    label: '未読',
    badgeClass: 'bg-amber-500/20 text-amber-200 border-amber-400/40',
    activeButtonClass: 'bg-amber-500 text-zinc-950 border-amber-300',
    rank: 0,
  },
  {
    value: 'checking',
    label: '確認中',
    badgeClass: 'bg-sky-500/20 text-sky-200 border-sky-400/40',
    activeButtonClass: 'bg-sky-500 text-zinc-950 border-sky-300',
    rank: 1,
  },
  {
    value: 'delayed',
    label: 'お時間をいただく場合があります',
    badgeClass: 'bg-violet-500/25 text-violet-200 border-violet-400/40',
    activeButtonClass: 'bg-violet-500 text-white border-violet-300',
    rank: 2,
  },
  {
    value: 'resolved',
    label: '対応済',
    badgeClass: 'bg-emerald-500/20 text-emerald-200 border-emerald-400/40',
    activeButtonClass: 'bg-emerald-600 text-white border-emerald-300',
    rank: 3,
  },
];

const META_MAP = new Map<ActiveSupportStatus, SupportStatusMeta>(
  SUPPORT_STATUS_OPTIONS.map((opt) => [opt.value, opt])
);

export function normalizeSupportStatus(status: SupportRequestStatus): ActiveSupportStatus {
  if (status === 'open') return 'unread';
  if (status === 'dismissed') return 'resolved';
  if (status === 'checking' || status === 'delayed' || status === 'resolved' || status === 'unread') {
    return status;
  }
  return 'unread';
}

export function getSupportStatusMeta(status: SupportRequestStatus): SupportStatusMeta {
  return META_MAP.get(normalizeSupportStatus(status)) ?? SUPPORT_STATUS_OPTIONS[0];
}

export function getSupportTypeLabel(type: SupportRequestType): string {
  if (type === 'reset_position') return '初期位置にしてほしい';
  if (type === 'malfunction') return '機械の不具合';
  return '獲得判定';
}
