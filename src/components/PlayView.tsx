import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowRight,
  ArrowUp,
  ChevronLeft,
  Gift,
  HelpCircle,
  Lock,
  Maximize2,
  MessageSquareWarning,
  Minimize2,
  OctagonAlert,
  Package,
  RefreshCw,
  Settings,
  Video,
  VideoOff,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import {
  collection,
  doc,
  getDoc,
  limit,
  onSnapshot,
  orderBy,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  updateDoc,
} from 'firebase/firestore';
import { useApp } from '../context/AppContext';
import { apiUrl } from '../lib/api';
import {
  buildOwnedCharacterIdSet,
  getPrizeCharacterUnlockInfo,
} from '../lib/characterUnlock';
import {
  db,
  generateOrderCode,
  handleFirestoreError,
  OperationType,
} from '../lib/firebase';
import {
  applyGuestRefund,
  consumeGuestInventoryItem,
  finishGuestPlayRecord,
  loadGuestState,
  recordGuestPlayStart,
} from '../lib/guestStore';
import {
  INITIAL_SERVER_MQTT_STATUS,
  ServerMqttBridge,
  ServerMqttStatus,
} from '../lib/mqttClient';
import { createHistoryExpiresAt } from '../lib/historyCleanup';
import { formatItemTargetBooths, getItemEffect, RARITY_META } from '../lib/itemEffects';
import {
  playDownSfx,
  playStartSfx,
  playUpSfx,
  startMoveSfx,
  stopAllLoopSfx,
  stopMoveSfx,
  unlockAudio,
  useSoundPreferences,
} from '../lib/sound';
import { BoothChat } from './BoothChat';
import { getAssistKey } from '../lib/assistKey';
import { formatRewardRange, getPrizeRewardRange } from '../lib/rewardPoints';
import { createWinJudgmentExpiresAt } from '../lib/winJudgmentCleanup';
import { startCameraViewer, WebRtcSessionHandle, WebRtcStats } from '../lib/webrtc';
import { AssistExclusiveLock, AssistMode, AssistProgress, Booth, BoothSupportNotice, InventoryItem, QueueEntry, SupportRequestType, UserProfile } from '../types';

type ControlStage = 'idle' | 'right' | 'depth' | 'dropping' | 'locked';

const MAX_MOVE_MS = 10_000;
const DROP_AUTO_END_MS = 10_000;
const UP_SFX_DELAY_MS = 4_800;
const VIDEO_RECONNECT_GRACE_MS = 5_000;
const TURN_START_TIMEOUT_MS = 20_000;

interface RemoteTabLockEntry {
  uid: string;
  boothId: string;
  mode: 'playing' | 'queued';
  ts: number;
}

