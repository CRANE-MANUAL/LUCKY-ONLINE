import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowRight,
  ArrowUp,
  CheckCircle2,
  Coins,
  Cpu,
  Gamepad2,
  Gift,
  Megaphone,
  MessageSquareWarning,
  OctagonAlert,
  Package,
  Palette,
  Pencil,
  Play,
  Plus,
  Power,
  Radio,
  Settings,
  ShieldCheck,
  Sparkles,
  Square,
  Trash2,
  Trophy,
  Users,
  Video,
  VideoOff,
  Zap,
} from 'lucide-react';
import {
  collection,
  deleteDoc,
  doc,
  getDocs,
  limit,
  onSnapshot,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  updateDoc,
  writeBatch,
} from 'firebase/firestore';
import { useApp } from '../context/AppContext';
import { apiUrl } from '../lib/api';
import {
  db,
  generateOrderCode,
  handleFirestoreError,
  OperationType,
  sanitizeId,
} from '../lib/firebase';
import { createHistoryExpiresAt } from '../lib/historyCleanup';
import {
  AdminManualCommand,
  INITIAL_SERVER_MQTT_STATUS,
  ServerMqttBridge,
  ServerMqttStatus,
} from '../lib/mqttClient';
import {
  getSupportStatusMeta,
  getSupportTypeLabel,
  normalizeSupportStatus,
  SUPPORT_STATUS_OPTIONS,
} from '../lib/supportStatus';
import { getAssistKey } from '../lib/assistKey';
import { formatRewardRange, getPrizeRewardRange, rollRewardPoints } from '../lib/rewardPoints';
import { APOLOGY_COMPENSATION_ID } from '../lib/compensation';
import { isAfter2027StartJst, tryClaimFirstWinner2027 } from '../lib/firstWinner2027';
import { AssistMode, Booth, BoothStatus, GuestProfile, LeaderboardEntry, NoticeCategory, Prize, PrizeType, SupportRequest, SupportRequestStatus, UserProfile } from '../types';
import { AdminCharactersTab, AdminItemsTab } from './AdminCatalogTabs';
import { AdminDesignTab } from './AdminDesignTab';

type AdminTab = 'booths' | 'prizes' | 'items' | 'characters' | 'users' | 'support' | 'notices' | 'relay' | 'design' | 'settings';

