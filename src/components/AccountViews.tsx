import React, { useEffect, useState } from 'react';
import {
  Bell,
  Camera,
  ChevronLeft,
  ChevronRight,
  Coins,
  Copy,
  FileText,
  Gamepad2,
  HelpCircle,
  History,
  LogOut,
  Settings,
  ShieldCheck,
  User,
} from 'lucide-react';
import { collection, limit, onSnapshot, query, where } from 'firebase/firestore';
import { useApp } from '../context/AppContext';
import { db } from '../lib/firebase';
import { CoinHistory, PlayHistory } from '../types';
import { Logo } from './Logo';

function formatDate(ts?: { toDate?: () => Date } | null): string {
  if (!ts?.toDate) return '--';
  const d = ts.toDate();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

export function LoginView() {
  const { firebaseUser, loginWithGoogle, navigate } = useApp();

  useEffect(() => {
    if (firebaseUser) navigate('mypage');
  }, [firebaseUser, navigate]);

  return (
    <div className="max-w-md mx-auto py-8 space-y-6">
      <div className="text-center space-y-3">
        <Logo size="lg" className="mx-auto" />
        <h1 className="font-display text-2xl font-extrabold text-white">ログイン</h1>
        <p className="text-sm text-zinc-400">プレイやコイン管理を行うにはGoogleアカウントでログインしてください。</p>
      </div>

      <div className="bg-[#23232b] border border-white/10 rounded-2xl p-6 space-y-5">
        <button
          type="button"
          onClick={loginWithGoogle}
          className="w-full min-h-[48px] px-5 py-3 rounded-xl bg-violet-600 hover:bg-violet-500 text-white text-sm font-bold transition-colors"
        >
          Googleでログイン / 新規登録
        </button>

        <div className="border-t border-white/10 pt-4 text-xs text-zinc-400 leading-relaxed space-y-1.5">
          <p className="font-semibold text-zinc-200">未成年の方へ</p>
          <p>ゲームを始める前に保護者の許可を得てください。コインの付与・管理は管理者のみが行えます。</p>
        </div>
      </div>
    </div>
  );
}

export function MyPageView() {
  const { firebaseUser, profile, isAdmin, navigate, logout, showToast } = useApp();

  if (!firebaseUser || !profile) {
    return <LoginView />;
  }

  const copyId = async () => {
    try {
      await navigator.clipboard.writeText(profile.shortId);
      showToast('ユーザーIDをコピーしました。', 'success');
    } catch {
      showToast('コピーできませんでした。', 'error');
    }
  };

  return (
    <div className="max-w-2xl mx-auto space-y-5">
      {/* Profile card styled like screenshot in gray & purple */}
      <div className="bg-[#23232b] border border-white/10 rounded-2xl p-5 space-y-4">
        <div className="space-y-1">
          <p className="text-xs text-zinc-400">こんにちは</p>
          <div className="flex items-center justify-between gap-3">
            <h1 className="text-2xl font-bold text-white truncate">
              {profile.displayName} <span className="text-sm font-normal text-zinc-400">さん</span>
            </h1>
            {isAdmin && (
              <span className="inline-flex items-center gap-1 text-xs font-semibold text-violet-300 whitespace-nowrap shrink-0">
                <ShieldCheck className="w-4 h-4" />
                管理者
              </span>
            )}
          </div>
        </div>

        <div className="inline-flex items-center rounded-lg overflow-hidden border border-white/10 text-xs">
          <span className="px-3 py-1.5 bg-[#2e2e38] text-zinc-300">ユーザーID</span>
          <span className="px-3 py-1.5 bg-[#16161c] font-mono text-white">{profile.shortId}</span>
          <button
            type="button"
            onClick={copyId}
            className="px-3 py-1.5 bg-violet-600 hover:bg-violet-500 text-white font-semibold inline-flex items-center gap-1"
          >
            <Copy className="w-3.5 h-3.5" />
            コピー
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-1">
          <div className="bg-[#2d2d37] rounded-xl p-3.5 text-center space-y-1">
            <p className="text-[11px] text-zinc-400">保有コイン</p>
            <p className="font-mono text-xl font-bold text-white tabular-nums">{profile.coins} CP</p>
            <p className="text-[10px] text-zinc-400 tabular-nums">
              有償: {profile.paidCoins} / 無償: {profile.freeCoins}
            </p>
          </div>
          <div className="bg-[#2d2d37] rounded-xl p-3.5 text-center space-y-1">
            <p className="text-[11px] text-zinc-400">総プレイ回数</p>
            <p className="font-mono text-xl font-bold text-white tabular-nums">{profile.totalPlays}</p>
          </div>
          <div className="bg-[#2d2d37] rounded-xl p-3.5 text-center space-y-1">
            <p className="text-[11px] text-zinc-400">獲得数</p>
            <p className="font-mono text-xl font-bold text-violet-300 tabular-nums">{profile.totalWins}</p>
          </div>
        </div>
      </div>

      {/* Menu rows inspired by reference screenshot */}
      <div className="bg-[#23232b] border border-white/10 rounded-2xl divide-y divide-white/10 overflow-hidden">
        {[
          { label: 'プレイ履歴', icon: Gamepad2, action: () => navigate('play_history') },
          { label: 'コイン履歴', icon: Coins, action: () => navigate('coin_history') },
          { label: 'お知らせ', icon: Bell, action: () => navigate('notices') },
          ...(isAdmin ? [{ label: 'カメラ配信画面（管理者用）', icon: Camera, action: () => navigate('camera') }] : []),
          ...(isAdmin ? [{ label: '管理者画面（ブース・景品・緊急停止）', icon: Settings, action: () => navigate('admin') }] : []),
          { label: 'サポート・導入手順', icon: HelpCircle, action: () => navigate('support') },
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

      <button
        type="button"
        onClick={logout}
        className="w-full min-h-[48px] rounded-xl bg-[#2a2a34] hover:bg-[#353542] border border-white/10 text-sm font-semibold text-zinc-200 inline-flex items-center justify-center gap-2"
      >
        <LogOut className="w-4 h-4" />
        ログアウト
      </button>
    </div>
  );
}

export function PlayHistoryView() {
  const { firebaseUser, navigate } = useApp();
  const [rows, setRows] = useState<PlayHistory[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!firebaseUser) {
      setLoading(false);
      return;
    }
    const q = query(
      collection(db, 'playHistory'),
      where('uid', '==', firebaseUser.uid),
      limit(50)
    );
    const unsub = onSnapshot(
      q,
      (snap) => {
        const list = snap.docs.map((d) => ({ ...(d.data() as PlayHistory), id: d.id }));
        list.sort((a, b) => (b.startedAt?.toMillis?.() || 0) - (a.startedAt?.toMillis?.() || 0));
        setRows(list);
        setLoading(false);
      },
      () => setLoading(false)
    );
    return unsub;
  }, [firebaseUser?.uid]);

  if (!firebaseUser) return <LoginView />;

  const resultLabel: Record<string, string> = {
    playing: 'プレイ中',
    completed: '終了',
    won: '獲得',
    cancelled: 'キャンセル',
    emergency_stopped: '緊急停止',
  };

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

      {loading ? (
        <div className="h-32 rounded-2xl bg-[#23232b] animate-pulse" />
      ) : rows.length === 0 ? (
        <div className="bg-[#23232b] border border-white/10 rounded-2xl p-8 text-center text-sm text-zinc-400">
          プレイ履歴はまだありません。
        </div>
      ) : (
        <div className="space-y-3">
          {rows.map((r) => (
            <div key={r.id} className="bg-[#23232b] border border-white/10 rounded-2xl p-4 space-y-2 text-xs">
              <div className="flex items-center justify-between gap-2">
                <span className="text-sm font-bold text-white truncate">{r.boothName}</span>
                <span className={`font-semibold ${r.result === 'won' ? 'text-emerald-400' : r.result === 'emergency_stopped' ? 'text-red-400' : 'text-violet-300'}`}>
                  {resultLabel[r.result] || r.result}
                </span>
              </div>
              <div className="flex flex-wrap gap-x-4 gap-y-1 text-zinc-400 tabular-nums">
                <span>日時: {formatDate(r.startedAt)}</span>
                <span>消費: {r.costCoins} CP</span>
                <span>実測遅延: {r.latencyMs !== null && r.latencyMs !== undefined ? `${r.latencyMs}ms` : '--'}</span>
                <span>CH1: {r.rightMoveMs}ms / CH2: {r.depthMoveMs}ms</span>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export function CoinHistoryView() {
  const { firebaseUser, navigate } = useApp();
  const [rows, setRows] = useState<CoinHistory[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!firebaseUser) {
      setLoading(false);
      return;
    }
    const q = query(
      collection(db, 'coinHistory'),
      where('uid', '==', firebaseUser.uid),
      limit(50)
    );
    const unsub = onSnapshot(
      q,
      (snap) => {
        const list = snap.docs.map((d) => ({ ...(d.data() as CoinHistory), id: d.id }));
        list.sort((a, b) => (b.createdAt?.toMillis?.() || 0) - (a.createdAt?.toMillis?.() || 0));
        setRows(list);
        setLoading(false);
      },
      () => setLoading(false)
    );
    return unsub;
  }, [firebaseUser?.uid]);

  if (!firebaseUser) return <LoginView />;

  const typeMap: Record<string, string> = {
    consume: '消費',
    grant: '付与',
    refund: '返還',
    adjust: '調整',
  };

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

      {loading ? (
        <div className="h-32 rounded-2xl bg-[#23232b] animate-pulse" />
      ) : rows.length === 0 ? (
        <div className="bg-[#23232b] border border-white/10 rounded-2xl p-8 text-center text-sm text-zinc-400">
          コイン履歴はまだありません。
        </div>
      ) : (
        <div className="space-y-3">
          {rows.map((r) => (
            <div key={r.id} className="bg-[#23232b] border border-white/10 rounded-2xl p-4 space-y-1.5 text-xs">
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold text-white">{r.reason}</span>
                <span className={`font-mono font-bold tabular-nums ${r.amount >= 0 ? 'text-emerald-400' : 'text-violet-300'}`}>
                  {r.amount >= 0 ? `+${r.amount}` : r.amount} CP
                </span>
              </div>
              <div className="flex flex-wrap gap-x-4 gap-y-1 text-zinc-400 tabular-nums">
                <span>種別: {typeMap[r.type] || r.type}</span>
                <span>残高: {r.balanceAfter} CP</span>
                <span>日時: {formatDate(r.createdAt)}</span>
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
          公開中のお知らせはまだありません。管理者画面から投稿できます。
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
  const { navigate, isAdmin } = useApp();
  return (
    <div className="max-w-3xl mx-auto space-y-5">
      <h1 className="text-lg font-bold text-white flex items-center gap-2">
        <HelpCircle className="w-5 h-5 text-violet-400" />
        サポート・実機導入手順
      </h1>

      <div className="bg-[#23232b] border border-white/10 rounded-2xl p-5 space-y-3 text-sm text-zinc-300 leading-relaxed">
        <h2 className="font-bold text-white">1. 使用機材と配線</h2>
        <ul className="list-disc list-inside text-xs space-y-1.5 text-zinc-300">
          <li>ESP32開発ボード + 8チャンネルリレーモジュール（Active LOW/HIGH設定はファームウェア側で変更可）</li>
          <li>CH1（GPIO25）: 右移動 / CH2（GPIO26）: 奥移動 / CH3（GPIO27）: 下降</li>
          <li>業務用クレーンゲーム機は FREE PLAY モードで稼働させ、コイン消費はアプリ側（Firestore）で管理します。</li>
          <li>Androidスマートフォンを筐体前に固定し、このアプリの「カメラ配信画面」でWebRTC映像を配信します。</li>
        </ul>
      </div>

      <div className="bg-[#23232b] border border-white/10 rounded-2xl p-5 space-y-3 text-xs text-zinc-300 leading-relaxed">
        <h2 className="text-sm font-bold text-white">2. 無料枠（0円運用）の構成と制限</h2>
        <ul className="list-disc list-inside space-y-1.5">
          <li><strong>フロントエンド</strong>: Cloudflare Pages（無料枠・帯域無制限）</li>
          <li><strong>データベース・認証・シグナリング</strong>: Firebase Spark無料プラン（Auth / Firestore）</li>
          <li><strong>MQTTブローカー</strong>: HiveMQ Cloud Serverless または EMQX Cloud Serverless 無料枠（WSS / TLS認証付き）</li>
          <li><strong>WebRTC NAT越えの注意</strong>: Google無料STUNで多くの回線に接続可能ですが、携帯回線などの厳格な対称NAT間では映像が届かない場合があります。有料APIを必須にしない構成ですが、必要時はCloudflare Calls / TURN無料枠またはMetered無料枠のTURN URLを管理者設定のSTUN/TURN欄に追加してください。</li>
          <li><strong>セキュリティ強化の注意</strong>: 公開運用時はMQTTパスワードをクライアントへ配布せず、Cloudflare Workers無料枠などで一時トークンまたは送信検証プロキシを置く構成を推奨します（手順書 <code className="text-violet-300">docs/MQTT_SETUP.md</code> 参照）。</li>
        </ul>
      </div>

      <div className="bg-[#23232b] border border-white/10 rounded-2xl p-5 space-y-2 text-xs text-zinc-300">
        <h2 className="text-sm font-bold text-white flex items-center gap-2">
          <FileText className="w-4 h-4 text-violet-400" />
          同梱ドキュメント・ファームウェア
        </h2>
        <p className="font-mono text-zinc-400">hardware/esp32_crane_firmware.ino — ESP32用8chリレー制御ファームウェア</p>
        <p className="font-mono text-zinc-400">firestore.rules — Firebaseセキュリティルール</p>
        <p className="font-mono text-zinc-400">docs/MQTT_SETUP.md — MQTTブローカー設定・ACL・トピック設計</p>
        <p className="font-mono text-zinc-400">docs/SETUP_GUIDE.md — スマホ導入・Cloudflare Pages公開手順</p>
      </div>

      <div className="flex flex-wrap gap-3">
        {isAdmin && (
          <button
            type="button"
            onClick={() => navigate('camera')}
            className="min-h-[44px] px-5 py-2.5 rounded-xl bg-violet-600 hover:bg-violet-500 text-white text-sm font-semibold inline-flex items-center gap-2"
          >
            <Camera className="w-4 h-4" />
            カメラ配信画面を開く
          </button>
        )}
        <button
          type="button"
          onClick={() => navigate('mypage')}
          className="min-h-[44px] px-5 py-2.5 rounded-xl bg-[#2f2f3b] hover:bg-[#3a3a48] text-white text-sm font-semibold inline-flex items-center gap-2"
        >
          <User className="w-4 h-4" />
          マイページへ
        </button>
      </div>
    </div>
  );
}
