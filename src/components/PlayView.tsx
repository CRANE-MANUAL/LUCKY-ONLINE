import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowRight,
  ArrowUp,
  ChevronLeft,
  HelpCircle,
  Lock,
  Maximize2,
  MessageSquareWarning,
  Minimize2,
  OctagonAlert,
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
  db,
  generateOrderCode,
  handleFirestoreError,
  OperationType,
} from '../lib/firebase';
import {
  applyGuestRefund,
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
import { createWinJudgmentExpiresAt } from '../lib/winJudgmentCleanup';
import { startCameraViewer, WebRtcSessionHandle, WebRtcStats } from '../lib/webrtc';
import { Booth, QueueEntry, SupportRequestType, UserProfile } from '../types';

type ControlStage = 'idle' | 'right' | 'depth' | 'dropping' | 'locked';

const MAX_MOVE_MS = 10_000;
const DROP_AUTO_END_MS = 8_000;
const UP_SFX_DELAY_MS = 3_800;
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
    selectedBoothId,
    selectedPrizeId,
    settings,
    setLastPlayedInfo,
    navigate,
    showToast,
  } = useApp();
  const { prefs: soundPrefs, toggleAllSound } = useSoundPreferences();
  const isSoundEnabled = soundPrefs.bgmEnabled || soundPrefs.sfxEnabled;

  const booth = booths.find((b) => b.id === selectedBoothId) || null;
  const selectedPrize =
    (selectedPrizeId ? prizes.find((p) => p.id === selectedPrizeId) : undefined) ||
    (booth?.prizeId ? prizes.find((p) => p.id === booth.prizeId) : undefined) ||
    (booth ? prizes.find((p) => p.boothId === booth.id) : undefined) ||
    null;
  const effectivePrizeId = selectedPrize?.id || booth?.prizeId || '';
  const effectivePrizeName = selectedPrize?.title || booth?.prizeName || booth?.name || '';
  const effectivePriceCoins =
    typeof selectedPrize?.priceCoins === 'number' && selectedPrize.priceCoins >= 0
      ? selectedPrize.priceCoins
      : (booth?.priceCoins ?? 0);
  const effectiveWinRewardPoints =
    typeof selectedPrize?.winRewardPoints === 'number' && selectedPrize.winRewardPoints >= 0
      ? selectedPrize.winRewardPoints
      : winRewardPoints;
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

  const [showMqttModal, setShowMqttModal] = useState(false);
  const [showRuleModal, setShowRuleModal] = useState(false);
  const [showSupportModal, setShowSupportModal] = useState(false);
  const [supportType, setSupportType] = useState<SupportRequestType>('win_judgment');
  const [supportNote, setSupportNote] = useState('');
  const [submittingSupport, setSubmittingSupport] = useState(false);

  const activeUid = firebaseUser?.uid || guestState.uid;
  const isGuestMode = !firebaseUser || !profile;
  const isMyTurn = Boolean(
    booth &&
      stage !== 'idle' &&
      (isGuestMode || booth.currentPlayerId === firebaseUser?.uid)
  );
  const myQueueIndex = firebaseUser
    ? queue.findIndex((q) => q.uid === firebaseUser.uid)
    : -1;
  const isOccupiedByOther = Boolean(
    booth &&
      booth.currentPlayerId &&
      booth.currentPlayerId !== activeUid &&
      (!booth.turnExpiresAt || booth.turnExpiresAt > Date.now())
  );
  const isMySessionElsewhere = Boolean(
    booth &&
      firebaseUser &&
      booth.currentPlayerId === firebaseUser.uid &&
      (!booth.turnExpiresAt || booth.turnExpiresAt > Date.now()) &&
      stage === 'idle'
  );
  const isPlayingOtherBooth = Boolean(
    firebaseUser &&
      booths.some(
        (b) =>
          b.id !== booth?.id &&
          b.currentPlayerId === firebaseUser.uid &&
          (!b.turnExpiresAt || b.turnExpiresAt > Date.now())
      )
  );
  const isBlockedByOtherTabOrDevice =
    isMySessionElsewhere || isPlayingOtherBooth || hasRemoteTabLock;
  const isQueueAheadOfMe = queue.length > 0 && myQueueIndex !== 0;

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

  const isVideoLive = webrtcStats.status === 'connected';
  const isRelayVideoLive = isVideoLive && webrtcStats.mode === 'relay';
  const isWebRtcVideoLive = isVideoLive && !isRelayVideoLive;
  const canOperate = isEspOnline && isVideoLive;

  // Connect server-signaled WebRTC viewer automatically (works for both signed-in users & guests up to 15 viewers)
  const startViewer = useCallback(() => {
    if (!booth || !videoRef.current) return;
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
    startViewer();
    return () => {
      webrtcRef.current?.stop();
      webrtcRef.current = null;
    };
  }, [booth?.id, firebaseUser?.uid]);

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
    if (!firebaseUser || typeof BroadcastChannel === 'undefined') {
      setHasRemoteTabLock(false);
      return;
    }
    const channel = new BroadcastChannel('lucky_online_play_guard');
    const uid = firebaseUser.uid;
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
  }, [firebaseUser?.uid, booth?.id, stage, myQueueIndex]);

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
              status: 'pending',
              createdAt: serverTimestamp(),
              expiresAt: createWinJudgmentExpiresAt(),
            }).catch(() => {});
          }
        }

        if (
          finishedBooth &&
          firebaseUser &&
          finishedBooth.currentPlayerId === firebaseUser.uid &&
          (!finishedSessionId || finishedBooth.currentSessionId === finishedSessionId)
        ) {
          try {
            await updateDoc(doc(db, 'booths', finishedBooth.id), {
              currentPlayerId: null,
              currentPlayerName: null,
              currentSessionId: null,
              turnExpiresAt: null,
              updatedAt: serverTimestamp(),
            });
          } catch (err) {
            console.warn('Failed to release booth lock:', err);
          }
        }

        activeCostCoinsRef.current = 0;
        deductedSplitRef.current = { free: 0, paid: 0 };
        setStage('idle');
        setActiveSessionId(null);
        setActiveHistoryId(null);
        setTimeLeftSec(0);

        if (returnHome && hadActivePlay) {
          webrtcRef.current?.stop();
          webrtcRef.current = null;
          navigate('home');
        }
      } finally {
        endingRef.current = false;
      }
    },
    [
      booth,
      firebaseUser,
      profile,
      stage,
      activeSessionId,
      activeHistoryId,
      effectivePrizeId,
      effectivePrizeName,
      effectivePriceCoins,
      effectiveWinRewardPoints,
      refundPlayAtomic,
      refreshGuestState,
      navigate,
      showToast,
    ]
  );

  // React to DROP_SENT_SIMULATION from crane/001/status (keep waiting for the 8-second auto-end!)
  useEffect(() => {
    if (
      stage === 'dropping' &&
      mqttStatus.esp32Status === 'DROP_SENT_SIMULATION'
    ) {
      setStage('locked');
      showToast('アーム下降中です。まもなく終了します。', 'info');
    }
  }, [stage, mqttStatus.esp32Status, showToast]);

  // Auto-end exactly 8 seconds after BACK_OFF (start of drop) and hand off to next player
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
        endPlaySession('completed', true);
        showToast('プレイが終了しました。続けて遊ぶ場合は再度予約してください。', 'info');
      }
    };
    tick();
    const id = window.setInterval(tick, 200);
    return () => window.clearInterval(id);
  }, [stage, endPlaySession, showToast]);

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
    if (booth && firebaseUser && myQueueIndex >= 0 && stage === 'idle') {
      inQueueRef.current = { boothId: booth.id, uid: firebaseUser.uid };
    } else if (myQueueIndex < 0) {
      inQueueRef.current = null;
    }
  }, [booth?.id, firebaseUser?.uid, myQueueIndex, stage]);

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
    const activeUserUid = firebaseUser?.uid;
    return () => {
      const queued = inQueueRef.current;
      if (
        queued &&
        (!activeBoothId || queued.boothId === activeBoothId) &&
        (!activeUserUid || queued.uid === activeUserUid)
      ) {
        inQueueRef.current = null;
        void leaveQueueOnExit(queued.boothId, queued.uid);
      }
    };
  }, [booth?.id, firebaseUser?.uid, leaveQueueOnExit]);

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
      firebaseUser &&
      stage === 'idle' &&
      myQueueIndex === 0 &&
      queue.length > 1 &&
      !isOccupiedByOther &&
      !isBlockedByOtherTabOrDevice
  );

  useEffect(() => {
    if (!shouldCountTurnStart || !booth || !firebaseUser) {
      turnStartDeadlineRef.current = null;
      setTurnStartLeftSec(null);
      return;
    }

    if (!turnStartDeadlineRef.current) {
      turnStartDeadlineRef.current = Date.now() + TURN_START_TIMEOUT_MS;
    }

    const yieldTurn = async () => {
      if (autoYieldingRef.current) return;
      autoYieldingRef.current = true;
      selfLeavingQueueRef.current = true;
      inQueueRef.current = null;
      try {
        const boothRef = doc(db, 'booths', booth.id);
        const entryRef = doc(db, 'booths', booth.id, 'queue', firebaseUser.uid);
        await runTransaction(db, async (trx) => {
          const [boothSnap, entrySnap] = await Promise.all([
            trx.get(boothRef),
            trx.get(entryRef),
          ]);
          if (!entrySnap.exists() || !boothSnap.exists()) return;
          const b = boothSnap.data() as Booth;
          if (b.currentPlayerId === firebaseUser.uid) return;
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
  }, [shouldCountTurnStart, booth?.id, firebaseUser?.uid, showToast]);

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

    // During auto-drop after BACK_OFF, allow the 8s auto-end timer to finish cleanly despite transient video blips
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

    // Login-free guest play (local storage balance/history + X-Guest-Id server command)
    if (!firebaseUser || !profile) {
      if (isOccupiedByOther || queue.length > 0) {
        showToast('現在他のプレイヤーが利用中または予約待ちのため、空きが出るまでお待ちください。', 'info');
        return;
      }
      const currentGuest = loadGuestState();
      if (currentGuest.coins < effectivePriceCoins) {
        showToast(
          `コインが不足しています（必要: ${effectivePriceCoins} LP / 保有: ${currentGuest.coins} LP）。`,
          'error'
        );
        return;
      }
      setBusyAction(true);
      const sessionId = `sess_${Date.now()}_${Math.random().toString(16).slice(2, 8)}`;
      const historyId = `gplay_${Date.now()}_${Math.random().toString(16).slice(2, 8)}`;
      try {
        const res = await bridgeRef.current?.sendCommand(booth.id, 'START', sessionId, {
          tabId: tabIdRef.current,
        });
        if (!res?.ok) {
          throw new Error(res?.error || 'START信号の送信に失敗しました。');
        }
        const recorded = recordGuestPlayStart({
          boothId: booth.id,
          boothCode: booth.code,
          boothName: booth.name,
          prizeName: effectivePrizeName,
          costCoins: effectivePriceCoins,
          sessionId,
          historyId,
          orderCode: generateOrderCode('GST'),
        });
        refreshGuestState();
        if (!recorded.ok) {
          await bridgeRef.current?.sendStop(booth.id, sessionId, tabIdRef.current);
          throw new Error(recorded.error || 'コインが不足しています。');
        }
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
          prizeName: effectivePrizeName,
          sessionId,
          rewardPoints: effectiveWinRewardPoints,
        });
        setTimeLeftSec(booth.turnTimeSec);
        setStage('right');
        unlockAudio();
        playStartSfx();
        bridgeRef.current?.startKeepalive(() => {
          endPlaySession('emergency_stopped', false, true, true);
          showToast('通信が途絶えたため、プレイを中断しました。', 'error');
        }, tabIdRef.current);
        showToast('ゲストプレイ開始！まず「→」ボタンを長押ししてください。', 'success');
      } catch (err) {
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
    const expiresAt = Date.now() + booth.turnTimeSec * 1000;

    let committedSplit = { free: 0, paid: 0 };
    try {
      selfLeavingQueueRef.current = true;
      await runTransaction(db, async (trx) => {
        const userRef = doc(db, 'users', firebaseUser.uid);
        const boothRef = doc(db, 'booths', booth.id);
        const queueRef = doc(db, 'booths', booth.id, 'queue', firebaseUser.uid);
        const [userSnap, boothSnap, queueSnap] = await Promise.all([
          trx.get(userRef),
          trx.get(boothRef),
          trx.get(queueRef),
        ]);

        if (!userSnap.exists() || !boothSnap.exists()) {
          throw new Error('ユーザー情報またはブース情報が見つかりません。');
        }
        const u = userSnap.data() as UserProfile;
        const b = boothSnap.data() as Booth;

        if (b.status !== 'active' || b.emergencyStopped) {
          throw new Error('このブースは稼働していません。');
        }
        const stillLocked =
          b.currentPlayerId && (!b.turnExpiresAt || b.turnExpiresAt > Date.now());
        if (stillLocked) {
          throw new Error(
            b.currentPlayerId === firebaseUser.uid
              ? '別端末または別タブで既にプレイ中です。'
              : '他のプレイヤーが操作中です。順番待ちをご利用ください。'
          );
        }
        if (queue.length > 0 && (!queueSnap.exists() || myQueueIndex !== 0)) {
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

      // Send plaintext START through authenticated server proxy (server verifies booth lock + per-prize coin consumption + tabId)
      const res = await bridgeRef.current?.sendCommand(booth.id, 'START', sessionId, {
        historyId,
        txId,
        prizeId: effectivePrizeId || undefined,
        tabId: tabIdRef.current,
      });
      if (!res?.ok) {
        // Release booth lock & automatically refund LP if START failed
        await updateDoc(doc(db, 'booths', booth.id), {
          currentPlayerId: null,
          currentPlayerName: null,
          currentSessionId: null,
          turnExpiresAt: null,
          updatedAt: serverTimestamp(),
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
        prizeName: effectivePrizeName,
        sessionId,
        rewardPoints: effectiveWinRewardPoints,
      });
      setTimeLeftSec(booth.turnTimeSec);
      setStage('right');
      unlockAudio();
      playStartSfx();

      // Keep browser alive signal going so server continues 100ms HEARTBEAT until BACK_OFF
      bridgeRef.current?.startKeepalive(() => {
        endPlaySession('emergency_stopped', false, true, true);
        showToast('通信が途絶えたため、プレイを中断しました。', 'error');
      }, tabIdRef.current);

      showToast('プレイ開始！まず「→」ボタンを長押ししてください。', 'success');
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
    if (!firebaseUser || !profile) {
      showToast('順番待ち予約はログインが必要です。空き台になるとログイン不要でプレイできます。', 'info');
      navigate('login');
      return;
    }
    setBusyAction(true);
    try {
      const boothRef = doc(db, 'booths', booth.id);
      const entryRef = doc(db, 'booths', booth.id, 'queue', firebaseUser.uid);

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
        const conflictMsg = await checkOtherBoothParticipation(firebaseUser.uid, booth.id);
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
            b.currentPlayerId === firebaseUser.uid &&
            (!b.turnExpiresAt || b.turnExpiresAt > Date.now())
          ) {
            throw new Error('現在プレイ中のため予約できません。');
          }
          if (entrySnap.exists()) {
            throw new Error('すでに予約済みです（別端末・別タブを確認してください）。');
          }
          trx.set(entryRef, {
            uid: firebaseUser.uid,
            displayName: profile.displayName,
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
        handleFirestoreError(err, OperationType.WRITE, `booths/${booth.id}/queue/${firebaseUser.uid}`);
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

  // Step 4 & 5: BACK_ON (hold, max 10s) -> BACK_OFF (release -> ESP32 auto drop, 8s countdown to auto-end & handoff)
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

    // Play drop SFX immediately and schedule return/up SFX halfway through the 8s cycle
    playDownSfx();
    if (upSfxTimerRef.current !== null) {
      window.clearTimeout(upSfxTimerRef.current);
    }
    upSfxTimerRef.current = window.setTimeout(() => {
      upSfxTimerRef.current = null;
      playUpSfx();
    }, UP_SFX_DELAY_MS);

    // Stop keepalive, start 8-second auto-end timer, and send BACK_OFF (no standalone DROP command)
    bridgeRef.current?.stopKeepalive();
    dropDeadlineRef.current = Date.now() + DROP_AUTO_END_MS;
    setTimeLeftSec(8);
    setStage('dropping');
    await bridgeRef.current?.sendCommand(booth.id, 'BACK_OFF', activeSessionId, {
      tabId: tabIdRef.current,
    });
  };

  const handleOpenSupport = () => {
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
        prizeName: effectivePrizeName.slice(0, 100),
        sessionId: activeSessionId || null,
        historyId: activeHistoryId || null,
        type: supportType,
        note: supportNote.trim().slice(0, 300),
        status: 'unread',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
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
            if (isMyTurn) {
              endPlaySession('cancelled', true, false);
            } else if (booth && firebaseUser && myQueueIndex >= 0) {
              inQueueRef.current = null;
              void leaveQueueOnExit(booth.id, firebaseUser.uid);
            }
            navigate('booths', null, null);
          }}
          className="inline-flex items-center gap-1 min-h-[40px] px-2 text-xs font-semibold text-zinc-200 hover:text-white whitespace-nowrap shrink-0"
        >
          <ChevronLeft className="w-5 h-5" />
          戻る
        </button>
        <div className="text-center min-w-0 flex-1">
          <p className="text-sm font-bold truncate">{effectivePrizeName || booth.name}</p>
          <p className="text-[10px] font-mono text-zinc-400 truncate">
            {booth.code} · 獲得 +{effectiveWinRewardPoints} LP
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
              onClick={() => navigate('coin_history')}
              className="min-h-[38px] px-3.5 py-1.5 rounded-xl bg-violet-600/25 border border-violet-500/40 text-violet-200 text-xs font-semibold hover:bg-violet-600/35 whitespace-nowrap shrink-0"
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
            {isVideoLive && (
              <button
                type="button"
                onClick={toggleFullscreen}
                aria-label={isFullscreen ? '全画面を終了' : '全画面表示'}
                className="absolute bottom-3 right-3 z-10 w-10 h-10 rounded-xl bg-black/65 hover:bg-black/80 border border-white/15 flex items-center justify-center text-white transition-colors"
              >
                {isFullscreen ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
              </button>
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
                    : isBlockedByOtherTabOrDevice
                      ? '別端末または別タブで利用中です'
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

          {/* Control Buttons (→ and ↑ only) */}
          {stage === 'idle' ? (
            <div className="flex flex-col items-center justify-center gap-3 py-2">
              {isBlockedByOtherTabOrDevice && myQueueIndex < 0 ? (
                <button
                  type="button"
                  disabled
                  className="w-32 h-32 rounded-full border-4 bg-zinc-700/70 border-zinc-500 text-zinc-300 flex flex-col items-center justify-center gap-1 font-bold text-xs text-center leading-tight cursor-not-allowed opacity-70"
                >
                  <span>別端末・別タブで</span>
                  <span>利用中</span>
                </button>
              ) : isOccupiedByOther || isQueueAheadOfMe ? (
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
                  <span>PLAY</span>
                  <span className="text-[11px] font-mono font-semibold text-violet-100 tabular-nums">
                    {effectivePriceCoins} LP
                  </span>
                  {turnStartLeftSec !== null && (
                    <span className="text-[10px] font-sans font-bold text-amber-200 tabular-nums">
                      残り {turnStartLeftSec}秒
                    </span>
                  )}
                </button>
              )}

              {isGuestMode && (
                <p className="text-[11px] text-zinc-400 text-center">
                  ログイン不要でゲストプレイ中（残高・履歴はこの端末に保存）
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

          {/* Always-accessible Support button (reset position / malfunction / win judgment) */}
          <div className="pt-1 border-t border-white/10 flex justify-center">
            <button
              type="button"
              onClick={handleOpenSupport}
              className="min-h-[40px] px-4 py-2 rounded-xl bg-white/10 hover:bg-white/15 border border-white/10 text-zinc-100 text-xs font-semibold inline-flex items-center gap-1.5"
            >
              <MessageSquareWarning className="w-4 h-4 text-violet-300" />
              サポート
            </button>
          </div>
        </div>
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
              <li>下降開始から8秒経過すると自動で終了し、次の予約者へ交代します（続けて遊ぶ場合は再度予約できます）。</li>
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
    </div>
  );
}
