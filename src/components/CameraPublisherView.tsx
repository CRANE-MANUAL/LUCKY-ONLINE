import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Camera,
  CheckCircle2,
  ChevronLeft,
  Hand,
  MessageSquareWarning,
  Package,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  SkipForward,
  Square,
  Sun,
  Trophy,
  Users,
  Video,
  VideoOff,
  XCircle,
} from 'lucide-react';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  limit,
  onSnapshot,
  orderBy,
  query,
  runTransaction,
  serverTimestamp,
  updateDoc,
  where,
} from 'firebase/firestore';
import { useApp } from '../context/AppContext';
import { apiUrl } from '../lib/api';
import { db, generateOrderCode, handleFirestoreError, OperationType } from '../lib/firebase';
import { createHistoryExpiresAt } from '../lib/historyCleanup';
import {
  getSupportStatusMeta,
  getSupportTypeLabel,
  normalizeSupportStatus,
  SUPPORT_STATUS_OPTIONS,
} from '../lib/supportStatus';
import {
  acquireCameraStream,
  GuestJudgmentPrompt,
  startCameraPublisher,
  WebRtcPublisherHandle,
  WebRtcStats,
} from '../lib/webrtc';
import { isWinJudgmentExpired } from '../lib/winJudgmentCleanup';
import { getAssistKey } from '../lib/assistKey';
import { formatRewardRange, getPrizeRewardRange, rollRewardPoints } from '../lib/rewardPoints';
import { isAfter2027StartJst, tryClaimFirstWinner2027 } from '../lib/firstWinner2027';
import { AssistAlert, AssistExclusiveLock, Booth, InventoryItem, PokedexEntry, QueueEntry, SupportRequest, SupportRequestStatus, UserProfile, WinJudgment } from '../types';
import { BoothChat } from './BoothChat';

interface WakeLockSentinelLike {
  release: () => Promise<void>;
  released?: boolean;
}

