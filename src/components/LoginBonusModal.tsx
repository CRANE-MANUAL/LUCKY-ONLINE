import React, { useEffect, useRef, useState } from 'react';
import { Coins, Gift, Sparkles, X } from 'lucide-react';
import { useApp } from '../context/AppContext';
import { getLoginBonusBallMeta, rollLoginBonusLp } from '../lib/loginBonus';
import { playGetSfx, playStartSfx } from '../lib/sound';

type Phase = 'idle' | 'spinning' | 'dropping' | 'revealed';

export function LoginBonusModal() {
  const {
    loginBonusModalOpen,
    setLoginBonusModalOpen,
    loginBonusClaimedToday,
    claimLoginBonus,
    showToast,
  } = useApp();

  const [phase, setPhase] = useState<Phase>('idle');
  const [wonAmount, setWonAmount] = useState<number | null>(null);
  const [saving, setSaving] = useState(false);
  const [claimFailed, setClaimFailed] = useState(false);
  const timersRef = useRef<number[]>([]);

  const clearTimers = () => {
    timersRef.current.forEach((t) => window.clearTimeout(t));
    timersRef.current = [];
  };

  useEffect(() => {
    if (!loginBonusModalOpen) {
      clearTimers();
      return;
    }
    if (!loginBonusClaimedToday && phase === 'idle') {
      setWonAmount(null);
      setClaimFailed(false);
    }
  }, [loginBonusModalOpen, loginBonusClaimedToday]);

  useEffect(() => {
    return () => clearTimers();
  }, []);

  if (!loginBonusModalOpen) return null;

  const handleClose = () => {
    if (phase === 'spinning' || phase === 'dropping' || saving) return;
    setLoginBonusModalOpen(false);
    if (phase === 'revealed') {
      setPhase('idle');
      setWonAmount(null);
    }
  };

  const handleSpin = () => {
    if (phase !== 'idle' || loginBonusClaimedToday || saving) return;
    playStartSfx();
    const rolled = rollLoginBonusLp();
    setWonAmount(rolled);
    setClaimFailed(false);
    setPhase('spinning');

    const t1 = window.setTimeout(() => {
      setPhase('dropping');
    }, 1750);

    const t2 = window.setTimeout(async () => {
      setPhase('revealed');
      playGetSfx();
      setSaving(true);
      const ok = await claimLoginBonus(rolled);
      setSaving(false);
      if (!ok) {
        setClaimFailed(true);
        showToast('ログインボーナスの受け取りに失敗しました。もう一度お試しください。', 'error');
      }
    }, 2450);

    timersRef.current = [t1, t2];
  };

  const handleRetryClaim = async () => {
    if (wonAmount == null || saving) return;
    setSaving(true);
    const ok = await claimLoginBonus(wonAmount);
    setSaving(false);
    if (ok) {
      setClaimFailed(false);
    } else {
      showToast('受け取りに失敗しました。通信環境をご確認ください。', 'error');
    }
  };

  const ballMeta = wonAmount != null ? getLoginBonusBallMeta(wonAmount) : null;

  return (
    <div
      className="fixed inset-0 z-[110] bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-label="本日のログインボーナス 福引きガラガラ"
    >
      <div className="relative w-full max-w-sm rounded-3xl overflow-hidden border border-amber-400/40 bg-gradient-to-b from-[#2f2036] via-[#231f2a] to-[#17161e] shadow-2xl shadow-black/70">
        {/* Ambient glow */}
        <div className="pointer-events-none absolute -top-16 left-1/2 -translate-x-1/2 w-56 h-56 rounded-full bg-amber-400/20 blur-3xl" />

        {/* Header */}
        <div className="relative flex items-start justify-between px-5 pt-5 pb-2">
          <div className="space-y-0.5">
            <div className="inline-flex items-center gap-1.5 text-[11px] font-bold tracking-wider text-amber-300">
              <Gift className="w-3.5 h-3.5" />
              DAILY LOGIN BONUS
            </div>
            <h2 className="text-lg font-extrabold text-white leading-snug">
              本日の福引きガラガラ
            </h2>
            <p className="text-[11px] text-zinc-300">
              毎日1回まわせる！<span className="text-amber-300 font-bold">1〜500 LP</span>がランダムで当たる！
            </p>
          </div>
          <button
            type="button"
            onClick={handleClose}
            disabled={phase === 'spinning' || phase === 'dropping' || saving}
            aria-label="閉じる"
            className="w-9 h-9 rounded-xl bg-white/10 hover:bg-white/20 disabled:opacity-40 text-zinc-200 flex items-center justify-center shrink-0 transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Garapon Stage */}
        <div className="relative px-5 pt-2 pb-4 flex flex-col items-center">
          <div className="relative w-64 h-52 flex items-center justify-center">
            <svg viewBox="0 0 260 210" className="w-full h-full overflow-visible">
              <defs>
                <linearGradient id="woodFrame" x1="0%" y1="0%" x2="100%" y2="100%">
                  <stop offset="0%" stopColor="#d99a4e" />
                  <stop offset="50%" stopColor="#a96929" />
                  <stop offset="100%" stopColor="#724216" />
                </linearGradient>
                <linearGradient id="woodDrum" x1="0%" y1="0%" x2="0%" y2="100%">
                  <stop offset="0%" stopColor="#eab66b" />
                  <stop offset="45%" stopColor="#c9853b" />
                  <stop offset="100%" stopColor="#8f541d" />
                </linearGradient>
                <linearGradient id="goldAccent" x1="0%" y1="0%" x2="100%" y2="100%">
                  <stop offset="0%" stopColor="#fef08a" />
                  <stop offset="50%" stopColor="#f59e0b" />
                  <stop offset="100%" stopColor="#b45309" />
                </linearGradient>
              </defs>

              {/* Soft shadow on tray surface */}
              <ellipse cx="130" cy="196" rx="92" ry="9" fill="rgba(0,0,0,0.45)" />

              {/* Wooden base tray */}
              <rect x="38" y="176" width="184" height="18" rx="6" fill="url(#woodFrame)" stroke="#4c2b0d" strokeWidth="2" />
              <rect x="46" y="179" width="168" height="4" rx="2" fill="rgba(255,255,255,0.18)" />

              {/* Back stand */}
              <path d="M98 176 L112 96 L124 96 L114 176 Z" fill="#6b3e14" />
              <path d="M162 176 L148 96 L136 96 L146 176 Z" fill="#6b3e14" />

              {/* Spinning octagonal drum */}
              <g
                className={
                  phase === 'spinning'
                    ? 'garapon-drum-spin'
                    : phase === 'dropping'
                      ? 'garapon-drum-settle'
                      : ''
                }
                style={{ transformOrigin: '130px 92px' }}
              >
                {/* Octagon outer */}
                <polygon
                  points="106,34 154,34 188,68 188,116 154,150 106,150 72,116 72,68"
                  fill="url(#woodDrum)"
                  stroke="#4c2b0d"
                  strokeWidth="3"
                />
                {/* Decorative crimson/gold inner band */}
                <polygon
                  points="111,44 149,44 177,72 177,112 149,140 111,140 83,112 83,72"
                  fill="#b91c1c"
                  stroke="url(#goldAccent)"
                  strokeWidth="2.5"
                />
                {/* Radial stripes */}
                <line x1="130" y1="44" x2="130" y2="140" stroke="#fde047" strokeWidth="2" opacity="0.55" />
                <line x1="83" y1="92" x2="177" y2="92" stroke="#fde047" strokeWidth="2" opacity="0.55" />
                <line x1="97" y1="59" x2="163" y2="125" stroke="#fde047" strokeWidth="1.5" opacity="0.4" />
                <line x1="163" y1="59" x2="97" y2="125" stroke="#fde047" strokeWidth="1.5" opacity="0.4" />
                {/* Inner wooden hub */}
                <circle cx="130" cy="92" r="22" fill="#f5deb3" stroke="#7c4719" strokeWidth="3" />
                <text
                  x="130"
                  y="98"
                  textAnchor="middle"
                  fontSize="16"
                  fontWeight="900"
                  fill="#991b1b"
                >
                  福
                </text>
                {/* Exit hole on rim */}
                <circle cx="130" cy="144" r="7" fill="#2a1707" stroke="#fbbf24" strokeWidth="1.5" />
                {/* Crank handle */}
                <line x1="130" y1="92" x2="178" y2="92" stroke="#451a03" strokeWidth="6" strokeLinecap="round" />
                <line x1="130" y1="92" x2="178" y2="92" stroke="#fbbf24" strokeWidth="3" strokeLinecap="round" />
                <circle cx="182" cy="92" r="9" fill="url(#goldAccent)" stroke="#78350f" strokeWidth="2" />
              </g>

              {/* Front chute */}
              <path
                d="M120 150 L142 150 L156 178 L112 178 Z"
                fill="url(#woodFrame)"
                stroke="#4c2b0d"
                strokeWidth="2"
              />
              {/* Front wooden pillar */}
              <circle cx="130" cy="92" r="5" fill="#451a03" />

              {/* Ball catch dish */}
              <ellipse cx="186" cy="176" rx="26" ry="8" fill="#4a1d0c" stroke="#d99a4e" strokeWidth="2" />

              {/* Falling prize ball */}
              {(phase === 'dropping' || phase === 'revealed') && ballMeta && (
                <g className={phase === 'dropping' ? 'garapon-ball-drop' : ''}>
                  <defs>
                    <radialGradient id="prizeBallGrad" cx="35%" cy="30%" r="70%">
                      <stop offset="0%" stopColor={ballMeta.highlight} />
                      <stop offset="65%" stopColor={ballMeta.primary} />
                      <stop offset="100%" stopColor={ballMeta.shadow} />
                    </radialGradient>
                  </defs>
                  <circle cx="186" cy="166" r="16" fill="url(#prizeBallGrad)" stroke="rgba(255,255,255,0.65)" strokeWidth="1.5" />
                  <ellipse cx="180" cy="159" rx="5" ry="3" fill="rgba(255,255,255,0.65)" transform="rotate(-25 180 159)" />
                </g>
              )}
            </svg>

            {/* Sparkles on reveal */}
            {phase === 'revealed' && (
              <>
                <Sparkles className="w-6 h-6 text-amber-300 absolute top-3 left-5 motion-safe:animate-pulse" />
                <Sparkles className="w-5 h-5 text-yellow-200 absolute top-8 right-4 motion-safe:animate-pulse" />
                <Sparkles className="w-4 h-4 text-rose-300 absolute bottom-12 right-6 motion-safe:animate-bounce" />
              </>
            )}
          </div>

          {/* Result card */}
          {phase === 'revealed' && wonAmount != null && ballMeta && (
            <div className={`w-full rounded-2xl border p-3.5 text-center space-y-1 mb-3 ${ballMeta.ringClass}`}>
              <p className={`text-[11px] font-bold tracking-wide ${ballMeta.textClass}`}>
                {ballMeta.rank} ・ {ballMeta.label}
              </p>
              <div className="inline-flex items-center justify-center gap-1.5 font-mono text-3xl font-black text-white tabular-nums">
                <Coins className="w-6 h-6 text-amber-300" />
                +{wonAmount.toLocaleString()} LP
              </div>
              <p className="text-[11px] text-zinc-200/85">
                {saving
                  ? '残高に付与しています...'
                  : claimFailed
                    ? '受け取りに失敗しました。下のボタンで再試行できます。'
                    : '残高に付与されました！本日もプレイをお楽しみください。'}
              </p>
            </div>
          )}

          {/* Action buttons */}
          <div className="w-full space-y-2">
            {phase === 'idle' && (
              <>
                <button
                  type="button"
                  onClick={handleSpin}
                  disabled={loginBonusClaimedToday}
                  className="w-full min-h-[48px] px-4 py-3 rounded-2xl bg-gradient-to-r from-amber-500 via-rose-500 to-amber-500 hover:brightness-110 disabled:opacity-50 text-white text-sm font-black shadow-lg shadow-amber-900/40 inline-flex items-center justify-center gap-2 transition-all"
                >
                  <Sparkles className="w-4 h-4" />
                  {loginBonusClaimedToday ? '本日の分は受け取り済みです' : 'ガラガラを回す！'}
                </button>
                <button
                  type="button"
                  onClick={handleClose}
                  className="w-full min-h-[38px] px-3 py-2 rounded-xl text-xs font-semibold text-zinc-400 hover:text-white transition-colors"
                >
                  あとで回す
                </button>
              </>
            )}

            {(phase === 'spinning' || phase === 'dropping') && (
              <div className="w-full min-h-[48px] px-4 py-3 rounded-2xl bg-amber-500/15 border border-amber-400/30 text-amber-200 text-sm font-bold inline-flex items-center justify-center gap-2">
                {phase === 'spinning' ? 'ガラガラ回転中...' : '玉が出てきた！'}
              </div>
            )}

            {phase === 'revealed' && claimFailed && (
              <button
                type="button"
                disabled={saving}
                onClick={handleRetryClaim}
                className="w-full min-h-[46px] px-4 py-2.5 rounded-2xl bg-amber-500 hover:bg-amber-400 disabled:opacity-50 text-zinc-950 text-sm font-extrabold"
              >
                {saving ? '付与中...' : '受け取りを再試行'}
              </button>
            )}

            {phase === 'revealed' && !claimFailed && (
              <button
                type="button"
                disabled={saving}
                onClick={handleClose}
                className="w-full min-h-[46px] px-4 py-2.5 rounded-2xl bg-violet-600 hover:bg-violet-500 disabled:opacity-50 text-white text-sm font-bold transition-colors"
              >
                {saving ? '付与中...' : 'うれしい！プレイへ進む'}
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
