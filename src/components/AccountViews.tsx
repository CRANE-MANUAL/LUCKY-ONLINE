import React, { useEffect, useState } from 'react';
import {
  ArrowRightLeft,
  Bell,
  BookOpen,
  Camera,
  Check,
  ChevronLeft,
  ChevronRight,
  Coins,
  Copy,
  FileText,
  Gamepad2,
  Gift,
  HelpCircle,
  History,
  LogOut,
  Pencil,
  Settings,
  ShieldCheck,
  Trophy,
  User,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { collection, doc, getDoc, limit, onSnapshot, query, serverTimestamp, updateDoc, where } from 'firebase/firestore';
import { useApp } from '../context/AppContext';
import { db } from '../lib/firebase';
import { updateGuestDisplayName } from '../lib/guestStore';
import { cleanupExpiredHistory, isRecordExpired } from '../lib/historyCleanup';
import { playStartSfx, useSoundPreferences } from '../lib/sound';
import { getSupportStatusMeta, getSupportTypeLabel } from '../lib/supportStatus';
import {
  cancelGuestTransferCode,
  formatTransferCode,
  issueGuestTransferCode,
  issueMemberTransferCode,
  redeemGuestTransferCode,
  syncGuestRanking,
} from '../lib/transferCode';
import { CoinHistory, PlayHistory, SupportRequest } from '../types';
import { Logo } from './Logo';
import { PWAInstallButton } from './PWAInstallButton';

function formatDate(ts?: { toDate?: () => Date } | null): string {
  if (!ts?.toDate) return '--';
  const d = ts.toDate();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

function formatMsDate(ms: number): string {
  const d = new Date(ms);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

export function LoginView() {
  const { firebaseUser, profile, registrationClosed, loginWithGoogle, navigate } = useApp();

  useEffect(() => {
    if (firebaseUser && profile) navigate('mypage');
  }, [firebaseUser, profile, navigate]);

  return (
    <div className="max-w-md mx-auto py-8 space-y-6">
      <div className="text-center space-y-3">
        <Logo size="lg" className="mx-auto" />
        <h1 className="font-display text-2xl font-extrabold text-white">ログイン</h1>
        <p className="text-sm text-zinc-400">
          {registrationClosed
            ? '登録済みのGoogleアカウントでログインできます。'
            : 'プレイやコイン管理を行うにはGoogleアカウントでログインしてください。'}
        </p>
      </div>

      <div className="bg-[#23232b] border border-white/10 rounded-2xl p-6 space-y-5">
        {registrationClosed && (
          <div className="bg-amber-500/10 border border-amber-500/30 rounded-xl px-3.5 py-2.5 text-xs text-amber-200 leading-relaxed space-y-0.5">
            <p className="font-bold text-amber-100">現在、新規会員登録を停止しています</p>
            <p>すでに登録済みのアカウントのみログイン可能です。</p>
          </div>
        )}

        <button
          type="button"
          onClick={loginWithGoogle}
          className="w-full min-h-[48px] px-5 py-3 rounded-xl bg-violet-600 hover:bg-violet-500 text-white text-sm font-bold transition-colors"
        >
          {registrationClosed ? 'Googleでログイン' : 'Googleでログイン / 新規登録'}
        </button>

        <div className="border-t border-white/10 pt-4 text-xs text-zinc-400 leading-relaxed space-y-2">
          <p className="font-semibold text-zinc-200">未成年の方へ</p>
          <p>ゲームを始める前に保護者の許可を得てください。コインの付与・管理は管理者のみが行えます。</p>
          <p className="pt-1 text-[11px] text-zinc-400">
            ログインすることで、
            <button
              type="button"
              onClick={() => navigate('terms')}
              className="text-violet-300 hover:underline font-medium"
            >
              利用規約
            </button>
            および
            <button
              type="button"
              onClick={() => navigate('privacy')}
              className="text-violet-300 hover:underline font-medium"
            >
              プライバシーポリシー
            </button>
            に同意したものとみなされます。
          </p>
        </div>
      </div>
    </div>
  );
}

export function MyPageView() {
  const {
    firebaseUser,
    profile,
    guestState,
    refreshGuestState,
    activeTransfer,
    setActiveTransfer,
    inventory,
    pokedex,
    characters,
    isAdmin,
    isBroadcaster,
    registrationClosed,
    loginBonusClaimedToday,
    setLoginBonusModalOpen,
    loginWithGoogle,
    navigate,
    logout,
    showToast,
  } = useApp();

  const isGuest = !firebaseUser || !profile;
  const displayName = isGuest ? guestState.displayName : profile.displayName;
  const coins = isGuest ? guestState.coins : profile.coins;
  const paidCoins = isGuest ? guestState.paidCoins : profile.paidCoins;
  const freeCoins = isGuest ? guestState.freeCoins : profile.freeCoins;
  const totalPlays = isGuest ? guestState.totalPlays : profile.totalPlays;
  const totalWins = isGuest ? guestState.totalWins : profile.totalWins;
  const ownedItemCount = isGuest
    ? (guestState.inventory || []).reduce((sum, it) => sum + (it.quantity || 0), 0)
    : inventory.reduce((sum, it) => sum + (it.quantity || 0), 0);
  const ownedDexCount = isGuest
    ? (guestState.pokedex || []).length
    : pokedex.length;

  const { prefs: soundPrefs, setBgmEnabled, setSfxEnabled, setBgmVolume, setSfxVolume } = useSoundPreferences();
  const [editingName, setEditingName] = useState(false);
  const [nameInput, setNameInput] = useState(displayName);
  const [savingName, setSavingName] = useState(false);
  const [issuingTransfer, setIssuingTransfer] = useState(false);
  const [transferCodeInput, setTransferCodeInput] = useState('');
  const [redeemingTransfer, setRedeemingTransfer] = useState(false);
  const [transferRemainSec, setTransferRemainSec] = useState(0);
  const [copiedCode, setCopiedCode] = useState(false);

  useEffect(() => {
    if (!editingName) setNameInput(displayName);
  }, [displayName, editingName]);

  useEffect(() => {
    if (!activeTransfer) {
      setTransferRemainSec(0);
      return;
    }
    const update = () => {
      const left = Math.max(0, Math.ceil((activeTransfer.expiresAtMs - Date.now()) / 1000));
      setTransferRemainSec(left);
    };
    update();
    const timer = window.setInterval(update, 1000);
    return () => window.clearInterval(timer);
  }, [activeTransfer]);

  const handleIssueTransfer = async () => {
    setIssuingTransfer(true);
    try {
      const entry =
        !isGuest && firebaseUser && profile
          ? await issueMemberTransferCode({
              uid: firebaseUser.uid,
              profile,
              inventory,
              pokedex,
            })
          : await issueGuestTransferCode();
      setActiveTransfer(entry);
      setCopiedCode(false);
      showToast('引き継ぎコードを発行しました（10分間有効）。', 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : '引き継ぎコードの発行に失敗しました。', 'error');
    } finally {
      setIssuingTransfer(false);
    }
  };

  const handleCancelTransfer = async () => {
    if (!activeTransfer) return;
    await cancelGuestTransferCode(activeTransfer.code);
    setActiveTransfer(null);
    showToast('引き継ぎコードを取り消しました。', 'info');
  };

  const handleCopyTransfer = async () => {
    if (!activeTransfer) return;
    const text = formatTransferCode(activeTransfer.code);
    try {
      await navigator.clipboard.writeText(text);
      setCopiedCode(true);
      showToast('引き継ぎコードをコピーしました。', 'success');
      window.setTimeout(() => setCopiedCode(false), 2000);
    } catch {
      showToast(`コード: ${text}`, 'info');
    }
  };

  const handleRedeemTransfer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!transferCodeInput.trim()) {
      showToast('引き継ぎコードを入力してください。', 'error');
      return;
    }
    setRedeemingTransfer(true);
    try {
      const res = await redeemGuestTransferCode(transferCodeInput);
      if (res.ok) {
        setTransferCodeInput('');
        setActiveTransfer(null);
        refreshGuestState();
        void syncGuestRanking(res.state);
        showToast(
          `データを引き継ぎました（${res.state.displayName} / ${res.state.coins.toLocaleString('ja-JP')} LP）。元の端末のデータは削除されます。`,
          'success'
        );
      } else {
        showToast(res.error, 'error');
      }
    } finally {
      setRedeemingTransfer(false);
    }
  };

  const handleSaveName = async (e: React.FormEvent) => {
    e.preventDefault();
    const next = nameInput.trim().slice(0, 32);
    if (!next) {
      showToast('ユーザー名を入力してください。', 'error');
      return;
    }
    setSavingName(true);
    try {
      if (isGuest) {
        const updated = updateGuestDisplayName(next);
        refreshGuestState();
        if ((updated.totalWins || 0) > 0 || (updated.totalWonPoints || 0) > 0) {
          void syncGuestRanking(updated);
        }
      } else if (firebaseUser) {
        await updateDoc(doc(db, 'users', firebaseUser.uid), {
          displayName: next,
          updatedAt: serverTimestamp(),
        });
        const rankRef = doc(db, 'rankings', firebaseUser.uid);
        const rankSnap = await getDoc(rankRef).catch(() => null);
        if (rankSnap && rankSnap.exists()) {
          await updateDoc(rankRef, {
            displayName: next,
            updatedAt: serverTimestamp(),
          }).catch(() => {});
        }
      }
      setEditingName(false);
      showToast('ユーザー名を変更しました。', 'success');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'ユーザー名の変更に失敗しました。';
      showToast(msg, 'error');
    } finally {
      setSavingName(false);
    }
  };

  return (
    <div className="max-w-2xl mx-auto space-y-5">
      {/* Profile card styled like screenshot in gray & purple (NO user ID shown) */}
      <div className="bg-[#23232b] border border-white/10 rounded-2xl p-5 space-y-4">
        <div className="space-y-1">
          <p className="text-xs text-zinc-400">
            {isGuest ? 'ゲストモード（この端末に保存）' : 'こんにちは'}
          </p>
          {editingName ? (
            <form onSubmit={handleSaveName} className="flex items-center gap-2 pt-0.5">
              <input
                type="text"
                value={nameInput}
                onChange={(e) => setNameInput(e.target.value)}
                maxLength={32}
                autoFocus
                placeholder="ユーザー名"
                className="flex-1 min-w-0 min-h-[42px] px-3 rounded-xl bg-[#18181f] border border-violet-400/60 text-sm font-semibold text-white placeholder:text-zinc-500 focus:outline-none"
              />
              <button
                type="submit"
                disabled={savingName}
                aria-label="保存"
                className="min-h-[42px] px-3 rounded-xl bg-violet-600 hover:bg-violet-500 disabled:opacity-50 text-white text-xs font-bold inline-flex items-center gap-1 shrink-0"
              >
                <Check className="w-4 h-4" />
                保存
              </button>
              <button
                type="button"
                disabled={savingName}
                onClick={() => {
                  setEditingName(false);
                  setNameInput(displayName);
                }}
                aria-label="キャンセル"
                className="min-h-[42px] w-[42px] rounded-xl bg-[#2f2f3b] hover:bg-[#3a3a48] text-zinc-300 inline-flex items-center justify-center shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </form>
          ) : (
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-2 min-w-0">
                <h1 className="text-2xl font-bold text-white truncate">
                  {displayName} <span className="text-sm font-normal text-zinc-400">さん</span>
                </h1>
                <button
                  type="button"
                  onClick={() => {
                    setNameInput(displayName);
                    setEditingName(true);
                  }}
                  aria-label="ユーザー名を変更"
                  className="min-h-[34px] px-2 rounded-lg bg-white/5 hover:bg-white/10 text-zinc-300 hover:text-white inline-flex items-center gap-1 text-[11px] font-medium shrink-0"
                >
                  <Pencil className="w-3.5 h-3.5" />
                  変更
                </button>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                {isGuest && (
                  <span className="inline-flex items-center gap-1 text-xs font-semibold text-zinc-300 whitespace-nowrap">
                    <User className="w-4 h-4 text-violet-300" />
                    ログイン不要
                  </span>
                )}
                {!isGuest && isBroadcaster && !isAdmin && (
                  <span className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-300 whitespace-nowrap">
                    <Camera className="w-4 h-4" />
                    配信アカウント
                  </span>
                )}
                {!isGuest && isAdmin && (
                  <span className="inline-flex items-center gap-1 text-xs font-semibold text-violet-300 whitespace-nowrap">
                    <ShieldCheck className="w-4 h-4" />
                    管理者
                  </span>
                )}
              </div>
            </div>
          )}
        </div>

        <div className="grid grid-cols-3 gap-3 pt-1">
          <div className="bg-[#2d2d37] rounded-xl p-3.5 text-center space-y-1">
            <p className="text-[11px] text-zinc-400">保有LP</p>
            <p className="font-mono text-xl font-bold text-white tabular-nums">{coins} LP</p>
            <p className="text-[10px] text-zinc-400 tabular-nums">
              有償: {paidCoins} / 無償: {freeCoins}
            </p>
          </div>
          <div className="bg-[#2d2d37] rounded-xl p-3.5 text-center space-y-1">
            <p className="text-[11px] text-zinc-400">総プレイ回数</p>
            <p className="font-mono text-xl font-bold text-white tabular-nums">{totalPlays}</p>
          </div>
          <div className="bg-[#2d2d37] rounded-xl p-3.5 text-center space-y-1">
            <p className="text-[11px] text-zinc-400">獲得数</p>
            <p className="font-mono text-xl font-bold text-violet-300 tabular-nums">{totalWins}</p>
          </div>
        </div>

        {isGuest && (
          <div className="pt-1 space-y-1.5">
            <button
              type="button"
              onClick={loginWithGoogle}
              className="w-full min-h-[44px] px-4 rounded-xl bg-violet-600 hover:bg-violet-500 text-xs font-bold text-white inline-flex items-center justify-center gap-1.5"
            >
              Googleでログイン
            </button>
            {registrationClosed && (
              <p className="text-[11px] text-amber-300/90 text-center">
                ※ 現在、新規会員登録を停止中です（既存アカウントのみログイン可能）
              </p>
            )}
          </div>
        )}
      </div>

      {!loginBonusClaimedToday && (
        <button
          type="button"
          onClick={() => setLoginBonusModalOpen(true)}
          className="w-full rounded-2xl border border-amber-400/50 bg-gradient-to-r from-amber-500/20 via-rose-500/20 to-amber-500/20 hover:brightness-110 px-4 py-3.5 flex items-center justify-between gap-3 text-left transition-all"
        >
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-amber-400/20 border border-amber-300/60 flex items-center justify-center shrink-0 text-amber-300">
              <Gift className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <p className="text-sm font-black text-amber-200 truncate">
                本日のログインボーナス（ガラガラ）
              </p>
              <p className="text-[11px] text-amber-100/80 truncate">
                ランダムで 1〜500 LP が当たる！
              </p>
            </div>
          </div>
          <ChevronRight className="w-5 h-5 text-amber-300 shrink-0" />
        </button>
      )}

      <PWAInstallButton
        onInstalled={() => showToast('LUCKY ONLINEをホーム画面に追加しました。', 'success')}
      />

      {/* Data Transfer Card: Logged-in user -> unauthenticated user migration (10-minute one-time DB code) */}
      <div className="bg-[#23232b] border border-white/10 rounded-2xl p-5 space-y-4">
        <div className="flex items-start gap-2.5">
          <div className="w-9 h-9 rounded-xl bg-sky-500/15 border border-sky-400/30 flex items-center justify-center shrink-0">
            <ArrowRightLeft className="w-4 h-4 text-sky-300" />
          </div>
          <div className="min-w-0">
            <h2 className="text-sm font-bold text-white">
              {isGuest
                ? 'データ引き継ぎ（アカウント → 未ログイン利用）'
                : '未ログイン利用へ移行（引き継ぎコード発行）'}
            </h2>
            <p className="text-[11px] text-zinc-400 leading-relaxed mt-0.5">
              {isGuest
                ? 'ログインアカウントで発行した10分限りの引き継ぎコードを入力すると、LP・アイテム・図鑑・アシスト・ランキング記録をこの端末（ログインなし）へ移行できます。'
                : 'このログインアカウントのLP・アイテム・図鑑・アシスト・ランキング記録を、未ログイン利用（端末ローカル）へ移行するための10分限りコードを発行します。'}
            </p>
          </div>
        </div>

        {isGuest && guestState.transferredOut && (
          <div className="bg-amber-500/10 border border-amber-500/30 rounded-xl px-3.5 py-2.5 text-xs text-amber-200 leading-relaxed">
            この端末のデータは引き継ぎ済みのため削除されました。
          </div>
        )}

        {!isGuest && isAdmin && (
          <div className="bg-amber-500/10 border border-amber-500/30 rounded-xl px-3.5 py-2 text-[11px] text-amber-200 leading-relaxed">
            ※ 管理者アカウントで移行を実行すると、プロフィール等のユーザーデータは削除されログアウトされます（管理権限自体は保持されます）。
          </div>
        )}

        {/* Redeem Code (shown to unauthenticated users only) */}
        {isGuest && (
          <form onSubmit={handleRedeemTransfer} className="bg-[#18181f] border border-white/10 rounded-xl p-3.5 space-y-2.5">
            <p className="text-xs font-semibold text-zinc-200">
              引き継ぎコードを入力（未ログイン状態で受け取り）
            </p>
            <div className="flex flex-col sm:flex-row gap-2">
              <input
                type="text"
                value={transferCodeInput}
                onChange={(e) => setTransferCodeInput(e.target.value.toUpperCase())}
                placeholder="例: ABCDE-23456"
                maxLength={12}
                className="flex-1 min-w-0 min-h-[42px] px-3 rounded-xl bg-[#23232b] border border-white/15 text-sm font-mono text-white placeholder:text-zinc-500 focus:outline-none focus:border-violet-400"
              />
              <button
                type="submit"
                disabled={redeemingTransfer || !transferCodeInput.trim()}
                className="min-h-[42px] px-4 rounded-xl bg-violet-600 hover:bg-violet-500 disabled:opacity-50 text-white text-xs font-bold whitespace-nowrap shrink-0"
              >
                {redeemingTransfer ? '引き継ぎ中...' : '引き継ぎ実行'}
              </button>
            </div>
            <p className="text-[11px] text-zinc-400 leading-relaxed">
              ※ 実行すると現在のこの端末のローカルデータは上書きされ、元のログインアカウント（または元の端末）のデータは削除されます。
            </p>
          </form>
        )}

        {/* Issue Code (primary for logged-in users migrating to unauthenticated, secondary for guest device move) */}
        <div className="bg-[#18181f] border border-white/10 rounded-xl p-3.5 space-y-2.5">
          <p className="text-xs font-semibold text-zinc-200">
            {isGuest
              ? '現在のローカルデータの引き継ぎコードを発行（別端末へ移動）'
              : '引き継ぎコードを発行（このアカウント → 未ログイン利用）'}
          </p>
          {activeTransfer &&
          transferRemainSec > 0 &&
          ((!isGuest && activeTransfer.sourceType === 'member' && activeTransfer.sourceUid === firebaseUser?.uid) ||
            (isGuest && activeTransfer.sourceType === 'guest' && activeTransfer.sourceUid === guestState.uid)) ? (
            <div className="space-y-2.5">
              <div className="flex items-center justify-between gap-2 bg-[#23232b] border border-sky-400/40 rounded-xl px-3.5 py-2.5">
                <span className="font-mono text-lg sm:text-xl font-extrabold tracking-wider text-sky-200 select-all">
                  {formatTransferCode(activeTransfer.code)}
                </span>
                <button
                  type="button"
                  onClick={handleCopyTransfer}
                  className="min-h-[34px] px-3 rounded-lg bg-sky-600 hover:bg-sky-500 text-white text-xs font-semibold inline-flex items-center gap-1 shrink-0"
                >
                  {copiedCode ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                  {copiedCode ? 'コピー済' : 'コピー'}
                </button>
              </div>
              <div className="flex items-center justify-between gap-2 text-[11px]">
                <span className="text-amber-300 font-mono tabular-nums">
                  残り有効時間: {Math.floor(transferRemainSec / 60)}:
                  {String(transferRemainSec % 60).padStart(2, '0')}
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={issuingTransfer}
                    onClick={handleIssueTransfer}
                    className="text-zinc-300 hover:text-white underline"
                  >
                    再発行
                  </button>
                  <button
                    type="button"
                    onClick={handleCancelTransfer}
                    className="text-red-300 hover:text-red-200 underline"
                  >
                    取消
                  </button>
                </div>
              </div>
              <p className="text-[11px] text-zinc-400 leading-relaxed">
                {isGuest
                  ? '別の未ログイン端末でコードを入力して引き継ぎを完了すると、この端末のデータは即座に削除されます（1回限り・10分で失効）。'
                  : '未ログイン状態の端末（または別タブ・ログアウト後）のマイページでコードを入力してください。完了すると、このログインアカウントのデータは自動で削除されログアウトされます（1回限り・10分で失効）。'}
              </p>
            </div>
          ) : (
            <button
              type="button"
              disabled={issuingTransfer}
              onClick={handleIssueTransfer}
              className="w-full min-h-[42px] px-4 rounded-xl bg-sky-600 hover:bg-sky-500 disabled:opacity-50 text-white text-xs font-bold inline-flex items-center justify-center gap-1.5"
            >
              <ArrowRightLeft className="w-3.5 h-3.5" />
              {issuingTransfer
                ? '発行中...'
                : isGuest
                  ? '別端末用の引き継ぎコードを発行（10分間有効）'
                  : '未ログイン移行用の引き継ぎコードを発行（10分間有効）'}
            </button>
          )}
        </div>
      </div>

      {/* Quick Cards: Items & Pokedex */}
      <div className="grid grid-cols-2 gap-3">
        <button
          type="button"
          onClick={() => navigate('items')}
          className="bg-[#23232b] hover:bg-[#2a2a34] border border-white/10 rounded-2xl p-4 flex items-center gap-3 text-left transition-colors"
        >
          <div className="w-10 h-10 rounded-xl bg-violet-500/15 border border-violet-400/30 flex items-center justify-center shrink-0">
            <Gift className="w-5 h-5 text-violet-300" />
          </div>
          <div className="min-w-0">
            <p className="text-sm font-bold text-white truncate">アイテム</p>
            <p className="text-[11px] text-zinc-400 tabular-nums">所持 {ownedItemCount} 個</p>
          </div>
        </button>
        <button
          type="button"
          onClick={() => navigate('pokedex')}
          className="bg-[#23232b] hover:bg-[#2a2a34] border border-white/10 rounded-2xl p-4 flex items-center gap-3 text-left transition-colors"
        >
          <div className="w-10 h-10 rounded-xl bg-amber-500/15 border border-amber-400/30 flex items-center justify-center shrink-0">
            <BookOpen className="w-5 h-5 text-amber-300" />
          </div>
          <div className="min-w-0">
            <p className="text-sm font-bold text-white truncate">図鑑</p>
            <p className="text-[11px] text-zinc-400 tabular-nums">
              {ownedDexCount} / {characters.length}
            </p>
          </div>
        </button>
      </div>

      {/* Menu rows inspired by reference screenshot */}
      <div className="bg-[#23232b] border border-white/10 rounded-2xl divide-y divide-white/10 overflow-hidden">
        {[
          { label: '所持アイテム（チケット・効果）', icon: Gift, action: () => navigate('items') },
          { label: 'キャラクター図鑑', icon: BookOpen, action: () => navigate('pokedex') },
          { label: 'ランキング（獲得数・獲得ポイント）', icon: Trophy, action: () => navigate('ranking') },
          { label: 'プレイ履歴', icon: Gamepad2, action: () => navigate('play_history') },
          { label: 'コイン履歴', icon: Coins, action: () => navigate('coin_history') },
          { label: 'お知らせ', icon: Bell, action: () => navigate('notices') },
          ...(!isGuest && isBroadcaster ? [{ label: isAdmin ? 'カメラ配信画面（管理者用）' : 'カメラ配信画面', icon: Camera, action: () => navigate('camera') }] : []),
          ...(!isGuest && isAdmin ? [{ label: '管理者画面（ブース・景品・緊急停止）', icon: Settings, action: () => navigate('admin') }] : []),
          { label: 'サポート・遊び方', icon: HelpCircle, action: () => navigate('support') },
          { label: '利用規約', icon: FileText, action: () => navigate('terms') },
          { label: 'プライバシーポリシー', icon: ShieldCheck, action: () => navigate('privacy') },
        ].map((item) => {
          const Icon = item.icon;
          return (
            <button
              key={item.label}
              type="button"
              onClick={item.action}
              className="w-full min-h-[54px] px-4 py-3 flex items-center justify-between gap-3 text-left hover:bg-white/5 transition-colors"
            >
              <span className="flex items-center gap-3 text-sm font-medium text-zinc-100">
                <Icon className="w-4 h-4 text-violet-400" />
                {item.label}
              </span>
              <ChevronRight className="w-4 h-4 text-zinc-500" />
            </button>
          );
        })}
      </div>

      {/* Sound settings (BGM & SFX) */}
      <div className="bg-[#23232b] border border-white/10 rounded-2xl p-4 space-y-4">
        <h2 className="text-sm font-bold text-white flex items-center gap-2">
          <Volume2 className="w-4 h-4 text-violet-400" />
          サウンド設定
        </h2>

        <div className="space-y-3">
          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-medium text-zinc-200">BGM</span>
              <button
                type="button"
                onClick={() => setBgmEnabled(!soundPrefs.bgmEnabled)}
                className={`min-h-[32px] px-3 rounded-lg text-xs font-semibold inline-flex items-center gap-1 transition-colors ${
                  soundPrefs.bgmEnabled
                    ? 'bg-violet-600 text-white'
                    : 'bg-[#2f2f3b] text-zinc-400'
                }`}
              >
                {soundPrefs.bgmEnabled ? <Volume2 className="w-3.5 h-3.5" /> : <VolumeX className="w-3.5 h-3.5" />}
                {soundPrefs.bgmEnabled ? 'ON' : 'OFF'}
              </button>
            </div>
            <div className="flex items-center gap-3">
              <input
                type="range"
                min={0}
                max={100}
                value={Math.round(soundPrefs.bgmVolume * 100)}
                onChange={(e) => setBgmVolume(Number(e.target.value) / 100)}
                aria-label="BGM音量"
                className="flex-1 accent-violet-500 h-1.5 bg-zinc-700 rounded-lg cursor-pointer"
              />
              <span className="w-9 text-right text-[11px] font-mono text-zinc-400 tabular-nums">
                {Math.round(soundPrefs.bgmVolume * 100)}%
              </span>
            </div>
          </div>

          <div className="border-t border-white/10 pt-3 space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-medium text-zinc-200">効果音（SE）</span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => playStartSfx()}
                  className="min-h-[32px] px-2.5 rounded-lg bg-[#2f2f3b] hover:bg-[#3a3a48] text-[11px] font-semibold text-zinc-200"
                >
                  試聴
                </button>
                <button
                  type="button"
                  onClick={() => setSfxEnabled(!soundPrefs.sfxEnabled)}
                  className={`min-h-[32px] px-3 rounded-lg text-xs font-semibold inline-flex items-center gap-1 transition-colors ${
                    soundPrefs.sfxEnabled
                      ? 'bg-violet-600 text-white'
                      : 'bg-[#2f2f3b] text-zinc-400'
                  }`}
                >
                  {soundPrefs.sfxEnabled ? <Volume2 className="w-3.5 h-3.5" /> : <VolumeX className="w-3.5 h-3.5" />}
                  {soundPrefs.sfxEnabled ? 'ON' : 'OFF'}
                </button>
              </div>
            </div>
            <div className="flex items-center gap-3">
              <input
                type="range"
                min={0}
                max={100}
                value={Math.round(soundPrefs.sfxVolume * 100)}
                onChange={(e) => setSfxVolume(Number(e.target.value) / 100)}
                aria-label="効果音音量"
                className="flex-1 accent-violet-500 h-1.5 bg-zinc-700 rounded-lg cursor-pointer"
              />
              <span className="w-9 text-right text-[11px] font-mono text-zinc-400 tabular-nums">
                {Math.round(soundPrefs.sfxVolume * 100)}%
              </span>
            </div>
          </div>
        </div>
      </div>

      {!isGuest && (
        <button
          type="button"
          onClick={logout}
          className="w-full min-h-[48px] rounded-xl bg-[#2a2a34] hover:bg-[#353542] border border-white/10 text-sm font-semibold text-zinc-200 inline-flex items-center justify-center gap-2"
        >
          <LogOut className="w-4 h-4" />
          ログアウト
        </button>
      )}
    </div>
  );
}

export function PlayHistoryView() {
  const { firebaseUser, guestState, isAdmin, navigate } = useApp();
  const [rows, setRows] = useState<PlayHistory[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!firebaseUser) {
      setLoading(false);
      return;
    }
    cleanupExpiredHistory(firebaseUser.uid, isAdmin).catch(() => {});
    const q = query(
      collection(db, 'playHistory'),
      where('uid', '==', firebaseUser.uid),
      limit(50)
    );
    const unsub = onSnapshot(
      q,
      (snap) => {
        const nowMs = Date.now();
        const list = snap.docs
          .map((d) => ({ ...(d.data() as PlayHistory), id: d.id }))
          .filter((r) => !isRecordExpired(r.startedAt, r.expiresAt, nowMs));
        list.sort((a, b) => (b.startedAt?.toMillis?.() || 0) - (a.startedAt?.toMillis?.() || 0));
        setRows(list);
        setLoading(false);
      },
      () => setLoading(false)
    );
    return unsub;
  }, [firebaseUser?.uid, isAdmin]);

  const resultLabel: Record<string, string> = {
    playing: 'プレイ中',
    completed: '終了',
    won: '獲得',
    cancelled: 'キャンセル',
    emergency_stopped: '緊急停止',
  };

  const displayRows = firebaseUser
    ? rows.map((r) => ({
        id: r.id,
        boothName: r.boothName,
        result: r.result,
        dateText: formatDate(r.startedAt),
        costCoins: r.costCoins,
      }))
    : guestState.playHistory.map((r) => ({
        id: r.id,
        boothName: r.boothName,
        result: r.result,
        dateText: formatMsDate(r.startedAtMs),
        costCoins: r.costCoins,
      }));

  return (
    <div className="max-w-3xl mx-auto space-y-4">
      <div className="flex items-center gap-3">
        <button
          type="button"
          onClick={() => navigate('mypage')}
          className="min-h-[40px] px-2 inline-flex items-center gap-1 text-xs text-zinc-300 hover:text-white"
        >
          <ChevronLeft className="w-4 h-4" />
          戻る
        </button>
        <h1 className="text-lg font-bold text-white flex items-center gap-2">
          <History className="w-5 h-5 text-violet-400" />
          プレイ履歴
        </h1>
      </div>

      <p className="text-[11px] text-zinc-500">
        ※ プレイ履歴は30分経過すると自動で削除されます{!firebaseUser ? '（この端末に保存）' : ''}。
      </p>

      {loading ? (
        <div className="h-32 rounded-2xl bg-[#23232b] animate-pulse" />
      ) : displayRows.length === 0 ? (
        <div className="bg-[#23232b] border border-white/10 rounded-2xl p-8 text-center text-sm text-zinc-400">
          プレイ履歴はまだありません。
        </div>
      ) : (
        <div className="space-y-3">
          {displayRows.map((r) => (
            <div key={r.id} className="bg-[#23232b] border border-white/10 rounded-2xl p-4 space-y-2 text-xs">
              <div className="flex items-center justify-between gap-2">
                <span className="text-sm font-bold text-white truncate">{r.boothName}</span>
                <span className={`font-semibold ${r.result === 'won' ? 'text-emerald-400' : r.result === 'emergency_stopped' ? 'text-red-400' : 'text-violet-300'}`}>
                  {resultLabel[r.result] || r.result}
                </span>
              </div>
              <div className="flex flex-wrap gap-x-4 gap-y-1 text-zinc-400 tabular-nums">
                <span>日時: {r.dateText}</span>
                <span>消費: {r.costCoins} LP</span>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export function CoinHistoryView() {
  const { firebaseUser, guestState, isAdmin, navigate } = useApp();
  const [rows, setRows] = useState<CoinHistory[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!firebaseUser) {
      setLoading(false);
      return;
    }
    cleanupExpiredHistory(firebaseUser.uid, isAdmin).catch(() => {});
    const q = query(
      collection(db, 'coinHistory'),
      where('uid', '==', firebaseUser.uid),
      limit(50)
    );
    const unsub = onSnapshot(
      q,
      (snap) => {
        const nowMs = Date.now();
        const list = snap.docs
          .map((d) => ({ ...(d.data() as CoinHistory), id: d.id }))
          .filter((r) => !isRecordExpired(r.createdAt, r.expiresAt, nowMs));
        list.sort((a, b) => (b.createdAt?.toMillis?.() || 0) - (a.createdAt?.toMillis?.() || 0));
        setRows(list);
        setLoading(false);
      },
      () => setLoading(false)
    );
    return unsub;
  }, [firebaseUser?.uid, isAdmin]);

  const typeMap: Record<string, string> = {
    consume: '消費',
    grant: '付与',
    refund: '返還',
    adjust: '調整',
  };

  const displayRows = firebaseUser
    ? rows.map((r) => ({
        id: r.id,
        reason: r.reason,
        amount: r.amount,
        type: r.type,
        balanceAfter: r.balanceAfter,
        dateText: formatDate(r.createdAt),
        orderCode: r.orderCode,
      }))
    : guestState.coinHistory.map((r) => ({
        id: r.id,
        reason: r.reason,
        amount: r.amount,
        type: r.type,
        balanceAfter: r.balanceAfter,
        dateText: formatMsDate(r.createdAtMs),
        orderCode: r.orderCode,
      }));

  return (
    <div className="max-w-3xl mx-auto space-y-4">
      <div className="flex items-center gap-3">
        <button
          type="button"
          onClick={() => navigate('mypage')}
          className="min-h-[40px] px-2 inline-flex items-center gap-1 text-xs text-zinc-300 hover:text-white"
        >
          <ChevronLeft className="w-4 h-4" />
          戻る
        </button>
        <h1 className="text-lg font-bold text-white flex items-center gap-2">
          <Coins className="w-5 h-5 text-violet-400" />
          コイン利用履歴
        </h1>
      </div>

      <p className="text-[11px] text-zinc-500">
        ※ コイン履歴は30分経過すると自動で削除されます{!firebaseUser ? '（この端末に保存）' : ''}。
      </p>

      {loading ? (
        <div className="h-32 rounded-2xl bg-[#23232b] animate-pulse" />
      ) : displayRows.length === 0 ? (
        <div className="bg-[#23232b] border border-white/10 rounded-2xl p-8 text-center text-sm text-zinc-400">
          コイン履歴はまだありません。
        </div>
      ) : (
        <div className="space-y-3">
          {displayRows.map((r) => (
            <div key={r.id} className="bg-[#23232b] border border-white/10 rounded-2xl p-4 space-y-1.5 text-xs">
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold text-white">{r.reason}</span>
                <span className={`font-mono font-bold tabular-nums ${r.amount >= 0 ? 'text-emerald-400' : 'text-violet-300'}`}>
                  {r.amount >= 0 ? `+${r.amount}` : r.amount} LP
                </span>
              </div>
              <div className="flex flex-wrap gap-x-4 gap-y-1 text-zinc-400 tabular-nums">
                <span>種別: {typeMap[r.type] || r.type}</span>
                <span>残高: {r.balanceAfter} LP</span>
                <span>日時: {r.dateText}</span>
                <span className="font-mono text-zinc-500">コード: {r.orderCode}</span>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export function NoticesView() {
  const { notices } = useApp();
  const catLabel: Record<string, string> = {
    info: '告知',
    event: 'イベント',
    maintenance: 'メンテナンス',
    prize: '景品情報',
  };

  return (
    <div className="max-w-3xl mx-auto space-y-4">
      <h1 className="text-lg font-bold text-white flex items-center gap-2">
        <Bell className="w-5 h-5 text-violet-400" />
        お知らせ
      </h1>

      {notices.length === 0 ? (
        <div className="bg-[#23232b] border border-white/10 rounded-2xl p-8 text-center text-sm text-zinc-400">
          現在お知らせはありません。
        </div>
      ) : (
        <div className="space-y-3">
          {notices.map((n) => (
            <article key={n.id} className="bg-[#23232b] border border-white/10 rounded-2xl p-4 space-y-2">
              <div className="flex items-center gap-2 text-xs text-zinc-400">
                <span className="font-semibold text-violet-300">{catLabel[n.category] || n.category}</span>
                <span aria-hidden="true">·</span>
                <span className="tabular-nums">{formatDate(n.createdAt)}</span>
              </div>
              <h2 className="text-sm font-bold text-white">{n.title}</h2>
              <p className="text-xs text-zinc-300 leading-relaxed whitespace-pre-wrap">{n.body}</p>
            </article>
          ))}
        </div>
      )}
    </div>
  );
}

export function SupportView() {
  const { firebaseUser, guestState, navigate } = useApp();
  const [myRequests, setMyRequests] = useState<SupportRequest[]>([]);
  const activeUid = firebaseUser?.uid || guestState.uid;

  useEffect(() => {
    if (!activeUid) {
      setMyRequests([]);
      return;
    }
    const q = query(
      collection(db, 'supportRequests'),
      where('uid', '==', activeUid),
      limit(20)
    );
    const unsub = onSnapshot(
      q,
      (snap) => {
        const rows = snap.docs.map((d) => ({ ...(d.data() as SupportRequest), id: d.id }));
        rows.sort((a, b) => (b.createdAt?.toMillis?.() || 0) - (a.createdAt?.toMillis?.() || 0));
        setMyRequests(rows);
      },
      (err) => {
        console.warn('User supportRequests listener error:', err.message);
      }
    );
    return unsub;
  }, [activeUid]);

  return (
    <div className="max-w-3xl mx-auto space-y-5">
      <h1 className="text-lg font-bold text-white flex items-center gap-2">
        <HelpCircle className="w-5 h-5 text-violet-400" />
        サポート・遊び方
      </h1>

      {myRequests.length > 0 && (
        <div className="bg-[#23232b] border border-white/10 rounded-2xl p-5 space-y-3 text-xs">
          <h2 className="text-sm font-bold text-white">送信したサポート依頼の対応状況</h2>
          <div className="space-y-2">
            {myRequests.map((req) => {
              const meta = getSupportStatusMeta(req.status);
              return (
                <div
                  key={req.id}
                  className="bg-[#18181f] border border-white/10 rounded-xl p-3 space-y-1.5"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-bold text-white">{getSupportTypeLabel(req.type)}</span>
                    <span className={`px-2 py-0.5 rounded-md border text-[10px] font-semibold ${meta.badgeClass}`}>
                      {meta.label}
                    </span>
                  </div>
                  <p className="text-zinc-400">
                    {req.boothName}
                    {req.prizeName ? ` / ${req.prizeName}` : ''}
                    {' · '}
                    <span className="tabular-nums">{formatDate(req.createdAt)}</span>
                  </p>
                  {req.note && (
                    <p className="text-zinc-300 whitespace-pre-wrap">{req.note}</p>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      <div className="bg-[#23232b] border border-white/10 rounded-2xl p-5 space-y-3 text-sm text-zinc-300 leading-relaxed">
        <h2 className="font-bold text-white">遊び方</h2>
        <ol className="list-decimal list-inside text-xs space-y-1.5 text-zinc-300">
          <li>景品一覧から遊びたい景品を選びます（ログイン不要で全機能を利用できます）。</li>
          <li>「PLAY」を押してスタートします（プレイ中の方がいる場合は「PLAY予約」で順番待ちできます）。</li>
          <li>「→」ボタンを長押しして右へ移動し、離すと位置が決まります。</li>
          <li>「↑」ボタンを長押しして奥へ移動し、離すと自動でアームが下降します。</li>
          <li>下降開始から10秒経過すると自動で終了し、次の予約者へ交代します。続けて遊ぶ場合は再度予約してください。</li>
        </ol>
      </div>

      <div className="bg-[#23232b] border border-white/10 rounded-2xl p-5 space-y-3 text-xs text-zinc-300 leading-relaxed">
        <h2 className="text-sm font-bold text-white">ご利用にあたって</h2>
        <ul className="list-disc list-inside space-y-1.5">
          <li>安定した通信環境でのプレイをおすすめします。</li>
          <li>同じアカウント・端末で複数タブ・複数ブースを同時に予約・プレイすることはできません。</li>
          <li>映像や通信が途切れた場合は、安全のため操作が自動で停止します。</li>
          <li>プレイ履歴・コイン履歴は30分経過すると自動削除されます。</li>
          <li>機種変更時はマイページの「引き継ぎコード（10分限り）」でデータを移行できます。</li>
        </ul>
      </div>

      <div className="flex flex-wrap gap-3">
        <button
          type="button"
          onClick={() => navigate('booths')}
          className="min-h-[44px] px-5 py-2.5 rounded-xl bg-violet-600 hover:bg-violet-500 text-white text-sm font-semibold inline-flex items-center gap-2"
        >
          <Gamepad2 className="w-4 h-4" />
          景品一覧へ
        </button>
        <button
          type="button"
          onClick={() => navigate('mypage')}
          className="min-h-[44px] px-5 py-2.5 rounded-xl bg-[#2f2f3b] hover:bg-[#3a3a48] text-white text-sm font-semibold inline-flex items-center gap-2"
        >
          <User className="w-4 h-4" />
          マイページへ
        </button>
      </div>

      <div className="flex flex-wrap items-center gap-x-5 gap-y-2 pt-2 border-t border-white/10 text-xs text-zinc-400">
        <button
          type="button"
          onClick={() => navigate('terms')}
          className="hover:text-violet-300 inline-flex items-center gap-1.5"
        >
          <FileText className="w-3.5 h-3.5" />
          利用規約
        </button>
        <button
          type="button"
          onClick={() => navigate('privacy')}
          className="hover:text-violet-300 inline-flex items-center gap-1.5"
        >
          <ShieldCheck className="w-3.5 h-3.5" />
          プライバシーポリシー
        </button>
      </div>
    </div>
  );
}
