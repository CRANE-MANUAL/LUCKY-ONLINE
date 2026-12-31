import React from 'react';
import { Check, Coins, Gift, RotateCcw, Sparkles, Ticket } from 'lucide-react';
import { useApp } from '../context/AppContext';

export function RewardNoticeModal() {
  const { rewardNotifications, dismissRewardNotification } = useApp();
  const current = rewardNotifications[0];

  if (!current) return null;

  const isTicket = current.kind === 'ticket';
  const isRefund = current.kind === 'refund';

  const accentBorder = isTicket
    ? 'border-violet-400/60'
    : isRefund
      ? 'border-sky-400/60'
      : 'border-amber-400/60';
  const headerGradient = isTicket
    ? 'from-violet-600/35 via-[#251f33] to-[#191821]'
    : isRefund
      ? 'from-sky-600/35 via-[#1c2633] to-[#191821]'
      : 'from-amber-500/35 via-[#2c231c] to-[#191821]';
  const iconBg = isTicket
    ? 'bg-violet-500/25 border-violet-300/60 text-violet-200'
    : isRefund
      ? 'bg-sky-500/25 border-sky-300/60 text-sky-200'
      : 'bg-amber-500/25 border-amber-300/60 text-amber-200';
  const badgeColor = isTicket
    ? 'text-violet-300'
    : isRefund
      ? 'text-sky-300'
      : 'text-amber-300';
  const badgeLabel = isTicket
    ? 'TICKET / ITEM GRANTED'
    : isRefund
      ? 'LP REFUNDED'
      : 'LP GRANTED';
  const btnClass = isTicket
    ? 'bg-violet-600 hover:bg-violet-500 text-white'
    : isRefund
      ? 'bg-sky-600 hover:bg-sky-500 text-white'
      : 'bg-amber-500 hover:bg-amber-400 text-zinc-950';

  const Icon = isTicket ? Ticket : isRefund ? RotateCcw : Coins;

  return (
    <div
      className="fixed inset-0 z-[120] bg-black/70 backdrop-blur-sm flex items-center justify-center p-4"
      role="alertdialog"
      aria-modal="true"
      aria-label={current.title}
    >
      <div
        className={`relative w-full max-w-sm rounded-3xl overflow-hidden border ${accentBorder} bg-gradient-to-b ${headerGradient} p-6 text-center space-y-4 shadow-2xl shadow-black/70`}
      >
        <div className="relative mx-auto w-16 h-16">
          <div
            className={`w-16 h-16 rounded-2xl border-2 ${iconBg} flex items-center justify-center shadow-lg motion-safe:animate-bounce`}
          >
            <Icon className="w-8 h-8" />
          </div>
          <Sparkles className="w-5 h-5 text-amber-300 absolute -top-2 -right-2 motion-safe:animate-pulse" />
          <Gift className="w-4 h-4 text-white/80 absolute -bottom-1 -left-2" />
        </div>

        <div className="space-y-1">
          <p className={`text-[10px] font-bold tracking-[0.18em] ${badgeColor}`}>{badgeLabel}</p>
          <h2 className="text-lg font-extrabold text-white leading-snug">{current.title}</h2>
          {current.subtitle && (
            <p className="text-xs text-zinc-300 leading-relaxed">{current.subtitle}</p>
          )}
        </div>

        <div className="rounded-2xl bg-black/35 border border-white/10 px-4 py-3">
          <p className="font-mono text-xl font-black text-white tabular-nums">
            {current.amountText}
          </p>
        </div>

        {rewardNotifications.length > 1 && (
          <p className="text-[11px] text-zinc-400">
            ほかに {rewardNotifications.length - 1} 件のお知らせがあります
          </p>
        )}

        <button
          type="button"
          onClick={dismissRewardNotification}
          className={`w-full min-h-[46px] px-4 py-2.5 rounded-2xl text-sm font-extrabold inline-flex items-center justify-center gap-1.5 transition-colors ${btnClass}`}
        >
          <Check className="w-4 h-4" />
          確認しました
        </button>
      </div>
    </div>
  );
}