export function PlayView() {
  const {
    firebaseUser,
    profile,
    guestState,
    refreshGuestState,
    winRewardPoints,
    isAdmin,
    booths,
    prizes,
    characters,
    pokedex,
    inventory,
    selectedBoothId,
    selectedPrizeId,
    settings,
    setLastPlayedInfo,
    navigate,
    setPlayLocked,
    showToast,
  } = useApp();
  const { prefs: soundPrefs, toggleAllSound } = useSoundPreferences();
  const isSoundEnabled = soundPrefs.bgmEnabled || soundPrefs.sfxEnabled;

  const [selectedItem, setSelectedItem] = useState<InventoryItem | null>(null);
  const [showItemPicker, setShowItemPicker] = useState(false);

  const booth = booths.find((b) => b.id === selectedBoothId) || null;
  const selectedPrize =
    (selectedPrizeId ? prizes.find((p) => p.id === selectedPrizeId) : undefined) ||
    (booth?.prizeId ? prizes.find((p) => p.id === booth.prizeId) : undefined) ||
    (booth ? prizes.find((p) => p.boothId === booth.id) : undefined) ||
    null;
  const effectivePrizeId = selectedPrize?.id || booth?.prizeId || '';
  const effectivePrizeName = selectedPrize?.title || booth?.prizeName || booth?.name || '';
  const ownedCharIds = buildOwnedCharacterIdSet(
    firebaseUser ? pokedex : guestState.pokedex || []
  );
  const prizeUnlockInfo = getPrizeCharacterUnlockInfo(selectedPrize, characters, ownedCharIds);
  const isCharacterPrizeLocked = Boolean(prizeUnlockInfo?.locked);
  const basePriceCoins =
    typeof selectedPrize?.priceCoins === 'number' && selectedPrize.priceCoins >= 0
      ? selectedPrize.priceCoins
      : (booth?.priceCoins ?? 0);
  const ownedPlayItems: InventoryItem[] = firebaseUser
    ? inventory
    : (guestState.inventory || []).map((x) => ({
        itemId: x.itemId,
        name: x.name,
        imageUrl: x.imageUrl,
        effectId: x.effectId,
        effectKind: x.effectKind,
        effectValue: x.effectValue,
        rarity: x.rarity,
        description: x.description,
        targetBoothIds: x.targetBoothIds,
        quantity: x.quantity,
      }));
  const eligibleItems = booth
    ? ownedPlayItems.filter((it) => {
        if (it.effectKind === 'grant_lp' || (it.quantity || 0) < 1) return false;
        const targets = it.targetBoothIds || [];
        return targets.length === 0 || targets.includes(booth.id);
      })
    : [];
  const activeItem =
    selectedItem && eligibleItems.some((it) => it.itemId === selectedItem.itemId)
      ? selectedItem
      : null;
  const effectivePriceCoins = (() => {
    if (!activeItem) return basePriceCoins;
    if (activeItem.effectKind === 'free_play') return 0;
    if (activeItem.effectKind === 'discount_pct') {
      return Math.max(0, Math.round(basePriceCoins * (1 - Math.min(100, activeItem.effectValue || 0) / 100)));
    }
    if (activeItem.effectKind === 'discount_flat') {
      return Math.max(0, Math.round(basePriceCoins - Math.max(0, activeItem.effectValue || 0)));
    }
    return basePriceCoins;
  })();
  const effectiveTurnTimeSec = (() => {
    const base = booth?.turnTimeSec ?? 45;
    if (activeItem?.effectKind === 'time_plus_sec') {
      return Math.min(180, base + Math.max(0, Math.round(activeItem.effectValue || 0)));
    }
    return base;
  })();
  const effectiveWinRewardRange = getPrizeRewardRange(selectedPrize, winRewardPoints);
  const effectiveWinRewardPoints = effectiveWinRewardRange.min;
  const maxConsecutivePlays = Math.max(
    1,
    Math.min(
      25,
      Math.round(booth?.maxConsecutivePlays ?? 1) +
        (activeItem?.effectKind === 'consecutive_plus'
          ? Math.max(0, Math.round(activeItem.effectValue || 0))
          : 0)
    )
  );
  const assistTargetCount = Math.max(
    0,
    Math.min(100, Math.round(booth?.assistTargetCount ?? 0))
  );
  const assistMode: AssistMode =
    booth?.assistMode === 'staff_move' ? 'staff_move' : 'guaranteed_win';
  const assistKey = getAssistKey(booth?.id, effectivePrizeId);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const relayImgRef = useRef<HTMLImageElement | null>(null);
  const videoStageRef = useRef<HTMLDivElement | null>(null);
  const webrtcRef = useRef<WebRtcSessionHandle | null>(null);
  const bridgeRef = useRef<ServerMqttBridge | null>(null);
  const moveStartRef = useRef<number | null>(null);
  const safetyTimerRef = useRef<number | null>(null);
  const dropDeadlineRef = useRef<number | null>(null);
  const rightMovedMsRef = useRef(0);
  const depthMovedMsRef = useRef(0);
  const activeChannelRef = useRef<'CH1' | 'CH2' | null>(null);
  const endingRef = useRef(false);
  const upSfxTimerRef = useRef<number | null>(null);
  const videoAbortTimerRef = useRef<number | null>(null);
  const turnStartDeadlineRef = useRef<number | null>(null);
  const turnStartPausedRemainMsRef = useRef<number | null>(null);
  const autoYieldingRef = useRef(false);
  const inQueueRef = useRef<{ boothId: string; uid: string } | null>(null);
  const selfLeavingQueueRef = useRef(false);
  const prevMyQueueIndexRef = useRef(-1);
  const tabIdRef = useRef<string>(
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `tab_${Date.now()}_${Math.random().toString(16).slice(2)}`
  );
  const remoteTabLocksRef = useRef<Map<string, RemoteTabLockEntry>>(new Map());
  const activeCostCoinsRef = useRef<number>(0);
  const deductedSplitRef = useRef<{ free: number; paid: number }>({ free: 0, paid: 0 });
  const consecutiveCompletedRef = useRef(0);
  const consecutiveHoldDeadlineRef = useRef<number | null>(null);
  const consecutiveHoldPausedRemainMsRef = useRef<number | null>(null);
  const activeAssistCountRef = useRef(0);
  const releasingHoldRef = useRef(false);

  const [webrtcStats, setWebrtcStats] = useState<WebRtcStats>({
    status: 'idle',
    rttMs: null,
    fps: null,
  });
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [mqttStatus, setMqttStatus] = useState<ServerMqttStatus>(INITIAL_SERVER_MQTT_STATUS);

  const [queue, setQueue] = useState<QueueEntry[]>([]);
  const [stage, setStage] = useState<ControlStage>('idle');
  const [activeSessionId, setActiveSessionId] = useState<string | null>(null);
  const [activeHistoryId, setActiveHistoryId] = useState<string | null>(null);
  const [timeLeftSec, setTimeLeftSec] = useState<number>(0);
  const [turnStartLeftSec, setTurnStartLeftSec] = useState<number | null>(null);
  const [busyAction, setBusyAction] = useState(false);
  const [hasRemoteTabLock, setHasRemoteTabLock] = useState(false);
  const [consecutiveCompleted, setConsecutiveCompleted] = useState(0);
  const [consecutiveHoldLeftSec, setConsecutiveHoldLeftSec] = useState<number | null>(null);
  const [assistCount, setAssistCount] = useState(0);
  const [liveExclusiveLock, setLiveExclusiveLock] = useState<AssistExclusiveLock | null>(null);
  const [liveSupportNotices, setLiveSupportNotices] = useState<BoothSupportNotice[]>([]);
  const syncedAssistLockRef = useRef<string>('');

  const [showMqttModal, setShowMqttModal] = useState(false);
  const [showRuleModal, setShowRuleModal] = useState(false);
  const [showSupportModal, setShowSupportModal] = useState(false);
  const [supportType, setSupportType] = useState<SupportRequestType>('win_judgment');
  const [supportNote, setSupportNote] = useState('');
  const [submittingSupport, setSubmittingSupport] = useState(false);

  const [lockClockMs, setLockClockMs] = useState(() => Date.now());
  const activeUid = firebaseUser?.uid || guestState.uid;
  const activeDisplayName = (
    firebaseUser && profile ? profile.displayName : guestState.displayName || 'ゲスト'
  ).slice(0, 64);
  const isActivelyPlaying = stage !== 'idle';
  const isRestocking = Boolean(booth?.restocking);
  const isAssistLockedByOther = Boolean(liveExclusiveLock && liveExclusiveLock.uid !== activeUid);
  const isAssistLockedForMe = Boolean(liveExclusiveLock && liveExclusiveLock.uid === activeUid);
  const isGuestMode = !firebaseUser || !profile;
  const isMyTurn = Boolean(
    booth &&
      stage !== 'idle' &&
      booth.currentPlayerId === activeUid
  );
  const myQueueIndex = activeUid
    ? queue.findIndex((q) => q.uid === activeUid)
    : -1;
  const isOccupiedByOther = Boolean(
    booth &&
      booth.currentPlayerId &&
      booth.currentPlayerId !== activeUid &&
      (!booth.turnExpiresAt || booth.turnExpiresAt > lockClockMs)
  );
  const isConsecutiveHold = Boolean(
    stage === 'idle' && consecutiveCompleted > 0 && consecutiveCompleted < maxConsecutivePlays
  );
  const isMySessionElsewhere = Boolean(
    booth &&
      activeUid &&
      booth.currentPlayerId === activeUid &&
      (!booth.turnExpiresAt || booth.turnExpiresAt > lockClockMs) &&
      stage === 'idle' &&
      !isConsecutiveHold
  );
  const isPlayingOtherBooth = Boolean(
    activeUid &&
      booths.some(
        (b) =>
          b.id !== booth?.id &&
          b.currentPlayerId === activeUid &&
          (!b.turnExpiresAt || b.turnExpiresAt > lockClockMs)
      )
  );
  const isBlockedByOtherTabOrDevice =
    isMySessionElsewhere || isPlayingOtherBooth || hasRemoteTabLock;
  const isQueueAheadOfMe = queue.length > 0 && myQueueIndex !== 0;
  const canRequestSupport = Boolean(
    booth &&
      (isMyTurn ||
        isConsecutiveHold ||
        (myQueueIndex === 0 && !isOccupiedByOther && !isBlockedByOtherTabOrDevice))
  );

  // Refresh lockClockMs while any booth lock countdown is active so expired locks clear automatically in UI
  useEffect(() => {
    const hasActiveLock = booths.some(
      (b) => Boolean(b.currentPlayerId) && typeof b.turnExpiresAt === 'number' && b.turnExpiresAt > Date.now()
    );
    if (!hasActiveLock) return;
    setLockClockMs(Date.now());
    const id = window.setInterval(() => {
      setLockClockMs(Date.now());
    }, 1000);
    return () => window.clearInterval(id);
  }, [booths]);

  // Lock app navigation while actively playing (until play finishes)
  useEffect(() => {
    setPlayLocked(isActivelyPlaying);
    return () => {
      setPlayLocked(false);
    };
  }, [isActivelyPlaying, setPlayLocked]);

  // Warn before accidental tab close/reload while actively playing
  useEffect(() => {
    if (!isActivelyPlaying) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [isActivelyPlaying]);

  const isEspOnline =
    mqttStatus.brokerState === 'connected' &&
    (mqttStatus.esp32Status === 'ONLINE' || mqttStatus.esp32Status === 'DROP_SENT_SIMULATION');

  // Listen to waiting queue
  useEffect(() => {
    if (!booth) return;
    const q = query(
      collection(db, 'booths', booth.id, 'queue'),
      orderBy('joinedAtMs', 'asc'),
      limit(30)
    );
    const unsub = onSnapshot(
      q,
      (snap) => {
        setQueue(snap.docs.map((d) => d.data() as QueueEntry));
      },
      (err) => {
        console.warn('Queue listener error:', err.message);
      }
    );
    return unsub;
  }, [booth?.id]);

  // Listen to per-prize assist gauge progress (kept even after leaving the booth until won or staff assist completed)
  useEffect(() => {
    if (!booth || !assistKey) {
      setAssistCount(0);
      return;
    }
    if (!firebaseUser) {
      setAssistCount(guestState.assistCounts?.[assistKey] || 0);
      return;
    }
    const assistRef = doc(db, 'users', firebaseUser.uid, 'assistProgress', assistKey);
    const unsub = onSnapshot(
      assistRef,
      (snap) => {
        if (snap.exists()) {
          const data = snap.data() as AssistProgress;
          setAssistCount(Math.max(0, Math.round(data.count || 0)));
        } else {
          setAssistCount(0);
        }
      },
      () => {
        setAssistCount(0);
      }
    );
    return unsub;
  }, [booth?.id, assistKey, firebaseUser?.uid, guestState.assistCounts]);

  // Reset consecutive play streak when switching booths
  useEffect(() => {
    consecutiveCompletedRef.current = 0;
    consecutiveHoldDeadlineRef.current = null;
    setConsecutiveCompleted(0);
    setConsecutiveHoldLeftSec(null);
  }, [booth?.id]);

  const isVideoLive = !isRestocking && webrtcStats.status === 'connected';
  const isRelayVideoLive = isVideoLive && webrtcStats.mode === 'relay';
  const isWebRtcVideoLive = isVideoLive && !isRelayVideoLive;
  const canOperate = !isRestocking && isEspOnline && isVideoLive;

  // Connect server-signaled WebRTC viewer automatically (works for both signed-in users & guests up to 15 viewers)
  const startViewer = useCallback(() => {
    if (!booth || !videoRef.current) return;
    if (booth.restocking) {
      webrtcRef.current?.stop();
      webrtcRef.current = null;
      setWebrtcStats({ status: 'offline', rttMs: null, fps: null, cameraOnline: false });
      return;
    }
    webrtcRef.current?.stop();
    webrtcRef.current = startCameraViewer({
      boothId: booth.id,
      videoEl: videoRef.current,
      relayImgEl: relayImgRef.current,
      stunUrlsText: settings?.stunUrls,
      onStats: setWebrtcStats,
    });
  }, [booth, settings?.stunUrls]);

  useEffect(() => {
    if (!booth) {
      setWebrtcStats({ status: 'idle', rttMs: null, fps: null });
      return;
    }
    if (isRestocking) {
      webrtcRef.current?.stop();
      webrtcRef.current = null;
      setWebrtcStats({ status: 'offline', rttMs: null, fps: null, cameraOnline: false });
      return;
    }
    startViewer();
    return () => {
      webrtcRef.current?.stop();
      webrtcRef.current = null;
    };
  }, [booth?.id, firebaseUser?.uid, isRestocking]);

  // Fullscreen listener & toggle (supports older mobile WebKit browsers)
  useEffect(() => {
    const onFsChange = () => {
      const docAny = document as Document & { webkitFullscreenElement?: Element | null };
      setIsFullscreen(Boolean(document.fullscreenElement || docAny.webkitFullscreenElement));
    };
    document.addEventListener('fullscreenchange', onFsChange);
    document.addEventListener('webkitfullscreenchange', onFsChange);
    return () => {
      document.removeEventListener('fullscreenchange', onFsChange);
      document.removeEventListener('webkitfullscreenchange', onFsChange);
    };
  }, []);

  const toggleFullscreen = useCallback(async () => {
    const docAny = document as Document & {
      webkitFullscreenElement?: Element | null;
      webkitExitFullscreen?: () => Promise<void> | void;
    };
    const el = videoStageRef.current as (HTMLDivElement & { webkitRequestFullscreen?: () => Promise<void> | void }) | null;
    const vid = videoRef.current as (HTMLVideoElement & { webkitEnterFullscreen?: () => void }) | null;
    try {
      if (document.fullscreenElement || docAny.webkitFullscreenElement) {
        if (document.exitFullscreen) await document.exitFullscreen();
        else if (docAny.webkitExitFullscreen) await docAny.webkitExitFullscreen();
      } else if (el?.requestFullscreen) {
        await el.requestFullscreen();
      } else if (el?.webkitRequestFullscreen) {
        await el.webkitRequestFullscreen();
      } else if (vid?.webkitEnterFullscreen) {
        vid.webkitEnterFullscreen();
      }
    } catch {
      showToast('全画面表示に切り替えられませんでした。', 'info');
    }
  }, [showToast]);

  // Start server-proxied MQTT SSE status stream
  useEffect(() => {
    const bridge = new ServerMqttBridge((status) => {
      setMqttStatus(status);
    });
    bridgeRef.current = bridge;
    bridge.startStream();
    return () => {
      bridge.dispose();
      bridgeRef.current = null;
    };
  }, []);

  // Same-browser multi-tab guard via BroadcastChannel
  useEffect(() => {
    if (!activeUid || typeof BroadcastChannel === 'undefined') {
      setHasRemoteTabLock(false);
      return;
    }
    const channel = new BroadcastChannel('lucky_online_play_guard');
    const uid = activeUid;
    const currentBoothId = booth?.id || '';
    const myMode: 'playing' | 'queued' | 'idle' =
      stage !== 'idle' ? 'playing' : myQueueIndex >= 0 ? 'queued' : 'idle';

    const evaluateRemoteLocks = () => {
      const now = Date.now();
      let conflict = false;
      for (const [remoteTabId, entry] of remoteTabLocksRef.current.entries()) {
        if (now - entry.ts > 12_000) {
          remoteTabLocksRef.current.delete(remoteTabId);
          continue;
        }
        if (entry.uid !== uid) continue;
        if (entry.mode === 'playing') {
          conflict = true;
        } else if (entry.mode === 'queued' && entry.boothId !== currentBoothId) {
          conflict = true;
        }
      }
      setHasRemoteTabLock(conflict);
    };

    const announce = (mode: 'playing' | 'queued' | 'idle') => {
      channel.postMessage({
        type: 'status',
        tabId: tabIdRef.current,
        uid,
        boothId: currentBoothId,
        mode,
        ts: Date.now(),
      });
    };

    channel.onmessage = (event) => {
      const data = event.data as {
        type?: string;
        tabId?: string;
        uid?: string;
        boothId?: string;
        mode?: 'playing' | 'queued' | 'idle';
        ts?: number;
      };
      if (!data || data.tabId === tabIdRef.current || data.uid !== uid) return;
      if (data.type === 'query') {
        announce(myMode);
        return;
      }
      if (data.type === 'status' && data.tabId) {
        if (data.mode === 'idle') {
          remoteTabLocksRef.current.delete(data.tabId);
        } else if (data.mode === 'playing' || data.mode === 'queued') {
          remoteTabLocksRef.current.set(data.tabId, {
            uid: data.uid,
            boothId: data.boothId || '',
            mode: data.mode,
            ts: data.ts || Date.now(),
          });
        }
        evaluateRemoteLocks();
      }
    };

    announce(myMode);
    channel.postMessage({ type: 'query', tabId: tabIdRef.current, uid });
    const heartbeat = window.setInterval(() => {
      announce(myMode);
      evaluateRemoteLocks();
    }, 4000);

    const onUnload = () => announce('idle');
    window.addEventListener('beforeunload', onUnload);

    return () => {
      window.removeEventListener('beforeunload', onUnload);
      window.clearInterval(heartbeat);
      announce('idle');
      channel.close();
    };
  }, [activeUid, booth?.id, stage, myQueueIndex]);

  // Verify the same user isn't currently playing or queued on another booth/device
  const checkOtherBoothParticipation = useCallback(
    async (uid: string, currentBoothId: string): Promise<string | null> => {
      const now = Date.now();
      const activeBooth = booths.find(
        (b) =>
          b.currentPlayerId === uid &&
          (!b.turnExpiresAt || b.turnExpiresAt > now) &&
          (b.id !== currentBoothId || stage === 'idle')
      );
      if (activeBooth) {
        return activeBooth.id === currentBoothId
          ? '別端末または別タブでこのブースをプレイ中です。'
          : `他のブース（${activeBooth.name}）でプレイ中のため、同時に予約・プレイできません。`;
      }

      for (const b of booths) {
        if (b.id === currentBoothId) continue;
        try {
          const snap = await getDoc(doc(db, 'booths', b.id, 'queue', uid));
          if (snap.exists()) {
            return `他のブース（${b.name}）を順番待ち予約中のため、同時に予約・プレイできません。`;
          }
        } catch {
          // ignore transient check failure; Firestore transaction guards target booth
        }
      }
      return null;
    },
    [booths, stage]
  );

  const refundPlayAtomic = useCallback(
    async (params: {
      boothId: string;
      boothName: string;
      prizeName: string;
      historyId: string;
      sessionId: string | null;
      costCoins: number;
      split: { free: number; paid: number };
      reason: string;
      guestFlag: boolean;
    }): Promise<boolean> => {
      const amount = Math.max(0, Math.min(100_000, Math.round(params.costCoins)));
      if (amount <= 0) return false;
      if (params.guestFlag) {
        applyGuestRefund({
          historyId: params.historyId,
          sessionId: params.sessionId,
          coins: amount,
          reason: params.reason,
          orderCode: generateOrderCode('RFD'),
          result: 'emergency_stopped',
        });
        refreshGuestState();
        return true;
      }
      if (!firebaseUser) return false;
      try {
        let refunded = false;
        await runTransaction(db, async (trx) => {
          const userRef = doc(db, 'users', firebaseUser.uid);
          const histRef = doc(db, 'playHistory', params.historyId);
          const [userSnap, histSnap] = await Promise.all([
            trx.get(userRef),
            trx.get(histRef),
          ]);
          if (!userSnap.exists() || !histSnap.exists()) return;
          const u = userSnap.data() as UserProfile;
          const h = histSnap.data() as { result?: string; costCoins?: number; uid?: string };
          if (h.uid !== firebaseUser.uid || h.result !== 'playing') return;
          if (u.lastRefundedPlayId === params.historyId) return;
          const histCost = Math.max(0, Math.min(100_000, Math.round(h.costCoins ?? amount)));
          if (histCost <= 0) return;

          const addPaid = Math.max(0, Math.min(histCost, Math.round(params.split.paid)));
          const addFree = histCost - addPaid;
          const nextFree = (u.freeCoins || 0) + addFree;
          const nextPaid = (u.paidCoins || 0) + addPaid;
          const nextCoins = nextFree + nextPaid;
          const refundTxId = `rfd_${Date.now()}_${Math.random().toString(16).slice(2, 8)}`;

          trx.update(histRef, {
            result: 'emergency_stopped',
            latencyMs: null,
            rightMoveMs: Math.round(rightMovedMsRef.current),
            depthMoveMs: Math.round(depthMovedMsRef.current),
            endedAt: serverTimestamp(),
          });
          trx.update(userRef, {
            coins: nextCoins,
            freeCoins: nextFree,
            paidCoins: nextPaid,
            lastRefundedPlayId: params.historyId,
            updatedAt: serverTimestamp(),
          });
          trx.set(doc(db, 'coinHistory', refundTxId), {
            id: refundTxId,
            uid: firebaseUser.uid,
            type: 'refund',
            amount: histCost,
            balanceAfter: nextCoins,
            reason: params.reason.slice(0, 160),
            orderCode: generateOrderCode('RFD'),
            boothId: params.boothId,
            createdByUid: firebaseUser.uid,
            createdAt: serverTimestamp(),
            expiresAt: createHistoryExpiresAt(),
          });
          refunded = true;
        });
        return refunded;
      } catch (err) {
        console.warn('Auto-refund transaction failed:', err);
        return false;
      }
    },
    [firebaseUser, refreshGuestState]
  );

  const endPlaySession = useCallback(
    async (
      result: 'completed' | 'cancelled' | 'emergency_stopped',
      sendStopCommand = true,
      returnHome = true,
      autoRefund = false
    ) => {
      if (endingRef.current) return;
      endingRef.current = true;
      const hadActivePlay = stage !== 'idle' || Boolean(activeSessionId) || Boolean(activeHistoryId);
      const finishedBooth = booth;
      const finishedSessionId = activeSessionId;
      const finishedHistoryId = activeHistoryId;
      const finishedCostCoins = activeCostCoinsRef.current;
      const finishedSplit = { ...deductedSplitRef.current };
      const guestFlag = !firebaseUser || !profile;

      try {
        if (safetyTimerRef.current !== null) {
          window.clearTimeout(safetyTimerRef.current);
          safetyTimerRef.current = null;
        }
        if (upSfxTimerRef.current !== null) {
          window.clearTimeout(upSfxTimerRef.current);
          upSfxTimerRef.current = null;
        }
        stopAllLoopSfx();
        dropDeadlineRef.current = null;
        activeChannelRef.current = null;
        bridgeRef.current?.stopKeepalive();

        if (sendStopCommand && finishedBooth) {
          await bridgeRef.current?.sendStop(
            finishedBooth.id,
            finishedSessionId || undefined,
            tabIdRef.current
          );
        }

        let didRefund = false;
        if (finishedHistoryId) {
          if (autoRefund && result === 'emergency_stopped' && finishedCostCoins > 0 && finishedBooth) {
            didRefund = await refundPlayAtomic({
              boothId: finishedBooth.id,
              boothName: finishedBooth.name,
              prizeName: effectivePrizeName,
              historyId: finishedHistoryId,
              sessionId: finishedSessionId,
              costCoins: finishedCostCoins,
              split: finishedSplit,
              reason: `${effectivePrizeName || finishedBooth.name} 通信エラー自動返金`,
              guestFlag,
            });
          }
          if (!didRefund) {
            if (guestFlag) {
              finishGuestPlayRecord(finishedHistoryId, result);
              refreshGuestState();
            } else {
              try {
                await updateDoc(doc(db, 'playHistory', finishedHistoryId), {
                  result,
                  latencyMs: null, // ESP32 has no PING/ACK -> honestly unmeasured
                  rightMoveMs: Math.round(rightMovedMsRef.current),
                  depthMoveMs: Math.round(depthMovedMsRef.current),
                  endedAt: serverTimestamp(),
                });
              } catch (err) {
                console.warn('Failed to close playHistory:', err);
              }
            }
          } else {
            showToast(`エラーによりプレイを中断し、${finishedCostCoins} LPを返金しました。`, 'info');
          }
        }

        // Send win-judgment prompt to broadcaster device when a play completes (auto-deletes after 5 min)
        const assistReached = Boolean(
          result === 'completed' &&
            assistTargetCount > 0 &&
            activeAssistCountRef.current >= assistTargetCount
        );
        const assistTriggered = assistReached && assistMode === 'guaranteed_win';
        const staffMoveAssistActive = assistReached && assistMode === 'staff_move';
        const nextCompleted =
          result === 'completed' && !assistTriggered ? consecutiveCompletedRef.current + 1 : 0;
        const shouldContinueConsecutive = Boolean(
          result === 'completed' &&
            !assistTriggered &&
            nextCompleted < maxConsecutivePlays &&
            returnHome
        );

        if (result === 'completed' && finishedBooth && finishedSessionId) {
          const pts = Math.max(0, Math.min(100_000, Math.round(effectiveWinRewardPoints)));
          const costForJudgment = Math.max(0, Math.min(100_000, Math.round(finishedCostCoins || effectivePriceCoins)));
          if (guestFlag) {
            const currentGuest = loadGuestState();
            fetch(apiUrl('/api/guest/judgment-request'), {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                'X-Guest-Id': currentGuest.uid,
              },
              body: JSON.stringify({
                boothId: finishedBooth.id,
                boothCode: finishedBooth.code || '',
                boothName: finishedBooth.name || '',
                prizeId: effectivePrizeId || undefined,
                prizeName: effectivePrizeName,
                displayName: currentGuest.displayName,
                sessionId: finishedSessionId,
                costCoins: costForJudgment,
                rewardPoints: pts,
                ...(assistTriggered ? { assistTriggered: true, assistMode: 'guaranteed_win' } : {}),
                ...(staffMoveAssistActive ? { assistMode: 'staff_move' } : {}),
              }),
            }).catch(() => {});
          } else if (firebaseUser && profile) {
            const jId = `wjudge_${Date.now()}_${Math.random().toString(16).slice(2, 6)}`;
            await setDoc(doc(db, 'winJudgments', jId), {
              id: jId,
              uid: firebaseUser.uid,
              isGuest: false,
              displayName: (profile.displayName || 'プレイヤー').slice(0, 64),
              boothId: finishedBooth.id,
              boothCode: (finishedBooth.code || '').slice(0, 24),
              boothName: (finishedBooth.name || '').slice(0, 80),
              prizeId: effectivePrizeId || null,
              prizeName: effectivePrizeName.slice(0, 100),
              sessionId: finishedSessionId,
              historyId: finishedHistoryId || null,
              costCoins: costForJudgment,
              rewardPoints: pts,
              ...(assistTriggered ? { assistTriggered: true, assistMode: 'guaranteed_win' } : {}),
              ...(staffMoveAssistActive ? { assistMode: 'staff_move' } : {}),
              status: 'pending',
              createdAt: serverTimestamp(),
              expiresAt: createWinJudgmentExpiresAt(),
            }).catch(() => {});
          }
        }

        if (
          finishedBooth &&
          activeUid &&
          finishedBooth.currentPlayerId === activeUid &&
          (!finishedSessionId || finishedBooth.currentSessionId === finishedSessionId)
        ) {
          try {
            if (shouldContinueConsecutive) {
              await updateDoc(doc(db, 'booths', finishedBooth.id), {
                currentSessionId: null,
                turnExpiresAt: Date.now() + TURN_START_TIMEOUT_MS,
                updatedAt: serverTimestamp(),
              });
            } else {
              await updateDoc(doc(db, 'booths', finishedBooth.id), {
                currentPlayerId: null,
                currentPlayerName: null,
                currentSessionId: null,
                turnExpiresAt: null,
                updatedAt: serverTimestamp(),
              });
            }
          } catch (err) {
            console.warn('Failed to update booth lock:', err);
          }
        }

        activeCostCoinsRef.current = 0;
        deductedSplitRef.current = { free: 0, paid: 0 };
        setPlayLocked(false);
        setStage('idle');
        setActiveSessionId(null);
        setActiveHistoryId(null);
        setTimeLeftSec(0);

        if (assistTriggered) {
          consecutiveCompletedRef.current = 0;
          consecutiveHoldDeadlineRef.current = null;
          setConsecutiveCompleted(0);
          setConsecutiveHoldLeftSec(null);
          showToast('アシストゲージ達成！景品確定獲得です！', 'success');
          if (returnHome && hadActivePlay) {
            webrtcRef.current?.stop();
            webrtcRef.current = null;
            navigate('home');
          }
        } else if (shouldContinueConsecutive) {
          consecutiveCompletedRef.current = nextCompleted;
          consecutiveHoldDeadlineRef.current = Date.now() + TURN_START_TIMEOUT_MS;
          setConsecutiveCompleted(nextCompleted);
          setConsecutiveHoldLeftSec(Math.ceil(TURN_START_TIMEOUT_MS / 1000));
          showToast(
            staffMoveAssistActive
              ? 'アシスト発動中！スタッフが景品を取れやすい位置に移動します。'
              : `連続プレイ可能です（${nextCompleted}/${maxConsecutivePlays} 回終了・残り ${maxConsecutivePlays - nextCompleted} 回）。`,
            'success'
          );
        } else {
          consecutiveCompletedRef.current = 0;
          consecutiveHoldDeadlineRef.current = null;
          setConsecutiveCompleted(0);
          setConsecutiveHoldLeftSec(null);
          if (staffMoveAssistActive) {
            showToast('アシスト発動中！スタッフが景品を取れやすい位置に移動します。', 'success');
          }
          if (returnHome && hadActivePlay) {
            webrtcRef.current?.stop();
            webrtcRef.current = null;
            navigate('home');
          }
        }
      } finally {
        endingRef.current = false;
      }
    },
    [
      booth,
      firebaseUser,
      profile,
      activeUid,
      setPlayLocked,
      stage,
      activeSessionId,
      activeHistoryId,
      effectivePrizeId,
      effectivePrizeName,
      effectivePriceCoins,
      effectiveWinRewardPoints,
      assistTargetCount,
      assistMode,
      maxConsecutivePlays,
      refundPlayAtomic,
      refreshGuestState,
      navigate,
      showToast,
    ]
  );

  // React to DROP_SENT_SIMULATION from crane/001/status (keep waiting for the 10-second auto-end!)
  useEffect(() => {
    if (
      stage === 'dropping' &&
      mqttStatus.esp32Status === 'DROP_SENT_SIMULATION'
    ) {
      setStage('locked');
      showToast('アーム下降中です。まもなく終了します。', 'info');
    }
  }, [stage, mqttStatus.esp32Status, showToast]);

  // Auto-end exactly 10 seconds after BACK_OFF (start of drop) and hand off to next player
  useEffect(() => {
    if (stage !== 'dropping' && stage !== 'locked') return;
    if (!dropDeadlineRef.current) {
      dropDeadlineRef.current = Date.now() + DROP_AUTO_END_MS;
    }
    const tick = () => {
      const deadline = dropDeadlineRef.current;
      if (!deadline) return;
      const remainingMs = Math.max(0, deadline - Date.now());
      setTimeLeftSec(Math.ceil(remainingMs / 1000));
      if (remainingMs <= 0) {
        dropDeadlineRef.current = null;
        const willContinue =
          assistTargetCount > 0 &&
          assistMode === 'guaranteed_win' &&
          activeAssistCountRef.current >= assistTargetCount
            ? false
            : consecutiveCompletedRef.current + 1 < maxConsecutivePlays;
        endPlaySession('completed', true);
        if (!willContinue) {
          showToast('プレイが終了しました。続けて遊ぶ場合は再度予約してください。', 'info');
        }
      }
    };
    tick();
    const id = window.setInterval(tick, 200);
    return () => window.clearInterval(id);
  }, [stage, endPlaySession, showToast, assistTargetCount, assistMode, maxConsecutivePlays]);

  // Countdown timer while moving (right / depth)
  useEffect(() => {
    if (stage !== 'right' && stage !== 'depth') return;
    if (timeLeftSec <= 0) return;
    const id = window.setInterval(() => {
      setTimeLeftSec((prev) => {
        if (prev <= 1) {
          window.clearInterval(id);
          endPlaySession('completed', true);
          showToast('制限時間が終了しました。', 'info');
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => window.clearInterval(id);
  }, [stage, timeLeftSec > 0, endPlaySession, showToast]);

  // Safety: send STOP if tab becomes hidden while holding movement button
  useEffect(() => {
    const onHidden = () => {
      if (document.hidden) {
        stopAllLoopSfx();
        if (stage === 'right' || stage === 'depth') {
          endPlaySession('emergency_stopped', true);
        }
      }
    };
    document.addEventListener('visibilitychange', onHidden);
    return () => document.removeEventListener('visibilitychange', onHidden);
  }, [stage, endPlaySession]);

  // Helper: release waiting queue reservation atomically if still queued and not actively playing
  const leaveQueueOnExit = useCallback(async (targetBoothId: string, uid: string) => {
    selfLeavingQueueRef.current = true;
    try {
      const boothRef = doc(db, 'booths', targetBoothId);
      const entryRef = doc(db, 'booths', targetBoothId, 'queue', uid);
      await runTransaction(db, async (trx) => {
        const [boothSnap, entrySnap] = await Promise.all([
          trx.get(boothRef),
          trx.get(entryRef),
        ]);
        if (!entrySnap.exists() || !boothSnap.exists()) return;
        const b = boothSnap.data() as Booth;
        if (b.currentPlayerId === uid) return;
        trx.delete(entryRef);
        if ((b.queueCount || 0) > 0) {
          trx.update(boothRef, {
            queueCount: b.queueCount - 1,
            updatedAt: serverTimestamp(),
          });
        }
      });
    } catch {
      // ignore best-effort exit cleanup failure
    }
  }, []);

  // Track active queue membership so unmount / booth change / tab close cancels reservation
  useEffect(() => {
    if (booth && activeUid && myQueueIndex >= 0 && stage === 'idle') {
      inQueueRef.current = { boothId: booth.id, uid: activeUid };
    } else if (myQueueIndex < 0) {
      inQueueRef.current = null;
    }
  }, [booth?.id, activeUid, myQueueIndex, stage]);

  // Notify if broadcaster skipped or removed our waiting queue entry
  useEffect(() => {
    const prev = prevMyQueueIndexRef.current;
    prevMyQueueIndexRef.current = myQueueIndex;
    if (prev >= 0 && myQueueIndex === -1 && stage === 'idle') {
      if (selfLeavingQueueRef.current) {
        selfLeavingQueueRef.current = false;
      } else {
        showToast('順番がスキップまたは解除されました。', 'info');
      }
    }
  }, [myQueueIndex, stage, showToast]);

  // Invalidate reservation immediately when leaving the booth screen or switching booths
  useEffect(() => {
    const activeBoothId = booth?.id;
    const currentUid = activeUid;
    return () => {
      const queued = inQueueRef.current;
      if (
        queued &&
        (!activeBoothId || queued.boothId === activeBoothId) &&
        (!currentUid || queued.uid === currentUid)
      ) {
        inQueueRef.current = null;
        void leaveQueueOnExit(queued.boothId, queued.uid);
      }
    };
  }, [booth?.id, activeUid, leaveQueueOnExit]);

  // Best-effort cancellation when closing/reloading tab or leaving the app
  useEffect(() => {
    const onPageHide = () => {
      const queued = inQueueRef.current;
      if (queued) {
        inQueueRef.current = null;
        void leaveQueueOnExit(queued.boothId, queued.uid);
      }
    };
    window.addEventListener('pagehide', onPageHide);
    return () => window.removeEventListener('pagehide', onPageHide);
  }, [leaveQueueOnExit]);

  // Auto-yield turn after 20s if it's my turn and another player is waiting behind me
  const shouldCountTurnStart = Boolean(
    booth &&
      activeUid &&
      stage === 'idle' &&
      myQueueIndex === 0 &&
      queue.length > 1 &&
      !isOccupiedByOther &&
      !isBlockedByOtherTabOrDevice
  );

  useEffect(() => {
    if (!shouldCountTurnStart || !booth || !activeUid) {
      turnStartDeadlineRef.current = null;
      turnStartPausedRemainMsRef.current = null;
      setTurnStartLeftSec(null);
      return;
    }

    if (isRestocking) {
      if (turnStartDeadlineRef.current !== null) {
        const remainMs = Math.max(1000, turnStartDeadlineRef.current - Date.now());
        turnStartPausedRemainMsRef.current = remainMs;
        turnStartDeadlineRef.current = null;
        setTurnStartLeftSec(Math.ceil(remainMs / 1000));
      } else if (turnStartPausedRemainMsRef.current === null) {
        turnStartPausedRemainMsRef.current = TURN_START_TIMEOUT_MS;
        setTurnStartLeftSec(Math.ceil(TURN_START_TIMEOUT_MS / 1000));
      }
      return;
    }

    if (!turnStartDeadlineRef.current) {
      const resumeMs = turnStartPausedRemainMsRef.current ?? TURN_START_TIMEOUT_MS;
      turnStartPausedRemainMsRef.current = null;
      turnStartDeadlineRef.current = Date.now() + resumeMs;
    }

    const yieldTurn = async () => {
      if (autoYieldingRef.current) return;
      autoYieldingRef.current = true;
      selfLeavingQueueRef.current = true;
      inQueueRef.current = null;
      try {
        const boothRef = doc(db, 'booths', booth.id);
        const entryRef = doc(db, 'booths', booth.id, 'queue', activeUid);
        await runTransaction(db, async (trx) => {
          const [boothSnap, entrySnap] = await Promise.all([
            trx.get(boothRef),
            trx.get(entryRef),
          ]);
          if (!entrySnap.exists() || !boothSnap.exists()) return;
          const b = boothSnap.data() as Booth;
          if (b.currentPlayerId === activeUid) return;
          trx.delete(entryRef);
          if ((b.queueCount || 0) > 0) {
            trx.update(boothRef, {
              queueCount: b.queueCount - 1,
              updatedAt: serverTimestamp(),
            });
          }
        });
        showToast('20秒以内にプレイを開始しなかったため、次の予約の方へ交代しました。', 'info');
      } catch (err) {
        console.warn('Auto-yield queue failed:', err);
      } finally {
        turnStartDeadlineRef.current = null;
        turnStartPausedRemainMsRef.current = null;
        setTurnStartLeftSec(null);
        autoYieldingRef.current = false;
      }
    };

    const tick = () => {
      const deadline = turnStartDeadlineRef.current;
      if (!deadline) return;
      const remainMs = Math.max(0, deadline - Date.now());
      setTurnStartLeftSec(Math.ceil(remainMs / 1000));
      if (remainMs <= 0) {
        void yieldTurn();
      }
    };

    tick();
    const id = window.setInterval(tick, 250);
    return () => window.clearInterval(id);
  }, [shouldCountTurnStart, isRestocking, booth?.id, activeUid, showToast]);

  // Helper: release consecutive-play booth hold atomically
  const releaseConsecutiveHold = useCallback(
    async (goHomeAfter: boolean, toastText?: string) => {
      if (releasingHoldRef.current) return;
      releasingHoldRef.current = true;
      const targetBooth = booth;
      try {
        consecutiveCompletedRef.current = 0;
        consecutiveHoldDeadlineRef.current = null;
        consecutiveHoldPausedRemainMsRef.current = null;
        setConsecutiveCompleted(0);
        setConsecutiveHoldLeftSec(null);
        if (targetBooth && activeUid && targetBooth.currentPlayerId === activeUid) {
          await updateDoc(doc(db, 'booths', targetBooth.id), {
            currentPlayerId: null,
            currentPlayerName: null,
            currentSessionId: null,
            turnExpiresAt: null,
            updatedAt: serverTimestamp(),
          }).catch(() => {});
        }
        if (toastText) showToast(toastText, 'info');
        if (goHomeAfter) {
          setPlayLocked(false);
          webrtcRef.current?.stop();
          webrtcRef.current = null;
          navigate('home');
        }
      } finally {
        releasingHoldRef.current = false;
      }
    },
    [booth, activeUid, setPlayLocked, navigate, showToast]
  );

  // Auto-release consecutive-play hold if the player stays idle for 20s (paused while restocking)
  useEffect(() => {
    if (!isConsecutiveHold) {
      consecutiveHoldDeadlineRef.current = null;
      consecutiveHoldPausedRemainMsRef.current = null;
      setConsecutiveHoldLeftSec(null);
      return;
    }
    if (isRestocking) {
      if (consecutiveHoldDeadlineRef.current !== null) {
        const remainMs = Math.max(1000, consecutiveHoldDeadlineRef.current - Date.now());
        consecutiveHoldPausedRemainMsRef.current = remainMs;
        consecutiveHoldDeadlineRef.current = null;
        setConsecutiveHoldLeftSec(Math.ceil(remainMs / 1000));
      } else if (consecutiveHoldPausedRemainMsRef.current === null) {
        consecutiveHoldPausedRemainMsRef.current = TURN_START_TIMEOUT_MS;
        setConsecutiveHoldLeftSec(Math.ceil(TURN_START_TIMEOUT_MS / 1000));
      }
      return;
    }
    if (!consecutiveHoldDeadlineRef.current) {
      const resumeMs = consecutiveHoldPausedRemainMsRef.current ?? TURN_START_TIMEOUT_MS;
      consecutiveHoldPausedRemainMsRef.current = null;
      consecutiveHoldDeadlineRef.current = Date.now() + resumeMs;
    }
    const tick = () => {
      const deadline = consecutiveHoldDeadlineRef.current;
      if (!deadline) return;
      const remainMs = Math.max(0, deadline - Date.now());
      setConsecutiveHoldLeftSec(Math.ceil(remainMs / 1000));
      if (remainMs <= 0) {
        void releaseConsecutiveHold(true, '連続プレイの待機時間が終了したため、ホームへ戻りました。');
      }
    };
    tick();
    const id = window.setInterval(tick, 250);
    return () => window.clearInterval(id);
  }, [isConsecutiveHold, isRestocking, releaseConsecutiveHold]);

  // Abort play immediately on broker disconnect, ESP32 OFFLINE, explicit camera offline, or emergency stop.
  // For transient video reconnect blips, disable controls immediately and allow a 5s grace period to recover.
  useEffect(() => {
    const clearVideoAbortTimer = () => {
      if (videoAbortTimerRef.current !== null) {
        window.clearTimeout(videoAbortTimerRef.current);
        videoAbortTimerRef.current = null;
      }
    };

    if (
      stage !== 'right' &&
      stage !== 'depth' &&
      stage !== 'dropping' &&
      stage !== 'locked'
    ) {
      clearVideoAbortTimer();
      return;
    }

    if (
      mqttStatus.brokerState !== 'connected' ||
      mqttStatus.esp32Status === 'OFFLINE' ||
      booth?.emergencyStopped
    ) {
      clearVideoAbortTimer();
      endPlaySession('emergency_stopped', false, true, true);
      showToast('通信が切断されたため、プレイを中断しました。', 'error');
      return;
    }

    if (isVideoLive) {
      clearVideoAbortTimer();
      return;
    }

    // Explicit camera stop/offline aborts immediately for safety (and refunds LP)
    if (webrtcStats.status === 'offline' || webrtcStats.cameraOnline === false) {
      clearVideoAbortTimer();
      endPlaySession('emergency_stopped', true, true, true);
      showToast('映像が停止したため、安全のためプレイを中断しました。', 'error');
      return;
    }

    // During auto-drop after BACK_OFF, allow the 10s auto-end timer to finish cleanly despite transient video blips
    if (stage === 'dropping' || stage === 'locked') {
      clearVideoAbortTimer();
      return;
    }

    if (videoAbortTimerRef.current === null) {
      videoAbortTimerRef.current = window.setTimeout(() => {
        videoAbortTimerRef.current = null;
        endPlaySession('emergency_stopped', true, true, true);
        showToast('映像が途切れたため、安全のためプレイを中断しました。', 'error');
      }, VIDEO_RECONNECT_GRACE_MS);
    }
  }, [
    mqttStatus.brokerState,
    mqttStatus.esp32Status,
    booth?.emergencyStopped,
    isVideoLive,
    webrtcStats.status,
    webrtcStats.cameraOnline,
    stage,
    endPlaySession,
    showToast,
  ]);

  useEffect(() => {
    return () => {
      if (videoAbortTimerRef.current !== null) {
        window.clearTimeout(videoAbortTimerRef.current);
        videoAbortTimerRef.current = null;
      }
      if (upSfxTimerRef.current !== null) {
        window.clearTimeout(upSfxTimerRef.current);
        upSfxTimerRef.current = null;
      }
      stopAllLoopSfx();
    };
  }, []);

  // Start play: guest local play OR atomic Firestore lock/coin deduction + queue priority + plaintext START via server proxy
  const handleStartPlay = async () => {
    if (!booth) return;
    if (settings?.maintenanceMode && !isAdmin) {
      showToast('現在メンテナンス中のためプレイできません。', 'error');
      return;
    }
    if (booth.status !== 'active' || booth.emergencyStopped) {
      showToast('このブースは現在停止中またはメンテナンス中です。', 'error');
      return;
    }
    if (booth.restocking) {
      showToast('ただいま景品補充中のためプレイできません。補充完了までお待ちください。', 'info');
      return;
    }
    if (isCharacterPrizeLocked) {
      showToast(
        prizeUnlockInfo?.prevOrderNumber
          ? `先に No.${prizeUnlockInfo.prevOrderNumber} を獲得するとアンロックされます！`
          : '前のキャラクターを獲得するとアンロックされます！',
        'error'
      );
      return;
    }
    if (isAssistLockedByOther) {
      showToast(
        `現在「${liveExclusiveLock?.displayName || '他のプレイヤー'}」さんがアシスト達成中のため、景品を獲得するまで専用台となっています。`,
        'info'
      );
      return;
    }
    if (isBlockedByOtherTabOrDevice) {
      showToast('別端末または別タブで既に予約・プレイ中のため開始できません。', 'error');
      return;
    }
    if (isQueueAheadOfMe) {
      showToast('予約順にご案内中です。先頭の方のプレイをお待ちいただくか予約してください。', 'info');
      return;
    }
    if (!isVideoLive) {
      showToast('ただいま映像を準備中のためプレイを開始できません。', 'error');
      return;
    }
    if (mqttStatus.brokerState !== 'connected' || !isEspOnline) {
      showToast('このブースは現在準備中のためプレイを開始できません。', 'error');
      return;
    }

    // Login-free guest play (atomic Firestore booth lock + local balance/history + X-Guest-Id server command)
    if (!firebaseUser || !profile) {
      const currentGuest = loadGuestState();
      if (currentGuest.coins < effectivePriceCoins) {
        showToast(
          `コインが不足しています（必要: ${effectivePriceCoins} LP / 保有: ${currentGuest.coins} LP）。`,
          'error'
        );
        return;
      }
      setBusyAction(true);
      const conflictMsg = await checkOtherBoothParticipation(currentGuest.uid, booth.id);
      if (conflictMsg) {
        showToast(conflictMsg, 'error');
        setBusyAction(false);
        return;
      }
      const sessionId = `sess_${Date.now()}_${Math.random().toString(16).slice(2, 8)}`;
      const historyId = `gplay_${Date.now()}_${Math.random().toString(16).slice(2, 8)}`;
      const expiresAt = Date.now() + effectiveTurnTimeSec * 1000;
      let lockedByGuest = false;
      try {
        selfLeavingQueueRef.current = true;
        await runTransaction(db, async (trx) => {
          const boothRef = doc(db, 'booths', booth.id);
          const queueRef = doc(db, 'booths', booth.id, 'queue', currentGuest.uid);
          const [boothSnap, queueSnap] = await Promise.all([
            trx.get(boothRef),
            trx.get(queueRef),
          ]);
          if (!boothSnap.exists()) {
            throw new Error('ブース情報が見つかりません。');
          }
          const b = boothSnap.data() as Booth;
          if (b.status !== 'active' || b.emergencyStopped) {
            throw new Error('このブースは稼働していません。');
          }
          if (b.restocking) {
            throw new Error('ただいま景品補充中のためプレイできません。');
          }
          const stillLocked =
            b.currentPlayerId && (!b.turnExpiresAt || b.turnExpiresAt > Date.now());
          if (stillLocked && !(b.currentPlayerId === currentGuest.uid && isConsecutiveHold)) {
            throw new Error(
              b.currentPlayerId === currentGuest.uid
                ? '別端末または別タブで既にプレイ中です。'
                : '他のプレイヤーが操作中です。順番待ちをご利用ください。'
            );
          }
          if (!isConsecutiveHold && queue.length > 0 && (!queueSnap.exists() || myQueueIndex !== 0)) {
            throw new Error('予約順にご案内中です。先頭の方の順番です。');
          }
          const nextQueueCount = queueSnap.exists()
            ? Math.max(0, (b.queueCount || 1) - 1)
            : b.queueCount;
          if (queueSnap.exists()) {
            trx.delete(queueRef);
          }
          trx.update(boothRef, {
            currentPlayerId: currentGuest.uid,
            currentPlayerName: (currentGuest.displayName || 'ゲスト').slice(0, 64),
            currentSessionId: sessionId,
            turnExpiresAt: expiresAt,
            queueCount: nextQueueCount,
            updatedAt: serverTimestamp(),
          });
        });
        lockedByGuest = true;

        const res = await bridgeRef.current?.sendCommand(booth.id, 'START', sessionId, {
          tabId: tabIdRef.current,
        });
        if (!res?.ok) {
          throw new Error(res?.error || 'START信号の送信に失敗しました。');
        }
        const usedItemSnapshot = activeItem;
        if (usedItemSnapshot) {
          consumeGuestInventoryItem(usedItemSnapshot.itemId);
          setSelectedItem(null);
        }
        const recorded = recordGuestPlayStart({
          boothId: booth.id,
          boothCode: booth.code,
          boothName: booth.name,
          prizeId: effectivePrizeId || undefined,
          prizeName: effectivePrizeName,
          costCoins: effectivePriceCoins,
          sessionId,
          historyId,
          orderCode: generateOrderCode('GST'),
          trackAssist: assistTargetCount > 0,
        });
        refreshGuestState();
        if (!recorded.ok) {
          await bridgeRef.current?.sendStop(booth.id, sessionId, tabIdRef.current);
          throw new Error(recorded.error || 'コインが不足しています。');
        }
        activeAssistCountRef.current = recorded.assistCount ?? 0;
        if (
          (assistTargetCount > 0 && (recorded.assistCount ?? 0) >= assistTargetCount) ||
          usedItemSnapshot?.effectKind === 'assist_staff_call'
        ) {
          const guestSnap = loadGuestState();
          void fetch(apiUrl(`/api/booths/${encodeURIComponent(booth.id)}/assist-alert`), {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'X-Guest-Id': guestSnap.uid,
            },
            body: JSON.stringify({
              boothCode: booth.code || '',
              boothName: booth.name || '',
              prizeId: effectivePrizeId || undefined,
              prizeName: effectivePrizeName,
              displayName: guestSnap.displayName,
              assistMode:
                usedItemSnapshot?.effectKind === 'assist_staff_call' ? 'staff_move' : assistMode,
              assistCount: recorded.assistCount ?? assistTargetCount,
              assistTargetCount: assistTargetCount || 1,
            }),
          }).catch(() => {});
        }
        consecutiveHoldDeadlineRef.current = null;
        setConsecutiveHoldLeftSec(null);
        activeCostCoinsRef.current = effectivePriceCoins;
        deductedSplitRef.current = { free: effectivePriceCoins, paid: 0 };
        rightMovedMsRef.current = 0;
        depthMovedMsRef.current = 0;
        dropDeadlineRef.current = null;
        setActiveSessionId(sessionId);
        setActiveHistoryId(historyId);
        setLastPlayedInfo({
          boothId: booth.id,
          boothName: booth.name,
          prizeId: effectivePrizeId,
          prizeName: effectivePrizeName,
          sessionId,
          rewardPoints: effectiveWinRewardPoints,
          isOtoshidama: Boolean(selectedPrize?.isOtoshidama),
          winVideoUrl: selectedPrize?.winVideoUrl || undefined,
        });
        setTimeLeftSec(effectiveTurnTimeSec);
        setStage('right');
        unlockAudio();
        playStartSfx();
        bridgeRef.current?.startKeepalive(() => {
          endPlaySession('emergency_stopped', false, true, true);
          showToast('通信が途絶えたため、プレイを中断しました。', 'error');
        }, tabIdRef.current);
        showToast(
          assistTargetCount > 0 && (recorded.assistCount ?? 0) >= assistTargetCount
            ? assistMode === 'staff_move'
              ? 'アシスト発動！景品を獲得するまでこの台はあなた専用です。取れやすくアシストします！'
              : 'アシスト達成！景品を獲得するまでこの台はあなた専用です（確定獲得）。'
            : 'ゲストプレイ開始！まず「→」ボタンを長押ししてください。',
          'success'
        );
      } catch (err) {
        if (lockedByGuest) {
          await runTransaction(db, async (trx) => {
            const boothRef = doc(db, 'booths', booth.id);
            const snap = await trx.get(boothRef);
            if (!snap.exists()) return;
            const b = snap.data() as Booth;
            if (b.currentPlayerId === currentGuest.uid && b.currentSessionId === sessionId) {
              trx.update(boothRef, {
                currentPlayerId: null,
                currentPlayerName: null,
                currentSessionId: null,
                turnExpiresAt: null,
                updatedAt: serverTimestamp(),
              });
            }
          }).catch(() => {});
        }
        showToast(err instanceof Error ? err.message : 'プレイ開始に失敗しました。', 'error');
      } finally {
        setBusyAction(false);
      }
      return;
    }

    if (profile.coins < effectivePriceCoins) {
      showToast(`コインが不足しています（必要: ${effectivePriceCoins} LP / 保有: ${profile.coins} LP）。`, 'error');
      return;
    }

    setBusyAction(true);
    const conflictMsg = await checkOtherBoothParticipation(firebaseUser.uid, booth.id);
    if (conflictMsg) {
      showToast(conflictMsg, 'error');
      setBusyAction(false);
      return;
    }

    const sessionId = `sess_${Date.now()}_${Math.random().toString(16).slice(2, 8)}`;
    const historyId = `play_${Date.now()}_${Math.random().toString(16).slice(2, 8)}`;
    const txId = `tx_${Date.now()}_${Math.random().toString(16).slice(2, 8)}`;
    const expiresAt = Date.now() + effectiveTurnTimeSec * 1000;
    const usedItemSnapshot = activeItem;

    let committedSplit = { free: 0, paid: 0 };
    let nextAssistAfterStart = assistCount;
    try {
      selfLeavingQueueRef.current = true;
      await runTransaction(db, async (trx) => {
        const userRef = doc(db, 'users', firebaseUser.uid);
        const boothRef = doc(db, 'booths', booth.id);
        const queueRef = doc(db, 'booths', booth.id, 'queue', firebaseUser.uid);
        const assistRef = doc(db, 'users', firebaseUser.uid, 'assistProgress', assistKey);
        const invRef = usedItemSnapshot
          ? doc(db, 'users', firebaseUser.uid, 'inventory', usedItemSnapshot.itemId)
          : null;
        const [userSnap, boothSnap, queueSnap, assistSnap, invSnap] = await Promise.all([
          trx.get(userRef),
          trx.get(boothRef),
          trx.get(queueRef),
          assistTargetCount > 0 ? trx.get(assistRef) : Promise.resolve(null),
          invRef ? trx.get(invRef) : Promise.resolve(null),
        ]);

        if (!userSnap.exists() || !boothSnap.exists()) {
          throw new Error('ユーザー情報またはブース情報が見つかりません。');
        }
        const u = userSnap.data() as UserProfile;
        const b = boothSnap.data() as Booth;

        if (b.status !== 'active' || b.emergencyStopped) {
          throw new Error('このブースは稼働していません。');
        }
        if (b.restocking) {
          throw new Error('ただいま景品補充中のためプレイできません。');
        }
        const stillLocked =
          b.currentPlayerId && (!b.turnExpiresAt || b.turnExpiresAt > Date.now());
        if (stillLocked && !(b.currentPlayerId === firebaseUser.uid && isConsecutiveHold)) {
          throw new Error(
            b.currentPlayerId === firebaseUser.uid
              ? '別端末または別タブで既にプレイ中です。'
              : '他のプレイヤーが操作中です。順番待ちをご利用ください。'
          );
        }
        if (!isConsecutiveHold && queue.length > 0 && (!queueSnap.exists() || myQueueIndex !== 0)) {
          throw new Error('予約順にご案内中です。先頭の方の順番です。');
        }
        if (u.coins < effectivePriceCoins) {
          throw new Error('コイン残高が不足しています。');
        }

        let remain = effectivePriceCoins;
        const deductFree = Math.min(u.freeCoins, remain);
        remain -= deductFree;
        const deductPaid = Math.min(u.paidCoins, remain);
        committedSplit = { free: deductFree, paid: deductPaid };
        const newFree = u.freeCoins - deductFree;
        const newPaid = u.paidCoins - deductPaid;
        const newCoins = newFree + newPaid;

        trx.update(userRef, {
          coins: newCoins,
          freeCoins: newFree,
          paidCoins: newPaid,
          totalPlays: (u.totalPlays || 0) + 1,
          updatedAt: serverTimestamp(),
        });

        const nextQueueCount = queueSnap.exists()
          ? Math.max(0, (b.queueCount || 1) - 1)
          : b.queueCount;

        if (queueSnap.exists()) {
          trx.delete(queueRef);
        }

        trx.update(boothRef, {
          currentPlayerId: firebaseUser.uid,
          currentPlayerName: u.displayName,
          currentSessionId: sessionId,
          turnExpiresAt: expiresAt,
          queueCount: nextQueueCount,
          updatedAt: serverTimestamp(),
        });

        trx.set(doc(db, 'playHistory', historyId), {
          id: historyId,
          uid: firebaseUser.uid,
          boothId: b.id,
          boothCode: b.code,
          boothName: b.name,
          prizeName: effectivePrizeName,
          costCoins: effectivePriceCoins,
          result: 'playing',
          sessionId,
          latencyMs: null,
          rightMoveMs: 0,
          depthMoveMs: 0,
          startedAt: serverTimestamp(),
          expiresAt: createHistoryExpiresAt(),
        });

        if (assistTargetCount > 0) {
          const prevCount =
            assistSnap && assistSnap.exists()
              ? Math.max(0, Math.round((assistSnap.data() as AssistProgress).count || 0))
              : 0;
          nextAssistAfterStart = prevCount + 1;
          trx.set(assistRef, {
            uid: firebaseUser.uid,
            boothId: b.id,
            ...(effectivePrizeId ? { prizeId: effectivePrizeId } : {}),
            count: nextAssistAfterStart,
            lastHistoryId: historyId,
            updatedAt: serverTimestamp(),
          });
        }

        if (invRef && invSnap && invSnap.exists()) {
          const curQty = (invSnap.data() as InventoryItem).quantity || 0;
          if (curQty <= 1) {
            trx.delete(invRef);
          } else {
            trx.update(invRef, {
              quantity: curQty - 1,
              updatedAt: serverTimestamp(),
            });
          }
        }

        trx.set(doc(db, 'coinHistory', txId), {
          id: txId,
          uid: firebaseUser.uid,
          type: 'consume',
          amount: -effectivePriceCoins,
          balanceAfter: newCoins,
          reason: `${effectivePrizeName || b.name} プレイ消費`.slice(0, 160),
          orderCode: generateOrderCode('PLAY'),
          boothId: b.id,
          createdByUid: firebaseUser.uid,
          createdAt: serverTimestamp(),
          expiresAt: createHistoryExpiresAt(),
        });
      });
      activeAssistCountRef.current = nextAssistAfterStart;
      if (usedItemSnapshot) {
        setSelectedItem(null);
      }
      consecutiveHoldDeadlineRef.current = null;
      setConsecutiveHoldLeftSec(null);

      // Send plaintext START through authenticated server proxy (server verifies booth lock + per-prize coin consumption + tabId)
      const res = await bridgeRef.current?.sendCommand(booth.id, 'START', sessionId, {
        historyId,
        txId,
        prizeId: effectivePrizeId || undefined,
        tabId: tabIdRef.current,
        ...(usedItemSnapshot ? { usedItemId: usedItemSnapshot.itemId } : {}),
      });
      if (!res?.ok) {
        // Release booth lock only if we still own it & automatically refund LP if START failed
        await runTransaction(db, async (trx) => {
          const boothRef = doc(db, 'booths', booth.id);
          const snap = await trx.get(boothRef);
          if (!snap.exists()) return;
          const b = snap.data() as Booth;
          if (b.currentPlayerId === firebaseUser.uid && b.currentSessionId === sessionId) {
            trx.update(boothRef, {
              currentPlayerId: null,
              currentPlayerName: null,
              currentSessionId: null,
              turnExpiresAt: null,
              updatedAt: serverTimestamp(),
            });
          }
        }).catch(() => {});
        const refunded = await refundPlayAtomic({
          boothId: booth.id,
          boothName: booth.name,
          prizeName: effectivePrizeName,
          historyId,
          sessionId,
          costCoins: effectivePriceCoins,
          split: committedSplit,
          reason: `${effectivePrizeName || booth.name} 開始エラー返金`,
          guestFlag: false,
        });
        const baseErr = res?.error || 'START信号の送信に失敗しました。';
        throw new Error(
          refunded && effectivePriceCoins > 0
            ? `${baseErr}（${effectivePriceCoins} LPを返金しました）`
            : baseErr
        );
      }

      activeCostCoinsRef.current = effectivePriceCoins;
      deductedSplitRef.current = committedSplit;
      rightMovedMsRef.current = 0;
      depthMovedMsRef.current = 0;
      dropDeadlineRef.current = null;
      setActiveSessionId(sessionId);
      setActiveHistoryId(historyId);
      setLastPlayedInfo({
        boothId: booth.id,
        boothName: booth.name,
        prizeId: effectivePrizeId,
        prizeName: effectivePrizeName,
        sessionId,
        rewardPoints: effectiveWinRewardPoints,
        isOtoshidama: Boolean(selectedPrize?.isOtoshidama),
        winVideoUrl: selectedPrize?.winVideoUrl || undefined,
      });
      setTimeLeftSec(effectiveTurnTimeSec);
      setStage('right');
      unlockAudio();
      playStartSfx();

      // Keep browser alive signal going so server continues 100ms HEARTBEAT until BACK_OFF
      bridgeRef.current?.startKeepalive(() => {
        endPlaySession('emergency_stopped', false, true, true);
        showToast('通信が途絶えたため、プレイを中断しました。', 'error');
      }, tabIdRef.current);

      if (
        (assistTargetCount > 0 && nextAssistAfterStart >= assistTargetCount) ||
        usedItemSnapshot?.effectKind === 'assist_staff_call'
      ) {
        void (async () => {
          try {
            const token = await firebaseUser.getIdToken();
            await fetch(apiUrl(`/api/booths/${encodeURIComponent(booth.id)}/assist-alert`), {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${token}`,
              },
              body: JSON.stringify({
                boothCode: booth.code || '',
                boothName: booth.name || '',
                prizeId: effectivePrizeId || undefined,
                prizeName: effectivePrizeName,
                displayName: profile.displayName || 'プレイヤー',
                assistMode:
                  usedItemSnapshot?.effectKind === 'assist_staff_call' ? 'staff_move' : assistMode,
                assistCount: nextAssistAfterStart,
                assistTargetCount: assistTargetCount || 1,
              }),
            });
          } catch {
            // ignore non-critical alert error
          }
        })();
      }

      showToast(
        assistTargetCount > 0 && nextAssistAfterStart >= assistTargetCount
          ? assistMode === 'staff_move'
            ? 'アシスト発動！景品を獲得するまでこの台はあなた専用です。取れやすくアシストします！'
            : 'アシスト達成！景品を獲得するまでこの台はあなた専用です（確定獲得）。'
          : 'プレイ開始！まず「→」ボタンを長押ししてください。',
        'success'
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'プレイ開始に失敗しました。';
      showToast(msg, 'error');
    } finally {
      setBusyAction(false);
    }
  };

  // Join / leave waiting queue atomically (prevents duplicate multi-tab/multi-device/multi-booth reservation)
  const handleToggleQueue = async () => {
    if (!booth) return;
    if (isCharacterPrizeLocked && myQueueIndex < 0) {
      showToast(
        prizeUnlockInfo?.prevOrderNumber
          ? `先に No.${prizeUnlockInfo.prevOrderNumber} を獲得すると予約・プレイできます！`
          : '前のキャラクターを獲得すると予約・プレイできます！',
        'error'
      );
      return;
    }
    if (isAssistLockedByOther && myQueueIndex < 0) {
      showToast(
        `現在「${liveExclusiveLock?.displayName || '他のプレイヤー'}」さんがアシスト達成中のため、景品を獲得するまで専用台となっています。`,
        'info'
      );
      return;
    }
    if (!activeUid) {
      showToast('ユーザー識別情報の読み込み中です。少し待ってからお試しください。', 'info');
      return;
    }
    setBusyAction(true);
    try {
      const boothRef = doc(db, 'booths', booth.id);
      const entryRef = doc(db, 'booths', booth.id, 'queue', activeUid);

      if (myQueueIndex >= 0) {
        selfLeavingQueueRef.current = true;
        inQueueRef.current = null;
        await runTransaction(db, async (trx) => {
          const [boothSnap, entrySnap] = await Promise.all([
            trx.get(boothRef),
            trx.get(entryRef),
          ]);
          if (!entrySnap.exists() || !boothSnap.exists()) return;
          const b = boothSnap.data() as Booth;
          trx.delete(entryRef);
          trx.update(boothRef, {
            queueCount: Math.max(0, (b.queueCount || 1) - 1),
            updatedAt: serverTimestamp(),
          });
        });
        showToast('順番待ち予約を解除しました。', 'info');
      } else {
        if (isBlockedByOtherTabOrDevice) {
          showToast('別端末または別タブで既に予約・プレイ中のため同時に予約できません。', 'error');
          return;
        }
        const conflictMsg = await checkOtherBoothParticipation(activeUid, booth.id);
        if (conflictMsg) {
          showToast(conflictMsg, 'error');
          return;
        }
        await runTransaction(db, async (trx) => {
          const [boothSnap, entrySnap] = await Promise.all([
            trx.get(boothRef),
            trx.get(entryRef),
          ]);
          if (!boothSnap.exists()) {
            throw new Error('ブース情報が見つかりません。');
          }
          const b = boothSnap.data() as Booth;
          if (
            b.currentPlayerId === activeUid &&
            (!b.turnExpiresAt || b.turnExpiresAt > Date.now())
          ) {
            throw new Error('現在プレイ中のため予約できません。');
          }
          if (entrySnap.exists()) {
            throw new Error('すでに予約済みです（別端末・別タブを確認してください）。');
          }
          trx.set(entryRef, {
            uid: activeUid,
            displayName: activeDisplayName,
            joinedAt: serverTimestamp(),
            joinedAtMs: Date.now(),
          });
          trx.update(boothRef, {
            queueCount: (b.queueCount || 0) + 1,
            updatedAt: serverTimestamp(),
          });
        });
        showToast('順番待ちに予約しました（ブースから離れると解除されます）。', 'success');
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : null;
      if (msg && !msg.includes('permission') && !msg.includes('PERMISSION_DENIED')) {
        showToast(msg, 'error');
      } else {
        handleFirestoreError(err, OperationType.WRITE, `booths/${booth.id}/queue/${activeUid}`);
      }
    } finally {
      setBusyAction(false);
    }
  };

  // Step 2 & 3: RIGHT_ON (hold, max 10s) -> RIGHT_OFF (release)
  const handleRightStart = async () => {
    if (stage !== 'right' || !booth || !activeSessionId) return;
    if (activeChannelRef.current) return;
    activeChannelRef.current = 'CH1';
    moveStartRef.current = Date.now();
    startMoveSfx();
    const res = await bridgeRef.current?.sendCommand(booth.id, 'RIGHT_ON', activeSessionId, {
      tabId: tabIdRef.current,
    });
    if (!res?.ok) {
      activeChannelRef.current = null;
      stopMoveSfx();
      showToast(res?.error || '操作を送信できませんでした。', 'error');
      return;
    }
    safetyTimerRef.current = window.setTimeout(() => {
      handleRightEnd();
    }, MAX_MOVE_MS);
  };

  const handleRightEnd = async () => {
    if (activeChannelRef.current !== 'CH1' || !booth || !activeSessionId) return;
    if (safetyTimerRef.current !== null) {
      window.clearTimeout(safetyTimerRef.current);
      safetyTimerRef.current = null;
    }
    activeChannelRef.current = null;
    stopMoveSfx();
    if (moveStartRef.current) {
      rightMovedMsRef.current = Date.now() - moveStartRef.current;
      moveStartRef.current = null;
    }
    await bridgeRef.current?.sendCommand(booth.id, 'RIGHT_OFF', activeSessionId, {
      tabId: tabIdRef.current,
    });
    setStage('depth');
  };

  // Step 4 & 5: BACK_ON (hold, max 10s) -> BACK_OFF (release -> ESP32 auto drop, 10s countdown to auto-end & handoff)
  const handleDepthStart = async () => {
    if (stage !== 'depth' || !booth || !activeSessionId) return;
    if (activeChannelRef.current) return;
    activeChannelRef.current = 'CH2';
    moveStartRef.current = Date.now();
    startMoveSfx();
    const res = await bridgeRef.current?.sendCommand(booth.id, 'BACK_ON', activeSessionId, {
      tabId: tabIdRef.current,
    });
    if (!res?.ok) {
      activeChannelRef.current = null;
      stopMoveSfx();
      showToast(res?.error || '操作を送信できませんでした。', 'error');
      return;
    }
    safetyTimerRef.current = window.setTimeout(() => {
      handleDepthEnd();
    }, MAX_MOVE_MS);
  };

  const handleDepthEnd = async () => {
    if (activeChannelRef.current !== 'CH2' || !booth || !activeSessionId) return;
    if (safetyTimerRef.current !== null) {
      window.clearTimeout(safetyTimerRef.current);
      safetyTimerRef.current = null;
    }
    activeChannelRef.current = null;
    stopMoveSfx();
    if (moveStartRef.current) {
      depthMovedMsRef.current = Date.now() - moveStartRef.current;
      moveStartRef.current = null;
    }

    // Play drop SFX immediately and schedule return/up SFX halfway through the 10s cycle
    playDownSfx();
    if (upSfxTimerRef.current !== null) {
      window.clearTimeout(upSfxTimerRef.current);
    }
    upSfxTimerRef.current = window.setTimeout(() => {
      upSfxTimerRef.current = null;
      playUpSfx();
    }, UP_SFX_DELAY_MS);

    // Stop keepalive, start 10-second auto-end timer, and send BACK_OFF (no standalone DROP command)
    bridgeRef.current?.stopKeepalive();
    dropDeadlineRef.current = Date.now() + DROP_AUTO_END_MS;
    setTimeLeftSec(10);
    setStage('dropping');
    await bridgeRef.current?.sendCommand(booth.id, 'BACK_OFF', activeSessionId, {
      tabId: tabIdRef.current,
    });
  };

  const handleOpenSupport = () => {
    if (!canRequestSupport) {
      showToast('サポートは自分の番のときのみ利用できます。', 'info');
      return;
    }
    if (!firebaseUser || !profile) {
      navigate('login');
      return;
    }
    setSupportType('win_judgment');
    setSupportNote('');
    setShowSupportModal(true);
  };

  const handleSubmitSupport = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canRequestSupport) {
      setShowSupportModal(false);
      showToast('サポートは自分の番のときのみ利用できます。', 'info');
      return;
    }
    if (!booth || !firebaseUser || !profile) {
      navigate('login');
      return;
    }
    setSubmittingSupport(true);
    try {
      const requestId = `sup_${Date.now()}_${Math.random().toString(16).slice(2, 6)}`;
      await setDoc(doc(db, 'supportRequests', requestId), {
        id: requestId,
        uid: firebaseUser.uid,
        displayName: (profile.displayName || 'プレイヤー').slice(0, 64),
        boothId: booth.id,
        boothCode: (booth.code || '').slice(0, 24),
        boothName: (booth.name || '').slice(0, 80),
        prizeId: effectivePrizeId || null,
        prizeName: effectivePrizeName.slice(0, 100),
        sessionId: activeSessionId || null,
        historyId: activeHistoryId || null,
        type: supportType,
        note: supportNote.trim().slice(0, 300),
        status: 'unread',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      // Notify other viewers inside this booth in real time
      void (async () => {
        try {
          const token = await firebaseUser.getIdToken();
          const res = await fetch(apiUrl(`/api/booths/${encodeURIComponent(booth.id)}/support-notice`), {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${token}`,
            },
            body: JSON.stringify({
              type: supportType,
              displayName: (profile.displayName || 'プレイヤー').slice(0, 32),
            }),
          });
          if (res.ok) {
            const json = (await res.json()) as { notice?: BoothSupportNotice };
            if (json.notice) {
              const added = json.notice;
              setLiveSupportNotices((prev) => [
                ...prev.filter((n) => !(n.uid === added.uid && n.type === added.type)),
                added,
              ]);
            }
          }
        } catch {
          // ignore non-critical broadcast error
        }
      })();
      setShowSupportModal(false);
      setSupportNote('');
      showToast('サポートへ送信しました。スタッフの確認をお待ちください。', 'success');
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, 'supportRequests');
      showToast('送信に失敗しました。時間をおいてお試しください。', 'error');
    } finally {
      setSubmittingSupport(false);
    }
  };

  // Poll live booth status (assist exclusive lock + active staff-call notices for all viewers)
  useEffect(() => {
    if (!booth?.id) {
      setLiveExclusiveLock(null);
      setLiveSupportNotices([]);
      return;
    }
    let cancelled = false;
    const poll = async () => {
      if (cancelled) return;
      try {
        const res = await fetch(
          apiUrl(`/api/booths/${encodeURIComponent(booth.id)}/live-status`),
          { cache: 'no-store' }
        );
        if (!res.ok || cancelled) return;
        const json = (await res.json()) as {
          exclusiveLock?: AssistExclusiveLock | null;
          supportNotices?: BoothSupportNotice[];
        };
        if (cancelled) return;
        setLiveExclusiveLock(json.exclusiveLock || null);
        setLiveSupportNotices(Array.isArray(json.supportNotices) ? json.supportNotices : []);
      } catch {
        // ignore transient network error
      }
    };
    void poll();
    const timer = window.setInterval(() => {
      if (typeof document !== 'undefined' && document.visibilityState !== 'visible') return;
      void poll();
    }, 4000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [booth?.id]);

  // Keep server exclusive lock synced when entering with an already-full assist gauge
  useEffect(() => {
    if (!booth?.id || assistTargetCount <= 0 || assistCount < assistTargetCount) return;
    if (liveExclusiveLock && liveExclusiveLock.uid !== activeUid) return;
    if (liveExclusiveLock && liveExclusiveLock.uid === activeUid) return;
    const key = `${booth.id}:${effectivePrizeId}:${activeUid}`;
    if (syncedAssistLockRef.current === key) return;
    syncedAssistLockRef.current = key;
    void (async () => {
      try {
        const headers: Record<string, string> = { 'Content-Type': 'application/json' };
        let displayName = 'プレイヤー';
        if (firebaseUser && profile) {
          const token = await firebaseUser.getIdToken();
          headers.Authorization = `Bearer ${token}`;
          displayName = profile.displayName || 'プレイヤー';
        } else {
          const g = loadGuestState();
          headers['X-Guest-Id'] = g.uid;
          displayName = g.displayName;
        }
        const res = await fetch(apiUrl(`/api/booths/${encodeURIComponent(booth.id)}/assist-alert`), {
          method: 'POST',
          headers,
          body: JSON.stringify({
            boothCode: booth.code || '',
            boothName: booth.name || '',
            prizeId: effectivePrizeId || undefined,
            prizeName: effectivePrizeName,
            displayName,
            assistMode,
            assistCount,
            assistTargetCount,
          }),
        });
        if (res.ok) {
          const json = (await res.json()) as { exclusiveLock?: AssistExclusiveLock | null };
          if (json.exclusiveLock) setLiveExclusiveLock(json.exclusiveLock);
        }
      } catch {
        syncedAssistLockRef.current = '';
      }
    })();
  }, [booth?.id, booth?.code, booth?.name, assistTargetCount, assistCount, liveExclusiveLock, activeUid, effectivePrizeId, effectivePrizeName, assistMode, firebaseUser, profile]);

  if (!booth) {
    return (
      <div className="min-h-screen bg-[#18181c] flex flex-col items-center justify-center p-6 text-center space-y-4">
        <p className="text-base font-bold text-white">選択されたブースが見つかりません</p>
        <p className="text-xs text-zinc-400">管理者がブースを削除したか、まだ登録されていません。</p>
        <button
          type="button"
          onClick={() => navigate('booths')}
          className="min-h-[44px] px-5 py-2.5 rounded-xl bg-violet-600 text-white text-sm font-semibold"
        >
          景品一覧に戻る
        </button>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#141418] text-white flex flex-col">
      {/* Slim top bar matching existing layout */}
      <header className="sticky top-0 z-30 h-13 bg-[#1c1b22]/95 backdrop-blur-md border-b border-white/10 px-3 flex items-center justify-between gap-2">
        <button
          type="button"
          onClick={() => {
            if (isActivelyPlaying) {
              showToast('プレイ中は他の画面へ戻れません。プレイ終了までお待ちください。', 'info');
              return;
            }
            if (isConsecutiveHold) {
              void releaseConsecutiveHold(false);
            } else if (booth && activeUid && myQueueIndex >= 0) {
              inQueueRef.current = null;
              void leaveQueueOnExit(booth.id, activeUid);
            }
            navigate('booths', null, null);
          }}
          className={`inline-flex items-center gap-1 min-h-[40px] px-2 text-xs font-semibold whitespace-nowrap shrink-0 ${
            isActivelyPlaying
              ? 'text-zinc-500 cursor-not-allowed'
              : 'text-zinc-200 hover:text-white'
          }`}
        >
          {isActivelyPlaying ? <Lock className="w-4 h-4" /> : <ChevronLeft className="w-5 h-5" />}
          {isActivelyPlaying ? 'プレイ中' : '戻る'}
        </button>
        <div className="text-center min-w-0 flex-1">
          <p className="text-sm font-bold truncate inline-flex items-center justify-center gap-1.5 max-w-full">
            {!isCharacterPrizeLocked && selectedPrize?.isOtoshidama && (
              <span className="px-1.5 py-0.5 rounded bg-red-700 border border-amber-300/80 text-[9px] font-black text-amber-100 leading-none shrink-0">
                お年玉
              </span>
            )}
            <span className="truncate">
              {isCharacterPrizeLocked ? `???（No.${prizeUnlockInfo?.orderNumber} 未解放）` : effectivePrizeName || booth.name}
            </span>
          </p>
          <p className="text-[10px] font-mono text-zinc-400 truncate">
            {booth.code} · 獲得 +{formatRewardRange(effectiveWinRewardRange)} LP
          </p>
        </div>
        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={toggleAllSound}
            aria-label={isSoundEnabled ? '音声をミュート' : '音声をオン'}
            className={`inline-flex flex-col items-center justify-center min-w-[40px] min-h-[40px] rounded-lg hover:bg-white/10 transition-colors ${
              isSoundEnabled ? 'text-violet-300' : 'text-zinc-500'
            }`}
          >
            {isSoundEnabled ? <Volume2 className="w-4 h-4" /> : <VolumeX className="w-4 h-4" />}
            <span className="text-[9px]">{isSoundEnabled ? '音ON' : '消音'}</span>
          </button>
          {isAdmin && (
            <button
              type="button"
              onClick={() => setShowMqttModal(true)}
              className="inline-flex flex-col items-center justify-center min-w-[40px] min-h-[40px] text-zinc-300 hover:text-white shrink-0"
            >
              <Settings className="w-4 h-4" />
              <span className="text-[9px]">管理</span>
            </button>
          )}
        </div>
      </header>

      <div className="flex-1 w-full max-w-5xl mx-auto flex flex-col lg:grid lg:grid-cols-[minmax(0,1fr)_360px] lg:gap-4 lg:p-4">
        {/* Left / Primary Camera Stage */}
        <div className="flex flex-col">
          {/* HUD Cost & Balance Bar */}
          <div className="bg-[#1f1e27] border-b lg:border border-white/10 lg:rounded-t-2xl px-3 py-2 flex items-center justify-between gap-3">
            <div className="flex items-center gap-4 min-w-0">
              <div>
                <p className="text-[10px] text-zinc-400">1PLAY</p>
                <p className="font-mono text-base font-bold text-white tabular-nums">
                  {effectivePriceCoins} <span className="text-[10px] text-violet-300">LP</span>
                </p>
              </div>
              <div className="h-7 w-px bg-white/10" />
              <div>
                <p className="text-[10px] text-zinc-400">
                  {isGuestMode ? '保有コイン（ゲスト）' : '保有コイン'}
                </p>
                <p className="font-mono text-base font-bold text-violet-300 tabular-nums">
                  {isGuestMode ? guestState.coins : profile.coins} <span className="text-[10px]">LP</span>
                </p>
              </div>
            </div>

            <button
              type="button"
              disabled={isActivelyPlaying}
              onClick={() => {
                if (isActivelyPlaying) {
                  showToast('プレイ中は他の画面へ移動できません。', 'info');
                  return;
                }
                navigate('coin_history');
              }}
              className="min-h-[38px] px-3.5 py-1.5 rounded-xl bg-violet-600/25 border border-violet-500/40 text-violet-200 text-xs font-semibold hover:bg-violet-600/35 disabled:opacity-40 disabled:cursor-not-allowed whitespace-nowrap shrink-0"
            >
              コイン履歴
            </button>
          </div>

          {/* Video Stage */}
          <div
            ref={videoStageRef}
            className="relative bg-black aspect-[4/3] w-full overflow-hidden lg:rounded-b-2xl lg:border lg:border-t-0 lg:border-white/10"
          >
            <video
              ref={videoRef}
              autoPlay
              playsInline
              muted
              onLoadedMetadata={(e) => {
                e.currentTarget.play().catch(() => {});
              }}
              onCanPlay={(e) => {
                e.currentTarget.play().catch(() => {});
              }}
              className={`w-full h-full object-cover bg-black transition-opacity duration-150 ${isWebRtcVideoLive ? 'opacity-100' : 'opacity-0 pointer-events-none'}`}
            />
            <img
              ref={relayImgRef}
              alt="ライブ映像"
              className={`absolute inset-0 w-full h-full object-cover bg-black transition-opacity duration-150 ${isRelayVideoLive ? 'opacity-100' : 'opacity-0 pointer-events-none'}`}
            />
            {(isVideoLive || assistTargetCount > 0) && (
              <div className="absolute bottom-3 right-3 z-10 flex items-end gap-2">
                {assistTargetCount > 0 && (() => {
                  const clamped = Math.min(assistCount, assistTargetCount);
                  const pct = Math.min(100, Math.round((clamped / assistTargetCount) * 100));
                  const isAssistReady = assistCount >= assistTargetCount;
                  return (
                    <div
                      className={`w-[138px] sm:w-[152px] rounded-xl px-2.5 py-2 backdrop-blur-md border ${
                        isAssistReady
                          ? 'bg-amber-950/85 border-amber-400/70'
                          : 'bg-black/70 border-white/15'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-1 text-[10px] font-bold">
                        <span className={isAssistReady ? 'text-amber-300' : 'text-zinc-200'}>
                          アシストゲージ
                        </span>
                        <span className={`font-mono tabular-nums ${isAssistReady ? 'text-amber-200' : 'text-violet-300'}`}>
                          {clamped}/{assistTargetCount}
                        </span>
                      </div>
                      <div className="mt-1 h-2 w-full rounded-full bg-white/15 overflow-hidden">
                        <div
                          style={{ width: `${pct}%` }}
                          className={`h-full rounded-full transition-all duration-300 ${
                            isAssistReady
                              ? 'bg-gradient-to-r from-amber-400 to-yellow-300'
                              : 'bg-gradient-to-r from-violet-500 to-fuchsia-400'
                          }`}
                        />
                      </div>
                      {isAssistReady && (
                        <p className="mt-1 text-[9px] font-extrabold text-amber-300 text-center">
                          {assistMode === 'staff_move' ? '取れやすくアシスト！' : '確定獲得！'}
                        </p>
                      )}
                      {!isAssistReady && (
                        <p className="mt-1 text-[9px] text-zinc-400 text-center">
                          {assistMode === 'staff_move' ? '達成で取れやすくアシスト' : '達成で必ず獲得'}
                        </p>
                      )}
                    </div>
                  );
                })()}
                {isVideoLive && (
                  <button
                    type="button"
                    onClick={toggleFullscreen}
                    aria-label={isFullscreen ? '全画面を終了' : '全画面表示'}
                    className="w-10 h-10 rounded-xl bg-black/65 hover:bg-black/80 border border-white/15 flex items-center justify-center text-white transition-colors shrink-0"
                  >
                    {isFullscreen ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
                  </button>
                )}
              </div>
            )}
            {!isVideoLive && (
              <div className="absolute inset-0 w-full h-full flex flex-col items-center justify-center p-6 text-center space-y-3 bg-[#18181f]">
                <VideoOff className="w-10 h-10 text-zinc-600" />
                <div className="space-y-1">
                  <p className="text-sm font-semibold text-zinc-200">
                    {webrtcStats.error?.includes('満員')
                      ? 'このブースはただいま満員です'
                      : webrtcStats.status === 'connecting'
                        ? '映像に接続中...'
                        : webrtcStats.status === 'reconnecting'
                          ? '映像に再接続中...'
                          : webrtcStats.status === 'offline'
                            ? 'ただいま準備中です'
                            : webrtcStats.status === 'error'
                              ? '映像を読み込めませんでした'
                              : '映像未接続'}
                  </p>
                  <p className="text-xs text-zinc-400 max-w-sm leading-relaxed">
                    {webrtcStats.error?.includes('満員')
                      ? webrtcStats.error
                      : 'しばらくお待ちいただくか、再接続をお試しください。'}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={startViewer}
                  className="inline-flex items-center gap-1.5 min-h-[40px] px-4 py-2 rounded-xl bg-[#2a2a36] hover:bg-[#343442] text-xs font-semibold text-zinc-100"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  {webrtcStats.error?.includes('満員') ? '空き状況を更新' : '映像を再接続'}
                </button>
              </div>
            )}

            {isRestocking && !booth.emergencyStopped && (
              <div className="absolute inset-0 z-20 bg-[#15141d]/95 flex flex-col items-center justify-center gap-3 p-6 text-center">
                <div className="w-16 h-16 rounded-2xl bg-amber-500/20 border border-amber-400/50 flex items-center justify-center text-amber-300 shadow-lg shadow-amber-950/40">
                  <Package className="w-8 h-8" />
                </div>
                <div className="space-y-1">
                  <p className="text-lg font-extrabold text-amber-200 tracking-wide">景品補充中</p>
                  <p className="text-xs text-zinc-300 max-w-xs leading-relaxed">
                    ただいまスタッフが景品を補充しています（カメラOFF）。補充が完了すると自動で映像が再開し、プレイできます。
                  </p>
                </div>
                {(myQueueIndex >= 0 || isConsecutiveHold) && (
                  <p className="text-[11px] font-bold text-amber-300 bg-amber-500/15 border border-amber-400/35 px-3 py-1.5 rounded-lg">
                    予約・連続プレイのタイマーは一時停止中です
                  </p>
                )}
              </div>
            )}

            {booth.emergencyStopped && (
              <div className="absolute inset-0 bg-red-950/75 flex flex-col items-center justify-center gap-2 p-4 text-center">
                <OctagonAlert className="w-10 h-10 text-red-400" />
                <p className="text-base font-bold text-red-100">一時停止中</p>
                <p className="text-xs text-red-200/90">現在このブースは調整のため停止しています。</p>
              </div>
            )}
          </div>
        </div>

        {/* Right / Bottom Arcade Control Deck */}
        <div className="arcade-deck-bg flex-1 lg:flex-none lg:rounded-2xl lg:border lg:border-white/10 p-4 flex flex-col justify-between gap-4">
          {/* Top Deck Row */}
          <div className="flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={startViewer}
              aria-label="映像再接続"
              className="w-11 h-11 rounded-xl bg-white/10 hover:bg-white/15 flex items-center justify-center text-zinc-200 shrink-0"
            >
              <Video className="w-5 h-5" />
            </button>

            <div className="arcade-trapezoid bg-[#17161e]/95 border-t border-white/10 px-6 py-2.5 text-center flex-1 max-w-[230px]">
              {stage !== 'idle' ? (
                <>
                  <p className="text-[10px] text-violet-300">残り時間</p>
                  <p className="font-mono text-2xl font-bold text-white tabular-nums tracking-wider">
                    {String(timeLeftSec).padStart(2, '0')} <span className="text-xs font-sans text-zinc-400">秒</span>
                  </p>
                </>
              ) : (
                <>
                  <p className="text-[10px] text-zinc-400">予約者数</p>
                  <p className="font-mono text-2xl font-bold text-white tabular-nums">
                    {queue.length} <span className="text-xs font-sans text-zinc-400">人</span>
                  </p>
                </>
              )}
            </div>

            <button
              type="button"
              onClick={() => setShowRuleModal(true)}
              aria-label="プレイルール"
              className="w-11 h-11 rounded-xl bg-white/10 hover:bg-white/15 flex items-center justify-center text-zinc-200 shrink-0"
            >
              <HelpCircle className="w-5 h-5" />
            </button>
          </div>

          {/* Stage instruction text */}
          <div className="text-center text-xs text-zinc-200 font-medium min-h-[18px]">
            {stage === 'idle' && (
              <span>
                {booth.emergencyStopped
                  ? '現在一時停止中です'
                  : booth.status !== 'active'
                    ? '現在メンテナンス中です'
                    : isRestocking
                      ? '景品補充中のため一時停止しています（タイマー停止中）'
                      : isBlockedByOtherTabOrDevice
                        ? '別端末または別タブで利用中です'
                        : isConsecutiveHold
                          ? `連続プレイ中（${consecutiveCompleted}/${maxConsecutivePlays} 回終了）· あと ${consecutiveHoldLeftSec ?? 0} 秒以内にPLAYできます`
                          : isOccupiedByOther
                            ? `${booth.currentPlayerName || '他のプレイヤー'} がプレイ中`
                            : isQueueAheadOfMe
                              ? '次の順番の方を案内中（予約優先）'
                              : myQueueIndex === 0 && turnStartLeftSec !== null
                                ? `順番が来ました！あと ${turnStartLeftSec} 秒以内に開始しない場合は交代します`
                                : myQueueIndex === 0 && canOperate
                                  ? '順番が来ました！PLAYを押してください。'
                                  : canOperate
                                    ? 'PLAYを押してスタート！'
                                    : 'ただいま準備中です'}
              </span>
            )}
            {stage === 'right' && <span className="text-violet-300">1/2：→ボタンを長押しして離すと次へ進みます</span>}
            {stage === 'depth' && <span className="text-violet-300">2/2：↑ボタンを長押しして離すと自動で下降します</span>}
            {stage === 'dropping' && <span className="text-amber-300">下降中：あと {timeLeftSec} 秒で終了します</span>}
            {stage === 'locked' && (
              <span className="inline-flex items-center gap-1 text-zinc-300">
                <Lock className="w-3.5 h-3.5" />
                まもなく終了します（あと {timeLeftSec} 秒）
              </span>
            )}
          </div>

          {/* Live Staff-Call Notices & Assist Exclusive Lock Banner (visible to everyone in booth) */}
          {(liveSupportNotices.length > 0 || isAssistLockedForMe || isAssistLockedByOther) && (
            <div className="space-y-1.5">
              {liveSupportNotices.map((n) => {
                const actionText =
                  n.type === 'reset_position'
                    ? '初期位置依頼'
                    : n.type === 'malfunction'
                      ? '不具合確認を依頼'
                      : '獲得判定を依頼';
                return (
                  <div
                    key={n.id}
                    className="rounded-xl bg-sky-500/15 border border-sky-400/40 px-3 py-2 text-xs text-sky-100 font-semibold flex items-center gap-2"
                  >
                    <MessageSquareWarning className="w-4 h-4 text-sky-300 shrink-0" />
                    <span className="leading-snug">
                      {n.displayName}さんが{actionText}しています
                    </span>
                  </div>
                );
              })}
              {isAssistLockedForMe && (
                <div className="rounded-xl bg-amber-500/15 border border-amber-400/45 px-3 py-2 text-xs text-amber-200 font-bold flex items-center gap-2">
                  <Lock className="w-4 h-4 text-amber-300 shrink-0" />
                  <span>アシスト達成中：景品を獲得するまでこの台はあなた専用です</span>
                </div>
              )}
              {isAssistLockedByOther && liveExclusiveLock && (
                <div className="rounded-xl bg-amber-500/15 border border-amber-400/45 px-3 py-2 text-xs text-amber-200 font-bold flex items-center gap-2">
                  <Lock className="w-4 h-4 text-amber-300 shrink-0" />
                  <span>
                    {liveExclusiveLock.displayName}さんがアシスト達成中のため、景品を獲得するまで専用台になっています
                  </span>
                </div>
              )}
            </div>
          )}

          {/* Control Buttons (→ and ↑ only) */}
          {stage === 'idle' ? (
            <div className="flex flex-col items-center justify-center gap-3 py-2">
              {isCharacterPrizeLocked && (
                <div className="w-full max-w-sm bg-amber-500/10 border border-amber-400/35 rounded-xl px-3.5 py-2.5 text-center space-y-1">
                  <p className="text-xs font-bold text-amber-200 inline-flex items-center gap-1.5">
                    <Lock className="w-3.5 h-3.5 shrink-0" />
                    No.{prizeUnlockInfo?.orderNumber} は未解放のためプレイ不可
                  </p>
                  <p className="text-[11px] text-zinc-300 leading-snug">
                    {prizeUnlockInfo?.prevOrderNumber
                      ? `先に No.${prizeUnlockInfo.prevOrderNumber} を獲得すると解放されます。`
                      : '前のキャラクターを獲得すると解放されます。'}
                  </p>
                </div>
              )}
              {isCharacterPrizeLocked ? (
                <button
                  type="button"
                  disabled
                  className="w-30 h-30 rounded-full border-4 bg-zinc-700/70 border-zinc-500 text-zinc-300 flex flex-col items-center justify-center gap-1 font-bold text-xs text-center leading-tight cursor-not-allowed opacity-75"
                >
                  <Lock className="w-6 h-6" />
                  <span>未解放</span>
                  <span className="text-[10px] font-normal text-zinc-400">プレイ不可</span>
                </button>
              ) : isRestocking ? (
                <div className="flex flex-col items-center gap-2">
                  <button
                    type="button"
                    disabled
                    className="w-32 h-32 rounded-full border-4 bg-amber-950/75 border-amber-400/60 text-amber-200 flex flex-col items-center justify-center gap-1 font-bold text-xs text-center leading-tight cursor-not-allowed opacity-95 px-2"
                  >
                    <Package className="w-6 h-6 text-amber-300" />
                    <span>景品補充中</span>
                    <span className="text-[10px] font-normal text-amber-100/80">カメラOFF</span>
                    {isConsecutiveHold && consecutiveHoldLeftSec !== null ? (
                      <span className="text-[10px] font-mono font-bold text-amber-300 tabular-nums">
                        {consecutiveHoldLeftSec}秒 停止中
                      </span>
                    ) : (
                      turnStartLeftSec !== null && (
                        <span className="text-[10px] font-mono font-bold text-amber-300 tabular-nums">
                          {turnStartLeftSec}秒 停止中
                        </span>
                      )
                    )}
                  </button>
                  {myQueueIndex >= 0 && (
                    <button
                      type="button"
                      disabled={busyAction}
                      onClick={handleToggleQueue}
                      className="min-h-[36px] px-4 rounded-xl bg-zinc-800 hover:bg-zinc-700 border border-white/15 text-xs font-semibold text-zinc-200"
                    >
                      予約解除（{myQueueIndex + 1}番目）
                    </button>
                  )}
                </div>
              ) : isAssistLockedByOther ? (
                <button
                  type="button"
                  disabled
                  className="w-32 h-32 rounded-full border-4 bg-amber-950/70 border-amber-500/60 text-amber-200 flex flex-col items-center justify-center gap-1 font-bold text-xs text-center leading-tight cursor-not-allowed opacity-90 px-2"
                >
                  <Lock className="w-5 h-5" />
                  <span>アシスト専用中</span>
                  <span className="text-[10px] font-normal text-amber-100/80 truncate max-w-full">
                    {liveExclusiveLock?.displayName || '他ユーザー'}
                  </span>
                </button>
              ) : isBlockedByOtherTabOrDevice && myQueueIndex < 0 ? (
                <button
                  type="button"
                  disabled
                  className="w-32 h-32 rounded-full border-4 bg-zinc-700/70 border-zinc-500 text-zinc-300 flex flex-col items-center justify-center gap-1 font-bold text-xs text-center leading-tight cursor-not-allowed opacity-70"
                >
                  <span>別端末・別タブで</span>
                  <span>利用中</span>
                </button>
              ) : (isOccupiedByOther || isQueueAheadOfMe) && !isConsecutiveHold ? (
                <button
                  type="button"
                  disabled={busyAction || (isBlockedByOtherTabOrDevice && myQueueIndex < 0)}
                  onClick={handleToggleQueue}
                  className={`w-30 h-30 rounded-full border-4 flex flex-col items-center justify-center gap-1 font-display font-extrabold text-lg transition-transform active:scale-95 ${
                    myQueueIndex >= 0
                      ? 'bg-zinc-700 border-violet-400 text-white'
                      : 'bg-violet-600 border-violet-300 text-white shadow-lg shadow-violet-900/50'
                  }`}
                >
                  <span className="leading-tight text-center">
                    {myQueueIndex >= 0 ? '予約解除' : 'PLAY\n予約'}
                  </span>
                  {myQueueIndex >= 0 && (
                    <span className="text-[10px] font-sans font-semibold text-violet-200">
                      現在 {myQueueIndex + 1}番目
                    </span>
                  )}
                </button>
              ) : (
                <button
                  type="button"
                  disabled={busyAction || !canOperate || booth.status !== 'active' || booth.emergencyStopped}
                  onClick={handleStartPlay}
                  className="w-30 h-30 rounded-full bg-violet-600 hover:bg-violet-500 border-4 border-violet-300 text-white shadow-xl shadow-violet-950/60 flex flex-col items-center justify-center gap-0.5 font-display font-extrabold text-2xl transition-transform active:scale-95 disabled:opacity-45 disabled:cursor-not-allowed"
                >
                  <span>{isConsecutiveHold ? '続ける' : 'PLAY'}</span>
                  <span className="text-[11px] font-mono font-semibold text-violet-100 tabular-nums">
                    {activeItem && effectivePriceCoins < basePriceCoins ? (
                      <>
                        <span className="line-through opacity-60 mr-1">{basePriceCoins}</span>
                        <span className="text-emerald-200">{effectivePriceCoins} LP</span>
                      </>
                    ) : (
                      `${effectivePriceCoins} LP`
                    )}
                  </span>
                  {isConsecutiveHold && consecutiveHoldLeftSec !== null ? (
                    <span className="text-[10px] font-sans font-bold text-amber-200 tabular-nums">
                      あと {consecutiveHoldLeftSec}秒
                    </span>
                  ) : (
                    turnStartLeftSec !== null && (
                      <span className="text-[10px] font-sans font-bold text-amber-200 tabular-nums">
                        残り {turnStartLeftSec}秒
                      </span>
                    )
                  )}
                </button>
              )}

              {/* Item Picker Button (eligible for this booth) */}
              <button
                type="button"
                onClick={() => setShowItemPicker(true)}
                className={`min-h-[38px] px-4 rounded-xl border text-xs font-semibold inline-flex items-center gap-1.5 transition-colors ${
                  activeItem
                    ? 'bg-emerald-600/20 border-emerald-400/50 text-emerald-200 hover:bg-emerald-600/30'
                    : 'bg-white/10 border-white/15 text-zinc-200 hover:bg-white/15'
                }`}
              >
                <Gift className="w-3.5 h-3.5" />
                {activeItem
                  ? `使用中: ${activeItem.name}`
                  : eligibleItems.length > 0
                    ? `アイテム使用（${eligibleItems.length}種）`
                    : 'アイテム使用'}
              </button>

              {isConsecutiveHold && (
                <button
                  type="button"
                  onClick={() => void releaseConsecutiveHold(true)}
                  className="min-h-[38px] px-4 rounded-xl bg-white/10 hover:bg-white/15 border border-white/15 text-xs font-semibold text-zinc-200"
                >
                  終了してホームへ戻る
                </button>
              )}

              {maxConsecutivePlays > 1 && !isConsecutiveHold && (
                <p className="text-[11px] text-violet-300/90 text-center tabular-nums">
                  連続プレイ上限: {maxConsecutivePlays}回まで
                </p>
              )}

              {isGuestMode && (
                <p className="text-[11px] text-zinc-400 text-center">
                  ログイン不要で全機能を利用できます（残高・予約・ランキング・履歴はこの端末で管理）
                </p>
              )}
            </div>
          ) : (
            <div className="space-y-4 py-1">
              <div className="grid grid-cols-2 gap-6 max-w-xs mx-auto items-center justify-items-center">
                {/* → Button: RIGHT_ON / RIGHT_OFF */}
                <button
                  type="button"
                  disabled={stage !== 'right' || !canOperate}
                  onPointerDown={(e) => {
                    e.currentTarget.setPointerCapture?.(e.pointerId);
                    handleRightStart();
                  }}
                  onPointerUp={handleRightEnd}
                  onPointerCancel={handleRightEnd}
                  onContextMenu={(e) => e.preventDefault()}
                  className={`w-24 h-24 rounded-full border-4 flex flex-col items-center justify-center select-none transition-all ${
                    stage === 'right' && canOperate
                      ? 'bg-[#f4f2f8] border-violet-400 text-violet-700 shadow-lg shadow-violet-500/40 active:scale-95'
                      : 'bg-zinc-600/60 border-zinc-400/50 text-zinc-300 opacity-55 cursor-not-allowed'
                  }`}
                >
                  <ArrowRight className="w-10 h-10 stroke-[2.5]" />
                  <span className="text-[10px] font-bold mt-0.5">右</span>
                </button>

                {/* ↑ Button: BACK_ON / BACK_OFF */}
                <button
                  type="button"
                  disabled={stage !== 'depth' || !canOperate}
                  onPointerDown={(e) => {
                    e.currentTarget.setPointerCapture?.(e.pointerId);
                    handleDepthStart();
                  }}
                  onPointerUp={handleDepthEnd}
                  onPointerCancel={handleDepthEnd}
                  onContextMenu={(e) => e.preventDefault()}
                  className={`w-24 h-24 rounded-full border-4 flex flex-col items-center justify-center select-none transition-all ${
                    stage === 'depth' && canOperate
                      ? 'bg-[#f4f2f8] border-violet-400 text-violet-700 shadow-lg shadow-violet-500/40 active:scale-95'
                      : 'bg-zinc-600/60 border-zinc-400/50 text-zinc-300 opacity-55 cursor-not-allowed'
                  }`}
                >
                  <ArrowUp className="w-10 h-10 stroke-[2.5]" />
                  <span className="text-[10px] font-bold mt-0.5">奥</span>
                </button>
              </div>

              <div className="flex items-center justify-center gap-2.5 flex-wrap">
                {isAdmin && (
                  <button
                    type="button"
                    onClick={() => endPlaySession('emergency_stopped', true)}
                    className="min-h-[40px] px-4 py-2 rounded-xl bg-red-600/20 hover:bg-red-600/30 border border-red-500/40 text-red-200 text-xs font-semibold inline-flex items-center gap-1.5"
                  >
                    <OctagonAlert className="w-4 h-4" />
                    緊急停止
                  </button>
                )}
              </div>
            </div>
          )}

          {/* Support button (available only during the player's own turn) */}
          <div className="pt-1 border-t border-white/10 flex flex-col items-center gap-1">
            <button
              type="button"
              disabled={!canRequestSupport}
              onClick={handleOpenSupport}
              className="min-h-[40px] px-4 py-2 rounded-xl bg-white/10 hover:bg-white/15 border border-white/10 text-zinc-100 text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-40 disabled:cursor-not-allowed"
            >
              <MessageSquareWarning className="w-4 h-4 text-violet-300" />
              サポート
            </button>
            {!canRequestSupport && (
              <span className="text-[10px] text-zinc-400">
                サポートは自分の番のみ利用できます
              </span>
            )}
          </div>
        </div>
      </div>

      {/* Booth Chat (real-time conversation among users inside this booth) */}
      <div className="w-full max-w-5xl mx-auto px-3 lg:px-4 pb-6 pt-2">
        <BoothChat boothId={booth.id} />
      </div>

      {/* Admin-only connection status modal */}
      {isAdmin && showMqttModal && (
        <div className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4">
          <div className="w-full max-w-md bg-[#23232b] border border-white/10 rounded-2xl p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-bold text-white">MQTT接続状態（サーバー管理）</h2>
              <button
                type="button"
                onClick={() => setShowMqttModal(false)}
                className="w-9 h-9 rounded-lg hover:bg-white/10 flex items-center justify-center text-zinc-400"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="space-y-2 text-xs text-zinc-300">
              <p>
                MQTT認証情報（<code className="text-violet-300">MQTT_USERNAME</code> / <code className="text-violet-300">MQTT_PASSWORD</code>）はサーバー側Secretsでのみ管理され、ブラウザには一切公開されません。
              </p>
              <div className="bg-[#18181f] border border-white/10 rounded-xl p-3 space-y-1.5 font-mono text-[11px]">
                <p>Secrets設定: <span className={mqttStatus.credentialsConfigured ? 'text-emerald-400' : 'text-red-400'}>{mqttStatus.credentialsConfigured ? '設定済み' : '未設定'}</span></p>
                <p>MQTT状態: <span className={mqttStatus.brokerState === 'connected' ? 'text-emerald-400' : 'text-red-400'}>{mqttStatus.brokerState}</span></p>
                <p>ESP32状態: <span className={isEspOnline ? 'text-emerald-400' : 'text-red-400'}>{mqttStatus.esp32Status}</span></p>
                <p>制御トピック: {mqttStatus.controlTopic}</p>
                <p>状態トピック: {mqttStatus.statusTopic}</p>
                <p>遅延測定: {mqttStatus.latencyText}（PING/ACK非対応のため）</p>
                <p>モード: シミュレーションモード</p>
              </div>
              {mqttStatus.brokerError && (
                <p className="text-xs text-red-300 bg-red-500/10 border border-red-500/30 rounded-lg p-2.5">
                  {mqttStatus.brokerError}
                </p>
              )}
            </div>
            <div className="flex gap-2 justify-end pt-1">
              <button
                type="button"
                onClick={async () => {
                  const r = await bridgeRef.current?.triggerReconnect();
                  if (!r?.ok) showToast(r?.error || '再接続できませんでした。', 'error');
                  else showToast('サーバーMQTTの再接続を実行しました。', 'info');
                }}
                className="min-h-[42px] px-4 rounded-xl bg-violet-600 hover:bg-violet-500 text-xs font-semibold text-white inline-flex items-center gap-1.5"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                再接続
              </button>
              <button
                type="button"
                onClick={() => setShowMqttModal(false)}
                className="min-h-[42px] px-4 rounded-xl bg-zinc-700 hover:bg-zinc-600 text-xs font-semibold text-white"
              >
                閉じる
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Play Rules Modal */}
      {showRuleModal && (
        <div className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4">
          <div className="w-full max-w-md bg-[#23232b] border border-white/10 rounded-2xl p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-bold text-white">遊び方</h2>
              <button
                type="button"
                onClick={() => setShowRuleModal(false)}
                className="w-9 h-9 rounded-lg hover:bg-white/10 flex items-center justify-center text-zinc-400"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <ol className="space-y-2 text-xs text-zinc-300 leading-relaxed list-decimal list-inside">
              <li>「PLAY」を押してスタートします。</li>
              <li>「→」ボタンを長押しして右へ移動し、離すと位置が決まります（最大10秒）。</li>
              <li>「↑」ボタンを長押しして奥へ移動し、離すと自動でアームが下降します（最大10秒）。</li>
              <li>下降開始から10秒経過すると自動で終了し、次の予約者へ交代します（続けて遊ぶ場合は再度予約できます）。</li>
              <li>同じアカウントで複数端末・複数タブ・複数ブースを同時に予約・プレイすることはできません。</li>
              <li>予約中にこのブース画面から離れると、予約は自動で無効（解除）になります。</li>
              <li>映像や通信が途切れた場合は、安全のため自動で停止します。</li>
            </ol>
            {booth.playRule && (
              <div className="border-t border-white/10 pt-3 text-xs text-zinc-300 whitespace-pre-wrap">
                {booth.playRule}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Support Request Modal */}
      {showSupportModal && (
        <div className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4">
          <form
            onSubmit={handleSubmitSupport}
            className="w-full max-w-md bg-[#23232b] border border-white/10 rounded-2xl p-5 space-y-4"
          >
            <div className="flex items-center justify-between">
              <h2 className="text-base font-bold text-white flex items-center gap-2">
                <MessageSquareWarning className="w-5 h-5 text-violet-400" />
                サポート依頼
              </h2>
              <button
                type="button"
                onClick={() => setShowSupportModal(false)}
                className="w-9 h-9 rounded-lg hover:bg-white/10 flex items-center justify-center text-zinc-400"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="space-y-2">
              <p className="text-xs text-zinc-400">ご希望の内容を選んで送信してください。</p>
              {(
                [
                  { id: 'reset_position', label: '初期位置にしてほしい' },
                  { id: 'malfunction', label: '機械の不具合' },
                  { id: 'win_judgment', label: '獲得判定' },
                ] as { id: SupportRequestType; label: string }[]
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setSupportType(opt.id)}
                  className={`w-full min-h-[46px] px-4 rounded-xl border text-left text-sm font-semibold transition-colors ${
                    supportType === opt.id
                      ? 'bg-violet-600/25 border-violet-400 text-white'
                      : 'bg-[#18181f] border-white/10 text-zinc-300 hover:bg-white/5'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            <label className="block space-y-1 text-xs">
              <span className="text-zinc-300">詳細メモ（任意）</span>
              <textarea
                value={supportNote}
                onChange={(e) => setSupportNote(e.target.value)}
                maxLength={300}
                rows={3}
                placeholder="状況があれば簡単にご記入ください"
                className="w-full p-3 rounded-xl bg-[#18181f] border border-white/10 text-white placeholder:text-zinc-500 focus:outline-none focus:border-violet-500"
              />
            </label>

            <div className="flex gap-2 justify-end pt-1">
              <button
                type="button"
                onClick={() => setShowSupportModal(false)}
                className="min-h-[42px] px-4 rounded-xl bg-zinc-700 hover:bg-zinc-600 text-xs font-semibold text-white"
              >
                キャンセル
              </button>
              <button
                type="submit"
                disabled={submittingSupport}
                className="min-h-[42px] px-5 rounded-xl bg-violet-600 hover:bg-violet-500 text-xs font-semibold text-white disabled:opacity-50"
              >
                {submittingSupport ? '送信中...' : '送信する'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Item Picker Modal */}
      {showItemPicker && booth && (
        <div
          className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4"
          onClick={() => setShowItemPicker(false)}
        >
          <div
            className="w-full max-w-md bg-[#23232b] border border-white/10 rounded-2xl p-5 space-y-4 max-h-[85vh] flex flex-col"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-2 shrink-0">
              <h2 className="text-base font-bold text-white flex items-center gap-2">
                <Gift className="w-5 h-5 text-violet-400" />
                この台で使えるアイテム
              </h2>
              <button
                type="button"
                onClick={() => setShowItemPicker(false)}
                className="w-9 h-9 rounded-lg hover:bg-white/10 flex items-center justify-center text-zinc-400"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="overflow-y-auto space-y-2.5 flex-1 min-h-0">
              {eligibleItems.length === 0 ? (
                <p className="text-xs text-zinc-400 text-center py-8">
                  この台で使用可能なプレイ用アイテムを所持していません。
                </p>
              ) : (
                eligibleItems.map((it) => {
                  const ef = getItemEffect(it.effectId);
                  const rMeta = RARITY_META[it.rarity || 'common'];
                  const isSelected = activeItem?.itemId === it.itemId;
                  return (
                    <button
                      key={it.itemId}
                      type="button"
                      onClick={() => {
                        setSelectedItem(isSelected ? null : it);
                        setShowItemPicker(false);
                        showToast(
                          isSelected
                            ? 'アイテム選択を解除しました。'
                            : `「${it.name}」を次のプレイに適用します。`,
                          'success'
                        );
                      }}
                      className={`w-full text-left p-3 rounded-xl border flex items-center gap-3 transition-colors ${
                        isSelected
                          ? 'bg-emerald-600/20 border-emerald-400/60'
                          : 'bg-[#18181f] border-white/10 hover:border-violet-400/50'
                      }`}
                    >
                      <div className="w-12 h-12 rounded-lg bg-[#23232b] border border-white/10 overflow-hidden shrink-0 flex items-center justify-center">
                        {it.imageUrl ? (
                          <img src={it.imageUrl} alt={it.name} className="w-full h-full object-cover" />
                        ) : (
                          <Gift className="w-5 h-5 text-violet-300" />
                        )}
                      </div>
                      <div className="flex-1 min-w-0 space-y-0.5 text-xs">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-bold text-white truncate">{it.name}</span>
                          <span className="font-mono text-zinc-300 tabular-nums shrink-0">
                            ×{it.quantity}
                          </span>
                        </div>
                        <div className="flex flex-wrap items-center gap-1.5 text-[10px]">
                          <span className={`px-1.5 py-0.5 rounded border font-bold ${rMeta.badgeClass}`}>
                            {rMeta.shortLabel}
                          </span>
                          <span className="text-violet-300 font-semibold">
                            {ef?.label || it.effectId}
                          </span>
                        </div>
                        <p className="text-[10px] text-zinc-400 truncate">
                          {formatItemTargetBooths(it.targetBoothIds, booths)}
                        </p>
                      </div>
                    </button>
                  );
                })
              )}
            </div>

            <div className="flex justify-between gap-2 shrink-0">
              {activeItem ? (
                <button
                  type="button"
                  onClick={() => {
                    setSelectedItem(null);
                    setShowItemPicker(false);
                  }}
                  className="min-h-[40px] px-4 rounded-xl bg-zinc-700 hover:bg-zinc-600 text-xs font-semibold text-white"
                >
                  選択を解除
                </button>
              ) : (
                <span />
              )}
              <button
                type="button"
                onClick={() => setShowItemPicker(false)}
                className="min-h-[40px] px-5 rounded-xl bg-violet-600 hover:bg-violet-500 text-xs font-semibold text-white"
              >
                閉じる
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