export function CameraPublisherView() {
  const { firebaseUser, isAdmin, isBroadcaster, booths, prizes, items, characters, settings, winRewardPoints, navigate, showToast } = useApp();

  const resolvePrizeForJudgment = useCallback(
    (prizeId?: string | null, prizeName?: string | null) => {
      if (prizeId) {
        const byId = prizes.find((p) => p.id === prizeId);
        if (byId) return byId;
      }
      const cleanName = (prizeName || '').trim();
      if (cleanName) {
        const byName = prizes.find((p) => p.title.trim() === cleanName);
        if (byName) return byName;
      }
      return undefined;
    },
    [prizes]
  );

  const getAuthoritativeRewardRange = useCallback(
    (prizeId?: string | null, prizeName?: string | null, fallbackRewardPoints?: number | null) => {
      const matched = resolvePrizeForJudgment(prizeId, prizeName);
      if (matched) {
        return getPrizeRewardRange(matched, winRewardPoints);
      }
      const safeGlobal =
        typeof winRewardPoints === 'number' && winRewardPoints > 0
          ? winRewardPoints
          : typeof fallbackRewardPoints === 'number' && fallbackRewardPoints > 0
            ? fallbackRewardPoints
            : winRewardPoints;
      return getPrizeRewardRange(undefined, safeGlobal);
    },
    [resolvePrizeForJudgment, winRewardPoints]
  );
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const pubRef = useRef<WebRtcPublisherHandle | null>(null);
  const heartbeatRef = useRef<number | null>(null);
  const wakeLockRef = useRef<WakeLockSentinelLike | null>(null);
  const publishingRef = useRef(false);
  const activeBoothIdRef = useRef('');

  const [boothId, setBoothId] = useState(booths[0]?.id || '');
  const [facing, setFacing] = useState<'environment' | 'user'>('environment');
  const [resolution, setResolution] = useState<'720p' | '480p'>('720p');
  const [adaptiveQuality, setAdaptiveQuality] = useState(true);
  const [publishing, setPublishing] = useState(false);
  const [switchingCamera, setSwitchingCamera] = useState(false);
  const [wakeLockState, setWakeLockState] = useState<'off' | 'active' | 'unsupported'>('off');
  const [stats, setStats] = useState<WebRtcStats>({ status: 'idle', rttMs: null, fps: null });
  const [errorText, setErrorText] = useState('');
  const [fsJudgments, setFsJudgments] = useState<WinJudgment[]>([]);
  const [guestJudgments, setGuestJudgments] = useState<GuestJudgmentPrompt[]>([]);
  const [assistAlerts, setAssistAlerts] = useState<AssistAlert[]>([]);
  const [exclusiveLock, setExclusiveLock] = useState<AssistExclusiveLock | null>(null);
  const [releasingLock, setReleasingLock] = useState(false);
  const [togglingRestock, setTogglingRestock] = useState(false);
  const [resolvingAssistId, setResolvingAssistId] = useState<string | null>(null);
  const [judgingId, setJudgingId] = useState<string | null>(null);
  const [supportRequests, setSupportRequests] = useState<SupportRequest[]>([]);
  const [updatingSupportId, setUpdatingSupportId] = useState<string | null>(null);
  const [showResolvedSupport, setShowResolvedSupport] = useState(false);
  const [boothQueue, setBoothQueue] = useState<QueueEntry[]>([]);
  const [skippingQueueUid, setSkippingQueueUid] = useState<string | null>(null);
  const supportInitializedRef = useRef(false);
  const seenSupportIdsRef = useRef<Set<string>>(new Set());
  const autoResolvingAssistIdsRef = useRef<Set<string>>(new Set());
  const resolveFsRef = useRef<((item: WinJudgment, outcome: 'won' | 'lost' | 'refund') => Promise<void>) | null>(null);
  const resolveGuestRef = useRef<((item: GuestJudgmentPrompt, outcome: 'won' | 'lost' | 'refund') => Promise<void>) | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    if (!boothId && booths.length > 0) setBoothId(booths[0].id);
  }, [booths, boothId]);

  const selectedBooth = booths.find((b) => b.id === boothId) || null;
  const isRestocking = Boolean(selectedBooth?.restocking);

  // Tick every second to update remaining TTL countdown & auto-hide expired prompts
  useEffect(() => {
    const id = window.setInterval(() => {
      const now = Date.now();
      setNowMs(now);
      setGuestJudgments((prev) => prev.filter((j) => j.status === 'pending' && j.expiresAtMs > now));
      setAssistAlerts((prev) => prev.filter((a) => a.status === 'pending' && a.expiresAtMs > now));
    }, 1000);
    return () => window.clearInterval(id);
  }, []);

  // Poll pending assist alerts for selected booth (works even before publishing starts)
  useEffect(() => {
    if (!firebaseUser || !isBroadcaster || !boothId) {
      setAssistAlerts([]);
      setExclusiveLock(null);
      return;
    }
    let cancelled = false;
    const fetchAlerts = async () => {
      try {
        const token = await firebaseUser.getIdToken();
        const [alertsRes, liveRes] = await Promise.all([
          fetch(apiUrl(`/api/booths/${encodeURIComponent(boothId)}/assist-alerts`), {
            headers: { Authorization: `Bearer ${token}` },
            cache: 'no-store',
          }),
          fetch(apiUrl(`/api/booths/${encodeURIComponent(boothId)}/live-status`), {
            cache: 'no-store',
          }),
        ]);
        if (!cancelled && alertsRes.ok) {
          const json = (await alertsRes.json()) as { alerts?: AssistAlert[] };
          if (Array.isArray(json.alerts) && !cancelled) {
            const now = Date.now();
            setAssistAlerts(json.alerts.filter((a) => a.status === 'pending' && a.expiresAtMs > now));
          }
        }
        if (!cancelled && liveRes.ok) {
          const liveJson = (await liveRes.json()) as { exclusiveLock?: AssistExclusiveLock | null };
          setExclusiveLock(liveJson.exclusiveLock || null);
        }
      } catch {
        // ignore transient polling error
      }
    };
    void fetchAlerts();
    const id = window.setInterval(() => {
      void fetchAlerts();
    }, 5000);
    return () => {
      cancelled = true;
      window.clearInterval(id);
    };
  }, [firebaseUser, isBroadcaster, boothId]);

  // Subscribe to pending Firestore winJudgments for the selected booth (5-minute TTL)
  useEffect(() => {
    if (!firebaseUser || !isBroadcaster || !boothId) {
      setFsJudgments([]);
      return;
    }
    const q = query(
      collection(db, 'winJudgments'),
      where('boothId', '==', boothId),
      limit(20)
    );
    const unsub = onSnapshot(
      q,
      (snap) => {
        const now = Date.now();
        const rows = snap.docs
          .map((d) => ({ ...(d.data() as WinJudgment), id: d.id }))
          .filter((j) => {
            if (isWinJudgmentExpired(j.createdAt, j.expiresAt, now)) {
              deleteDoc(doc(db, 'winJudgments', j.id)).catch(() => {});
              return false;
            }
            return j.status === 'pending';
          });
        rows.sort((a, b) => (a.createdAt?.toMillis?.() || 0) - (b.createdAt?.toMillis?.() || 0));
        setFsJudgments(rows);
      },
      (err) => {
        console.warn('winJudgments listener error:', err.message);
      }
    );
    return unsub;
  }, [firebaseUser?.uid, isBroadcaster, boothId]);

  // Subscribe to support requests so broadcasters can triage status in real time
  useEffect(() => {
    if (!firebaseUser || !isBroadcaster) {
      setSupportRequests([]);
      supportInitializedRef.current = false;
      seenSupportIdsRef.current.clear();
      return;
    }
    const q = query(collection(db, 'supportRequests'), limit(50));
    const unsub = onSnapshot(
      q,
      (snap) => {
        const rows = snap.docs.map((d) => ({ ...(d.data() as SupportRequest), id: d.id }));
        rows.sort((a, b) => {
          const rankDiff =
            getSupportStatusMeta(a.status).rank - getSupportStatusMeta(b.status).rank;
          if (rankDiff !== 0) return rankDiff;
          return (b.createdAt?.toMillis?.() || 0) - (a.createdAt?.toMillis?.() || 0);
        });

        if (supportInitializedRef.current) {
          const hasNewUnread = rows.some(
            (r) =>
              !seenSupportIdsRef.current.has(r.id) &&
              normalizeSupportStatus(r.status) === 'unread'
          );
          if (hasNewUnread) {
            showToast('新しいサポート依頼が届きました。', 'info');
          }
        }
        seenSupportIdsRef.current = new Set(rows.map((r) => r.id));
        supportInitializedRef.current = true;
        setSupportRequests(rows);
      },
      (err) => {
        console.warn('Broadcaster supportRequests listener error:', err.message);
      }
    );
    return unsub;
  }, [firebaseUser?.uid, isBroadcaster, showToast]);

  // Subscribe to waiting queue of the selected booth so broadcasters can skip no-show turns
  useEffect(() => {
    if (!firebaseUser || !isBroadcaster || !boothId) {
      setBoothQueue([]);
      return;
    }
    const q = query(
      collection(db, 'booths', boothId, 'queue'),
      orderBy('joinedAtMs', 'asc'),
      limit(30)
    );
    const unsub = onSnapshot(
      q,
      (snap) => {
        setBoothQueue(
          snap.docs.map((d) => ({ ...(d.data() as QueueEntry), uid: d.id }))
        );
      },
      (err) => {
        console.warn('Broadcaster queue listener error:', err.message);
      }
    );
    return unsub;
  }, [firebaseUser?.uid, isBroadcaster, boothId]);

  useEffect(() => {
    publishingRef.current = publishing;
  }, [publishing]);

  useEffect(() => {
    activeBoothIdRef.current = boothId;
  }, [boothId]);

  const requestWakeLock = useCallback(async () => {
    const nav = navigator as Navigator & {
      wakeLock?: { request: (type: 'screen') => Promise<WakeLockSentinelLike> };
    };
    if (!nav.wakeLock || typeof nav.wakeLock.request !== 'function') {
      setWakeLockState('unsupported');
      return;
    }
    try {
      const sentinel = await nav.wakeLock.request('screen');
      wakeLockRef.current = sentinel;
      setWakeLockState('active');
    } catch {
      setWakeLockState('off');
    }
  }, []);

  const releaseWakeLock = useCallback(async () => {
    const current = wakeLockRef.current;
    wakeLockRef.current = null;
    if (current && !current.released) {
      try {
        await current.release();
      } catch {
        // ignore release error
      }
    }
    setWakeLockState((prev) => (prev === 'unsupported' ? 'unsupported' : 'off'));
  }, []);

  const stopPublishing = useCallback(async () => {
    const targetBoothId = activeBoothIdRef.current;
    if (heartbeatRef.current !== null) {
      window.clearInterval(heartbeatRef.current);
      heartbeatRef.current = null;
    }
    pubRef.current?.stop();
    pubRef.current = null;

    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    await releaseWakeLock();

    setPublishing(false);
    publishingRef.current = false;
    setStats({ status: 'disconnected', rttMs: null, fps: null, viewerCount: 0, cameraOnline: false });

    if (targetBoothId && isBroadcaster) {
      try {
        await updateDoc(doc(db, 'booths', targetBoothId), {
          cameraOnline: false,
          cameraLastSeenAt: null,
          updatedAt: serverTimestamp(),
        });
      } catch {
        // ignore cleanup error
      }
    }
  }, [isBroadcaster, releaseWakeLock]);

  // Re-acquire Wake Lock when returning to foreground on Android
  useEffect(() => {
    const onVisibility = () => {
      if (!document.hidden && publishingRef.current) {
        requestWakeLock();
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [requestWakeLock]);

  useEffect(() => {
    return () => {
      stopPublishing();
    };
  }, [stopPublishing]);

  // Immediately turn off camera if restocking is triggered remotely (e.g., from AdminView or another broadcaster device)
  useEffect(() => {
    if (isRestocking && publishingRef.current) {
      void stopPublishing();
      showToast('景品補充中に切り替わったため、カメラをOFFにしました。', 'info');
    }
  }, [isRestocking, stopPublishing, showToast]);

  const enterRestockingMode = useCallback(
    async (targetBoothId: string) => {
      if (!targetBoothId) return;
      if (publishingRef.current || activeBoothIdRef.current === targetBoothId) {
        await stopPublishing();
      }
      if (!isBroadcaster) return;
      try {
        await updateDoc(doc(db, 'booths', targetBoothId), {
          restocking: true,
          restockingAt: Date.now(),
          cameraOnline: false,
          cameraLastSeenAt: null,
          updatedAt: serverTimestamp(),
        });
      } catch (err) {
        handleFirestoreError(err, OperationType.UPDATE, `booths/${targetBoothId}`);
      }
    },
    [isBroadcaster, stopPublishing]
  );

  const handleStart = async (bypassRestockCheck = false) => {
    if (!firebaseUser) {
      navigate('login');
      return;
    }
    if (!isBroadcaster) {
      showToast('カメラ配信権限が付与されたアカウントのみ利用できます。', 'error');
      return;
    }
    if (!boothId) {
      showToast('配信対象の筐体（ブース）を選択してください。', 'error');
      return;
    }
    if (!bypassRestockCheck && selectedBooth?.restocking) {
      showToast('景品補充中のためカメラはOFFです。「補充完了・解除してカメラ再開」を押してください。', 'info');
      return;
    }
    setErrorText('');
    try {
      // Strictly audio: false; default 1280x720@30fps with legacy Android fallback
      const stream = await acquireCameraStream(facing, resolution);
      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play().catch(() => {});
      }

      pubRef.current = startCameraPublisher({
        boothId,
        stream,
        previewVideoEl: videoRef.current,
        stunUrlsText: settings?.stunUrls,
        adaptiveQuality,
        onStats: setStats,
        onGuestJudgmentsSync: (items) => {
          const now = Date.now();
          setGuestJudgments(items.filter((j) => j.status === 'pending' && j.expiresAtMs > now));
        },
        onGuestJudgment: (item) => {
          setGuestJudgments((prev) => {
            if (prev.some((p) => p.id === item.id)) return prev;
            return [...prev, item];
          });
          showToast('前回のプレイの獲得判定が届いています。', 'info');
        },
        onAssistAlertsSync: (items) => {
          const now = Date.now();
          setAssistAlerts(items.filter((a) => a.status === 'pending' && a.expiresAtMs > now));
        },
        onAssistAlert: (alert) => {
          setAssistAlerts((prev) => {
            const exists = prev.some((a) => a.id === alert.id);
            if (exists) return prev.map((a) => (a.id === alert.id ? alert : a));
            return [...prev, alert];
          });
          showToast(
            alert.assistMode === 'staff_move'
              ? `アシスト発動！${alert.displayName} さんの景品を取れやすい位置に移動してください。`
              : `アシスト達成！${alert.displayName} さんが確定獲得になりました。`,
            'info'
          );
        },
      });

      setPublishing(true);
      publishingRef.current = true;
      await requestWakeLock();
      showToast('WebRTCカメラ配信を開始しました（マイクOFF）。', 'success');

      // Honest Firestore status sync for booth list cards
      const beat = async () => {
        if (!isBroadcaster || !activeBoothIdRef.current) return;
        try {
          await updateDoc(doc(db, 'booths', activeBoothIdRef.current), {
            cameraOnline: true,
            cameraLastSeenAt: Date.now(),
            updatedAt: serverTimestamp(),
          });
        } catch {
          // ignore transient Firestore write errors
        }
      };
      await beat();
      heartbeatRef.current = window.setInterval(beat, 6000);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'カメラの起動に失敗しました。';
      setErrorText(msg);
      showToast(`カメラ起動エラー: ${msg}`, 'error');
    }
  };

  const handleReleaseRestocking = async (restartCamera: boolean) => {
    if (!boothId || !isBroadcaster) return;
    setTogglingRestock(true);
    try {
      await updateDoc(doc(db, 'booths', boothId), {
        restocking: false,
        restockingAt: null,
        updatedAt: serverTimestamp(),
      });
      if (restartCamera) {
        showToast('景品補充中を解除し、カメラ配信を再開します。', 'success');
        await handleStart(true);
      } else {
        showToast('景品補充中を解除しました（プレイ可能状態）。', 'success');
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `booths/${boothId}`);
      showToast('景品補充中の解除に失敗しました。', 'error');
    } finally {
      setTogglingRestock(false);
    }
  };

  const handleManualRestockToggle = async () => {
    if (!boothId || !isBroadcaster) return;
    setTogglingRestock(true);
    try {
      await enterRestockingMode(boothId);
      showToast('景品補充中（カメラOFF）に切り替えました。', 'info');
    } finally {
      setTogglingRestock(false);
    }
  };

  // Switch between front and rear camera even while live
  const handleSwitchCamera = async () => {
    const nextFacing = facing === 'environment' ? 'user' : 'environment';
    setFacing(nextFacing);
    if (!publishing) return;

    setSwitchingCamera(true);
    setErrorText('');
    try {
      const nextStream = await acquireCameraStream(nextFacing, resolution);
      const oldStream = streamRef.current;
      streamRef.current = nextStream;

      if (videoRef.current) {
        videoRef.current.srcObject = nextStream;
        await videoRef.current.play().catch(() => {});
      }

      if (pubRef.current) {
        await pubRef.current.replaceStream(nextStream);
      }

      if (oldStream) {
        oldStream.getTracks().forEach((t) => t.stop());
      }
      showToast(nextFacing === 'environment' ? '背面カメラに切り替えました。' : '前面カメラに切り替えました。', 'info');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'カメラ切替に失敗しました。';
      setErrorText(msg);
      showToast(msg, 'error');
    } finally {
      setSwitchingCamera(false);
    }
  };

  const handleResolveFirestoreJudgment = async (
    item: WinJudgment,
    outcome: 'won' | 'lost' | 'refund'
  ) => {
    if (!firebaseUser) return;
    setJudgingId(item.id);
    const rewardRange = getAuthoritativeRewardRange(item.prizeId, item.prizeName, item.rewardPoints);
    const pts = outcome === 'won' ? rollRewardPoints(rewardRange) : rewardRange.min;
    try {
      if (outcome === 'refund') {
        let refundedCoins = 0;
        await runTransaction(db, async (trx) => {
          const jRef = doc(db, 'winJudgments', item.id);
          const uRef = doc(db, 'users', item.uid);
          const hRef = item.historyId ? doc(db, 'playHistory', item.historyId) : null;
          const [jSnap, uSnap, hSnap] = await Promise.all([
            trx.get(jRef),
            trx.get(uRef),
            hRef ? trx.get(hRef) : Promise.resolve(null),
          ]);
          if (!jSnap.exists()) {
            throw new Error('判定データは既に処理済みまたは期限切れです。');
          }
          const jData = jSnap.data() as WinJudgment;
          if (jData.status !== 'pending') {
            throw new Error('この判定は既に処理済みです。');
          }
          if (!uSnap.exists()) {
            throw new Error('対象ユーザーが見つかりませんでした。');
          }
          const histCost =
            hSnap && hSnap.exists() ? (hSnap.data() as { costCoins?: number }).costCoins : undefined;
          refundedCoins = Math.max(
            0,
            Math.min(100_000, Math.round(histCost ?? jData.costCoins ?? 0))
          );

          trx.update(jRef, {
            status: 'refunded',
            judgedByUid: firebaseUser.uid,
            judgedAt: serverTimestamp(),
          });

          if (refundedCoins > 0) {
            const u = uSnap.data() as UserProfile;
            const nextFree = (u.freeCoins || 0) + refundedCoins;
            const nextPaid = u.paidCoins || 0;
            const nextCoins = nextFree + nextPaid;
            trx.update(uRef, {
              coins: nextCoins,
              freeCoins: nextFree,
              paidCoins: nextPaid,
              updatedAt: serverTimestamp(),
            });
            const txId = `rfd_${Date.now()}_${Math.random().toString(16).slice(2, 8)}`;
            trx.set(doc(db, 'coinHistory', txId), {
              id: txId,
              uid: item.uid,
              type: 'refund',
              amount: refundedCoins,
              balanceAfter: nextCoins,
              reason: `${item.prizeName || item.boothName} 返金対応`.slice(0, 160),
              orderCode: generateOrderCode('RFD'),
              boothId: item.boothId,
              createdByUid: firebaseUser.uid,
              createdAt: serverTimestamp(),
              expiresAt: createHistoryExpiresAt(),
            });
          }

          if (hRef && hSnap && hSnap.exists()) {
            trx.update(hRef, { result: 'cancelled' });
          }
        });
        await deleteDoc(doc(db, 'winJudgments', item.id)).catch(() => {});
        showToast(
          refundedCoins > 0
            ? `${item.displayName} さんへ ${refundedCoins} LPを返金しました。`
            : `${item.displayName} さんのプレイを返金済みにしました。`,
          'success'
        );
        return;
      }

      const won = outcome === 'won';
      if (won) {
        const awardPts = Math.max(0, Math.min(100_000, Math.round(pts)));
        const matchedPrize = resolvePrizeForJudgment(item.prizeId, item.prizeName);
        const rewardItemDef = matchedPrize?.rewardItemId
          ? items.find((i) => i.id === matchedPrize.rewardItemId)
          : undefined;
        const rewardCharDef = matchedPrize?.rewardCharacterId
          ? characters.find((c) => c.id === matchedPrize.rewardCharacterId)
          : undefined;
        // Attempt write-once 2027 First Winner claim only for valid pending judgments on/after 2027-01-01 00:00 JST
        if (isAfter2027StartJst()) {
          const preSnap = await getDoc(doc(db, 'winJudgments', item.id)).catch(() => null);
          if (preSnap?.exists() && (preSnap.data() as WinJudgment).status === 'pending') {
            await tryClaimFirstWinner2027({
              winnerUid: item.uid,
              winnerDisplayName: item.displayName || 'user',
              isGuest: false,
              sessionId: item.sessionId,
              boothId: item.boothId,
              boothName: item.boothName,
              prizeName: item.prizeName || matchedPrize?.title || '',
            });
          }
        }
        await runTransaction(db, async (trx) => {
          const jRef = doc(db, 'winJudgments', item.id);
          const uRef = doc(db, 'users', item.uid);
          const rRef = doc(db, 'rankings', item.uid);
          const hRef = item.historyId ? doc(db, 'playHistory', item.historyId) : null;
          const assistDocKey = getAssistKey(item.boothId, item.prizeId);
          const assistRef = assistDocKey ? doc(db, 'users', item.uid, 'assistProgress', assistDocKey) : null;
          const invRef = rewardItemDef ? doc(db, 'users', item.uid, 'inventory', rewardItemDef.id) : null;
          const dexRef = rewardCharDef ? doc(db, 'users', item.uid, 'pokedex', rewardCharDef.id) : null;
          const [jSnap, uSnap, rSnap, hSnap, assistSnap, invSnap, dexSnap] = await Promise.all([
            trx.get(jRef),
            trx.get(uRef),
            trx.get(rRef),
            hRef ? trx.get(hRef) : Promise.resolve(null),
            assistRef ? trx.get(assistRef) : Promise.resolve(null),
            invRef ? trx.get(invRef) : Promise.resolve(null),
            dexRef ? trx.get(dexRef) : Promise.resolve(null),
          ]);
          if (!jSnap.exists()) {
            throw new Error('判定データは既に処理済みまたは期限切れです。');
          }
          const jData = jSnap.data() as WinJudgment;
          if (jData.status !== 'pending') {
            throw new Error('この判定は既に処理済みです。');
          }
          if (!uSnap.exists()) {
            throw new Error('対象ユーザーが見つかりませんでした。');
          }
          const u = uSnap.data() as UserProfile;
          const nextFree = (u.freeCoins || 0) + awardPts;
          const nextPaid = u.paidCoins || 0;
          const nextCoins = nextFree + nextPaid;
          const nextWins = (u.totalWins || 0) + 1;
          const nextWonPoints = (u.totalWonPoints || 0) + awardPts;

          trx.update(jRef, {
            status: 'won',
            judgedByUid: firebaseUser.uid,
            judgedAt: serverTimestamp(),
          });
          trx.update(uRef, {
            totalWins: nextWins,
            totalWonPoints: nextWonPoints,
            freeCoins: nextFree,
            coins: nextCoins,
            updatedAt: serverTimestamp(),
          });
          const rankingPayload = {
            uid: item.uid,
            displayName: (u.displayName || item.displayName || 'user').slice(0, 64),
            totalWins: nextWins,
            totalWonPoints: nextWonPoints,
            updatedAt: serverTimestamp(),
          };
          if (rSnap.exists()) {
            trx.update(rRef, rankingPayload);
          } else {
            trx.set(rRef, rankingPayload);
          }
          if (awardPts > 0) {
            const txId = `win_${Date.now()}_${Math.random().toString(16).slice(2, 8)}`;
            trx.set(doc(db, 'coinHistory', txId), {
              id: txId,
              uid: item.uid,
              type: 'grant',
              amount: awardPts,
              balanceAfter: nextCoins,
              reason: `${item.prizeName || item.boothName} 獲得報酬`.slice(0, 160),
              orderCode: generateOrderCode('WIN'),
              boothId: item.boothId,
              createdByUid: firebaseUser.uid,
              createdAt: serverTimestamp(),
              expiresAt: createHistoryExpiresAt(),
            });
          }
          if (assistRef && assistSnap && assistSnap.exists()) {
            trx.update(assistRef, {
              count: 0,
              updatedAt: serverTimestamp(),
            });
          }
          if (rewardItemDef && invRef) {
            const prevQty = invSnap && invSnap.exists() ? (invSnap.data() as InventoryItem).quantity || 0 : 0;
            const invPayload = {
              itemId: rewardItemDef.id,
              name: rewardItemDef.name.slice(0, 80),
              imageUrl: (rewardItemDef.imageUrl || '').slice(0, 500),
              effectId: rewardItemDef.effectId,
              effectKind: rewardItemDef.effectKind,
              effectValue: rewardItemDef.effectValue,
              rarity: rewardItemDef.rarity,
              description: (rewardItemDef.description || '').slice(0, 400),
              targetBoothIds: Array.isArray(rewardItemDef.targetBoothIds) ? rewardItemDef.targetBoothIds : [],
              quantity: Math.min(9999, prevQty + 1),
              updatedAt: serverTimestamp(),
            };
            if (invSnap && invSnap.exists()) {
              trx.update(invRef, invPayload);
            } else {
              trx.set(invRef, invPayload);
            }
          }
          if (rewardCharDef && dexRef) {
            const prevCount = dexSnap && dexSnap.exists() ? (dexSnap.data() as PokedexEntry).obtainCount || 0 : 0;
            if (dexSnap && dexSnap.exists()) {
              trx.update(dexRef, {
                name: rewardCharDef.name.slice(0, 80),
                series: (rewardCharDef.series || '').slice(0, 60),
                imageUrl: (rewardCharDef.imageUrl || '').slice(0, 500),
                rarity: rewardCharDef.rarity,
                description: (rewardCharDef.description || '').slice(0, 500),
                obtainCount: Math.min(99999, prevCount + 1),
                updatedAt: serverTimestamp(),
              });
            } else {
              trx.set(dexRef, {
                characterId: rewardCharDef.id,
                name: rewardCharDef.name.slice(0, 80),
                series: (rewardCharDef.series || '').slice(0, 60),
                imageUrl: (rewardCharDef.imageUrl || '').slice(0, 500),
                rarity: rewardCharDef.rarity,
                description: (rewardCharDef.description || '').slice(0, 500),
                obtainCount: 1,
                firstObtainedAt: serverTimestamp(),
                updatedAt: serverTimestamp(),
              });
            }
          }
          if (hRef && hSnap && hSnap.exists()) {
            trx.update(hRef, { result: 'won' });
          }
        });
      } else {
        await updateDoc(doc(db, 'winJudgments', item.id), {
          status: 'lost',
          judgedByUid: firebaseUser.uid,
          judgedAt: serverTimestamp(),
        });
      }
      // Immediately clean up resolved judgment record
      await deleteDoc(doc(db, 'winJudgments', item.id)).catch(() => {});
      // Release assist exclusive lock and enter restocking mode (camera OFF) once the prize is actually won
      if (won) {
        try {
          const token = await firebaseUser.getIdToken();
          await fetch(apiUrl(`/api/booths/${encodeURIComponent(item.boothId)}/assist-lock/release`), {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${token}`,
            },
            body: JSON.stringify({ uid: item.uid }),
          });
          setExclusiveLock((prev) => (prev && prev.uid === item.uid ? null : prev));
        } catch {
          // ignore non-critical lock release error
        }
        await enterRestockingMode(item.boothId);
      }
      showToast(
        won
          ? `${item.displayName} さんを獲得判定にしました（${rewardRange.isRange ? `ランダム +${pts} LP` : `+${pts} LP`} 付与）。景品補充中（カメラOFF）に切り替えました。`
          : `${item.displayName} さんを非獲得（ハズレ）にしました。`,
        won ? 'success' : 'info'
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : '判定処理に失敗しました。';
      showToast(msg, 'error');
    } finally {
      setJudgingId(null);
    }
  };

  const handleResolveGuestJudgment = async (
    item: GuestJudgmentPrompt,
    outcome: 'won' | 'lost' | 'refund'
  ) => {
    if (!firebaseUser) return;
    setJudgingId(item.id);
    const rewardRange = getAuthoritativeRewardRange(item.prizeId, item.prizeName, item.rewardPoints);
    const pts = outcome === 'won' ? rollRewardPoints(rewardRange) : rewardRange.min;
    const matchedPrize = resolvePrizeForJudgment(item.prizeId, item.prizeName);
    const rewardItemDef = outcome === 'won' && matchedPrize?.rewardItemId
      ? items.find((i) => i.id === matchedPrize.rewardItemId)
      : undefined;
    const rewardCharDef = outcome === 'won' && matchedPrize?.rewardCharacterId
      ? characters.find((c) => c.id === matchedPrize.rewardCharacterId)
      : undefined;
    try {
      let isFirstWinner2027 = false;
      if (outcome === 'won' && item.expiresAtMs > Date.now() && isAfter2027StartJst()) {
        isFirstWinner2027 = await tryClaimFirstWinner2027({
          winnerUid: item.uid,
          winnerDisplayName: item.displayName || 'ゲスト',
          isGuest: true,
          sessionId: item.sessionId,
          boothId: item.boothId,
          boothName: item.boothName,
          prizeName: item.prizeName || matchedPrize?.title || '',
        });
      }
      const token = await firebaseUser.getIdToken();
      const res = await fetch(apiUrl('/api/win-judgment'), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          boothId: item.boothId,
          judgmentId: item.id,
          outcome,
          won: outcome === 'won',
          rewardPoints: pts,
          ...(isFirstWinner2027 ? { isFirstWinner2027: true } : {}),
          ...(rewardItemDef
            ? {
                rewardItem: {
                  itemId: rewardItemDef.id,
                  name: rewardItemDef.name,
                  imageUrl: rewardItemDef.imageUrl,
                  effectId: rewardItemDef.effectId,
                  effectKind: rewardItemDef.effectKind,
                  effectValue: rewardItemDef.effectValue,
                  rarity: rewardItemDef.rarity,
                  description: rewardItemDef.description,
                  targetBoothIds: rewardItemDef.targetBoothIds,
                },
              }
            : {}),
          ...(rewardCharDef
            ? {
                rewardCharacter: {
                  characterId: rewardCharDef.id,
                  name: rewardCharDef.name,
                  series: rewardCharDef.series,
                  imageUrl: rewardCharDef.imageUrl,
                  rarity: rewardCharDef.rarity,
                  description: rewardCharDef.description,
                },
              }
            : {}),
        }),
      });
      const json = (await res.json().catch(() => ({}))) as {
        error?: string;
        rewardPoints?: number;
        refundCoins?: number;
      };
      if (!res.ok) {
        throw new Error(json.error || '判定処理に失敗しました。');
      }
      setGuestJudgments((prev) => prev.filter((j) => j.id !== item.id));
      if (outcome === 'won') {
        setExclusiveLock((prev) => (prev && prev.uid === item.uid ? null : prev));
        await enterRestockingMode(item.boothId);
      }
      if (outcome === 'refund') {
        const rCoins = json.refundCoins ?? item.costCoins ?? 0;
        showToast(
          rCoins > 0
            ? `ゲストへ ${rCoins} LPの返金を送信しました。`
            : 'ゲストのプレイを返金済みにしました。',
          'success'
        );
      } else {
        showToast(
          outcome === 'won'
            ? `ゲストを獲得判定にしました（${rewardRange.isRange ? `ランダム +${json.rewardPoints ?? pts} LP` : `+${json.rewardPoints ?? pts} LP`} 付与）。景品補充中（カメラOFF）に切り替えました。`
            : 'ゲストを非獲得（ハズレ）にしました。',
          outcome === 'won' ? 'success' : 'info'
        );
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : '判定処理に失敗しました。';
      showToast(msg, 'error');
    } finally {
      setJudgingId(null);
    }
  };

  resolveFsRef.current = handleResolveFirestoreJudgment;
  resolveGuestRef.current = handleResolveGuestJudgment;

  // Auto-resolve assistTriggered guaranteed_win judgments only (never auto-win staff_move)
  useEffect(() => {
    if (!firebaseUser || !isBroadcaster || judgingId !== null) return;
    const now = Date.now();
    const pendingFsAssist = fsJudgments.find(
      (j) =>
        j.status === 'pending' &&
        j.assistTriggered === true &&
        j.assistMode !== 'staff_move' &&
        !isWinJudgmentExpired(j.createdAt, j.expiresAt, now) &&
        !autoResolvingAssistIdsRef.current.has(j.id)
    );
    if (pendingFsAssist && resolveFsRef.current) {
      autoResolvingAssistIdsRef.current.add(pendingFsAssist.id);
      showToast(`${pendingFsAssist.displayName} さんのアシスト達成を自動獲得処理します。`, 'info');
      void resolveFsRef.current(pendingFsAssist, 'won');
      return;
    }

    const pendingGuestAssist = guestJudgments.find(
      (j) =>
        j.status === 'pending' &&
        j.assistTriggered === true &&
        j.assistMode !== 'staff_move' &&
        j.expiresAtMs > now &&
        !autoResolvingAssistIdsRef.current.has(j.id)
    );
    if (pendingGuestAssist && resolveGuestRef.current) {
      autoResolvingAssistIdsRef.current.add(pendingGuestAssist.id);
      showToast('ゲストのアシスト達成を自動獲得処理します。', 'info');
      void resolveGuestRef.current(pendingGuestAssist, 'won');
    }
  }, [firebaseUser, isBroadcaster, judgingId, fsJudgments, guestJudgments, showToast]);

  const handleResolveAssistAlert = async (alert: AssistAlert) => {
    if (!firebaseUser) return;
    setResolvingAssistId(alert.id);
    try {
      const token = await firebaseUser.getIdToken();
      await fetch(
        apiUrl(
          `/api/booths/${encodeURIComponent(alert.boothId)}/assist-alerts/${encodeURIComponent(alert.id)}/resolve`
        ),
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}` },
        }
      );
      // Note: Do NOT reset assist gauge or exclusive lock on staff_move ack — keep active until prize is won!
      setAssistAlerts((prev) => prev.filter((a) => a.id !== alert.id));
      showToast(
        alert.assistMode === 'staff_move'
          ? `${alert.displayName} さんのアシスト通知を確認済みにしました（獲得まで専用状態を維持します）。`
          : 'アシスト通知を確認済みにしました。',
        'success'
      );
    } catch {
      showToast('アシスト通知の更新に失敗しました。', 'error');
    } finally {
      setResolvingAssistId(null);
    }
  };

  const handleReleaseExclusiveLock = async () => {
    if (!firebaseUser || !exclusiveLock) return;
    setReleasingLock(true);
    try {
      const token = await firebaseUser.getIdToken();
      await fetch(apiUrl(`/api/booths/${encodeURIComponent(exclusiveLock.boothId)}/assist-lock/release`), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ uid: exclusiveLock.uid }),
      });
      setExclusiveLock(null);
      showToast('アシスト専用ロックを解除しました。', 'info');
    } catch {
      showToast('専用ロックの解除に失敗しました。', 'error');
    } finally {
      setReleasingLock(false);
    }
  };

  const handleUpdateSupportStatus = async (req: SupportRequest, nextStatus: SupportRequestStatus) => {
    if (normalizeSupportStatus(req.status) === nextStatus) return;
    setUpdatingSupportId(req.id);
    try {
      await updateDoc(doc(db, 'supportRequests', req.id), {
        status: nextStatus,
        updatedAt: serverTimestamp(),
      });
      if (nextStatus === 'resolved' && firebaseUser && req.boothId) {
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
      const label = getSupportStatusMeta(nextStatus).label;
      showToast(`サポート依頼を「${label}」に変更しました。`, 'success');
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `supportRequests/${req.id}`);
      showToast('ステータスの更新に失敗しました。', 'error');
    } finally {
      setUpdatingSupportId(null);
    }
  };

  const handleSkipQueueEntry = async (entry: QueueEntry) => {
    if (!boothId) return;
    setSkippingQueueUid(entry.uid);
    try {
      const boothRef = doc(db, 'booths', boothId);
      const entryRef = doc(db, 'booths', boothId, 'queue', entry.uid);
      await runTransaction(db, async (trx) => {
        const [boothSnap, entrySnap] = await Promise.all([
          trx.get(boothRef),
          trx.get(entryRef),
        ]);
        if (!entrySnap.exists()) {
          throw new Error('この予約は既に解除またはスキップされています。');
        }
        trx.delete(entryRef);
        if (boothSnap.exists()) {
          const b = boothSnap.data() as Booth;
          if ((b.queueCount || 0) > 0) {
            trx.update(boothRef, {
              queueCount: b.queueCount - 1,
              updatedAt: serverTimestamp(),
            });
          }
        }
      });
      showToast(`${entry.displayName} さんの順番をとばしました。`, 'info');
    } catch (err) {
      const msg = err instanceof Error ? err.message : null;
      if (msg && !msg.includes('permission') && !msg.includes('PERMISSION_DENIED')) {
        showToast(msg, 'info');
      } else {
        handleFirestoreError(err, OperationType.DELETE, `booths/${boothId}/queue/${entry.uid}`);
        showToast('順番のスキップに失敗しました。', 'error');
      }
    } finally {
      setSkippingQueueUid(null);
    }
  };

  // Strict broadcaster / admin gate
  if (!firebaseUser || !isBroadcaster) {
    return (
      <div className="min-h-screen bg-[#141418] text-white flex flex-col">
        <header className="h-14 bg-[#1e1d26] border-b border-white/10 px-4 flex items-center justify-between">
          <button
            type="button"
            onClick={() => navigate('mypage')}
            className="inline-flex items-center gap-1 text-xs font-semibold text-zinc-300 hover:text-white min-h-[40px]"
          >
            <ChevronLeft className="w-5 h-5" />
            戻る
          </button>
          <h1 className="text-sm font-bold flex items-center gap-1.5">
            <Camera className="w-4 h-4 text-violet-400" />
            カメラ配信
          </h1>
          <span className="w-10" />
        </header>
        <main className="flex-1 flex flex-col items-center justify-center p-6 text-center space-y-4">
          <ShieldAlert className="w-12 h-12 text-amber-400" />
          <div className="space-y-1.5">
            <p className="text-base font-bold text-white">配信アカウント権限が必要です</p>
            <p className="text-xs text-zinc-400 max-w-sm leading-relaxed">
              カメラ映像の配信は管理者または配信権限を付与されたアカウントのみ許可されています。
            </p>
          </div>
          <div className="flex gap-2.5">
            {!firebaseUser && (
              <button
                type="button"
                onClick={() => navigate('login')}
                className="min-h-[44px] px-5 rounded-xl bg-violet-600 hover:bg-violet-500 text-white text-sm font-semibold"
              >
                ログイン
              </button>
            )}
            <button
              type="button"
              onClick={() => navigate('home')}
              className="min-h-[44px] px-5 rounded-xl bg-[#2f2f3b] hover:bg-[#3a3a48] text-white text-sm font-semibold"
            >
              ホームへ戻る
            </button>
          </div>
        </main>
      </div>
    );
  }

  const statusLabel =
    stats.status === 'connected'
      ? '配信中（視聴接続）'
      : stats.status === 'waiting'
        ? '配信中（視聴者待機）'
        : stats.status === 'reconnecting'
          ? '再接続中'
          : stats.status === 'connecting'
            ? '接続中'
            : stats.status === 'error'
              ? 'エラー'
              : '配信停止中';

  const statusColor =
    stats.status === 'connected' || stats.status === 'waiting'
      ? 'text-emerald-400'
      : stats.status === 'reconnecting' || stats.status === 'connecting'
        ? 'text-amber-300'
        : stats.status === 'error'
          ? 'text-red-400'
          : 'text-zinc-400';

  const qualityLabel =
    stats.qualityTier === 'high'
      ? '高画質'
      : stats.qualityTier === 'medium'
        ? '標準'
        : stats.qualityTier === 'low'
          ? '低遅延'
          : '自動';

  return (
    <div className="min-h-screen bg-[#141418] text-white flex flex-col">
      <header className="h-14 bg-[#1e1d26] border-b border-white/10 px-4 flex items-center justify-between">
        <button
          type="button"
          onClick={() => {
            stopPublishing();
            navigate(isAdmin ? 'admin' : 'mypage');
          }}
          className="inline-flex items-center gap-1 text-xs font-semibold text-zinc-300 hover:text-white min-h-[40px]"
        >
          <ChevronLeft className="w-5 h-5" />
          戻る
        </button>
        <h1 className="text-sm font-bold flex items-center gap-1.5">
          <Camera className="w-4 h-4 text-violet-400" />
          カメラ配信
        </h1>
        <span className={`text-[11px] font-semibold ${isRestocking ? 'text-amber-300' : publishing ? 'text-emerald-400' : 'text-zinc-500'}`}>
          {isRestocking ? '景品補充中' : publishing ? 'LIVE' : '停止中'}
        </span>
      </header>

      <main className="flex-1 w-full max-w-2xl mx-auto p-4 space-y-4">
        <div className="bg-[#23232b] border border-white/10 rounded-2xl p-4 space-y-2 text-xs">
          <p className="text-zinc-300 leading-relaxed">
            実機クレーン設置のAndroidスマートフォンのブラウザで配信します。マイクは使用せず（音声OFF）、既存サーバー経由でWebRTCシグナリングを行います。充電器に接続して運用してください。
          </p>
          <p className="text-amber-300/95 bg-amber-500/10 border border-amber-400/25 rounded-xl p-2.5">
            安全注意：独立した実機安全停止機能が確認されるまで、一般公開や無人運転は行わないでください。
          </p>
        </div>

        {/* Live Camera Preview */}
        <div className="bg-black rounded-2xl overflow-hidden border border-white/10 aspect-[16/9] sm:aspect-[4/3] relative flex items-center justify-center">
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
            className={`w-full h-full object-cover transition-opacity duration-150 ${publishing ? 'opacity-100' : 'opacity-0 pointer-events-none'}`}
          />
          {!publishing && (
            <div className="absolute inset-0 flex flex-col items-center justify-center text-center space-y-2 p-4">
              {isRestocking ? (
                <>
                  <div className="w-12 h-12 rounded-2xl bg-amber-500/20 border border-amber-400/50 flex items-center justify-center text-amber-300">
                    <Package className="w-6 h-6" />
                  </div>
                  <p className="text-sm font-bold text-amber-200">景品補充中（カメラOFF）</p>
                  <p className="text-[11px] text-zinc-400">補充が完了したら下のボタンで解除してください</p>
                </>
              ) : (
                <>
                  <VideoOff className="w-10 h-10 mx-auto text-zinc-500" />
                  <p className="text-xs text-zinc-500">カメラ配信停止中（未配信）</p>
                </>
              )}
            </div>
          )}
          {publishing && (
            <div className="absolute top-3 left-3 right-3 flex flex-wrap items-center justify-between gap-2 pointer-events-none">
              <div className="bg-black/75 px-2.5 py-1 rounded-lg text-[11px] font-mono flex flex-wrap items-center gap-2">
                <span className={statusColor}>{statusLabel}</span>
                {stats.rttMs !== null && <span className="text-zinc-200 tabular-nums">{stats.rttMs}ms</span>}
                {stats.fps !== null && <span className="text-zinc-200 tabular-nums">{stats.fps}fps</span>}
                {stats.width && stats.height && (
                  <span className="text-zinc-300 tabular-nums">{stats.width}×{stats.height}</span>
                )}
                {stats.bitrateKbps !== null && stats.bitrateKbps !== undefined && (
                  <span className="text-zinc-400 tabular-nums">{stats.bitrateKbps}kbps</span>
                )}
              </div>
              <div className="bg-black/75 px-2.5 py-1 rounded-lg text-[11px] font-mono flex items-center gap-1.5 text-zinc-200">
                <Users className="w-3.5 h-3.5 text-violet-300" />
                <span className="tabular-nums">{stats.viewerCount ?? 0}</span>
              </div>
            </div>
          )}
        </div>

        {(errorText || stats.error) && (
          <p className="text-xs text-red-300 bg-red-500/10 border border-red-500/30 rounded-xl p-3">
            {errorText || stats.error}
          </p>
        )}

        {/* Restocking Control Banner */}
        {isRestocking && (
          <div className="bg-amber-950/75 border-2 border-amber-400/70 rounded-2xl p-4 space-y-3 shadow-lg shadow-amber-950/40">
            <div className="space-y-1">
              <p className="text-sm font-extrabold text-amber-100 flex items-center gap-2">
                <Package className="w-4 h-4 text-amber-300 shrink-0" />
                景品補充中（カメラOFF・プレイ／タイマー停止中）
              </p>
              <p className="text-xs text-amber-100/85 leading-relaxed">
                プレイヤー画面には「景品補充中」が表示され、予約・連続プレイのタイマーは一時停止しています。補充が完了したら解除してください。
              </p>
            </div>
            <div className="flex flex-col sm:flex-row gap-2">
              <button
                type="button"
                disabled={togglingRestock}
                onClick={() => void handleReleaseRestocking(true)}
                className="flex-1 min-h-[46px] px-4 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-sm font-bold inline-flex items-center justify-center gap-2"
              >
                <Video className="w-4 h-4 shrink-0" />
                <span>{togglingRestock ? '解除中...' : '補充完了・解除してカメラ再開'}</span>
              </button>
              <button
                type="button"
                disabled={togglingRestock}
                onClick={() => void handleReleaseRestocking(false)}
                className="min-h-[46px] px-4 rounded-xl bg-[#2f2f3b] hover:bg-[#3a3a48] border border-white/15 disabled:opacity-50 text-zinc-100 text-xs font-bold inline-flex items-center justify-center gap-1.5"
              >
                <CheckCircle2 className="w-4 h-4 shrink-0" />
                <span>解除のみ</span>
              </button>
            </div>
          </div>
        )}

        {/* Active Assist Alert Card (staff_move & guaranteed_win) */}
        {assistAlerts.length > 0 && (
          <div className="space-y-2.5">
            {assistAlerts.map((alert) => {
              const isStaffMove = alert.assistMode === 'staff_move';
              const isBusy = resolvingAssistId === alert.id;
              return (
                <div
                  key={alert.id}
                  className={`rounded-2xl p-4 border-2 shadow-lg space-y-2.5 ${
                    isStaffMove
                      ? 'bg-amber-950/75 border-amber-400 shadow-amber-950/40'
                      : 'bg-violet-950/70 border-violet-400 shadow-violet-950/40'
                  }`}
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="space-y-1">
                      <p className="text-sm font-extrabold text-white flex items-center gap-1.5">
                        {isStaffMove ? (
                          <Hand className="w-4 h-4 text-amber-300 shrink-0" />
                        ) : (
                          <Trophy className="w-4 h-4 text-amber-300 shrink-0" />
                        )}
                        {isStaffMove
                          ? 'アシスト発動：景品を取れやすくアシストしてください！（獲得まで専用）'
                          : 'アシスト達成：確定獲得プレイ（獲得まで専用）'}
                      </p>
                      <p className="text-xs text-amber-100">
                        {alert.displayName}
                        {alert.isGuest ? '（ゲスト）' : ''} / {alert.prizeName || alert.boothName || alert.boothId}
                        <span className="ml-2 font-mono font-bold tabular-nums text-amber-300">
                          {alert.assistCount}/{alert.assistTargetCount}
                        </span>
                      </p>
                    </div>
                  </div>
                  <div className="flex justify-end">
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => void handleResolveAssistAlert(alert)}
                      className={`min-h-[42px] px-4 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 disabled:opacity-50 ${
                        isStaffMove
                          ? 'bg-amber-500 hover:bg-amber-400 text-zinc-950'
                          : 'bg-violet-600 hover:bg-violet-500 text-white'
                      }`}
                    >
                      <CheckCircle2 className="w-4 h-4" />
                      {isStaffMove ? '対応確認済み（専用継続）' : '確認済み'}
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {/* Active Exclusive Assist Lock Banner (Manual staff rescue) */}
        {exclusiveLock && (
          <div className="bg-amber-950/60 border border-amber-400/50 rounded-2xl px-4 py-3 flex flex-wrap items-center justify-between gap-2 text-xs">
            <p className="text-amber-100 font-semibold">
              専用ロック中: <strong className="text-amber-300">{exclusiveLock.displayName}</strong> さん（景品獲得まで他ユーザーはプレイ不可）
            </p>
            <button
              type="button"
              disabled={releasingLock}
              onClick={() => void handleReleaseExclusiveLock()}
              className="min-h-[36px] px-3 rounded-lg bg-zinc-800 hover:bg-zinc-700 border border-white/15 text-zinc-100 font-semibold disabled:opacity-50"
            >
              {releasingLock ? '解除中...' : '専用ロック解除'}
            </button>
          </div>
        )}

        {/* Win Judgment Prompt Card (5-minute auto-delete) */}
        {(() => {
          const activeFs = fsJudgments.filter(
            (j) => j.status === 'pending' && !isWinJudgmentExpired(j.createdAt, j.expiresAt, nowMs)
          );
          const activeGuest = guestJudgments.filter(
            (j) => j.status === 'pending' && j.expiresAtMs > nowMs
          );
          type UnifiedJudgment =
            | { source: 'firestore'; id: string; item: WinJudgment; displayName: string; prizeName: string; createdMs: number; expiresMs: number }
            | { source: 'guest'; id: string; item: GuestJudgmentPrompt; displayName: string; prizeName: string; createdMs: number; expiresMs: number };

          const pending: UnifiedJudgment[] = [
            ...activeFs.map((j) => ({
              source: 'firestore' as const,
              id: j.id,
              item: j,
              displayName: j.displayName,
              prizeName: j.prizeName || j.boothName,
              createdMs: j.createdAt?.toMillis?.() || nowMs,
              expiresMs: j.expiresAt?.toMillis?.() || (j.createdAt?.toMillis?.() || nowMs) + 300_000,
            })),
            ...activeGuest.map((j) => ({
              source: 'guest' as const,
              id: j.id,
              item: j,
              displayName: `${j.displayName}（ログインなし）`,
              prizeName: j.prizeName || j.boothName,
              createdMs: j.createdAtMs,
              expiresMs: j.expiresAtMs,
            })),
          ].sort((a, b) => a.createdMs - b.createdMs);

          if (pending.length === 0) return null;
          const current = pending[0];
          const remainSec = Math.max(0, Math.ceil((current.expiresMs - nowMs) / 1000));
          const rm = Math.floor(remainSec / 60);
          const rs = String(remainSec % 60).padStart(2, '0');
          const awardRange = getAuthoritativeRewardRange(current.item.prizeId);
          const isBusy = judgingId === current.id;

          return (
            <div className="bg-violet-950/60 border-2 border-violet-400/70 rounded-2xl p-4 space-y-3 shadow-lg shadow-violet-950/40">
              <div className="flex items-start justify-between gap-2">
                <div className="space-y-1">
                  {current.item.assistTriggered && current.item.assistMode !== 'staff_move' && (
                    <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-md bg-amber-500/20 border border-amber-400/60 text-[11px] font-extrabold text-amber-200">
                      <Trophy className="w-3.5 h-3.5 text-amber-300" />
                      アシスト達成（確定獲得）
                    </span>
                  )}
                  {current.item.assistMode === 'staff_move' && (
                    <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-md bg-orange-500/20 border border-orange-400/60 text-[11px] font-extrabold text-orange-200">
                      <Hand className="w-3.5 h-3.5 text-orange-300" />
                      取れやすくアシスト対象（取れるまで専用・自力獲得）
                    </span>
                  )}
                  <p className="text-sm font-bold text-white flex items-center gap-1.5">
                    <Trophy className="w-4 h-4 text-amber-300" />
                    前回のプレイは獲得でしたか？
                  </p>
                  <p className="text-xs text-violet-200">
                    {current.displayName} / {current.prizeName}
                  </p>
                </div>
                <div className="text-right shrink-0">
                  <p className="text-[11px] font-mono text-amber-200 tabular-nums">
                    あと {rm}:{rs} で削除
                  </p>
                  {pending.length > 1 && (
                    <p className="text-[10px] text-violet-300 tabular-nums">
                      他 {pending.length - 1} 件待ち
                    </p>
                  )}
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={() =>
                    current.source === 'firestore'
                      ? handleResolveFirestoreJudgment(current.item, 'won')
                      : handleResolveGuestJudgment(current.item, 'won')
                  }
                  className="min-h-[48px] px-3 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-sm font-bold inline-flex items-center justify-center gap-1.5"
                >
                  <CheckCircle2 className="w-4 h-4 shrink-0" />
                  <span>獲得（+{formatRewardRange(awardRange)}LP）</span>
                </button>
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={() =>
                    current.source === 'firestore'
                      ? handleResolveFirestoreJudgment(current.item, 'refund')
                      : handleResolveGuestJudgment(current.item, 'refund')
                  }
                  className="min-h-[48px] px-3 rounded-xl bg-amber-600 hover:bg-amber-500 disabled:opacity-50 text-white text-sm font-bold inline-flex items-center justify-center gap-1.5"
                >
                  <RotateCcw className="w-4 h-4 shrink-0" />
                  <span>
                    返金
                    {typeof current.item.costCoins === 'number' && current.item.costCoins > 0
                      ? `（${current.item.costCoins}LP）`
                      : ''}
                  </span>
                </button>
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={() =>
                    current.source === 'firestore'
                      ? handleResolveFirestoreJudgment(current.item, 'lost')
                      : handleResolveGuestJudgment(current.item, 'lost')
                  }
                  className="min-h-[48px] px-3 rounded-xl bg-[#2f2f3b] hover:bg-[#3a3a48] border border-white/15 disabled:opacity-50 text-zinc-100 text-sm font-bold inline-flex items-center justify-center gap-1.5"
                >
                  <XCircle className="w-4 h-4 shrink-0" />
                  <span>ハズレ</span>
                </button>
              </div>
            </div>
          );
        })()}

        {/* Waiting Queue Panel (Broadcaster can skip no-show players when it's their turn) */}
        {(() => {
          const selectedBooth = booths.find((b) => b.id === boothId) || null;
          const isBoothPlaying = Boolean(
            selectedBooth &&
              selectedBooth.currentPlayerId &&
              (!selectedBooth.turnExpiresAt || selectedBooth.turnExpiresAt > nowMs)
          );
          return (
            <section className="bg-[#23232b] border border-white/10 rounded-2xl p-4 space-y-3 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-sm font-bold text-white flex items-center gap-1.5">
                  <Users className="w-4 h-4 text-violet-400" />
                  順番待ち予約
                  <span className="text-[11px] font-semibold text-zinc-400 tabular-nums">
                    （{boothQueue.length} 人）
                  </span>
                </h2>
                <span className="text-[11px] text-zinc-400">
                  {selectedBooth?.restocking
                    ? '景品補充中（タイマー停止中）'
                    : isBoothPlaying
                      ? `プレイ中: ${selectedBooth?.currentPlayerName || 'プレイヤー'}`
                      : '空台（先頭の順番）'}
                </span>
              </div>

              {boothQueue.length === 0 ? (
                <p className="text-zinc-400 py-1.5 text-center">
                  現在このブースに順番待ち予約はありません。
                </p>
              ) : (
                <div className="space-y-2">
                  {boothQueue.map((entry, idx) => {
                    const isTurnWaiting = idx === 0 && !isBoothPlaying;
                    const isSkipping = skippingQueueUid === entry.uid;
                    return (
                      <div
                        key={entry.uid}
                        className={`rounded-xl px-3.5 py-2.5 border flex items-center justify-between gap-3 ${
                          isTurnWaiting
                            ? 'bg-amber-950/30 border-amber-400/50'
                            : 'bg-[#18181f] border-white/10'
                        }`}
                      >
                        <div className="min-w-0 space-y-0.5">
                          <div className="flex items-center gap-2 min-w-0">
                            <span className="font-mono text-xs font-bold text-violet-300 tabular-nums shrink-0">
                              {idx + 1}番目
                            </span>
                            <span className="text-xs font-bold text-white truncate">
                              {entry.displayName}
                            </span>
                          </div>
                          {isTurnWaiting && (
                            <p className="text-[11px] text-amber-200 font-semibold">
                              順番が来ています（開始しない場合はとばせます）
                            </p>
                          )}
                        </div>
                        <button
                          type="button"
                          disabled={isSkipping}
                          onClick={() => handleSkipQueueEntry(entry)}
                          className={`min-h-[38px] px-3 rounded-lg text-xs font-bold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 disabled:opacity-50 ${
                            isTurnWaiting
                              ? 'bg-amber-600 hover:bg-amber-500 text-white'
                              : 'bg-[#2f2f3b] hover:bg-[#3a3a48] border border-white/10 text-zinc-200'
                          }`}
                        >
                          <SkipForward className="w-3.5 h-3.5" />
                          {isTurnWaiting ? 'とばす' : '解除'}
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>
          );
        })()}

        {/* Support Requests Panel for Broadcasters */}
        {(() => {
          const unreadCount = supportRequests.filter(
            (r) => normalizeSupportStatus(r.status) === 'unread'
          ).length;
          const activeCount = supportRequests.filter(
            (r) => normalizeSupportStatus(r.status) !== 'resolved'
          ).length;
          const resolvedCount = supportRequests.length - activeCount;
          const visibleRequests = showResolvedSupport
            ? supportRequests
            : supportRequests.filter((r) => normalizeSupportStatus(r.status) !== 'resolved');

          return (
            <section className="bg-[#23232b] border border-white/10 rounded-2xl p-4 space-y-3 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-sm font-bold text-white flex items-center gap-1.5">
                  <MessageSquareWarning className="w-4 h-4 text-violet-400" />
                  サポート依頼
                  <span className="text-[11px] font-semibold text-zinc-400 tabular-nums">
                    （未対応 {activeCount} 件{unreadCount > 0 ? ` / 未読 ${unreadCount} 件` : ''}）
                  </span>
                </h2>
                {resolvedCount > 0 && (
                  <button
                    type="button"
                    onClick={() => setShowResolvedSupport((prev) => !prev)}
                    className="min-h-[32px] px-2.5 rounded-lg bg-[#2f2f3b] hover:bg-[#3a3a48] text-[11px] font-semibold text-zinc-200 whitespace-nowrap"
                  >
                    {showResolvedSupport ? '対応済を隠す' : `対応済を表示（${resolvedCount}）`}
                  </button>
                )}
              </div>

              {visibleRequests.length === 0 ? (
                <p className="text-zinc-400 py-2 text-center">
                  {supportRequests.length === 0
                    ? '現在届いているサポート依頼はありません。'
                    : '未対応のサポート依頼はありません。'}
                </p>
              ) : (
                <div className="space-y-2.5">
                  {visibleRequests.map((req) => {
                    const currentMeta = getSupportStatusMeta(req.status);
                    const isUpdating = updatingSupportId === req.id;
                    return (
                      <div
                        key={req.id}
                        className={`rounded-xl p-3.5 space-y-2.5 border ${
                          currentMeta.value === 'unread'
                            ? 'bg-amber-950/25 border-amber-400/50'
                            : 'bg-[#18181f] border-white/10'
                        }`}
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-2 min-w-0">
                            <span className="text-xs font-bold text-white">
                              {getSupportTypeLabel(req.type)}
                            </span>
                            <span
                              className={`px-2 py-0.5 rounded-md border text-[10px] font-semibold whitespace-nowrap ${currentMeta.badgeClass}`}
                            >
                              {currentMeta.label}
                            </span>
                          </div>
                          <span className="text-[11px] text-zinc-500 tabular-nums shrink-0">
                            {req.createdAt?.toDate ? req.createdAt.toDate().toLocaleString('ja-JP') : '--'}
                          </span>
                        </div>

                        <div className="flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-zinc-300">
                          <span>プレイヤー: <strong className="text-zinc-100">{req.displayName}</strong></span>
                          <span>ブース: <strong className="text-zinc-100">{req.boothName}</strong></span>
                          {req.prizeName && (
                            <span>景品: <strong className="text-zinc-100">{req.prizeName}</strong></span>
                          )}
                        </div>

                        {req.note && (
                          <p className="text-[11px] text-zinc-200 bg-[#23232b] border border-white/5 rounded-lg p-2.5 whitespace-pre-wrap">
                            {req.note}
                          </p>
                        )}

                        <div className="flex flex-wrap gap-1.5 pt-0.5">
                          {SUPPORT_STATUS_OPTIONS.map((opt) => {
                            const active = currentMeta.value === opt.value;
                            return (
                              <button
                                key={opt.value}
                                type="button"
                                disabled={isUpdating || active}
                                onClick={() => handleUpdateSupportStatus(req, opt.value)}
                                className={`min-h-[36px] px-2.5 py-1 rounded-lg border text-[11px] font-semibold transition-colors disabled:cursor-default ${
                                  active
                                    ? opt.activeButtonClass
                                    : 'bg-[#2a2a36] hover:bg-[#353544] border-white/10 text-zinc-200 disabled:opacity-50'
                                }`}
                              >
                                {opt.label}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>
          );
        })()}

        {/* Booth Chat for Broadcasters */}
        {boothId && <BoothChat boothId={boothId} compact />}

        {/* Controls & Booth ID Camera Management */}
        <div className="bg-[#23232b] border border-white/10 rounded-2xl p-4 space-y-3 text-xs">
          <label className="block space-y-1">
            <span className="text-zinc-300">配信する筐体ID（ブース管理）</span>
            {booths.length === 0 ? (
              <p className="text-amber-300 py-2">ブースが登録されていません。先に管理者画面で登録してください。</p>
            ) : (
              <select
                value={boothId}
                disabled={publishing}
                onChange={(e) => setBoothId(e.target.value)}
                className="w-full min-h-[44px] px-3 rounded-xl bg-[#18181f] border border-white/10 text-white"
              >
                {booths.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.id}（{b.code}）— {b.name}
                  </option>
                ))}
              </select>
            )}
          </label>

          <div className="grid grid-cols-2 gap-3">
            <label className="block space-y-1">
              <span className="text-zinc-300">カメラ選択</span>
              <select
                value={facing}
                disabled={switchingCamera}
                onChange={(e) => {
                  const next = e.target.value as 'environment' | 'user';
                  if (next !== facing) {
                    handleSwitchCamera();
                  }
                }}
                className="w-full min-h-[42px] px-3 rounded-xl bg-[#18181f] border border-white/10 text-white"
              >
                <option value="environment">背面カメラ（推奨）</option>
                <option value="user">前面カメラ</option>
              </select>
            </label>
            <label className="block space-y-1">
              <span className="text-zinc-300">初期解像度 / FPS</span>
              <select
                value={resolution}
                disabled={publishing}
                onChange={(e) => setResolution(e.target.value as '720p' | '480p')}
                className="w-full min-h-[42px] px-3 rounded-xl bg-[#18181f] border border-white/10 text-white"
              >
                <option value="720p">1280×720 / 30fps（初期値）</option>
                <option value="480p">640×480 / 30fps（旧端末向け）</option>
              </select>
            </label>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-[11px]">
            <label className="inline-flex items-center gap-2 text-zinc-200 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={adaptiveQuality}
                disabled={publishing}
                onChange={(e) => setAdaptiveQuality(e.target.checked)}
                className="accent-violet-500 w-4 h-4"
              />
              通信状況に応じた自動画質調整（現在: {qualityLabel}）
            </label>
            <span className={`inline-flex items-center gap-1 ${wakeLockState === 'active' ? 'text-emerald-400' : 'text-zinc-400'}`}>
              <Sun className="w-3.5 h-3.5" />
              スリープ防止: {wakeLockState === 'active' ? '有効' : wakeLockState === 'unsupported' ? '非対応（端末設定で常時点灯）' : '待機中'}
            </span>
          </div>

          <div className="pt-2 flex flex-wrap gap-2.5">
            {!publishing ? (
              <button
                type="button"
                disabled={booths.length === 0 || isRestocking}
                onClick={() => void handleStart()}
                className="flex-1 min-h-[48px] rounded-xl bg-violet-600 hover:bg-violet-500 disabled:opacity-50 text-white text-sm font-bold inline-flex items-center justify-center gap-2"
              >
                <Video className="w-4 h-4" />
                {isRestocking ? '補充中（カメラOFF）' : '配信を開始'}
              </button>
            ) : (
              <button
                type="button"
                onClick={stopPublishing}
                className="flex-1 min-h-[48px] rounded-xl bg-red-600 hover:bg-red-500 text-white text-sm font-bold inline-flex items-center justify-center gap-2"
              >
                <Square className="w-4 h-4" />
                配信を停止
              </button>
            )}
            {!isRestocking && (
              <button
                type="button"
                disabled={booths.length === 0 || togglingRestock}
                onClick={() => void handleManualRestockToggle()}
                className="min-h-[48px] px-3.5 rounded-xl bg-amber-600/20 hover:bg-amber-600/30 border border-amber-400/40 disabled:opacity-50 text-amber-200 inline-flex items-center justify-center gap-1.5 text-xs font-semibold"
              >
                <Package className="w-4 h-4" />
                補充中
              </button>
            )}
            <button
              type="button"
              onClick={handleSwitchCamera}
              disabled={switchingCamera || isRestocking}
              className="min-h-[48px] px-4 rounded-xl bg-[#2f2f3b] hover:bg-[#3a3a48] disabled:opacity-50 text-zinc-200 inline-flex items-center justify-center gap-1.5 text-xs font-semibold"
              aria-label="前面・背面カメラ切替"
            >
              <RefreshCw className={`w-4 h-4 ${switchingCamera ? 'animate-spin' : ''}`} />
              切替
            </button>
          </div>
        </div>
      </main>
    </div>
  );
}