export function AdminView() {
  const {
    firebaseUser,
    isAdmin,
    booths,
    prizes,
    items,
    characters,
    notices,
    settings,
    winRewardPoints,
    setLastWinInfo,
    navigate,
    showToast,
  } = useApp();

  const [tab, setTab] = useState<AdminTab>('booths');
  const [users, setUsers] = useState<UserProfile[]>([]);
  const [guests, setGuests] = useState<GuestProfile[]>([]);
  const [historicalGuestRankings, setHistoricalGuestRankings] = useState<LeaderboardEntry[]>([]);
  const [userTypeFilter, setUserTypeFilter] = useState<'all' | 'member' | 'guest'>('all');
  const [userSearch, setUserSearch] = useState('');
  const [usersError, setUsersError] = useState('');
  const [broadcasterIds, setBroadcasterIds] = useState<Set<string>>(new Set());
  const [togglingBroadcasterUid, setTogglingBroadcasterUid] = useState<string | null>(null);
  const [supportRequests, setSupportRequests] = useState<SupportRequest[]>([]);
  const [priceEditBooth, setPriceEditBooth] = useState<Booth | null>(null);
  const [priceEditValue, setPriceEditValue] = useState<number>(100);
  const [editMaxConsecutive, setEditMaxConsecutive] = useState<number>(1);
  const [editAssistTarget, setEditAssistTarget] = useState<number>(0);
  const [editAssistMode, setEditAssistMode] = useState<AssistMode>('guaranteed_win');

  // Booth creation form
  const [bCode, setBCode] = useState('');
  const [bName, setBName] = useState('');
  const [bCategory, setBCategory] = useState('標準');
  const [bPrice, setBPrice] = useState(100);
  const [bPrizeId, setBPrizeId] = useState('');
  const [bTopicPrefix, setBTopicPrefix] = useState('lucky-online/booths/booth-01');
  const [bMaxMoveMs, setBMaxMoveMs] = useState(5000);
  const [bTurnSec, setBTurnSec] = useState(45);
  const [bMaxConsecutivePlays, setBMaxConsecutivePlays] = useState(1);
  const [bAssistTargetCount, setBAssistTargetCount] = useState(0);
  const [bAssistMode, setBAssistMode] = useState<AssistMode>('guaranteed_win');
  const [bRule, setBRule] = useState('');

  // Prize creation form
  const [pTitle, setPTitle] = useState('');
  const [pCategory, setPCategory] = useState('標準');
  const [pSize, setPSize] = useState('');
  const [pImageUrl, setPImageUrl] = useState('');
  const [pStock, setPStock] = useState(1);
  const [pBoothId, setPBoothId] = useState('');
  const [pPriceCoins, setPPriceCoins] = useState('');
  const [pWinRewardPoints, setPWinRewardPoints] = useState('');
  const [pWinRewardPointsMax, setPWinRewardPointsMax] = useState('');
  const [pType, setPType] = useState<PrizeType>('physical');
  const [pRewardItemId, setPRewardItemId] = useState('');
  const [pRewardCharacterId, setPRewardCharacterId] = useState('');
  const [pIsOtoshidama, setPIsOtoshidama] = useState(false);
  const [pWinVideoUrl, setPWinVideoUrl] = useState('');
  const [pDesc, setPDesc] = useState('');

  // Prize edit modal
  const [editPrize, setEditPrize] = useState<Prize | null>(null);
  const [editPrizeTitle, setEditPrizeTitle] = useState('');
  const [editPrizeStock, setEditPrizeStock] = useState(0);
  const [editPrizeBoothId, setEditPrizeBoothId] = useState('');
  const [editPrizePrice, setEditPrizePrice] = useState('');
  const [editPrizeReward, setEditPrizeReward] = useState('');
  const [editPrizeRewardMax, setEditPrizeRewardMax] = useState('');
  const [editPrizeType, setEditPrizeType] = useState<PrizeType>('physical');
  const [editPrizeRewardItemId, setEditPrizeRewardItemId] = useState('');
  const [editPrizeRewardCharId, setEditPrizeRewardCharId] = useState('');
  const [editPrizeImageUrl, setEditPrizeImageUrl] = useState('');
  const [editPrizeIsOtoshidama, setEditPrizeIsOtoshidama] = useState(false);
  const [editPrizeWinVideoUrl, setEditPrizeWinVideoUrl] = useState('');
  const [editPrizeSortOrder, setEditPrizeSortOrder] = useState('');
  const [reorderingPrize, setReorderingPrize] = useState(false);

  // Notice creation form
  const [nTitle, setNTitle] = useState('');
  const [nCat, setNCat] = useState<NoticeCategory>('info');
  const [nBody, setNBody] = useState('');

  // Coin grant form
  const [grantUid, setGrantUid] = useState('');
  const [grantAmount, setGrantAmount] = useState(100);
  const [grantKind, setGrantKind] = useState<'free' | 'paid'>('free');
  const [grantReason, setGrantReason] = useState('管理者付与');

  // Global settings form
  const [sMaintenance, setSMaintenance] = useState(settings?.maintenanceMode ?? false);
  const [sMaintMsg, setSMaintMsg] = useState(settings?.maintenanceMessage ?? '');
  const [sRegistrationClosed, setSRegistrationClosed] = useState(
    settings ? settings.registrationClosed !== false : true
  );
  const [sWssUrl, setSWssUrl] = useState(settings?.mqttBrokerWssUrl ?? '');
  const [sTopicRoot, setSTopicRoot] = useState(settings?.mqttTopicRoot ?? 'lucky-online');
  const [sStunUrls, setSStunUrls] = useState(settings?.stunUrls ?? 'stun:stun.l.google.com:19302');
  const [sDefaultTurn, setSDefaultTurn] = useState(settings?.defaultTurnTimeSec ?? 45);
  const [sDefaultMaxMove, setSDefaultMaxMove] = useState(settings?.defaultMaxMoveMs ?? 5000);
  const [sWinRewardPoints, setSWinRewardPoints] = useState(settings?.winRewardPoints ?? 100);

  // Server-proxied MQTT status bridge
  const mqttRef = useRef<ServerMqttBridge | null>(null);
  const [testBoothId, setTestBoothId] = useState('');
  const [mqttStatus, setMqttStatus] = useState<ServerMqttStatus>(INITIAL_SERVER_MQTT_STATUS);
  const [adminHoldDir, setAdminHoldDir] = useState<'RIGHT' | 'BACK' | null>(null);
  const adminHoldDirRef = useRef<'RIGHT' | 'BACK' | null>(null);
  const [adminCtrlBusy, setAdminCtrlBusy] = useState(false);
  const [adminLastAction, setAdminLastAction] = useState<string>('');
  const pulseTimerRef = useRef<number | null>(null);

  useEffect(() => {
    if (settings) {
      setSMaintenance(settings.maintenanceMode);
      setSMaintMsg(settings.maintenanceMessage || '');
      setSRegistrationClosed(settings.registrationClosed !== false);
      setSWssUrl(settings.mqttBrokerWssUrl || '');
      setSTopicRoot(settings.mqttTopicRoot || 'lucky-online');
      setSStunUrls(settings.stunUrls || 'stun:stun.l.google.com:19302');
      setSDefaultTurn(settings.defaultTurnTimeSec);
      setSDefaultMaxMove(settings.defaultMaxMoveMs);
      setSWinRewardPoints(typeof settings.winRewardPoints === 'number' ? settings.winRewardPoints : 100);
    }
  }, [settings]);

  useEffect(() => {
    if (!testBoothId && booths.length > 0) setTestBoothId(booths[0].id);
  }, [booths, testBoothId]);

  useEffect(() => {
    if (!isAdmin) return;
    const unsub = onSnapshot(
      query(collection(db, 'users'), limit(100)),
      (snap) => {
        setUsers(snap.docs.map((d) => ({ ...(d.data() as UserProfile), uid: d.id })));
        setUsersError('');
      },
      (err) => {
        console.warn('Admin users listener error:', err.message);
        setUsersError(`ユーザー一覧を読み込めませんでした: ${err.message}`);
      }
    );
    return unsub;
  }, [isAdmin]);

  useEffect(() => {
    if (!isAdmin) return;
    const unsub = onSnapshot(
      query(collection(db, 'guests'), limit(200)),
      (snap) => {
        const list = snap.docs.map((d) => ({ ...(d.data() as GuestProfile), uid: d.id }));
        list.sort((a, b) => (b.lastSeenAt || b.updatedAt?.toMillis?.() || 0) - (a.lastSeenAt || a.updatedAt?.toMillis?.() || 0));
        setGuests(list);
      },
      (err) => {
        console.warn('Admin guests listener error:', err.message);
      }
    );
    return unsub;
  }, [isAdmin]);

  useEffect(() => {
    if (!isAdmin) return;
    let cancelled = false;
    getDocs(query(collection(db, 'rankings'), limit(200)))
      .then((snap) => {
        if (cancelled) return;
        const guestRows = snap.docs
          .map((d) => ({ ...(d.data() as LeaderboardEntry), uid: d.id }))
          .filter((r) => r.uid.startsWith('guest_'));
        setHistoricalGuestRankings(guestRows);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [isAdmin]);

  useEffect(() => {
    if (!isAdmin) return;
    const unsub = onSnapshot(
      query(collection(db, 'broadcasters'), limit(200)),
      (snap) => {
        setBroadcasterIds(new Set(snap.docs.map((d) => d.id)));
      },
      (err) => {
        console.warn('Admin broadcasters listener error:', err.message);
      }
    );
    return unsub;
  }, [isAdmin]);

  useEffect(() => {
    if (!isAdmin) return;
    const unsub = onSnapshot(
      query(collection(db, 'supportRequests'), limit(100)),
      (snap) => {
        const list = snap.docs.map((d) => ({ ...(d.data() as SupportRequest), id: d.id }));
        list.sort((a, b) => {
          const rankDiff =
            getSupportStatusMeta(a.status).rank - getSupportStatusMeta(b.status).rank;
          if (rankDiff !== 0) return rankDiff;
          return (b.createdAt?.toMillis?.() || 0) - (a.createdAt?.toMillis?.() || 0);
        });
        setSupportRequests(list);
      },
      (err) => {
        console.warn('Admin supportRequests listener error:', err.message);
      }
    );
    return unsub;
  }, [isAdmin]);

  useEffect(() => {
    const bridge = new ServerMqttBridge((u) => setMqttStatus(u));
    mqttRef.current = bridge;
    bridge.startStream();
    return () => {
      if (pulseTimerRef.current !== null) {
        window.clearTimeout(pulseTimerRef.current);
        pulseTimerRef.current = null;
      }
      if (adminHoldDirRef.current) {
        const releaseCmd = adminHoldDirRef.current === 'RIGHT' ? 'RIGHT_OFF' : 'BACK_OFF';
        adminHoldDirRef.current = null;
        void bridge.sendAdminControl(releaseCmd);
      }
      bridge.dispose();
      mqttRef.current = null;
    };
  }, []);

  const runAdminControl = async (
    cmd: AdminManualCommand,
    options?: { keepHeartbeat?: boolean; silent?: boolean }
  ) => {
    const bridge = mqttRef.current;
    if (!bridge) return;
    const res = await bridge.sendAdminControl(cmd, options);
    if (!res.ok) {
      if (!options?.silent) showToast(res.error || 'コマンド送信に失敗しました。', 'error');
      return;
    }
    const label = res.sentPayload ? `${cmd}（送信: ${res.sentPayload}）` : cmd;
    setAdminLastAction(`${new Date().toLocaleTimeString('ja-JP')} ${label}`);
    if (!options?.silent && (cmd === 'START' || cmd === 'DROP' || cmd === 'STOP')) {
      showToast(`${label} を送信しました。`, 'info');
    }
  };

  const handleAdminHoldStart = (dir: 'RIGHT' | 'BACK') => {
    if (mqttStatus.brokerState !== 'connected' || mqttStatus.sessionActive) return;
    if (adminHoldDirRef.current === dir) return;
    if (pulseTimerRef.current !== null) {
      window.clearTimeout(pulseTimerRef.current);
      pulseTimerRef.current = null;
    }
    adminHoldDirRef.current = dir;
    setAdminHoldDir(dir);
    void runAdminControl(dir === 'RIGHT' ? 'RIGHT_ON' : 'BACK_ON', { silent: true });
  };

  const handleAdminHoldEnd = (dir: 'RIGHT' | 'BACK') => {
    if (adminHoldDirRef.current !== dir) return;
    adminHoldDirRef.current = null;
    setAdminHoldDir(null);
    void runAdminControl(dir === 'RIGHT' ? 'RIGHT_OFF' : 'BACK_OFF', { silent: true });
  };

  const handleAdminPulse = async (dir: 'RIGHT' | 'BACK', durationMs = 500) => {
    if (mqttStatus.brokerState !== 'connected' || mqttStatus.sessionActive || adminCtrlBusy) return;
    if (pulseTimerRef.current !== null) {
      window.clearTimeout(pulseTimerRef.current);
      pulseTimerRef.current = null;
    }
    setAdminCtrlBusy(true);
    setAdminHoldDir(dir);
    adminHoldDirRef.current = dir;
    await runAdminControl(dir === 'RIGHT' ? 'RIGHT_ON' : 'BACK_ON', { silent: true });
    pulseTimerRef.current = window.setTimeout(() => {
      pulseTimerRef.current = null;
      adminHoldDirRef.current = null;
      setAdminHoldDir(null);
      setAdminCtrlBusy(false);
      void runAdminControl(dir === 'RIGHT' ? 'RIGHT_OFF' : 'BACK_OFF', { silent: true });
    }, durationMs);
  };

  if (!firebaseUser) {
    return (
      <div className="max-w-md mx-auto py-10 text-center space-y-4">
        <ShieldCheck className="w-10 h-10 text-violet-400 mx-auto" />
        <p className="text-base font-bold text-white">管理者認証が必要です</p>
        <button
          type="button"
          onClick={() => navigate('login')}
          className="min-h-[44px] px-6 py-2.5 rounded-xl bg-violet-600 text-white text-sm font-semibold"
        >
          Googleでログイン
        </button>
      </div>
    );
  }

  if (!isAdmin) {
    return (
      <div className="max-w-md mx-auto py-10 text-center space-y-3 bg-[#23232b] border border-red-500/30 rounded-2xl p-6">
        <OctagonAlert className="w-10 h-10 text-red-400 mx-auto" />
        <p className="text-base font-bold text-white">管理者権限がありません</p>
        <p className="text-xs text-zinc-400">
          現在のアカウント（{firebaseUser.email}）には管理者権限が付与されていません。
        </p>
      </div>
    );
  }

  // Create Booth
  const handleCreateBooth = async (e: React.FormEvent) => {
    e.preventDefault();
    const id = sanitizeId(bCode || `booth-${Date.now()}`);
    if (!id || !bName.trim() || !bTopicPrefix.trim()) {
      showToast('コード・ブース名・MQTTトピックを入力してください。', 'error');
      return;
    }
    const prize = prizes.find((p) => p.id === bPrizeId);
    try {
      await setDoc(doc(db, 'booths', id), {
        id,
        code: bCode.trim().slice(0, 24),
        name: bName.trim().slice(0, 80),
        category: bCategory.trim().slice(0, 40) || '標準',
        status: 'stopped' as BoothStatus, // Honest default: stopped until operator turns it on
        emergencyStopped: false,
        priceCoins: Math.max(0, Math.round(bPrice)),
        prizeId: prize?.id || '',
        prizeName: prize?.title || '',
        prizeImageUrl: prize?.imageUrl || '',
        prizeDescription: prize?.description || '',
        mqttTopicPrefix: bTopicPrefix.trim().slice(0, 120),
        maxMoveMs: Math.min(Math.max(500, Math.round(bMaxMoveMs)), 15000),
        turnTimeSec: Math.min(Math.max(15, Math.round(bTurnSec)), 180),
        maxConsecutivePlays: Math.min(Math.max(1, Math.round(bMaxConsecutivePlays)), 10),
        assistTargetCount: Math.min(Math.max(0, Math.round(bAssistTargetCount)), 100),
        assistMode: bAssistMode,
        currentPlayerId: null,
        currentPlayerName: null,
        currentSessionId: null,
        turnExpiresAt: null,
        queueCount: 0,
        esp32Online: false,
        esp32LastSeenAt: null,
        cameraOnline: false,
        cameraLastSeenAt: null,
        playRule: bRule.trim().slice(0, 600),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      setBCode('');
      setBName('');
      setBMaxConsecutivePlays(1);
      setBAssistTargetCount(0);
      setBAssistMode('guaranteed_win');
      setBRule('');
      showToast('ブースをデータベースに登録しました。', 'success');
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, `booths/${id}`);
    }
  };

  const updateBoothField = async (boothId: string, fields: Record<string, unknown>, msg: string) => {
    try {
      await updateDoc(doc(db, 'booths', boothId), {
        ...fields,
        updatedAt: serverTimestamp(),
      });
      showToast(msg, 'success');
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `booths/${boothId}`);
    }
  };

  const handleEmergencyStop = async (booth: Booth) => {
    await mqttRef.current?.sendStop(booth.id, 'admin_estop');
    await updateBoothField(
      booth.id,
      {
        emergencyStopped: true,
        status: 'stopped',
        currentPlayerId: null,
        currentPlayerName: null,
        currentSessionId: null,
        turnExpiresAt: null,
      },
      `${booth.name} にSTOPを送信し緊急停止しました。`
    );
  };

  const handleDeleteBooth = async (boothId: string) => {
    try {
      await deleteDoc(doc(db, 'booths', boothId));
      showToast('ブースを削除しました。', 'info');
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `booths/${boothId}`);
    }
  };

  // Create Prize
  const handleCreatePrize = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pTitle.trim()) {
      showToast('景品名を入力してください。', 'error');
      return;
    }
    const id = `prize_${Date.now()}`;
    const parsedPrice =
      pPriceCoins.trim() === ''
        ? null
        : Math.max(0, Math.min(100000, Math.round(Number(pPriceCoins))));
    const parseOptReward = (raw: string): number | null => {
      if (raw.trim() === '') return null;
      const n = Number(raw);
      if (!Number.isFinite(n)) return null;
      return Math.max(0, Math.min(100000, Math.round(n)));
    };
    const normalizeRewardRange = (minRaw: string, maxRaw: string) => {
      let minVal = parseOptReward(minRaw);
      let maxVal = parseOptReward(maxRaw);
      if (maxVal !== null) {
        if (minVal === null) {
          return { winRewardPoints: maxVal, winRewardPointsMax: null };
        }
        if (maxVal < minVal) {
          const tmp = minVal;
          minVal = maxVal;
          maxVal = tmp;
        }
        if (maxVal === minVal) {
          return { winRewardPoints: minVal, winRewardPointsMax: null };
        }
        return { winRewardPoints: minVal, winRewardPointsMax: maxVal };
      }
      return { winRewardPoints: minVal, winRewardPointsMax: null };
    };
    const rewardRange = normalizeRewardRange(pWinRewardPoints, pWinRewardPointsMax);
    try {
      await setDoc(doc(db, 'prizes', id), {
        id,
        title: pTitle.trim().slice(0, 100),
        category: pCategory.trim().slice(0, 40) || '標準',
        sizeText: pSize.trim().slice(0, 40),
        imageUrl: pImageUrl.trim().slice(0, 500),
        stock: Math.max(0, Math.round(pStock)),
        description: pDesc.trim().slice(0, 600),
        boothId: pBoothId || '',
        priceCoins: parsedPrice !== null && Number.isFinite(parsedPrice) ? parsedPrice : null,
        winRewardPoints: rewardRange.winRewardPoints,
        winRewardPointsMax: rewardRange.winRewardPointsMax,
        prizeType: pType,
        rewardItemId: pType === 'item' ? pRewardItemId || null : null,
        rewardCharacterId: pType === 'character' ? pRewardCharacterId || null : null,
        isNew: true,
        isFeatured: false,
        isOtoshidama: pIsOtoshidama,
        winVideoUrl: pWinVideoUrl.trim().slice(0, 500),
        sortOrder: prizes.reduce((max, item, idx) => {
          const val = typeof item.sortOrder === 'number' && Number.isFinite(item.sortOrder) ? item.sortOrder : idx;
          return Math.max(max, val);
        }, -1) + 1,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      setPTitle('');
      setPSize('');
      setPImageUrl('');
      setPBoothId('');
      setPPriceCoins('');
      setPWinRewardPoints('');
      setPWinRewardPointsMax('');
      setPType('physical');
      setPRewardItemId('');
      setPRewardCharacterId('');
      setPIsOtoshidama(false);
      setPWinVideoUrl('');
      setPDesc('');
      showToast('景品を登録しました。', 'success');
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, `prizes/${id}`);
    }
  };

  const openEditPrize = (p: Prize) => {
    setEditPrize(p);
    setEditPrizeTitle(p.title);
    setEditPrizeStock(p.stock);
    setEditPrizeBoothId(p.boothId || '');
    setEditPrizePrice(typeof p.priceCoins === 'number' ? String(p.priceCoins) : '');
    setEditPrizeReward(typeof p.winRewardPoints === 'number' ? String(p.winRewardPoints) : '');
    setEditPrizeRewardMax(typeof p.winRewardPointsMax === 'number' ? String(p.winRewardPointsMax) : '');
    setEditPrizeType(p.prizeType || 'physical');
    setEditPrizeRewardItemId(p.rewardItemId || '');
    setEditPrizeRewardCharId(p.rewardCharacterId || '');
    setEditPrizeImageUrl(p.imageUrl || '');
    setEditPrizeIsOtoshidama(Boolean(p.isOtoshidama));
    setEditPrizeWinVideoUrl(p.winVideoUrl || '');
    setEditPrizeSortOrder(
      typeof p.sortOrder === 'number' && Number.isFinite(p.sortOrder) ? String(p.sortOrder) : ''
    );
  };

  const handleTestPrizeWin = (opts: {
    prizeName: string;
    boothId?: string;
    rewardPoints?: number;
    isOtoshidama?: boolean;
    winVideoUrl?: string;
  }) => {
    const linked = opts.boothId ? booths.find((b) => b.id === opts.boothId) : undefined;
    setEditPrize(null);
    setLastWinInfo({
      boothName: linked?.name || 'テストブース',
      prizeName: opts.prizeName.trim() || 'テスト景品',
      sessionId: 'TEST-PREVIEW',
      rewardPoints:
        typeof opts.rewardPoints === 'number' && Number.isFinite(opts.rewardPoints)
          ? Math.max(0, Math.round(opts.rewardPoints))
          : 100,
      awardedAt: Date.now(),
      isOtoshidama: Boolean(opts.isOtoshidama),
      winVideoUrl: opts.winVideoUrl?.trim() || undefined,
      isTestPreview: true,
    });
    navigate('win');
  };

  const handleMovePrize = async (index: number, direction: -1 | 1) => {
    const targetIndex = index + direction;
    if (reorderingPrize || targetIndex < 0 || targetIndex >= prizes.length) return;
    setReorderingPrize(true);
    try {
      const nextList = [...prizes];
      const temp = nextList[index];
      nextList[index] = nextList[targetIndex];
      nextList[targetIndex] = temp;

      const batch = writeBatch(db);
      let updates = 0;
      nextList.forEach((item, idx) => {
        if (item.sortOrder !== idx) {
          batch.update(doc(db, 'prizes', item.id), {
            sortOrder: idx,
            updatedAt: serverTimestamp(),
          });
          updates += 1;
        }
      });
      if (updates > 0) {
        await batch.commit();
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, 'prizes');
    } finally {
      setReorderingPrize(false);
    }
  };

  const handleSaveEditPrize = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editPrize || !editPrizeTitle.trim()) return;
    const parsedPrice =
      editPrizePrice.trim() === ''
        ? null
        : Math.max(0, Math.min(100000, Math.round(Number(editPrizePrice))));
    const parseOptReward = (raw: string): number | null => {
      if (raw.trim() === '') return null;
      const n = Number(raw);
      if (!Number.isFinite(n)) return null;
      return Math.max(0, Math.min(100000, Math.round(n)));
    };
    let minVal = parseOptReward(editPrizeReward);
    let maxVal = parseOptReward(editPrizeRewardMax);
    if (maxVal !== null) {
      if (minVal === null) {
        minVal = maxVal;
        maxVal = null;
      } else if (maxVal < minVal) {
        const tmp = minVal;
        minVal = maxVal;
        maxVal = tmp;
      } else if (maxVal === minVal) {
        maxVal = null;
      }
    }
    try {
      await updateDoc(doc(db, 'prizes', editPrize.id), {
        title: editPrizeTitle.trim().slice(0, 100),
        imageUrl: editPrizeImageUrl.trim().slice(0, 500),
        stock: Math.max(0, Math.round(editPrizeStock)),
        boothId: editPrizeBoothId || '',
        priceCoins: parsedPrice !== null && Number.isFinite(parsedPrice) ? parsedPrice : null,
        winRewardPoints: minVal,
        winRewardPointsMax: maxVal,
        prizeType: editPrizeType,
        rewardItemId: editPrizeType === 'item' ? editPrizeRewardItemId || null : null,
        rewardCharacterId: editPrizeType === 'character' ? editPrizeRewardCharId || null : null,
        isOtoshidama: editPrizeIsOtoshidama,
        winVideoUrl: editPrizeWinVideoUrl.trim().slice(0, 500),
        sortOrder:
          editPrizeSortOrder.trim() === ''
            ? editPrize.sortOrder ?? null
            : Math.max(0, Math.min(1000000, Math.round(Number(editPrizeSortOrder) || 0))),
        updatedAt: serverTimestamp(),
      });
      setEditPrize(null);
      showToast('景品情報を更新しました。', 'success');
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `prizes/${editPrize.id}`);
    }
  };

  // Grant Coins atomically (supports both signed-in members and unauthenticated guests)
  const handleGrantCoins = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!grantUid || !grantAmount || !firebaseUser) {
      showToast('対象ユーザーと付与コイン数を入力してください。', 'error');
      return;
    }
    const delta = Math.round(grantAmount);
    if (delta === 0) {
      showToast('0 以外の増減数を入力してください。', 'error');
      return;
    }
    if (grantUid.startsWith('guest_')) {
      const grantId = `gg_${Date.now()}_${Math.random().toString(16).slice(2, 8)}`;
      try {
        await setDoc(doc(db, 'guestGrants', grantId), {
          id: grantId,
          guestId: grantUid,
          kind: grantKind,
          amount: Math.max(-1_000_000, Math.min(1_000_000, delta)),
          reason: (grantReason.trim() || '管理者調整').slice(0, 160),
          orderCode: generateOrderCode('ADM'),
          createdByUid: firebaseUser.uid,
          createdAt: serverTimestamp(),
        });
        showToast(
          `ゲストへの ${delta >= 0 ? '+' : ''}${delta.toLocaleString()} LP 付与を予約しました（次回アクセス時に自動反映）。`,
          'success'
        );
      } catch (err) {
        handleFirestoreError(err, OperationType.WRITE, `guestGrants/${grantId}`);
      }
      return;
    }
    const txId = `tx_${Date.now()}_${Math.random().toString(16).slice(2, 6)}`;
    try {
      await runTransaction(db, async (trx) => {
        const userRef = doc(db, 'users', grantUid);
        const snap = await trx.get(userRef);
        if (!snap.exists()) throw new Error('ユーザーが見つかりません。');
        const u = snap.data() as UserProfile;
        const newFree = grantKind === 'free' ? Math.max(0, u.freeCoins + delta) : u.freeCoins;
        const newPaid = grantKind === 'paid' ? Math.max(0, u.paidCoins + delta) : u.paidCoins;
        const newCoins = newFree + newPaid;

        trx.update(userRef, {
          coins: newCoins,
          freeCoins: newFree,
          paidCoins: newPaid,
          updatedAt: serverTimestamp(),
        });

        trx.set(doc(db, 'coinHistory', txId), {
          id: txId,
          uid: grantUid,
          type: delta >= 0 ? 'grant' : 'adjust',
          amount: delta,
          balanceAfter: newCoins,
          reason: grantReason.trim().slice(0, 160) || '管理者調整',
          orderCode: generateOrderCode('ADM'),
          createdByUid: firebaseUser.uid,
          createdAt: serverTimestamp(),
          expiresAt: createHistoryExpiresAt(),
        });
      });
      showToast(`${delta >= 0 ? '+' : ''}${delta} LP を反映しました。`, 'success');
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `users/${grantUid}`);
    }
  };

  // Grant / revoke camera broadcaster permission
  const handleToggleBroadcaster = async (u: UserProfile) => {
    const currentlyGranted = broadcasterIds.has(u.uid);
    setTogglingBroadcasterUid(u.uid);
    try {
      const ref = doc(db, 'broadcasters', u.uid);
      if (currentlyGranted) {
        await deleteDoc(ref);
        showToast(`${u.displayName} の配信アカウント権限を解除しました。`, 'info');
      } else {
        await setDoc(ref, {
          uid: u.uid,
          email: (u.email || '').slice(0, 200),
          addedAt: serverTimestamp(),
        });
        showToast(`${u.displayName} に配信アカウント権限を付与しました。`, 'success');
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `broadcasters/${u.uid}`);
    } finally {
      setTogglingBroadcasterUid(null);
    }
  };

  // Create Notice
  const handleCreateNotice = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!nTitle.trim() || !nBody.trim()) {
      showToast('タイトルと本文を入力してください。', 'error');
      return;
    }
    const id = `notice_${Date.now()}`;
    try {
      await setDoc(doc(db, 'notices', id), {
        id,
        title: nTitle.trim().slice(0, 120),
        category: nCat,
        body: nBody.trim().slice(0, 2000),
        published: true,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      setNTitle('');
      setNBody('');
      showToast('お知らせを公開しました。', 'success');
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, `notices/${id}`);
    }
  };

  // Save Global Settings
  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await setDoc(doc(db, 'settings', 'global'), {
        maintenanceMode: sMaintenance,
        maintenanceMessage: sMaintMsg.trim().slice(0, 400),
        registrationClosed: sRegistrationClosed,
        mqttBrokerWssUrl: sWssUrl.trim().slice(0, 300),
        mqttTopicRoot: sTopicRoot.trim().slice(0, 100),
        stunUrls: sStunUrls.trim().slice(0, 500),
        defaultTurnTimeSec: Math.min(Math.max(15, Math.round(sDefaultTurn)), 180),
        defaultMaxMoveMs: Math.min(Math.max(500, Math.round(sDefaultMaxMove)), 15000),
        winRewardPoints: Math.min(Math.max(0, Math.round(sWinRewardPoints)), 100000),
        siteTheme: settings?.siteTheme || 'default',
        themeBannerTitle: settings?.themeBannerTitle || '',
        themeBannerSubtitle: settings?.themeBannerSubtitle || '',
        newYearFireworksEnabled: settings?.newYearFireworksEnabled !== false,
        updatedAt: serverTimestamp(),
      });
      showToast('全体設定を保存しました。', 'success');
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, 'settings/global');
    }
  };

  const openSupportCount = supportRequests.filter(
    (r) => normalizeSupportStatus(r.status) !== 'resolved'
  ).length;

  const handleUpdateSupportStatus = async (req: SupportRequest, status: SupportRequestStatus) => {
    try {
      await updateDoc(doc(db, 'supportRequests', req.id), {
        status,
        updatedAt: serverTimestamp(),
      });
      if (status === 'resolved' && firebaseUser && req.boothId) {
        try {
          const token = await firebaseUser.getIdToken();
          await fetch(apiUrl(`/api/booths/${encodeURIComponent(req.boothId)}/support-notice/resolve`), {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${token}`,
            },
            body: JSON.stringify({ uid: req.uid, type: req.type }),
          });
        } catch {
          // ignore non-critical notice clear error
        }
      }
      showToast(`「${getSupportStatusMeta(status).label}」に変更しました。`, 'info');
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `supportRequests/${req.id}`);
    }
  };

  const handleConfirmWin = async (req: SupportRequest) => {
    try {
      if (normalizeSupportStatus(req.status) === 'resolved') return;
      const matchedPrize =
        (req.prizeId ? prizes.find((p) => p.id === req.prizeId) : undefined) ||
        (req.prizeName ? prizes.find((p) => p.title.trim() === req.prizeName!.trim()) : undefined);
      const rewardRange = getPrizeRewardRange(matchedPrize, winRewardPoints);
      const awardPts = Math.max(0, Math.min(100_000, rollRewardPoints(rewardRange)));
      const isGuestReq = req.uid.startsWith('guest_');
      if (isGuestReq) {
        let isFirstWinner2027 = false;
        if (isAfter2027StartJst()) {
          isFirstWinner2027 = await tryClaimFirstWinner2027({
            winnerUid: req.uid,
            winnerDisplayName: req.displayName || 'ゲスト',
            isGuest: true,
            sessionId: req.sessionId || undefined,
            boothId: req.boothId,
            boothName: req.boothName,
            prizeName: req.prizeName || matchedPrize?.title || '',
          });
        }
        await updateDoc(doc(db, 'supportRequests', req.id), {
          status: 'resolved',
          updatedAt: serverTimestamp(),
        });
        if (firebaseUser && req.boothId) {
          await updateDoc(doc(db, 'booths', req.boothId), {
            restocking: true,
            restockingAt: Date.now(),
            cameraOnline: false,
            cameraLastSeenAt: null,
            updatedAt: serverTimestamp(),
          }).catch(() => {});
          const token = await firebaseUser.getIdToken();
          await Promise.all([
            fetch(apiUrl('/api/guest/manual-win-award'), {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${token}`,
              },
              body: JSON.stringify({
                uid: req.uid,
                boothId: req.boothId,
                prizeId: req.prizeId || matchedPrize?.id || undefined,
                sessionId: req.sessionId || undefined,
                points: awardPts,
                ...(isFirstWinner2027 ? { isFirstWinner2027: true } : {}),
              }),
            }),
            fetch(apiUrl(`/api/booths/${encodeURIComponent(req.boothId)}/support-notice/resolve`), {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${token}`,
              },
              body: JSON.stringify({ uid: req.uid, type: req.type }),
            }),
          ]).catch(() => {});
        }
        showToast(
          `${req.displayName}（ゲスト）の獲得を確定しました（+${awardPts.toLocaleString()} LP）。`,
          'success'
        );
        return;
      }
      if (isAfter2027StartJst()) {
        await tryClaimFirstWinner2027({
          winnerUid: req.uid,
          winnerDisplayName: req.displayName || 'user',
          isGuest: false,
          sessionId: req.sessionId || undefined,
          boothId: req.boothId,
          boothName: req.boothName,
          prizeName: req.prizeName || matchedPrize?.title || '',
        });
      }
      await runTransaction(db, async (trx) => {
        const userRef = doc(db, 'users', req.uid);
        const rankRef = doc(db, 'rankings', req.uid);
        const reqRef = doc(db, 'supportRequests', req.id);
        const [userSnap, rankSnap] = await Promise.all([trx.get(userRef), trx.get(rankRef)]);
        const histRef = req.historyId ? doc(db, 'playHistory', req.historyId) : null;
        const histSnap = histRef ? await trx.get(histRef) : null;
        const matchedPrizeId = req.prizeId || matchedPrize?.id;
        const assistDocKey = getAssistKey(req.boothId, matchedPrizeId);
        const assistRef = assistDocKey ? doc(db, 'users', req.uid, 'assistProgress', assistDocKey) : null;
        const assistSnap = assistRef ? await trx.get(assistRef) : null;

        if (userSnap.exists()) {
          const u = userSnap.data() as UserProfile;
          const nextWins = (u.totalWins || 0) + 1;
          const nextFree = (u.freeCoins || 0) + awardPts;
          const nextPaid = u.paidCoins || 0;
          const nextCoins = nextFree + nextPaid;
          const nextWonPoints = (u.totalWonPoints || 0) + awardPts;
          trx.update(userRef, {
            totalWins: nextWins,
            totalWonPoints: nextWonPoints,
            freeCoins: nextFree,
            coins: nextCoins,
            updatedAt: serverTimestamp(),
          });
          if (awardPts > 0 && firebaseUser) {
            const txId = `win_${Date.now()}_${Math.random().toString(16).slice(2, 8)}`;
            trx.set(doc(db, 'coinHistory', txId), {
              id: txId,
              uid: req.uid,
              type: 'grant',
              amount: awardPts,
              balanceAfter: nextCoins,
              reason: `${req.prizeName || matchedPrize?.title || req.boothName} 獲得報酬`.slice(0, 160),
              orderCode: generateOrderCode('WIN'),
              boothId: req.boothId,
              createdByUid: firebaseUser.uid,
              createdAt: serverTimestamp(),
              expiresAt: createHistoryExpiresAt(),
            });
          }
          const rankingPayload = {
            uid: req.uid,
            displayName: (u.displayName || req.displayName || 'user').slice(0, 64),
            totalWins: nextWins,
            totalWonPoints: nextWonPoints,
            updatedAt: serverTimestamp(),
          };
          if (rankSnap.exists()) {
            trx.update(rankRef, rankingPayload);
          } else {
            trx.set(rankRef, rankingPayload);
          }
        }
        if (assistRef && assistSnap?.exists()) {
          trx.update(assistRef, {
            count: 0,
            updatedAt: serverTimestamp(),
          });
        }
        if (histRef && histSnap?.exists()) {
          trx.update(histRef, {
            result: 'won',
            endedAt: serverTimestamp(),
          });
        }
        trx.update(reqRef, {
          status: 'resolved',
          updatedAt: serverTimestamp(),
        });
      });
      if (firebaseUser && req.boothId) {
        await updateDoc(doc(db, 'booths', req.boothId), {
          restocking: true,
          restockingAt: Date.now(),
          cameraOnline: false,
          cameraLastSeenAt: null,
          updatedAt: serverTimestamp(),
        }).catch(() => {});
        try {
          const token = await firebaseUser.getIdToken();
          await Promise.all([
            fetch(apiUrl(`/api/booths/${encodeURIComponent(req.boothId)}/assist-lock/release`), {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${token}`,
              },
              body: JSON.stringify({ uid: req.uid }),
            }),
            fetch(apiUrl(`/api/booths/${encodeURIComponent(req.boothId)}/support-notice/resolve`), {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${token}`,
              },
              body: JSON.stringify({ uid: req.uid, type: req.type }),
            }),
          ]);
        } catch {
          // ignore non-critical sync error
        }
      }
      showToast(
        `${req.displayName} の獲得を確定しました（+${awardPts.toLocaleString()} LP）。`,
        'success'
      );
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `supportRequests/${req.id}`);
    }
  };

  const tabs: { id: AdminTab; label: string; icon: React.ComponentType<{ className?: string }> }[] = [
    { id: 'booths', label: 'ブース管理', icon: Gamepad2 },
    { id: 'prizes', label: '景品登録', icon: Package },
    { id: 'items', label: `アイテム管理(${items.length})`, icon: Gift },
    { id: 'characters', label: `キャラ管理(${characters.length})`, icon: Sparkles },
    { id: 'users', label: 'ユーザー一覧', icon: Users },
    { id: 'support', label: openSupportCount > 0 ? `サポート(${openSupportCount})` : 'サポート依頼', icon: MessageSquareWarning },
    { id: 'notices', label: 'お知らせ', icon: Megaphone },
    { id: 'relay', label: 'リレーテスト', icon: Zap },
    { id: 'design', label: 'デザイン', icon: Palette },
    { id: 'settings', label: '全体設定', icon: Settings },
  ];

  const selectedTestBooth = booths.find((b) => b.id === testBoothId) || null;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-white flex items-center gap-2">
            <ShieldCheck className="w-5 h-5 text-violet-400" />
            管理者コンソール
          </h1>
          <p className="text-xs text-zinc-400 mt-0.5">
            すべてのブース・景品・料金・ユーザーコイン・緊急停止をFirestoreで管理します。
          </p>
        </div>
        <button
          type="button"
          onClick={() => navigate('camera')}
          className="min-h-[40px] px-4 rounded-xl bg-[#2c2c38] hover:bg-[#383846] text-xs font-semibold text-white inline-flex items-center gap-1.5"
        >
          <Video className="w-4 h-4 text-violet-300" />
          カメラ配信画面へ
        </button>
      </div>

      {/* Tab selector */}
      <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
        {tabs.map((t) => {
          const Icon = t.icon;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id)}
              className={`min-h-[40px] px-3.5 rounded-xl text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors ${
                tab === t.id
                  ? 'bg-violet-600 text-white'
                  : 'bg-[#23232b] text-zinc-400 hover:text-white border border-white/10'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              {t.label}
            </button>
          );
        })}
      </div>

      {/* Booths Management Tab */}
      {tab === 'booths' && (
        <div className="grid grid-cols-1 lg:grid-cols-[380px_minmax(0,1fr)] gap-5">
          <form
            onSubmit={handleCreateBooth}
            className="bg-[#23232b] border border-white/10 rounded-2xl p-4 space-y-3 text-xs h-fit"
          >
            <h2 className="text-sm font-bold text-white flex items-center gap-1.5">
              <Plus className="w-4 h-4 text-violet-400" />
              新規ブース登録
            </h2>
            <div className="grid grid-cols-2 gap-2.5">
              <label className="space-y-1">
                <span className="text-zinc-300">筐体コード</span>
                <input
                  value={bCode}
                  onChange={(e) => setBCode(e.target.value)}
                  placeholder="CRANE-01"
                  required
                  className="w-full min-h-[40px] px-3 rounded-xl bg-[#18181f] border border-white/10 text-white"
                />
              </label>
              <label className="space-y-1">
                <span className="text-zinc-300">カテゴリ</span>
                <input
                  value={bCategory}
                  onChange={(e) => setBCategory(e.target.value)}
                  placeholder="標準 / 橋渡し"
                  className="w-full min-h-[40px] px-3 rounded-xl bg-[#18181f] border border-white/10 text-white"
                />
              </label>
            </div>
            <label className="block space-y-1">
              <span className="text-zinc-300">ブース名</span>
              <input
                value={bName}
                onChange={(e) => setBName(e.target.value)}
                placeholder="1号機 クレーンブース"
                required
                className="w-full min-h-[40px] px-3 rounded-xl bg-[#18181f] border border-white/10 text-white"
              />
            </label>
            <label className="block space-y-1">
              <span className="text-zinc-300">割り当て景品（任意）</span>
              <select
                value={bPrizeId}
                onChange={(e) => setBPrizeId(e.target.value)}
                className="w-full min-h-[40px] px-3 rounded-xl bg-[#18181f] border border-white/10 text-white"
              >
                <option value="">なし</option>
                {prizes.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.title}
                  </option>
                ))}
              </select>
            </label>
            <label className="block space-y-1">
              <span className="text-zinc-300">MQTTトピックプレフィックス</span>
              <input
                value={bTopicPrefix}
                onChange={(e) => setBTopicPrefix(e.target.value)}
                required
                className="w-full min-h-[40px] px-3 rounded-xl bg-[#18181f] border border-white/10 text-white font-mono"
              />
            </label>
            <div className="grid grid-cols-3 gap-2">
              <label className="space-y-1">
                <span className="text-zinc-300">料金(LP)</span>
                <input
                  type="number"
                  min={0}
                  value={bPrice}
                  onChange={(e) => setBPrice(Number(e.target.value))}
                  className="w-full min-h-[40px] px-2.5 rounded-xl bg-[#18181f] border border-white/10 text-white tabular-nums"
                />
              </label>
              <label className="space-y-1">
                <span className="text-zinc-300">移動上限ms</span>
                <input
                  type="number"
                  min={500}
                  max={15000}
                  value={bMaxMoveMs}
                  onChange={(e) => setBMaxMoveMs(Number(e.target.value))}
                  className="w-full min-h-[40px] px-2.5 rounded-xl bg-[#18181f] border border-white/10 text-white tabular-nums"
                />
              </label>
              <label className="space-y-1">
                <span className="text-zinc-300">制限秒</span>
                <input
                  type="number"
                  min={15}
                  max={180}
                  value={bTurnSec}
                  onChange={(e) => setBTurnSec(Number(e.target.value))}
                  className="w-full min-h-[40px] px-2.5 rounded-xl bg-[#18181f] border border-white/10 text-white tabular-nums"
                />
              </label>
            </div>
            <div className="grid grid-cols-2 gap-2.5">
              <label className="space-y-1">
                <span className="text-zinc-300">連続プレイ上限（回）</span>
                <input
                  type="number"
                  min={1}
                  max={10}
                  value={bMaxConsecutivePlays}
                  onChange={(e) => setBMaxConsecutivePlays(Number(e.target.value))}
                  className="w-full min-h-[40px] px-2.5 rounded-xl bg-[#18181f] border border-white/10 text-white tabular-nums"
                />
              </label>
              <label className="space-y-1">
                <span className="text-zinc-300">アシスト回数（0=OFF）</span>
                <input
                  type="number"
                  min={0}
                  max={100}
                  value={bAssistTargetCount}
                  onChange={(e) => setBAssistTargetCount(Number(e.target.value))}
                  className="w-full min-h-[40px] px-2.5 rounded-xl bg-[#18181f] border border-white/10 text-white tabular-nums"
                />
              </label>
            </div>
            <label className="block space-y-1">
              <span className="text-zinc-300">アシスト方式</span>
              <select
                value={bAssistMode}
                onChange={(e) => setBAssistMode(e.target.value as AssistMode)}
                className="w-full min-h-[40px] px-3 rounded-xl bg-[#18181f] border border-white/10 text-white"
              >
                <option value="guaranteed_win">貯まると必ず獲得（確定獲得）</option>
                <option value="staff_move">貯まると取れやすくアシスト（取れるまで専用・自力獲得）</option>
              </select>
            </label>
            <label className="block space-y-1">
              <span className="text-zinc-300">プレイルール（任意）</span>
              <textarea
                value={bRule}
                onChange={(e) => setBRule(e.target.value)}
                rows={2}
                className="w-full p-2.5 rounded-xl bg-[#18181f] border border-white/10 text-white"
              />
            </label>
            <button
              type="submit"
              className="w-full min-h-[44px] rounded-xl bg-violet-600 hover:bg-violet-500 text-white font-semibold"
            >
              ブースを保存
            </button>
          </form>

          <div className="space-y-3">
            {booths.length === 0 ? (
              <div className="bg-[#23232b] border border-white/10 rounded-2xl p-8 text-center text-xs text-zinc-400">
                まだブースが登録されていません。左のフォームから登録してください。
              </div>
            ) : (
              booths.map((b) => {
                const espFresh = b.esp32Online && typeof b.esp32LastSeenAt === 'number' && Date.now() - b.esp32LastSeenAt < 15000;
                const camFresh = b.cameraOnline && typeof b.cameraLastSeenAt === 'number' && Date.now() - b.cameraLastSeenAt < 15000;
                return (
                  <div key={b.id} className="bg-[#23232b] border border-white/10 rounded-2xl p-4 space-y-3 text-xs">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div>
                        <p className="text-sm font-bold text-white">{b.name} <span className="font-mono text-zinc-400 text-xs">({b.code})</span></p>
                        <p className="text-[11px] font-mono text-zinc-500">{b.mqttTopicPrefix}</p>
                      </div>
                      <div className="flex items-center gap-3 text-[11px]">
                        <span className={`inline-flex items-center gap-1 ${espFresh ? 'text-emerald-400' : 'text-red-400'}`}>
                          <Cpu className="w-3.5 h-3.5" />
                          {espFresh ? 'ESP32接続' : 'ESP32未接続'}
                        </span>
                        <span className={`inline-flex items-center gap-1 ${camFresh ? 'text-emerald-400' : 'text-red-400'}`}>
                          {camFresh ? <Video className="w-3.5 h-3.5" /> : <VideoOff className="w-3.5 h-3.5" />}
                          {camFresh ? '映像接続' : '映像未接続'}
                        </span>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-3 text-zinc-300 tabular-nums">
                      <span>状態: <strong className={b.emergencyStopped ? 'text-red-400' : b.restocking ? 'text-amber-300' : b.status === 'active' ? 'text-emerald-400' : 'text-amber-300'}>{b.emergencyStopped ? '緊急停止' : b.restocking ? '景品補充中' : b.status === 'active' ? '稼働中' : b.status === 'maintenance' ? 'メンテ' : '停止中'}</strong></span>
                      <span>料金: <strong>{b.priceCoins} LP</strong></span>
                      <span>連続: <strong>{b.maxConsecutivePlays ?? 1}回</strong></span>
                      <span>
                        アシスト:{' '}
                        <strong>
                          {(b.assistTargetCount ?? 0) > 0
                            ? `${b.assistTargetCount}回（${b.assistMode === 'staff_move' ? '取れやすくアシスト' : '必ず獲得'}）`
                            : 'OFF'}
                        </strong>
                      </span>
                      <span>プレイ中: <strong>{b.currentPlayerName || 'なし'}</strong></span>
                      <span>待機: <strong>{b.queueCount}人</strong></span>
                    </div>

                    <div className="flex flex-wrap gap-2 pt-1">
                      <button
                        type="button"
                        onClick={() =>
                          updateBoothField(
                            b.id,
                            { status: 'active', emergencyStopped: false, restocking: false, restockingAt: null },
                            '稼働中に切り替えました。'
                          )
                        }
                        className="min-h-[36px] px-3 rounded-lg bg-emerald-600/20 hover:bg-emerald-600/30 border border-emerald-500/40 text-emerald-300 font-semibold inline-flex items-center gap-1"
                      >
                        <Power className="w-3.5 h-3.5" />
                        稼働
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          updateBoothField(
                            b.id,
                            b.restocking
                              ? { restocking: false, restockingAt: null }
                              : { restocking: true, restockingAt: Date.now(), cameraOnline: false, cameraLastSeenAt: null },
                            b.restocking ? '景品補充中を解除しました。' : '景品補充中（カメラOFF）に切り替えました。'
                          )
                        }
                        className={`min-h-[36px] px-3 rounded-lg border font-semibold inline-flex items-center gap-1 ${
                          b.restocking
                            ? 'bg-emerald-600 hover:bg-emerald-500 border-emerald-400 text-white'
                            : 'bg-amber-600/20 hover:bg-amber-600/30 border-amber-400/40 text-amber-200'
                        }`}
                      >
                        <Package className="w-3.5 h-3.5" />
                        {b.restocking ? '補充完了（解除）' : '補充中'}
                      </button>
                      <button
                        type="button"
                        onClick={() => updateBoothField(b.id, { status: 'stopped' }, '停止中に切り替えました。')}
                        className="min-h-[36px] px-3 rounded-lg bg-zinc-700 hover:bg-zinc-600 text-zinc-100 font-semibold"
                      >
                        停止
                      </button>
                      <button
                        type="button"
                        onClick={() => updateBoothField(b.id, { status: 'maintenance' }, 'メンテナンスに設定しました。')}
                        className="min-h-[36px] px-3 rounded-lg bg-amber-600/20 border border-amber-500/40 text-amber-200 font-semibold"
                      >
                        メンテ
                      </button>
                      <button
                        type="button"
                        onClick={() => handleEmergencyStop(b)}
                        className="min-h-[36px] px-3 rounded-lg bg-red-600/25 hover:bg-red-600/35 border border-red-500/40 text-red-200 font-semibold inline-flex items-center gap-1"
                      >
                        <OctagonAlert className="w-3.5 h-3.5" />
                        緊急停止
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          updateBoothField(
                            b.id,
                            { currentPlayerId: null, currentPlayerName: null, currentSessionId: null, turnExpiresAt: null },
                            'プレイを強制終了してロックを解除しました。'
                          )
                        }
                        className="min-h-[36px] px-3 rounded-lg bg-violet-600/20 border border-violet-500/40 text-violet-200 font-semibold"
                      >
                        強制終了
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setPriceEditBooth(b);
                          setPriceEditValue(b.priceCoins);
                          setEditMaxConsecutive(b.maxConsecutivePlays ?? 1);
                          setEditAssistTarget(b.assistTargetCount ?? 0);
                          setEditAssistMode(b.assistMode === 'staff_move' ? 'staff_move' : 'guaranteed_win');
                        }}
                        className="min-h-[36px] px-3 rounded-lg bg-[#2f2f3b] hover:bg-[#3a3a48] text-zinc-200 font-semibold"
                      >
                        設定変更
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDeleteBooth(b.id)}
                        className="min-h-[36px] px-2.5 rounded-lg bg-transparent hover:bg-red-500/20 text-zinc-400 hover:text-red-300 ml-auto"
                        aria-label="削除"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>
      )}

      {/* Prizes Tab */}
      {tab === 'prizes' && (
        <div className="grid grid-cols-1 lg:grid-cols-[360px_minmax(0,1fr)] gap-5">
          <form onSubmit={handleCreatePrize} className="bg-[#23232b] border border-white/10 rounded-2xl p-4 space-y-3 text-xs h-fit">
            <h2 className="text-sm font-bold text-white">新規景品登録</h2>
            <label className="block space-y-1">
              <span className="text-zinc-300">景品名</span>
              <input value={pTitle} onChange={(e) => setPTitle(e.target.value)} required className="w-full min-h-[40px] px-3 rounded-xl bg-[#18181f] border border-white/10 text-white" />
            </label>
            <div className="grid grid-cols-2 gap-2.5">
              <label className="space-y-1">
                <span className="text-zinc-300">カテゴリ</span>
                <input value={pCategory} onChange={(e) => setPCategory(e.target.value)} className="w-full min-h-[40px] px-3 rounded-xl bg-[#18181f] border border-white/10 text-white" />
              </label>
              <label className="space-y-1">
                <span className="text-zinc-300">在庫数</span>
                <input type="number" min={0} value={pStock} onChange={(e) => setPStock(Number(e.target.value))} className="w-full min-h-[40px] px-3 rounded-xl bg-[#18181f] border border-white/10 text-white tabular-nums" />
              </label>
            </div>
            <label className="block space-y-1">
              <span className="text-zinc-300">紐づけブース（複数景品を同じブースに紐づけ可）</span>
              <select
                value={pBoothId}
                onChange={(e) => setPBoothId(e.target.value)}
                className="w-full min-h-[40px] px-3 rounded-xl bg-[#18181f] border border-white/10 text-white"
              >
                <option value="">未指定（ブース側の設定を使用）</option>
                {booths.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name} ({b.code})
                  </option>
                ))}
              </select>
            </label>
            <label className="block space-y-1">
              <span className="text-zinc-300">1プレイ料金（LP）</span>
              <input
                type="number"
                min={0}
                max={100000}
                value={pPriceCoins}
                onChange={(e) => setPPriceCoins(e.target.value)}
                placeholder="空欄=ブース標準"
                className="w-full min-h-[40px] px-3 rounded-xl bg-[#18181f] border border-white/10 text-white tabular-nums placeholder:text-zinc-500"
              />
            </label>
            <div className="space-y-1">
              <div className="grid grid-cols-2 gap-2.5">
                <label className="space-y-1">
                  <span className="text-zinc-300">獲得時LP（固定 / 下限）</span>
                  <input
                    type="number"
                    min={0}
                    max={100000}
                    value={pWinRewardPoints}
                    onChange={(e) => setPWinRewardPoints(e.target.value)}
                    placeholder="空欄=全体設定"
                    className="w-full min-h-[40px] px-3 rounded-xl bg-[#18181f] border border-white/10 text-white tabular-nums placeholder:text-zinc-500"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-zinc-300">獲得時LP上限（任意）</span>
                  <input
                    type="number"
                    min={0}
                    max={100000}
                    value={pWinRewardPointsMax}
                    onChange={(e) => setPWinRewardPointsMax(e.target.value)}
                    placeholder="例: 200"
                    className="w-full min-h-[40px] px-3 rounded-xl bg-[#18181f] border border-white/10 text-white tabular-nums placeholder:text-zinc-500"
                  />
                </label>
              </div>
              <p className="text-[10px] text-zinc-400">
                ※ 上限を下限より大きくすると「下限〜上限」の範囲でランダム付与されます（例: 100 と 200）。
              </p>
            </div>
            <label className="block space-y-1">
              <span className="text-zinc-300">景品タイプ</span>
              <select
                value={pType}
                onChange={(e) => setPType(e.target.value as PrizeType)}
                className="w-full min-h-[40px] px-3 rounded-xl bg-[#18181f] border border-white/10 text-white"
              >
                <option value="physical">通常景品</option>
                <option value="item">アイテム景品</option>
                <option value="character">キャラクター景品（図鑑）</option>
              </select>
            </label>
            {pType === 'item' && (
              <label className="block space-y-1">
                <span className="text-zinc-300">獲得時に付与するアイテム</span>
                <select
                  value={pRewardItemId}
                  onChange={(e) => setPRewardItemId(e.target.value)}
                  className="w-full min-h-[40px] px-3 rounded-xl bg-[#18181f] border border-white/10 text-white"
                >
                  <option value="">アイテムを選択...</option>
                  {items.map((it) => (
                    <option key={it.id} value={it.id}>
                      {it.name}
                    </option>
                  ))}
                </select>
              </label>
            )}
            {pType === 'character' && (
              <label className="block space-y-1">
                <span className="text-zinc-300">獲得時に図鑑解放するキャラクター</span>
                <select
                  value={pRewardCharacterId}
                  onChange={(e) => {
                    const nextId = e.target.value;
                    setPRewardCharacterId(nextId);
                    const ch = characters.find((c) => c.id === nextId);
                    if (ch) {
                      setPTitle(ch.name);
                      setPImageUrl(ch.imageUrl || '');
                      setPDesc(ch.description || '');
                      if (ch.series) {
                        setPCategory(ch.series);
                      }
                    }
                  }}
                  className="w-full min-h-[40px] px-3 rounded-xl bg-[#18181f] border border-white/10 text-white"
                >
                  <option value="">キャラクターを選択...</option>
                  {characters.map((ch, idx) => (
                    <option key={ch.id} value={ch.id}>
                      No.{idx + 1} {ch.name}
                    </option>
                  ))}
                </select>
                <span className="block text-[10px] text-zinc-400">
                  ※ キャラクターを選ぶと景品名・画像・カテゴリ・説明が自動入力されます（手動で変更可能）。獲得順はNo.1から順に解放されます。
                </span>
              </label>
            )}
            <label className="block space-y-1">
              <span className="text-zinc-300">サイズ表記（任意）</span>
              <input value={pSize} onChange={(e) => setPSize(e.target.value)} placeholder="約20cm" className="w-full min-h-[40px] px-3 rounded-xl bg-[#18181f] border border-white/10 text-white" />
            </label>
            <label className="block space-y-1">
              <span className="text-zinc-300">景品画像URL（アイテム・キャラ画像とは別）</span>
              <input type="url" value={pImageUrl} onChange={(e) => setPImageUrl(e.target.value)} placeholder="https://..." className="w-full min-h-[40px] px-3 rounded-xl bg-[#18181f] border border-white/10 text-white" />
            </label>
            <label className="block space-y-1">
              <span className="text-zinc-300">説明</span>
              <textarea value={pDesc} onChange={(e) => setPDesc(e.target.value)} rows={2} className="w-full p-2.5 rounded-xl bg-[#18181f] border border-white/10 text-white" />
            </label>
            <label className="flex items-start gap-2.5 rounded-xl bg-red-950/30 border border-amber-400/30 px-3 py-2.5 cursor-pointer">
              <input
                type="checkbox"
                checked={pIsOtoshidama}
                onChange={(e) => setPIsOtoshidama(e.target.checked)}
                className="w-4 h-4 mt-0.5 rounded accent-red-500 shrink-0"
              />
              <span className="text-[11px] text-amber-100 leading-snug">
                <strong className="text-amber-300">お年玉タグを付ける</strong>
                <span className="block text-zinc-300/90 mt-0.5">
                  獲得時に赤いポチ袋を開封するお年玉演出が表示されます。
                </span>
              </span>
            </label>
            <label className="block space-y-1">
              <span className="text-zinc-300">獲得時動画URL（任意・MP4等の直リンク）</span>
              <input
                type="url"
                value={pWinVideoUrl}
                onChange={(e) => setPWinVideoUrl(e.target.value)}
                placeholder="https://.../win.mp4"
                className="w-full min-h-[40px] px-3 rounded-xl bg-[#18181f] border border-white/10 text-white"
              />
              <span className="block text-[10px] text-zinc-400">
                ※ 設定すると、この景品を獲得したときに動画が全画面再生されます（スキップ可）。
              </span>
            </label>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() =>
                  handleTestPrizeWin({
                    prizeName: pTitle || 'テスト景品',
                    boothId: pBoothId,
                    rewardPoints: Number(pWinRewardPoints) || settings?.winRewardPoints || 100,
                    isOtoshidama: pIsOtoshidama,
                    winVideoUrl: pWinVideoUrl,
                  })
                }
                className="flex-1 min-h-[42px] px-3 rounded-xl bg-[#2f2f3b] hover:bg-[#3a3a48] border border-amber-400/30 text-amber-200 font-semibold inline-flex items-center justify-center gap-1.5"
              >
                <Play className="w-3.5 h-3.5" />
                テスト獲得画面
              </button>
              <button type="submit" className="flex-1 min-h-[42px] rounded-xl bg-violet-600 hover:bg-violet-500 text-white font-semibold">
                景品を登録
              </button>
            </div>
          </form>

          <div className="space-y-3">
            {prizes.length === 0 ? (
              <div className="bg-[#23232b] border border-white/10 rounded-2xl p-8 text-center text-xs text-zinc-400">
                登録された景品はありません。
              </div>
            ) : (
              prizes.map((p, idx) => {
                const linkedBooth = p.boothId ? booths.find((b) => b.id === p.boothId) : null;
                return (
                  <div key={p.id} className="bg-[#23232b] border border-white/10 rounded-xl p-4 flex items-center justify-between gap-3 text-xs">
                    <div className="flex items-start gap-2.5 min-w-0">
                      <div className="flex flex-col items-center gap-1 shrink-0 pt-0.5">
                        <span className="text-[10px] font-mono font-bold text-zinc-400 tabular-nums">
                          #{idx + 1}
                        </span>
                        <button
                          type="button"
                          disabled={idx === 0 || reorderingPrize}
                          onClick={() => handleMovePrize(idx, -1)}
                          aria-label={`${p.title} を上へ移動`}
                          className="w-7 h-7 rounded-md bg-[#2f2f3b] hover:bg-[#3a3a48] disabled:opacity-30 text-zinc-200 flex items-center justify-center transition-colors"
                        >
                          <ArrowUp className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          disabled={idx === prizes.length - 1 || reorderingPrize}
                          onClick={() => handleMovePrize(idx, 1)}
                          aria-label={`${p.title} を下へ移動`}
                          className="w-7 h-7 rounded-md bg-[#2f2f3b] hover:bg-[#3a3a48] disabled:opacity-30 text-zinc-200 flex items-center justify-center transition-colors"
                        >
                          <ArrowDown className="w-3.5 h-3.5" />
                        </button>
                      </div>
                      <div className="space-y-1 min-w-0">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <p className="text-sm font-bold text-white truncate">{p.title}</p>
                          {p.isOtoshidama && (
                            <span className="px-1.5 py-0.5 rounded bg-red-700 border border-amber-300/80 text-[10px] font-black text-amber-100 leading-none shrink-0">
                              お年玉
                            </span>
                          )}
                          {p.winVideoUrl && (
                            <span className="px-1.5 py-0.5 rounded bg-violet-700/80 border border-violet-300/50 text-[10px] font-bold text-violet-100 leading-none shrink-0 inline-flex items-center gap-0.5">
                              <Video className="w-2.5 h-2.5" />
                              動画
                            </span>
                          )}
                        </div>
                        <p className="text-zinc-400 tabular-nums">
                          {p.category} · 在庫 {p.stock} {p.sizeText ? `· ${p.sizeText}` : ''}
                        </p>
                        <div className="flex flex-wrap gap-x-3 gap-y-0.5 text-[11px] tabular-nums">
                          <span className="text-zinc-300">
                            ブース: <strong className={linkedBooth ? 'text-emerald-400' : 'text-zinc-400'}>{linkedBooth ? `${linkedBooth.name} (${linkedBooth.code})` : '未指定'}</strong>
                          </span>
                          <span className="text-violet-300">
                            料金: <strong>{typeof p.priceCoins === 'number' ? `${p.priceCoins} LP` : 'ブース標準'}</strong>
                          </span>
                          <span className="text-amber-300">
                            獲得時:{' '}
                            <strong>
                              {typeof p.winRewardPoints === 'number'
                                ? (() => {
                                    const r = getPrizeRewardRange(p, 0);
                                    return `+${formatRewardRange(r)} LP${r.isRange ? '（ランダム）' : ''}`;
                                  })()
                                : '全体設定'}
                            </strong>
                          </span>
                          {p.prizeType === 'item' && p.rewardItemId && (
                            <span className="text-emerald-300">
                              付与アイテム: <strong>{items.find((i) => i.id === p.rewardItemId)?.name || p.rewardItemId}</strong>
                            </span>
                          )}
                          {p.prizeType === 'character' && p.rewardCharacterId && (
                            <span className="text-sky-300">
                              解放キャラ: <strong>{characters.find((c) => c.id === p.rewardCharacterId)?.name || p.rewardCharacterId}</strong>
                            </span>
                          )}
                        </div>
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() =>
                          handleTestPrizeWin({
                            prizeName: p.title,
                            boothId: p.boothId,
                            rewardPoints: getPrizeRewardRange(p, settings?.winRewardPoints ?? 100).min,
                            isOtoshidama: p.isOtoshidama,
                            winVideoUrl: p.winVideoUrl,
                          })
                        }
                        className="min-h-[36px] px-2.5 rounded-lg bg-[#2f2f3b] hover:bg-[#3a3a48] border border-amber-400/25 text-amber-200 font-semibold inline-flex items-center gap-1"
                        title="テスト獲得画面を表示"
                      >
                        <Play className="w-3.5 h-3.5" />
                        テスト
                      </button>
                      <button
                        type="button"
                        onClick={() => openEditPrize(p)}
                        className="min-h-[36px] px-3 rounded-lg bg-[#2f2f3b] hover:bg-[#3a3a48] text-zinc-100 font-semibold inline-flex items-center gap-1"
                      >
                        <Pencil className="w-3.5 h-3.5" />
                        編集
                      </button>
                      <button
                        type="button"
                        onClick={() => deleteDoc(doc(db, 'prizes', p.id)).then(() => showToast('景品を削除しました。', 'info'))}
                        className="p-2 rounded-lg text-zinc-400 hover:text-red-300 hover:bg-red-500/15"
                        aria-label="削除"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>
      )}

      {/* Items Tab */}
      {tab === 'items' && (
        <AdminItemsTab items={items} booths={booths} users={users} showToast={showToast} />
      )}

      {/* Characters Tab */}
      {tab === 'characters' && (
        <AdminCharactersTab characters={characters} users={users} showToast={showToast} />
      )}

      {/* Users & Coin Grant Tab */}
      {tab === 'users' && (() => {
        const guestIdsSeen = new Set(guests.map((g) => g.uid));
        type UnifiedRow =
          | { kind: 'member'; uid: string; displayName: string; email?: string; shortId: string; coins: number; freeCoins: number; paidCoins: number; totalPlays: number; totalWins: number; lastCompensationId?: string; memberRef: UserProfile }
          | { kind: 'guest'; uid: string; displayName: string; email?: string; shortId: string; coins: number; freeCoins: number; paidCoins: number; totalPlays: number; totalWins: number; lastCompensationId?: string; lastSeenAt?: number }
          | { kind: 'guest_history'; uid: string; displayName: string; email?: string; shortId: string; coins: number; freeCoins: number; paidCoins: number; totalPlays: number; totalWins: number; lastCompensationId?: string; lastSeenAt?: number };

        const memberRows: UnifiedRow[] = users.map((u) => ({
          kind: 'member',
          uid: u.uid,
          displayName: u.displayName,
          email: u.email,
          shortId: u.shortId,
          coins: u.coins,
          freeCoins: u.freeCoins,
          paidCoins: u.paidCoins,
          totalPlays: u.totalPlays || 0,
          totalWins: u.totalWins || 0,
          lastCompensationId: u.lastCompensationId,
          memberRef: u,
        }));
        const guestRows: UnifiedRow[] = guests.map((g) => ({
          kind: 'guest',
          uid: g.uid,
          displayName: g.displayName,
          shortId: g.uid.replace(/^guest_/, '').slice(0, 6).toUpperCase(),
          coins: g.coins,
          freeCoins: g.freeCoins,
          paidCoins: g.paidCoins,
          totalPlays: g.totalPlays || 0,
          totalWins: g.totalWins || 0,
          lastCompensationId: g.lastCompensationId,
          lastSeenAt: g.lastSeenAt || g.updatedAt?.toMillis?.() || 0,
        }));
        const historyGuestRows: UnifiedRow[] = historicalGuestRankings
          .filter((r) => !guestIdsSeen.has(r.uid))
          .map((r) => ({
            kind: 'guest_history',
            uid: r.uid,
            displayName: r.displayName,
            shortId: r.uid.replace(/^guest_/, '').slice(0, 6).toUpperCase(),
            coins: 0,
            freeCoins: 0,
            paidCoins: 0,
            totalPlays: 0,
            totalWins: r.totalWins || 0,
            lastSeenAt: r.updatedAt?.toMillis?.() || 0,
          }));
        const allRows: UnifiedRow[] = [...memberRows, ...guestRows, ...historyGuestRows];
        const totalGuestCount = guestRows.length + historyGuestRows.length;
        const kw = userSearch.trim().toLowerCase();
        const filteredRows = allRows.filter((row) => {
          if (userTypeFilter === 'member' && row.kind !== 'member') return false;
          if (userTypeFilter === 'guest' && row.kind === 'member') return false;
          if (!kw) return true;
          return (
            (row.displayName || '').toLowerCase().includes(kw) ||
            (row.email || '').toLowerCase().includes(kw) ||
            (row.shortId || '').toLowerCase().includes(kw) ||
            row.uid.toLowerCase().includes(kw)
          );
        });

        return (
          <div className="grid grid-cols-1 lg:grid-cols-[360px_minmax(0,1fr)] gap-5">
            <form onSubmit={handleGrantCoins} className="order-2 lg:order-1 bg-[#23232b] border border-white/10 rounded-2xl p-4 space-y-3 text-xs h-fit">
              <h2 className="text-sm font-bold text-white flex items-center gap-1.5">
                <Coins className="w-4 h-4 text-violet-400" />
                ユーザーへのコイン付与・調整
              </h2>
              <label className="block space-y-1">
                <span className="text-zinc-300">対象ユーザー（会員・ゲスト）</span>
                <select
                  value={grantUid}
                  onChange={(e) => setGrantUid(e.target.value)}
                  required
                  className="w-full min-h-[40px] px-3 rounded-xl bg-[#18181f] border border-white/10 text-white"
                >
                  <option value="">選択してください</option>
                  {allRows.map((u) => (
                    <option key={u.uid} value={u.uid}>
                      {u.kind === 'member' ? '[会員]' : '[ゲスト]'} {u.displayName} ({u.shortId})
                      {u.kind === 'guest_history' ? ' — 履歴のみ' : ` — ${u.coins.toLocaleString()} LP`}
                    </option>
                  ))}
                </select>
              </label>
              <div className="grid grid-cols-2 gap-2.5">
                <label className="space-y-1">
                  <span className="text-zinc-300">種別</span>
                  <select
                    value={grantKind}
                    onChange={(e) => setGrantKind(e.target.value as 'free' | 'paid')}
                    className="w-full min-h-[40px] px-3 rounded-xl bg-[#18181f] border border-white/10 text-white"
                  >
                    <option value="free">無償LP</option>
                    <option value="paid">有償LP</option>
                  </select>
                </label>
                <label className="space-y-1">
                  <span className="text-zinc-300">増減数（LP）</span>
                  <input
                    type="number"
                    value={grantAmount}
                    onChange={(e) => setGrantAmount(Number(e.target.value))}
                    required
                    className="w-full min-h-[40px] px-3 rounded-xl bg-[#18181f] border border-white/10 text-white tabular-nums"
                  />
                </label>
              </div>
              <label className="block space-y-1">
                <span className="text-zinc-300">理由</span>
                <input
                  value={grantReason}
                  onChange={(e) => setGrantReason(e.target.value)}
                  className="w-full min-h-[40px] px-3 rounded-xl bg-[#18181f] border border-white/10 text-white"
                />
              </label>
              <button type="submit" className="w-full min-h-[44px] rounded-xl bg-violet-600 hover:bg-violet-500 text-white font-semibold">
                {grantUid.startsWith('guest_') ? 'ゲストへ付与を予約' : 'コイン残高を更新'}
              </button>
              {grantUid.startsWith('guest_') && (
                <p className="text-[11px] text-amber-200/90 leading-relaxed">
                  ゲストユーザーへの付与は、対象端末が次にサイトを開くか再読み込みしたタイミングで自動反映されます。
                </p>
              )}
            </form>

            <div className="order-1 lg:order-2 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-sm font-bold text-white flex items-center gap-1.5">
                  <Users className="w-4 h-4 text-violet-400" />
                  ユーザー一覧（全{allRows.length}人 / 会員{memberRows.length}・ゲスト{totalGuestCount}）
                </h2>
                <input
                  type="search"
                  value={userSearch}
                  onChange={(e) => setUserSearch(e.target.value)}
                  placeholder="名前・ID・メールで検索"
                  className="min-h-[36px] px-3 rounded-lg bg-[#23232b] border border-white/10 text-xs text-white placeholder:text-zinc-500 focus:outline-none focus:border-violet-500"
                />
              </div>

              <div className="flex flex-wrap items-center gap-2 text-xs">
                {(
                  [
                    { id: 'all', label: `すべて (${allRows.length})` },
                    { id: 'member', label: `会員 (${memberRows.length})` },
                    { id: 'guest', label: `ゲスト (${totalGuestCount})` },
                  ] as const
                ).map((f) => (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() => setUserTypeFilter(f.id)}
                    className={`min-h-[32px] px-3 rounded-lg font-semibold transition-colors ${
                      userTypeFilter === f.id
                        ? 'bg-violet-600 text-white'
                        : 'bg-[#23232b] border border-white/10 text-zinc-300 hover:bg-white/10'
                    }`}
                  >
                    {f.label}
                  </button>
                ))}
              </div>

              {usersError && (
                <p className="text-xs text-red-300 bg-red-500/10 border border-red-500/30 rounded-xl p-3">
                  {usersError}
                </p>
              )}

              {filteredRows.length === 0 && !usersError ? (
                <div className="bg-[#23232b] border border-white/10 rounded-xl p-6 text-center text-xs text-zinc-400">
                  該当するユーザーはまだいません。
                </div>
              ) : (
                <div className="space-y-2.5">
                  {filteredRows.map((u) => {
                    const isMember = u.kind === 'member';
                    const hasBroadcaster = isMember && broadcasterIds.has(u.uid);
                    const hasComp = u.lastCompensationId === APOLOGY_COMPENSATION_ID;
                    return (
                      <div key={u.uid} className="bg-[#23232b] border border-white/10 rounded-xl p-3.5 flex flex-wrap items-center justify-between gap-3 text-xs">
                        <div className="min-w-0 flex-1 space-y-0.5">
                          <p className="font-bold text-white flex flex-wrap items-center gap-2">
                            <Users className={`w-3.5 h-3.5 shrink-0 ${isMember ? 'text-violet-400' : 'text-amber-300'}`} />
                            <span className="truncate">{u.displayName}</span>
                            <span className="font-mono text-zinc-500">{u.shortId}</span>
                            <span
                              className={`text-[10px] font-semibold px-1.5 py-0.5 rounded ${
                                u.kind === 'member'
                                  ? 'bg-violet-500/20 text-violet-200'
                                  : u.kind === 'guest'
                                    ? 'bg-amber-500/20 text-amber-200'
                                    : 'bg-zinc-600/40 text-zinc-300'
                              }`}
                            >
                              {u.kind === 'member' ? '会員' : u.kind === 'guest' ? 'ゲスト' : 'ゲスト（履歴）'}
                            </span>
                            {hasComp && (
                              <span className="text-[10px] font-semibold text-emerald-300 bg-emerald-500/15 px-1.5 py-0.5 rounded">
                                お詫び補填済
                              </span>
                            )}
                            {hasBroadcaster && (
                              <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-emerald-300">
                                <Video className="w-3 h-3" />
                                配信権限あり
                              </span>
                            )}
                          </p>
                          <p className="text-zinc-400 truncate">
                            {isMember
                              ? u.email
                              : u.kind === 'guest'
                                ? `ID: ${u.uid} ・ 獲得 ${u.totalWins} 回${u.lastSeenAt ? ` ・ 最終更新 ${new Date(u.lastSeenAt).toLocaleString('ja-JP')}` : ''}`
                                : `ID: ${u.uid} ・ 獲得 ${u.totalWins} 回（ランキング履歴）`}
                          </p>
                        </div>
                        <div className="flex items-center gap-3 shrink-0">
                          {isMember && (
                            <button
                              type="button"
                              disabled={togglingBroadcasterUid === u.uid}
                              onClick={() => handleToggleBroadcaster(u.memberRef)}
                              className={`min-h-[36px] px-3 rounded-lg text-[11px] font-semibold inline-flex items-center gap-1.5 transition-colors disabled:opacity-50 whitespace-nowrap ${
                                hasBroadcaster
                                  ? 'bg-emerald-500/15 hover:bg-red-500/20 text-emerald-300 hover:text-red-300 border border-emerald-500/30 hover:border-red-500/30'
                                  : 'bg-[#2f2f3b] hover:bg-violet-600 text-zinc-200 hover:text-white border border-white/10'
                              }`}
                            >
                              <Video className="w-3.5 h-3.5" />
                              {hasBroadcaster ? '配信権限を解除' : '配信権限を付与'}
                            </button>
                          )}
                          <div className="text-right tabular-nums">
                            {u.kind === 'guest_history' ? (
                              <p className="text-[11px] text-zinc-400">残高同期待ち</p>
                            ) : (
                              <>
                                <p className="font-mono font-bold text-violet-300">{u.coins.toLocaleString()} LP</p>
                                <p className="text-[10px] text-zinc-500">有償:{u.paidCoins.toLocaleString()} / 無償:{u.freeCoins.toLocaleString()}</p>
                              </>
                            )}
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        );
      })()}

      {/* Support Requests Tab */}
      {tab === 'support' && (
        <div className="space-y-3">
          <h2 className="text-sm font-bold text-white flex items-center gap-1.5">
            <MessageSquareWarning className="w-4 h-4 text-violet-400" />
            サポート依頼（未対応 {openSupportCount} 件）
          </h2>

          {supportRequests.length === 0 ? (
            <div className="bg-[#23232b] border border-white/10 rounded-xl p-6 text-center text-xs text-zinc-400">
              サポート依頼はまだありません。
            </div>
          ) : (
            <div className="space-y-2.5">
              {supportRequests.map((req) => {
                const statusMeta = getSupportStatusMeta(req.status);
                const isResolved = statusMeta.value === 'resolved';
                return (
                  <div key={req.id} className="bg-[#23232b] border border-white/10 rounded-xl p-4 space-y-2.5 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-bold text-white">{getSupportTypeLabel(req.type)}</span>
                        <span className={`px-2 py-0.5 rounded-md border text-[10px] font-semibold ${statusMeta.badgeClass}`}>
                          {statusMeta.label}
                        </span>
                      </div>
                      <span className="text-[11px] text-zinc-500 tabular-nums">
                        {req.createdAt?.toDate ? req.createdAt.toDate().toLocaleString('ja-JP') : '--'}
                      </span>
                    </div>
                    <div className="flex flex-wrap gap-x-4 gap-y-1 text-zinc-300">
                      <span>ユーザー: {req.displayName}</span>
                      <span>ブース: {req.boothName}</span>
                      {req.prizeName && <span>景品: {req.prizeName}</span>}
                    </div>
                    {req.note && (
                      <p className="text-zinc-300 bg-[#18181f] border border-white/5 rounded-lg p-2.5 whitespace-pre-wrap">
                        {req.note}
                      </p>
                    )}
                    <div className="flex flex-wrap items-center gap-2 pt-1">
                      {!isResolved && req.type === 'win_judgment' && (
                        <button
                          type="button"
                          onClick={() => handleConfirmWin(req)}
                          className="min-h-[36px] px-3 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-semibold inline-flex items-center gap-1"
                        >
                          <Trophy className="w-3.5 h-3.5" />
                          獲得確定
                        </button>
                      )}
                      {SUPPORT_STATUS_OPTIONS.map((opt) => {
                        const active = statusMeta.value === opt.value;
                        return (
                          <button
                            key={opt.value}
                            type="button"
                            disabled={active}
                            onClick={() => handleUpdateSupportStatus(req, opt.value)}
                            className={`min-h-[36px] px-2.5 rounded-lg border text-[11px] font-semibold transition-colors ${
                              active
                                ? opt.activeButtonClass
                                : 'bg-[#2f2f3b] hover:bg-[#3a3a48] border-white/10 text-zinc-200'
                            }`}
                          >
                            {opt.label}
                          </button>
                        );
                      })}
                      <button
                        type="button"
                        onClick={() => deleteDoc(doc(db, 'supportRequests', req.id)).then(() => showToast('サポート依頼を削除しました。', 'info'))}
                        className="ml-auto p-2 text-zinc-400 hover:text-red-300"
                        aria-label="削除"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Notices Tab */}
      {tab === 'notices' && (
        <div className="grid grid-cols-1 lg:grid-cols-[360px_minmax(0,1fr)] gap-5">
          <form onSubmit={handleCreateNotice} className="bg-[#23232b] border border-white/10 rounded-2xl p-4 space-y-3 text-xs h-fit">
            <h2 className="text-sm font-bold text-white">お知らせ作成・公開</h2>
            <label className="block space-y-1">
              <span className="text-zinc-300">種別</span>
              <select value={nCat} onChange={(e) => setNCat(e.target.value as NoticeCategory)} className="w-full min-h-[40px] px-3 rounded-xl bg-[#18181f] border border-white/10 text-white">
                <option value="info">告知</option>
                <option value="event">イベント</option>
                <option value="maintenance">メンテナンス</option>
                <option value="prize">景品情報</option>
              </select>
            </label>
            <label className="block space-y-1">
              <span className="text-zinc-300">タイトル</span>
              <input value={nTitle} onChange={(e) => setNTitle(e.target.value)} required className="w-full min-h-[40px] px-3 rounded-xl bg-[#18181f] border border-white/10 text-white" />
            </label>
            <label className="block space-y-1">
              <span className="text-zinc-300">本文</span>
              <textarea value={nBody} onChange={(e) => setNBody(e.target.value)} required rows={4} className="w-full p-2.5 rounded-xl bg-[#18181f] border border-white/10 text-white" />
            </label>
            <button type="submit" className="w-full min-h-[44px] rounded-xl bg-violet-600 hover:bg-violet-500 text-white font-semibold">
              公開する
            </button>
          </form>

          <div className="space-y-3">
            {notices.map((n) => (
              <div key={n.id} className="bg-[#23232b] border border-white/10 rounded-xl p-4 flex items-start justify-between gap-3 text-xs">
                <div className="space-y-1">
                  <p className="text-sm font-bold text-white">{n.title}</p>
                  <p className="text-zinc-400 line-clamp-2">{n.body}</p>
                </div>
                <button
                  type="button"
                  onClick={() => deleteDoc(doc(db, 'notices', n.id)).then(() => showToast('お知らせを削除しました。', 'info'))}
                  className="p-2 text-zinc-400 hover:text-red-300"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Relay Hardware Test & Direct ESP32 Manual Control Tab (Camera-free, Server-side MQTT Secrets) */}
      {tab === 'relay' && (
        <div className="space-y-4">
          <div className="bg-[#23232b] border border-white/10 rounded-2xl p-5 space-y-4 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-sm font-bold text-white flex items-center gap-2">
                <Cpu className="w-4 h-4 text-violet-400" />
                ESP32 手動操作・MQTT状態（カメラ不要）
              </h2>
              <span className={mqttStatus.esp32Status === 'ONLINE' ? 'text-emerald-400 font-semibold' : 'text-red-400 font-semibold'}>
                ESP32: {mqttStatus.esp32Status} / 遅延: {mqttStatus.latencyText}
              </span>
            </div>

            <p className="text-zinc-400 leading-relaxed">
              カメラ映像なしでもESP32実機を直接操作できます。MQTT認証情報はサーバー側Secrets（<code className="text-violet-300">MQTT_USERNAME</code> / <code className="text-violet-300">MQTT_PASSWORD</code>）で管理されています。安全のため移動信号は最大10秒で自動OFFされます。
            </p>

            <div className="bg-[#18181f] border border-white/10 rounded-xl p-3 font-mono text-[11px] space-y-1 text-zinc-300">
              <p>Secrets設定: <span className={mqttStatus.credentialsConfigured ? 'text-emerald-400' : 'text-red-400'}>{mqttStatus.credentialsConfigured ? '設定済み' : '未設定'}</span></p>
              <p>ブローカー状態: <span className={mqttStatus.brokerState === 'connected' ? 'text-emerald-400' : 'text-amber-300'}>{mqttStatus.brokerState}</span></p>
              <p>制御トピック: {mqttStatus.controlTopic}</p>
              <p>状態トピック: {mqttStatus.statusTopic}</p>
              <p>最終受信: {mqttStatus.lastStatusText || 'なし'}</p>
              <p>最終送信: {mqttStatus.lastCommandSent || 'なし'}</p>
              <p>
                手動ハートビート:{' '}
                <span className={mqttStatus.adminManualHeartbeatActive ? 'text-emerald-400 font-semibold' : 'text-zinc-400'}>
                  {mqttStatus.adminManualHeartbeatActive ? '送信中（自動停止タイマー付き）' : '停止中'}
                </span>
              </p>
            </div>

            <div className="flex flex-wrap gap-2 items-center">
              <select
                value={testBoothId}
                onChange={(e) => setTestBoothId(e.target.value)}
                className="min-h-[40px] px-3 rounded-xl bg-[#18181f] border border-white/10 text-white"
              >
                {booths.length === 0 ? <option value="">ブース未登録</option> : booths.map((b) => <option key={b.id} value={b.id}>{b.code} — {b.name}</option>)}
              </select>
              <button
                type="button"
                onClick={async () => {
                  const r = await mqttRef.current?.triggerReconnect();
                  if (!r?.ok) showToast(r?.error || '再接続できませんでした。', 'error');
                  else showToast('サーバーMQTTの再接続を実行しました。', 'info');
                }}
                className="min-h-[40px] px-4 rounded-xl bg-violet-600 hover:bg-violet-500 text-white font-semibold"
              >
                MQTT再接続
              </button>
              <button
                type="button"
                disabled={mqttStatus.brokerState !== 'connected'}
                onClick={() => {
                  if (pulseTimerRef.current !== null) {
                    window.clearTimeout(pulseTimerRef.current);
                    pulseTimerRef.current = null;
                  }
                  adminHoldDirRef.current = null;
                  setAdminHoldDir(null);
                  setAdminCtrlBusy(false);
                  void runAdminControl('STOP');
                }}
                className="min-h-[40px] px-4 rounded-xl bg-red-600/25 border border-red-500/40 text-red-200 font-semibold disabled:opacity-40 flex items-center gap-1.5"
              >
                <Square className="w-3.5 h-3.5 fill-current" />
                緊急停止（STOP）
              </button>
            </div>
          </div>

          {/* Direct ESP32 Manual Control Deck */}
          <div className="bg-[#23232b] border border-violet-500/30 rounded-2xl p-5 space-y-4 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-bold text-white flex items-center gap-2">
                <Gamepad2 className="w-4 h-4 text-violet-400" />
                ダイレクト操作コントローラー
              </h3>
              <span
                className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold border ${
                  mqttStatus.sessionActive
                    ? 'bg-amber-500/15 border-amber-500/30 text-amber-200'
                    : mqttStatus.brokerState === 'connected'
                      ? 'bg-emerald-500/15 border-emerald-500/30 text-emerald-300'
                      : 'bg-zinc-700/40 border-white/10 text-zinc-400'
                }`}
              >
                {mqttStatus.sessionActive
                  ? 'プレイヤー操作中（STOPのみ可）'
                  : mqttStatus.brokerState === 'connected'
                    ? '操作可能'
                    : 'ブローカー未接続'}
              </span>
            </div>

            {mqttStatus.esp32Status === 'OFFLINE' && mqttStatus.brokerState === 'connected' && (
              <div className="bg-amber-500/10 border border-amber-500/30 rounded-xl px-3 py-2 text-[11px] text-amber-200">
                ※ 現在ESP32の状態通知は OFFLINE ですが、デバッグ用にコマンドは直接送信できます。
              </div>
            )}

            {/* Start & Heartbeat */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <button
                type="button"
                disabled={mqttStatus.brokerState !== 'connected' || mqttStatus.sessionActive}
                onClick={() => void runAdminControl('START')}
                className="min-h-[48px] px-4 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-sm disabled:opacity-40 flex items-center justify-center gap-2 transition-colors"
              >
                <Play className="w-4 h-4 fill-current" />
                開始（START）
              </button>
              <button
                type="button"
                disabled={mqttStatus.brokerState !== 'connected' || mqttStatus.sessionActive}
                onClick={() =>
                  void runAdminControl('HEARTBEAT', {
                    keepHeartbeat: !mqttStatus.adminManualHeartbeatActive,
                  })
                }
                className={`min-h-[48px] px-4 rounded-xl border font-semibold text-xs disabled:opacity-40 flex items-center justify-center gap-2 transition-colors ${
                  mqttStatus.adminManualHeartbeatActive
                    ? 'bg-violet-600/30 border-violet-400 text-violet-100'
                    : 'bg-[#18181f] border-white/15 text-zinc-200 hover:bg-white/5'
                }`}
              >
                <Radio className={`w-4 h-4 ${mqttStatus.adminManualHeartbeatActive ? 'animate-pulse text-emerald-400' : 'text-zinc-400'}`} />
                {mqttStatus.adminManualHeartbeatActive ? 'HEARTBEAT停止' : 'HEARTBEAT連続送信'}
              </button>
            </div>

            {/* Hold-to-Move + Drop Controls */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <button
                type="button"
                disabled={mqttStatus.brokerState !== 'connected' || mqttStatus.sessionActive}
                onPointerDown={(e) => {
                  e.preventDefault();
                  handleAdminHoldStart('RIGHT');
                }}
                onPointerUp={() => handleAdminHoldEnd('RIGHT')}
                onPointerCancel={() => handleAdminHoldEnd('RIGHT')}
                onPointerLeave={() => handleAdminHoldEnd('RIGHT')}
                onContextMenu={(e) => e.preventDefault()}
                className={`min-h-[84px] px-4 rounded-2xl border-2 font-bold text-base touch-none select-none disabled:opacity-40 flex flex-col items-center justify-center gap-1 transition-all ${
                  adminHoldDir === 'RIGHT' || mqttStatus.adminManualMoving === 'RIGHT'
                    ? 'bg-sky-500 border-sky-300 text-white scale-[0.98]'
                    : 'bg-sky-600/20 border-sky-500/40 text-sky-100 hover:bg-sky-600/30'
                }`}
              >
                <ArrowRight className="w-6 h-6" />
                <span>右（長押し）</span>
                <span className="text-[10px] font-mono opacity-80">RIGHT_ON / OFF</span>
              </button>

              <button
                type="button"
                disabled={mqttStatus.brokerState !== 'connected' || mqttStatus.sessionActive}
                onPointerDown={(e) => {
                  e.preventDefault();
                  handleAdminHoldStart('BACK');
                }}
                onPointerUp={() => handleAdminHoldEnd('BACK')}
                onPointerCancel={() => handleAdminHoldEnd('BACK')}
                onPointerLeave={() => handleAdminHoldEnd('BACK')}
                onContextMenu={(e) => e.preventDefault()}
                className={`min-h-[84px] px-4 rounded-2xl border-2 font-bold text-base touch-none select-none disabled:opacity-40 flex flex-col items-center justify-center gap-1 transition-all ${
                  adminHoldDir === 'BACK' || mqttStatus.adminManualMoving === 'BACK'
                    ? 'bg-indigo-500 border-indigo-300 text-white scale-[0.98]'
                    : 'bg-indigo-600/20 border-indigo-500/40 text-indigo-100 hover:bg-indigo-600/30'
                }`}
              >
                <ArrowUp className="w-6 h-6" />
                <span>奥（長押し）</span>
                <span className="text-[10px] font-mono opacity-80">BACK_ON / OFF</span>
              </button>

              <button
                type="button"
                disabled={mqttStatus.brokerState !== 'connected' || mqttStatus.sessionActive}
                onClick={() => void runAdminControl('DROP')}
                className="min-h-[84px] px-4 rounded-2xl border-2 bg-amber-600/20 border-amber-500/40 hover:bg-amber-600/30 text-amber-100 font-bold text-base disabled:opacity-40 flex flex-col items-center justify-center gap-1 transition-all active:scale-[0.98]"
              >
                <ArrowDown className="w-6 h-6" />
                <span>下・下降</span>
                <span className="text-[10px] font-mono opacity-80">BACK_OFF送信</span>
              </button>
            </div>

            {/* 0.5s pulse tests & manual OFF safety buttons */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-1">
              <button
                type="button"
                disabled={mqttStatus.brokerState !== 'connected' || mqttStatus.sessionActive || adminCtrlBusy}
                onClick={() => void handleAdminPulse('RIGHT', 500)}
                className="min-h-[40px] px-3 rounded-xl bg-[#18181f] border border-white/10 hover:bg-white/5 text-zinc-200 font-semibold disabled:opacity-40"
              >
                右 0.5秒送り
              </button>
              <button
                type="button"
                disabled={mqttStatus.brokerState !== 'connected' || mqttStatus.sessionActive || adminCtrlBusy}
                onClick={() => void handleAdminPulse('BACK', 500)}
                className="min-h-[40px] px-3 rounded-xl bg-[#18181f] border border-white/10 hover:bg-white/5 text-zinc-200 font-semibold disabled:opacity-40"
              >
                奥 0.5秒送り
              </button>
              <button
                type="button"
                disabled={mqttStatus.brokerState !== 'connected' || mqttStatus.sessionActive}
                onClick={() => {
                  adminHoldDirRef.current = null;
                  setAdminHoldDir(null);
                  void runAdminControl('RIGHT_OFF', { silent: true });
                }}
                className="min-h-[40px] px-3 rounded-xl bg-[#18181f] border border-white/10 hover:bg-white/5 text-zinc-300 font-mono text-[11px] disabled:opacity-40"
              >
                RIGHT_OFF
              </button>
              <button
                type="button"
                disabled={mqttStatus.brokerState !== 'connected' || mqttStatus.sessionActive}
                onClick={() => {
                  adminHoldDirRef.current = null;
                  setAdminHoldDir(null);
                  void runAdminControl('BACK_OFF', { silent: true });
                }}
                className="min-h-[40px] px-3 rounded-xl bg-[#18181f] border border-white/10 hover:bg-white/5 text-zinc-300 font-mono text-[11px] disabled:opacity-40"
              >
                BACK_OFF
              </button>
            </div>

            {/* Big Emergency Stop + Last Action */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pt-2 border-t border-white/10">
              <div className="text-[11px] text-zinc-400 font-mono">
                {adminLastAction ? `直近操作: ${adminLastAction}` : '直近操作: なし'}
              </div>
              <button
                type="button"
                disabled={mqttStatus.brokerState !== 'connected'}
                onClick={() => {
                  if (pulseTimerRef.current !== null) {
                    window.clearTimeout(pulseTimerRef.current);
                    pulseTimerRef.current = null;
                  }
                  adminHoldDirRef.current = null;
                  setAdminHoldDir(null);
                  setAdminCtrlBusy(false);
                  void runAdminControl('STOP');
                }}
                className="min-h-[44px] px-5 rounded-xl bg-red-600 hover:bg-red-500 text-white font-bold text-xs disabled:opacity-40 flex items-center justify-center gap-1.5"
              >
                <OctagonAlert className="w-4 h-4" />
                停止 / リセット（STOP）
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Seasonal Site Design Tab */}
      {tab === 'design' && (
        <AdminDesignTab settings={settings} showToast={showToast} />
      )}

      {/* Global Settings Tab */}
      {tab === 'settings' && (
        <form onSubmit={handleSaveSettings} className="max-w-xl bg-[#23232b] border border-white/10 rounded-2xl p-5 space-y-4 text-xs">
          <h2 className="text-sm font-bold text-white">全体設定（公開可能な非機密情報のみ保存）</h2>
          <label className="flex items-center gap-2.5 cursor-pointer">
            <input
              type="checkbox"
              checked={sMaintenance}
              onChange={(e) => setSMaintenance(e.target.checked)}
              className="w-4 h-4 accent-violet-600"
            />
            <span className="font-semibold text-zinc-200">全体メンテナンスモードを有効にする</span>
          </label>
          <label className="block space-y-1">
            <span className="text-zinc-300">メンテナンスメッセージ</span>
            <input value={sMaintMsg} onChange={(e) => setSMaintMsg(e.target.value)} className="w-full min-h-[40px] px-3 rounded-xl bg-[#18181f] border border-white/10 text-white" />
          </label>
          <label className="flex items-center gap-2.5 cursor-pointer pt-1">
            <input
              type="checkbox"
              checked={sRegistrationClosed}
              onChange={(e) => setSRegistrationClosed(e.target.checked)}
              className="w-4 h-4 accent-amber-500"
            />
            <span className="font-semibold text-zinc-200">
              新規会員登録を停止する（既存アカウントのログインは可能）
            </span>
          </label>
          <label className="block space-y-1">
            <span className="text-zinc-300">既定MQTT Broker WebSocket URL（パスワードは入れないこと）</span>
            <input type="url" value={sWssUrl} onChange={(e) => setSWssUrl(e.target.value)} placeholder="wss://xxxxx.s1.eu.hivemq.cloud:8884/mqtt" className="w-full min-h-[40px] px-3 rounded-xl bg-[#18181f] border border-white/10 text-white" />
          </label>
          <label className="block space-y-1">
            <span className="text-zinc-300">MQTTトピックルート</span>
            <input value={sTopicRoot} onChange={(e) => setSTopicRoot(e.target.value)} className="w-full min-h-[40px] px-3 rounded-xl bg-[#18181f] border border-white/10 text-white font-mono" />
          </label>
          <label className="block space-y-1">
            <span className="text-zinc-300">WebRTC STUN/TURN URL（カンマ区切り）</span>
            <input value={sStunUrls} onChange={(e) => setSStunUrls(e.target.value)} className="w-full min-h-[40px] px-3 rounded-xl bg-[#18181f] border border-white/10 text-white font-mono" />
          </label>
          <div className="grid grid-cols-2 gap-3">
            <label className="space-y-1">
              <span className="text-zinc-300">標準制限時間（秒）</span>
              <input type="number" min={15} max={180} value={sDefaultTurn} onChange={(e) => setSDefaultTurn(Number(e.target.value))} className="w-full min-h-[40px] px-3 rounded-xl bg-[#18181f] border border-white/10 text-white tabular-nums" />
            </label>
            <label className="space-y-1">
              <span className="text-zinc-300">標準最大移動時間（ms）</span>
              <input type="number" min={500} max={15000} value={sDefaultMaxMove} onChange={(e) => setSDefaultMaxMove(Number(e.target.value))} className="w-full min-h-[40px] px-3 rounded-xl bg-[#18181f] border border-white/10 text-white tabular-nums" />
            </label>
          </div>
          <label className="block space-y-1">
            <span className="text-zinc-300">獲得時に付与するLP</span>
            <input type="number" min={0} max={100000} value={sWinRewardPoints} onChange={(e) => setSWinRewardPoints(Number(e.target.value))} className="w-full min-h-[40px] px-3 rounded-xl bg-[#18181f] border border-white/10 text-white font-mono tabular-nums" />
            <span className="text-[11px] text-zinc-400 block">
              配信アカウントが「獲得」を押した際にプレイヤーへ付与されるLP（プレイ可能）です（0〜100000）。
            </span>
          </label>
          <button type="submit" className="w-full min-h-[44px] rounded-xl bg-violet-600 hover:bg-violet-500 text-white font-semibold">
            設定を保存
          </button>
        </form>
      )}

      {priceEditBooth && (
        <div className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4">
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              const nextPrice = Math.max(0, Math.min(100000, Math.round(priceEditValue)));
              const nextConsec = Math.min(Math.max(1, Math.round(editMaxConsecutive)), 10);
              const nextAssist = Math.min(Math.max(0, Math.round(editAssistTarget)), 100);
              await updateBoothField(
                priceEditBooth.id,
                {
                  priceCoins: nextPrice,
                  maxConsecutivePlays: nextConsec,
                  assistTargetCount: nextAssist,
                  assistMode: editAssistMode,
                },
                `${priceEditBooth.name} の設定を更新しました（${nextPrice} LP / 連続${nextConsec}回 / アシスト${
                  nextAssist > 0 ? `${nextAssist}回・${editAssistMode === 'staff_move' ? '取れやすくアシスト' : '必ず獲得'}` : 'OFF'
                }）。`
              );
              setPriceEditBooth(null);
            }}
            className="w-full max-w-sm bg-[#23232b] border border-white/10 rounded-2xl p-5 space-y-4 text-xs"
          >
            <h3 className="text-sm font-bold text-white">ブース設定変更：{priceEditBooth.name}</h3>
            <label className="block space-y-1">
              <span className="text-zinc-300">1プレイ料金（LP）</span>
              <input
                type="number"
                min={0}
                max={100000}
                value={priceEditValue}
                onChange={(e) => setPriceEditValue(Number(e.target.value))}
                required
                autoFocus
                className="w-full min-h-[44px] px-3 rounded-xl bg-[#18181f] border border-white/10 text-white font-mono text-base tabular-nums"
              />
            </label>
            <div className="grid grid-cols-2 gap-3">
              <label className="space-y-1">
                <span className="text-zinc-300">連続プレイ上限（回）</span>
                <input
                  type="number"
                  min={1}
                  max={10}
                  value={editMaxConsecutive}
                  onChange={(e) => setEditMaxConsecutive(Number(e.target.value))}
                  required
                  className="w-full min-h-[42px] px-3 rounded-xl bg-[#18181f] border border-white/10 text-white font-mono tabular-nums"
                />
              </label>
              <label className="space-y-1">
                <span className="text-zinc-300">アシスト回数（0=OFF）</span>
                <input
                  type="number"
                  min={0}
                  max={100}
                  value={editAssistTarget}
                  onChange={(e) => setEditAssistTarget(Number(e.target.value))}
                  required
                  className="w-full min-h-[42px] px-3 rounded-xl bg-[#18181f] border border-white/10 text-white font-mono tabular-nums"
                />
              </label>
            </div>
            <label className="block space-y-1">
              <span className="text-zinc-300">アシスト方式</span>
              <select
                value={editAssistMode}
                onChange={(e) => setEditAssistMode(e.target.value as AssistMode)}
                className="w-full min-h-[42px] px-3 rounded-xl bg-[#18181f] border border-white/10 text-white"
              >
                <option value="guaranteed_win">貯まると必ず獲得（確定獲得）</option>
                <option value="staff_move">貯まると取れやすくアシスト（取れるまで専用・自力獲得）</option>
              </select>
            </label>
            <p className="text-[11px] text-zinc-400">
              {editAssistMode === 'staff_move'
                ? '指定回数に達すると配信画面へ通知され、景品を獲得するまでその人専用で取れやすくアシストします（自力で獲得）。'
                : '指定回数に達したプレイは、景品が取れなくても自動で確定獲得になります（獲得まで専用）。'}
            </p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setPriceEditBooth(null)}
                className="min-h-[40px] px-4 rounded-xl bg-zinc-700 hover:bg-zinc-600 text-white font-semibold"
              >
                キャンセル
              </button>
              <button
                type="submit"
                className="min-h-[40px] px-5 rounded-xl bg-violet-600 hover:bg-violet-500 text-white font-semibold"
              >
                保存
              </button>
            </div>
          </form>
        </div>
      )}
      {editPrize && (
        <div className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4">
          <form
            onSubmit={handleSaveEditPrize}
            className="w-full max-w-md bg-[#23232b] border border-white/10 rounded-2xl p-5 space-y-4 text-xs"
          >
            <h3 className="text-sm font-bold text-white">景品編集：{editPrize.title}</h3>
            <label className="block space-y-1">
              <span className="text-zinc-300">景品名</span>
              <input
                value={editPrizeTitle}
                onChange={(e) => setEditPrizeTitle(e.target.value)}
                required
                className="w-full min-h-[42px] px-3 rounded-xl bg-[#18181f] border border-white/10 text-white"
              />
            </label>
            <label className="block space-y-1">
              <span className="text-zinc-300">紐づけブース</span>
              <select
                value={editPrizeBoothId}
                onChange={(e) => setEditPrizeBoothId(e.target.value)}
                className="w-full min-h-[42px] px-3 rounded-xl bg-[#18181f] border border-white/10 text-white"
              >
                <option value="">未指定（ブース側の設定を使用）</option>
                {booths.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name} ({b.code})
                  </option>
                ))}
              </select>
            </label>
            <div className="grid grid-cols-2 gap-2.5">
              <label className="space-y-1">
                <span className="text-zinc-300">在庫数</span>
                <input
                  type="number"
                  min={0}
                  value={editPrizeStock}
                  onChange={(e) => setEditPrizeStock(Number(e.target.value))}
                  className="w-full min-h-[42px] px-2.5 rounded-xl bg-[#18181f] border border-white/10 text-white tabular-nums"
                />
              </label>
              <label className="space-y-1">
                <span className="text-zinc-300">料金(LP)</span>
                <input
                  type="number"
                  min={0}
                  max={100000}
                  value={editPrizePrice}
                  onChange={(e) => setEditPrizePrice(e.target.value)}
                  placeholder="ブース標準"
                  className="w-full min-h-[42px] px-2.5 rounded-xl bg-[#18181f] border border-white/10 text-white tabular-nums placeholder:text-zinc-500"
                />
              </label>
            </div>
            <div className="space-y-1">
              <div className="grid grid-cols-2 gap-2.5">
                <label className="space-y-1">
                  <span className="text-zinc-300">獲得時LP（固定 / 下限）</span>
                  <input
                    type="number"
                    min={0}
                    max={100000}
                    value={editPrizeReward}
                    onChange={(e) => setEditPrizeReward(e.target.value)}
                    placeholder="全体設定"
                    className="w-full min-h-[42px] px-2.5 rounded-xl bg-[#18181f] border border-white/10 text-white tabular-nums placeholder:text-zinc-500"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-zinc-300">獲得時LP上限（任意）</span>
                  <input
                    type="number"
                    min={0}
                    max={100000}
                    value={editPrizeRewardMax}
                    onChange={(e) => setEditPrizeRewardMax(e.target.value)}
                    placeholder="例: 200"
                    className="w-full min-h-[42px] px-2.5 rounded-xl bg-[#18181f] border border-white/10 text-white tabular-nums placeholder:text-zinc-500"
                  />
                </label>
              </div>
              <p className="text-[10px] text-zinc-400">
                ※ 上限を下限より大きくすると「下限〜上限」の範囲でランダム付与されます（例: 100 と 200）。
              </p>
            </div>
            <label className="block space-y-1">
              <span className="text-zinc-300">景品画像URL（アイテム・キャラ画像とは別）</span>
              <input
                type="url"
                value={editPrizeImageUrl}
                onChange={(e) => setEditPrizeImageUrl(e.target.value)}
                placeholder="https://..."
                className="w-full min-h-[42px] px-3 rounded-xl bg-[#18181f] border border-white/10 text-white"
              />
            </label>
            <label className="block space-y-1">
              <span className="text-zinc-300">景品タイプ</span>
              <select
                value={editPrizeType}
                onChange={(e) => setEditPrizeType(e.target.value as PrizeType)}
                className="w-full min-h-[42px] px-3 rounded-xl bg-[#18181f] border border-white/10 text-white"
              >
                <option value="physical">通常景品</option>
                <option value="item">アイテム景品</option>
                <option value="character">キャラクター景品（図鑑）</option>
              </select>
            </label>
            {editPrizeType === 'item' && (
              <label className="block space-y-1">
                <span className="text-zinc-300">付与アイテム</span>
                <select
                  value={editPrizeRewardItemId}
                  onChange={(e) => setEditPrizeRewardItemId(e.target.value)}
                  className="w-full min-h-[42px] px-3 rounded-xl bg-[#18181f] border border-white/10 text-white"
                >
                  <option value="">アイテムを選択...</option>
                  {items.map((it) => (
                    <option key={it.id} value={it.id}>
                      {it.name}
                    </option>
                  ))}
                </select>
              </label>
            )}
            {editPrizeType === 'character' && (
              <label className="block space-y-1">
                <span className="text-zinc-300">解放キャラクター</span>
                <select
                  value={editPrizeRewardCharId}
                  onChange={(e) => {
                    const nextId = e.target.value;
                    setEditPrizeRewardCharId(nextId);
                    const ch = characters.find((c) => c.id === nextId);
                    if (ch) {
                      setEditPrizeTitle(ch.name);
                      setEditPrizeImageUrl(ch.imageUrl || '');
                    }
                  }}
                  className="w-full min-h-[42px] px-3 rounded-xl bg-[#18181f] border border-white/10 text-white"
                >
                  <option value="">キャラクターを選択...</option>
                  {characters.map((ch, idx) => (
                    <option key={ch.id} value={ch.id}>
                      No.{idx + 1} {ch.name}
                    </option>
                  ))}
                </select>
                <span className="block text-[10px] text-zinc-400">
                  ※ 選択すると景品名・画像URLが自動入力されます（手動変更可）。
                </span>
              </label>
            )}
            <label className="flex items-start gap-2.5 rounded-xl bg-red-950/30 border border-amber-400/30 px-3 py-2.5 cursor-pointer">
              <input
                type="checkbox"
                checked={editPrizeIsOtoshidama}
                onChange={(e) => setEditPrizeIsOtoshidama(e.target.checked)}
                className="w-4 h-4 mt-0.5 rounded accent-red-500 shrink-0"
              />
              <span className="text-[11px] text-amber-100 leading-snug">
                <strong className="text-amber-300">お年玉タグを付ける</strong>
                <span className="block text-zinc-300/90 mt-0.5">
                  獲得時に赤いポチ袋を開封するお年玉演出が表示されます。
                </span>
              </span>
            </label>
            <label className="block space-y-1">
              <span className="text-zinc-300">獲得時動画URL（任意・MP4等の直リンク）</span>
              <input
                type="url"
                value={editPrizeWinVideoUrl}
                onChange={(e) => setEditPrizeWinVideoUrl(e.target.value)}
                placeholder="https://.../win.mp4"
                className="w-full min-h-[42px] px-3 rounded-xl bg-[#18181f] border border-white/10 text-white"
              />
              <span className="block text-[10px] text-zinc-400">
                ※ 獲得時に全画面再生されます（スキップボタン付き）。空欄で無効になります。
              </span>
            </label>
            <label className="block space-y-1">
              <span className="text-zinc-300">表示順（小さい数字ほど上に表示）</span>
              <input
                type="number"
                min={0}
                max={1000000}
                value={editPrizeSortOrder}
                onChange={(e) => setEditPrizeSortOrder(e.target.value)}
                placeholder="例: 0, 1, 2..."
                className="w-full min-h-[42px] px-3 rounded-xl bg-[#18181f] border border-white/10 text-white tabular-nums"
              />
            </label>
            <p className="text-[11px] text-zinc-400">
              料金・獲得時LPを空欄にすると、それぞれブース標準・全体設定が適用されます。
            </p>
            <div className="flex flex-wrap justify-between gap-2 pt-1">
              <button
                type="button"
                onClick={() =>
                  handleTestPrizeWin({
                    prizeName: editPrizeTitle || editPrize.title,
                    boothId: editPrizeBoothId,
                    rewardPoints: Number(editPrizeReward) || settings?.winRewardPoints || 100,
                    isOtoshidama: editPrizeIsOtoshidama,
                    winVideoUrl: editPrizeWinVideoUrl,
                  })
                }
                className="min-h-[40px] px-3.5 rounded-xl bg-[#2f2f3b] hover:bg-[#3a3a48] border border-amber-400/35 text-amber-200 font-semibold inline-flex items-center gap-1.5"
              >
                <Play className="w-3.5 h-3.5" />
                テスト獲得画面を表示
              </button>
              <div className="flex gap-2 ml-auto">
                <button
                  type="button"
                  onClick={() => setEditPrize(null)}
                  className="min-h-[40px] px-4 rounded-xl bg-zinc-700 hover:bg-zinc-600 text-white font-semibold"
                >
                  キャンセル
                </button>
                <button
                  type="submit"
                  className="min-h-[40px] px-5 rounded-xl bg-violet-600 hover:bg-violet-500 text-white font-semibold"
                >
                  保存
                </button>
              </div>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
