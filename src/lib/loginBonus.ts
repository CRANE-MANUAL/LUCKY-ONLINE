export const LOGIN_BONUS_MIN_LP = 1;
export const LOGIN_BONUS_MAX_LP = 500;

export function getTodayJstKey(): string {
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Tokyo',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date());
  } catch {
    const jstMs = Date.now() + 9 * 60 * 60 * 1000;
    return new Date(jstMs).toISOString().slice(0, 10);
  }
}

export function rollLoginBonusLp(): number {
  return (
    LOGIN_BONUS_MIN_LP +
    Math.floor(Math.random() * (LOGIN_BONUS_MAX_LP - LOGIN_BONUS_MIN_LP + 1))
  );
}

export interface LoginBonusBallMeta {
  rank: string;
  label: string;
  primary: string;
  highlight: string;
  shadow: string;
  ringClass: string;
  textClass: string;
}

export function getLoginBonusBallMeta(amount: number): LoginBonusBallMeta {
  if (amount >= 400) {
    return {
      rank: '特賞・金玉',
      label: '大当たり！',
      primary: '#f59e0b',
      highlight: '#fef08a',
      shadow: '#92400e',
      ringClass: 'border-amber-300/80 bg-amber-400/15',
      textClass: 'text-amber-300',
    };
  }
  if (amount >= 250) {
    return {
      rank: '1等・赤玉',
      label: 'ラッキー！',
      primary: '#ef4444',
      highlight: '#fecaca',
      shadow: '#7f1d1d',
      ringClass: 'border-rose-400/70 bg-rose-500/15',
      textClass: 'text-rose-300',
    };
  }
  if (amount >= 100) {
    return {
      rank: '2等・桃玉',
      label: 'ナイス！',
      primary: '#ec4899',
      highlight: '#fbcfe8',
      shadow: '#831843',
      ringClass: 'border-pink-400/70 bg-pink-500/15',
      textClass: 'text-pink-300',
    };
  }
  if (amount >= 40) {
    return {
      rank: '3等・青玉',
      label: 'やったね！',
      primary: '#3b82f6',
      highlight: '#bfdbfe',
      shadow: '#1e3a8a',
      ringClass: 'border-sky-400/70 bg-sky-500/15',
      textClass: 'text-sky-300',
    };
  }
  return {
    rank: '参加賞・白玉',
    label: '本日の運試し！',
    primary: '#e4e4e7',
    highlight: '#ffffff',
    shadow: '#71717a',
    ringClass: 'border-white/30 bg-white/10',
    textClass: 'text-zinc-100',
  };
}
