import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { onAuthStateChanged, signInWithPopup, signOut, User } from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  orderBy,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  where,
} from 'firebase/firestore';
import { apiUrl } from '../lib/api';
import { sortCharactersByOrder } from '../lib/characterUnlock';
import {
  auth,
  BOOTSTRAP_ADMIN_EMAIL,
  db,
  generateOrderCode,
  generateShortId,
  googleProvider,
  handleFirestoreError,
  OperationType,
  testFirestoreConnection,
} from '../lib/firebase';
import {
  addGuestInventoryItem,
  applyGuestAdminGrant,
  applyGuestRefund,
  applyGuestWinReward,
  claimGuestCompensation,
  claimGuestLoginBonus,
  clearGuestDataAfterTransfer,
  generateDefaultUserName,
  GuestState,
  loadGuestState,
  resetGuestAssistCount,
  unlockGuestCharacter,
} from '../lib/guestStore';
import {
  APOLOGY_COMPENSATION_AMOUNT,
  APOLOGY_COMPENSATION_ID,
  APOLOGY_COMPENSATION_REASON,
} from '../lib/compensation';
import { cleanupExpiredHistory, createHistoryExpiresAt } from '../lib/historyCleanup';
import { getTodayJstKey } from '../lib/loginBonus';
import {
  checkIsMyFirstWinner2027,
  FIRST_WINNER_2027_START_MS,
  hasSeenFirstWinner2027,
} from '../lib/firstWinner2027';
import { playGetSfx, setBgmSuppressed } from '../lib/sound';
import { applySiteThemeToDocument, getSiteTheme, SiteThemeId } from '../lib/siteThemes';
import {
  ActiveTransferCode,
  deleteMigratedMemberData,
  loadActiveTransfer,
  saveActiveTransfer,
  syncGuestRanking,
} from '../lib/transferCode';
import { cleanupExpiredWinJudgments } from '../lib/winJudgmentCleanup';
import {
  Booth,
  CharacterDefinition,
  CoinHistory,
  GlobalSettings,
  GuestGrant,
  InventoryItem,
  ItemDefinition,
  ItemRarity,
  MqttCredentials,
  Notice,
  PokedexEntry,
  Prize,
  RouteId,
  UserProfile,
} from '../types';

export interface LastWinInfo {
  boothName: string;
  prizeName: string;
  sessionId: string;
  rewardPoints?: number;
  awardedAt?: number;
  isOtoshidama?: boolean;
  isFirstWinner2027?: boolean;
  winVideoUrl?: string;
  isTestPreview?: boolean;
}

export interface LastPlayedInfo {
  boothId: string;
  boothName: string;
  prizeId?: string;
  prizeName: string;
  sessionId: string;
  rewardPoints: number;
  isOtoshidama?: boolean;
  winVideoUrl?: string;
}

export interface RewardNotification {
  id: string;
  kind: 'ticket' | 'refund' | 'lp_grant';
  title: string;
  subtitle?: string;
  amountText: string;
}

const LAST_PLAYED_STORAGE_KEY = 'lucky_online_last_played_v1';

function loadLastPlayedInfo(): LastPlayedInfo | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.sessionStorage.getItem(LAST_PLAYED_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<LastPlayedInfo>;
    if (!parsed || typeof parsed.sessionId !== 'string') return null;
    return {
      boothId: typeof parsed.boothId === 'string' ? parsed.boothId : '',
      boothName: typeof parsed.boothName === 'string' ? parsed.boothName : '',
      prizeId: typeof parsed.prizeId === 'string' ? parsed.prizeId : undefined,
      prizeName: typeof parsed.prizeName === 'string' ? parsed.prizeName : '',
      sessionId: parsed.sessionId,
      rewardPoints: typeof parsed.rewardPoints === 'number' ? parsed.rewardPoints : 0,
      isOtoshidama: Boolean(parsed.isOtoshidama),
      winVideoUrl: typeof parsed.winVideoUrl === 'string' ? parsed.winVideoUrl : undefined,
    };
  } catch {
    return null;
  }
}

function saveLastPlayedInfo(info: LastPlayedInfo | null): void {
  if (typeof window === 'undefined') return;
  try {
    if (info) {
      window.sessionStorage.setItem(LAST_PLAYED_STORAGE_KEY, JSON.stringify(info));
    } else {
      window.sessionStorage.removeItem(LAST_PLAYED_STORAGE_KEY);
    }
  } catch {
    // ignore storage errors
  }
}

export interface ToastMessage {
  id: string;
  text: string;
  type: 'info' | 'success' | 'error';
}

interface AppContextValue {
  authReady: boolean;
  firebaseUser: User | null;
  profile: UserProfile | null;
  guestState: GuestState;
  refreshGuestState: () => void;
  activeTransfer: ActiveTransferCode | null;
  setActiveTransfer: (entry: ActiveTransferCode | null) => void;
  winRewardPoints: number;
  isAdmin: boolean;
  isBroadcaster: boolean;
  dbConnected: boolean;
  booths: Booth[];
  boothsLoading: boolean;
  prizes: Prize[];
  items: ItemDefinition[];
  characters: CharacterDefinition[];
  inventory: InventoryItem[];
  pokedex: PokedexEntry[];
  notices: Notice[];
  settings: GlobalSettings | null;
  activeSiteTheme: SiteThemeId;
  previewSiteTheme: SiteThemeId | null;
  setPreviewSiteTheme: (theme: SiteThemeId | null) => void;
  registrationClosed: boolean;
  route: RouteId;
  selectedBoothId: string | null;
  selectedPrizeId: string | null;
  lastWinInfo: LastWinInfo | null;
  setLastPlayedInfo: (info: LastPlayedInfo | null) => void;
  mqttCreds: MqttCredentials;
  setMqttCreds: (creds: MqttCredentials) => void;
  navigate: (nextRoute: RouteId, boothId?: string | null, prizeId?: string | null) => void;
  setPlayLocked: (locked: boolean) => void;
  setLastWinInfo: (info: LastWinInfo | null) => void;
  loginWithGoogle: () => Promise<void>;
  logout: () => Promise<void>;
  toasts: ToastMessage[];
  showToast: (text: string, type?: 'info' | 'success' | 'error') => void;
  dismissToast: (id: string) => void;
  rewardNotifications: RewardNotification[];
  dismissRewardNotification: () => void;
  loginBonusClaimedToday: boolean;
  loginBonusModalOpen: boolean;
  setLoginBonusModalOpen: (open: boolean) => void;
  claimLoginBonus: (amount: number) => Promise<boolean>;
}

const AppContext = createContext<AppContextValue | null>(null);

const INITIAL_MQTT_CREDS: MqttCredentials = {
  brokerWssUrl: (import.meta.env.VITE_MQTT_BROKER_WSS_URL as string) || '',
  username: '',
  password: '',
};

export function AppProvider({ children }: { children: React.ReactNode }) {
  const [authReady, setAuthReady] = useState(false);
  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [guestState, setGuestState] = useState<GuestState>(() => loadGuestState());
  const [activeTransfer, setActiveTransferState] = useState<ActiveTransferCode | null>(() =>
    loadActiveTransfer()
  );
  const [isAdmin, setIsAdmin] = useState(false);
  const [isBroadcasterDoc, setIsBroadcasterDoc] = useState(false);
  const [dbConnected, setDbConnected] = useState(false);

  const refreshGuestState = useCallback(() => {
    setGuestState(loadGuestState());
  }, []);

  const setActiveTransfer = useCallback((entry: ActiveTransferCode | null) => {
    saveActiveTransfer(entry);
    setActiveTransferState(entry);
  }, []);

  const [booths, setBooths] = useState<Booth[]>([]);
  const [boothsLoading, setBoothsLoading] = useState(true);
  const [prizes, setPrizes] = useState<Prize[]>([]);
  const [items, setItems] = useState<ItemDefinition[]>([]);
  const [characters, setCharacters] = useState<CharacterDefinition[]>([]);
  const [inventory, setInventory] = useState<InventoryItem[]>([]);
  const [pokedex, setPokedex] = useState<PokedexEntry[]>([]);
  const [notices, setNotices] = useState<Notice[]>([]);
  const [settings, setSettings] = useState<GlobalSettings | null>(null);
  const [previewSiteTheme, setPreviewSiteTheme] = useState<SiteThemeId | null>(null);
  const activeSiteTheme: SiteThemeId = getSiteTheme(previewSiteTheme || settings?.siteTheme).id;

  useEffect(() => {
    applySiteThemeToDocument(activeSiteTheme);
  }, [activeSiteTheme]);

  const [route, setRoute] = useState<RouteId>(() => {
    const hash = window.location.hash.replace(/^#\/?/, '').split('?')[0];
    if (hash === 'camera') return 'camera';
    if (hash === 'admin') return 'admin';
    if (hash === 'booths') return 'booths';
    if (hash === 'notices') return 'notices';
    if (hash === 'ranking') return 'ranking';
    if (hash === 'mypage') return 'mypage';
    if (hash === 'items') return 'items';
    if (hash === 'pokedex') return 'pokedex';
    if (hash === 'support') return 'support';
    if (hash === 'terms') return 'terms';
    if (hash === 'privacy') return 'privacy';
    return 'home';
  });
  const [selectedBoothId, setSelectedBoothId] = useState<string | null>(() => {
    const queryStr = window.location.hash.split('?')[1] || '';
    const params = new URLSearchParams(queryStr);
    return params.get('booth');
  });
  const [selectedPrizeId, setSelectedPrizeId] = useState<string | null>(() => {
    const queryStr = window.location.hash.split('?')[1] || '';
    const params = new URLSearchParams(queryStr);
    return params.get('prize');
  });
  const [lastWinInfo, setLastWinInfo] = useState<LastWinInfo | null>(null);
  const [rewardNotifications, setRewardNotifications] = useState<RewardNotification[]>([]);
  const [loginBonusModalOpen, setLoginBonusModalOpen] = useState(false);
  const lastPlayedRef = useRef<LastPlayedInfo | null>(loadLastPlayedInfo());
  const prevWinsStateRef = useRef<{ uid: string; totalWins: number; totalWonPoints: number } | null>(null);
  const lastWinAtRef = useRef<number>(0);
  const prizesRef = useRef<Prize[]>([]);
  const invInitializedRef = useRef<string | null>(null);
  const prevInvMapRef = useRef<Map<string, number>>(new Map());
  const coinTxInitializedRef = useRef<string | null>(null);
  const seenCoinTxRef = useRef<Set<string>>(new Set());
  const claimedCompensationUidRef = useRef<string | null>(null);
  const claimedGuestCompRef = useRef<string | null>(null);
  const syncedGuestProfileRef = useRef<string>('');
  const autoOpenedBonusRef = useRef(false);
  const routeRef = useRef<RouteId>(route);
  const playLockedRef = useRef(false);
  const selectedBoothIdRef = useRef<string | null>(selectedBoothId);
  const selectedPrizeIdRef = useRef<string | null>(selectedPrizeId);

  const pushRewardNotification = useCallback((note: Omit<RewardNotification, 'id'>) => {
    const id = `${Date.now()}_${Math.random().toString(16).slice(2, 6)}`;
    setRewardNotifications((prev) => [...prev, { ...note, id }]);
    playGetSfx();
  }, []);

  const dismissRewardNotification = useCallback(() => {
    setRewardNotifications((prev) => prev.slice(1));
  }, []);

  const resolveIsOtoshidama = useCallback(
    (prizeId?: string | null, prizeName?: string | null, fallback?: boolean): boolean => {
      if (fallback) return true;
      const list = prizesRef.current;
      if (prizeId) {
        const hit = list.find((p) => p.id === prizeId);
        if (hit?.isOtoshidama) return true;
      }
      if (prizeName) {
        const normalized = prizeName.trim().toLowerCase();
        const hit = list.find((p) => p.title.trim().toLowerCase() === normalized);
        if (hit?.isOtoshidama) return true;
      }
      return false;
    },
    []
  );

  const resolveWinVideoUrl = useCallback(
    (prizeId?: string | null, prizeName?: string | null, fallback?: string): string => {
      const list = prizesRef.current;
      if (prizeId) {
        const hit = list.find((p) => p.id === prizeId);
        if (hit?.winVideoUrl && hit.winVideoUrl.trim()) return hit.winVideoUrl.trim();
      }
      if (prizeName) {
        const normalized = prizeName.trim().toLowerCase();
        const hit = list.find((p) => p.title.trim().toLowerCase() === normalized);
        if (hit?.winVideoUrl && hit.winVideoUrl.trim()) return hit.winVideoUrl.trim();
      }
      return typeof fallback === 'string' ? fallback.trim() : '';
    },
    []
  );

  const setPlayLocked = useCallback((locked: boolean) => {
    playLockedRef.current = locked;
  }, []);

  const setLastPlayedInfo = useCallback((info: LastPlayedInfo | null) => {
    lastPlayedRef.current = info;
    saveLastPlayedInfo(info);
  }, []);

  useEffect(() => {
    routeRef.current = route;
    setBgmSuppressed(route !== 'play');
  }, [route]);

  useEffect(() => {
    selectedBoothIdRef.current = selectedBoothId;
  }, [selectedBoothId]);

  useEffect(() => {
    selectedPrizeIdRef.current = selectedPrizeId;
  }, [selectedPrizeId]);

  // Kept strictly in JS memory (never written to localStorage or source code)
  const [mqttCreds, setMqttCreds] = useState<MqttCredentials>(INITIAL_MQTT_CREDS);
  const [toasts, setToasts] = useState<ToastMessage[]>([]);
  const migratingPointsRef = useRef<string | null>(null);
  const syncedRankingRef = useRef<string | null>(null);

  const showToast = useCallback((text: string, type: 'info' | 'success' | 'error' = 'info') => {
    const id = `${Date.now()}_${Math.random().toString(16).slice(2, 6)}`;
    setToasts((prev) => [...prev.slice(-2), { id, text, type }]);
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 3600);
  }, []);

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const navigate = useCallback(
    (nextRoute: RouteId, boothId?: string | null, prizeId?: string | null) => {
      if (playLockedRef.current && nextRoute !== 'play') {
        showToast('プレイ中は他の画面へ戻れません。プレイ終了までお待ちください。', 'info');
        return;
      }
      setRoute(nextRoute);
      if (boothId !== undefined) {
        setSelectedBoothId(boothId);
      }
      if (prizeId !== undefined) {
        setSelectedPrizeId(prizeId);
      } else if (boothId === null || nextRoute !== 'play') {
        setSelectedPrizeId(null);
      }
      const params = new URLSearchParams();
      if (boothId) params.set('booth', boothId);
      if (prizeId) params.set('prize', prizeId);
      const qs = params.toString() ? `?${params.toString()}` : '';
      window.location.hash = `#/${nextRoute}${qs}`;
      window.scrollTo({ top: 0, behavior: 'auto' });
    },
    [showToast]
  );

  // Prevent browser back/forward hash navigation away from the play screen during an active play
  useEffect(() => {
    const onHashChange = () => {
      if (!playLockedRef.current) return;
      const hashRoute = window.location.hash.replace(/^#\/?/, '').split('?')[0];
      if (hashRoute !== 'play') {
        const params = new URLSearchParams();
        if (selectedBoothIdRef.current) params.set('booth', selectedBoothIdRef.current);
        if (selectedPrizeIdRef.current) params.set('prize', selectedPrizeIdRef.current);
        const qs = params.toString() ? `?${params.toString()}` : '';
        window.location.hash = `#/play${qs}`;
        showToast('プレイ中はホーム画面などへ戻れません。プレイ終了までお待ちください。', 'info');
      }
    };
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, [showToast]);

  // Startup Firestore connectivity check
  useEffect(() => {
    testFirestoreConnection().then((res) => setDbConnected(res.ok));
  }, []);

  // Auth listener
  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (user) => {
      setFirebaseUser(user);
      if (!user) {
        setProfile(null);
        setIsAdmin(false);
        setIsBroadcasterDoc(false);
        prevWinsStateRef.current = null;
        setAuthReady(true);
        return;
      }

      // Check admin privilege
      let adminFlag =
        user.email === BOOTSTRAP_ADMIN_EMAIL && user.emailVerified === true;
      if (!adminFlag) {
        try {
          const adminDoc = await getDoc(doc(db, 'admins', user.uid));
          if (adminDoc.exists()) adminFlag = true;
        } catch {
          // non-admin read denial expected
        }
      }
      setIsAdmin(adminFlag);
      setAuthReady(true);
    });
    return unsub;
  }, []);

  // Live listener for broadcaster role on the signed-in user
  useEffect(() => {
    if (!authReady || !firebaseUser) {
      setIsBroadcasterDoc(false);
      return;
    }
    const unsub = onSnapshot(
      doc(db, 'broadcasters', firebaseUser.uid),
      (snap) => setIsBroadcasterDoc(snap.exists()),
      () => setIsBroadcasterDoc(false)
    );
    return unsub;
  }, [authReady, firebaseUser?.uid]);

  // Sync / ensure signed-in user profile in Firestore
  const registrationBlockedToastRef = useRef<string | null>(null);
  useEffect(() => {
    if (!authReady || !firebaseUser) return;
    const uid = firebaseUser.uid;
    const userRef = doc(db, 'users', uid);

    const ensureProfile = async () => {
      try {
        const snap = await getDoc(userRef);
        if (!snap.exists()) {
          const settingsSnap = await getDoc(doc(db, 'settings', 'global')).catch(() => null);
          const isClosed = settingsSnap?.exists()
            ? settingsSnap.data()?.registrationClosed !== false
            : true;
          if (isClosed) {
            let adminFlag =
              isAdmin ||
              (firebaseUser.email === BOOTSTRAP_ADMIN_EMAIL &&
                firebaseUser.emailVerified === true);
            if (!adminFlag) {
              try {
                const adminDoc = await getDoc(doc(db, 'admins', uid));
                if (adminDoc.exists()) adminFlag = true;
              } catch {
                // non-admin read denial expected
              }
            }
            if (!adminFlag) {
              if (registrationBlockedToastRef.current !== uid) {
                registrationBlockedToastRef.current = uid;
                showToast(
                  '現在、新規会員登録を停止しています。登録済みのアカウントのみログインできます。',
                  'error'
                );
              }
              await signOut(auth).catch(() => {});
              return;
            }
          }
          await setDoc(userRef, {
            uid,
            displayName: generateDefaultUserName(),
            email: firebaseUser.email || '',
            shortId: generateShortId(uid),
            coins: 2000,
            freeCoins: 2000,
            paidCoins: 0,
            tickets: 0,
            totalPlays: 0,
            totalWins: 0,
            rewardPoints: 0,
            totalWonPoints: 0,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        }
      } catch (err) {
        const code = (err as { code?: string })?.code;
        if (code === 'permission-denied') {
          if (registrationBlockedToastRef.current !== uid) {
            registrationBlockedToastRef.current = uid;
            showToast(
              '現在、新規会員登録を停止しています。登録済みのアカウントのみログインできます。',
              'error'
            );
          }
          await signOut(auth).catch(() => {});
          return;
        }
        handleFirestoreError(err, OperationType.WRITE, `users/${uid}`);
      }
    };

    ensureProfile().catch(() => {});

    const unsub = onSnapshot(
      userRef,
      (snap) => {
        if (snap.exists()) {
          const nextProfile = snap.data() as UserProfile;
          const nextWins = nextProfile.totalWins || 0;
          const nextWonPoints = nextProfile.totalWonPoints || 0;
          const prev = prevWinsStateRef.current;

          if (prev && prev.uid === uid && nextWins > prev.totalWins) {
            const played = lastPlayedRef.current;
            const deltaPts = Math.max(0, nextWonPoints - prev.totalWonPoints);
            lastWinAtRef.current = Date.now();
            const isOtoshi = resolveIsOtoshidama(
              played?.prizeId,
              played?.prizeName,
              played?.isOtoshidama
            );
            const winVideoUrl = resolveWinVideoUrl(
              played?.prizeId,
              played?.prizeName,
              played?.winVideoUrl
            );
            const winPayload: LastWinInfo = {
              boothName: played?.boothName || '',
              prizeName: played?.prizeName || '獲得した景品',
              sessionId: played?.sessionId || '',
              rewardPoints: deltaPts > 0 ? deltaPts : played?.rewardPoints || 0,
              awardedAt: Date.now(),
              isOtoshidama: isOtoshi,
              isFirstWinner2027: false,
              ...(winVideoUrl ? { winVideoUrl } : {}),
            };
            const finishWin = (isFirst2027: boolean) => {
              setLastWinInfo({ ...winPayload, isFirstWinner2027: isFirst2027 });
              if (routeRef.current === 'camera') {
                playGetSfx();
                showToast(
                  isFirst2027 ? '2027年初獲得おめでとうございます！' : '景品を獲得しました！',
                  'success'
                );
              } else {
                navigate('win');
              }
            };
            if (!hasSeenFirstWinner2027() && Date.now() >= FIRST_WINNER_2027_START_MS - 10_000) {
              void checkIsMyFirstWinner2027(uid, played?.sessionId, false).then(finishWin);
            } else {
              finishWin(false);
            }
          }

          prevWinsStateRef.current = {
            uid,
            totalWins: nextWins,
            totalWonPoints: nextWonPoints,
          };
          setProfile(nextProfile);
        }
      },
      (err) => {
        console.warn('User profile listener error:', err.message);
      }
    );
    return unsub;
  }, [authReady, firebaseUser, isAdmin, navigate, showToast]);

  // One-time migration moving any legacy rewardPoints into playable freeCoins (LP)
  useEffect(() => {
    if (!authReady || !firebaseUser || !profile) return;
    const legacyPts = Math.round(profile.rewardPoints || 0);
    if (legacyPts <= 0) return;
    if (migratingPointsRef.current === firebaseUser.uid) return;
    migratingPointsRef.current = firebaseUser.uid;
    const uid = firebaseUser.uid;

    const migrate = async () => {
      try {
        let migratedAmount = 0;
        await runTransaction(db, async (trx) => {
          const userRef = doc(db, 'users', uid);
          const snap = await trx.get(userRef);
          if (!snap.exists()) return;
          const u = snap.data() as UserProfile;
          const pts = Math.max(0, Math.round(u.rewardPoints || 0));
          if (pts <= 0) return;
          const nextFree = (u.freeCoins || 0) + pts;
          const nextPaid = u.paidCoins || 0;
          const nextCoins = nextFree + nextPaid;
          const nextWonPoints = (u.totalWonPoints || 0) + pts;
          trx.update(userRef, {
            freeCoins: nextFree,
            coins: nextCoins,
            rewardPoints: 0,
            totalWonPoints: nextWonPoints,
            updatedAt: serverTimestamp(),
          });
          const txId = `mig_${Date.now()}_${Math.random().toString(16).slice(2, 8)}`;
          trx.set(doc(db, 'coinHistory', txId), {
            id: txId,
            uid,
            type: 'grant',
            amount: pts,
            balanceAfter: nextCoins,
            reason: '獲得ポイント統合',
            orderCode: generateOrderCode('MIG'),
            createdByUid: uid,
            createdAt: serverTimestamp(),
            expiresAt: createHistoryExpiresAt(),
          });
          migratedAmount = pts;
        });
        if (migratedAmount > 0) {
          showToast(`保有ポイント ${migratedAmount} をプレイ可能な LP に統合しました。`, 'success');
        }
      } catch (err) {
        console.warn('Legacy rewardPoints migration skipped:', err);
        migratingPointsRef.current = null;
      }
    };

    migrate().catch(() => {});
  }, [authReady, firebaseUser, profile?.rewardPoints, showToast]);

  // One-time backfill creating /rankings/{uid} for existing signed-in winners who predate the leaderboard
  useEffect(() => {
    if (!authReady || !firebaseUser || !profile) return;
    if ((profile.rewardPoints || 0) > 0) return; // wait for legacy migration first
    const wins = profile.totalWins || 0;
    const wonPts = profile.totalWonPoints || 0;
    if (wins <= 0 && wonPts <= 0) return;
    if (syncedRankingRef.current === firebaseUser.uid) return;
    syncedRankingRef.current = firebaseUser.uid;
    const uid = firebaseUser.uid;

    const ensureRanking = async () => {
      try {
        const rankRef = doc(db, 'rankings', uid);
        const snap = await getDoc(rankRef);
        if (!snap.exists()) {
          await setDoc(rankRef, {
            uid,
            displayName: (profile.displayName || 'user').slice(0, 64),
            totalWins: wins,
            totalWonPoints: wonPts,
            updatedAt: serverTimestamp(),
          });
        }
      } catch {
        // ignore if already created concurrently or temporarily offline
        syncedRankingRef.current = null;
      }
    };
    ensureRanking().catch(() => {});
  }, [authReady, firebaseUser, profile?.totalWins, profile?.totalWonPoints, profile?.rewardPoints, profile?.displayName]);

  // Sync login-free guest record into global /rankings/{guestUid} when they have wins/points
  const syncedGuestRankRef = useRef<string>('');
  useEffect(() => {
    if (!authReady || firebaseUser) return;
    const wins = guestState.totalWins || 0;
    const wonPts = guestState.totalWonPoints || 0;
    if (wins <= 0 && wonPts <= 0) return;
    const sig = `${guestState.uid}:${guestState.displayName}:${wins}:${wonPts}`;
    if (syncedGuestRankRef.current === sig) return;
    syncedGuestRankRef.current = sig;
    void syncGuestRanking(guestState);
  }, [authReady, firebaseUser, guestState.uid, guestState.displayName, guestState.totalWins, guestState.totalWonPoints]);

  // One-time apology compensation (+100,000 LP) for signed-in members
  useEffect(() => {
    if (!authReady || !firebaseUser || !profile) return;
    if ((profile.rewardPoints || 0) > 0) return; // wait for legacy migration first
    const uid = firebaseUser.uid;
    if (profile.lastCompensationId === APOLOGY_COMPENSATION_ID) {
      claimedCompensationUidRef.current = uid;
      return;
    }
    if (claimedCompensationUidRef.current === uid) return;
    claimedCompensationUidRef.current = uid;

    const grantCompensation = async () => {
      try {
        let granted = false;
        await runTransaction(db, async (trx) => {
          const userRef = doc(db, 'users', uid);
          const snap = await trx.get(userRef);
          if (!snap.exists()) return;
          const u = snap.data() as UserProfile;
          if (u.lastCompensationId === APOLOGY_COMPENSATION_ID) return;
          const nextFree = (u.freeCoins || 0) + APOLOGY_COMPENSATION_AMOUNT;
          const nextPaid = u.paidCoins || 0;
          const nextCoins = nextFree + nextPaid;
          trx.update(userRef, {
            freeCoins: nextFree,
            coins: nextCoins,
            lastCompensationId: APOLOGY_COMPENSATION_ID,
            updatedAt: serverTimestamp(),
          });
          const txId = `cmp_${Date.now()}_${Math.random().toString(16).slice(2, 8)}`;
          trx.set(doc(db, 'coinHistory', txId), {
            id: txId,
            uid,
            type: 'grant',
            amount: APOLOGY_COMPENSATION_AMOUNT,
            balanceAfter: nextCoins,
            reason: APOLOGY_COMPENSATION_REASON,
            orderCode: generateOrderCode('CMP'),
            createdByUid: uid,
            createdAt: serverTimestamp(),
            expiresAt: createHistoryExpiresAt(),
          });
          granted = true;
        });
        if (granted) {
          pushRewardNotification({
            kind: 'lp_grant',
            title: '不具合のお詫びポイント',
            subtitle: '不具合のお詫びとして100,000 LPを付与しました。',
            amountText: `+${APOLOGY_COMPENSATION_AMOUNT.toLocaleString()} LP`,
          });
        }
      } catch (err) {
        console.warn('Apology compensation claim skipped:', err);
        claimedCompensationUidRef.current = null;
      }
    };

    void grantCompensation();
  }, [authReady, firebaseUser, profile?.lastCompensationId, profile?.rewardPoints, pushRewardNotification]);

  // One-time apology compensation (+100,000 LP) for unauthenticated guests
  useEffect(() => {
    if (!authReady || firebaseUser) return;
    if (guestState.transferredOut) return;
    if (claimedGuestCompRef.current === guestState.uid) return;
    claimedGuestCompRef.current = guestState.uid;
    const res = claimGuestCompensation(
      APOLOGY_COMPENSATION_ID,
      APOLOGY_COMPENSATION_AMOUNT,
      APOLOGY_COMPENSATION_REASON
    );
    if (res.granted) {
      setGuestState(res.state);
      pushRewardNotification({
        kind: 'lp_grant',
        title: '不具合のお詫びポイント',
        subtitle: '不具合のお詫びとして100,000 LPを付与しました。',
        amountText: `+${APOLOGY_COMPENSATION_AMOUNT.toLocaleString()} LP`,
      });
    }
  }, [authReady, firebaseUser, guestState.uid, guestState.transferredOut, pushRewardNotification]);

  // Sync PII-free guest presence & balance snapshot into /guests/{guestId} for admin visibility (debounced)
  useEffect(() => {
    if (!authReady || firebaseUser) return;
    if (guestState.transferredOut) return;
    if (!/^guest_[a-zA-Z0-9_-]{8,64}$/.test(guestState.uid)) return;
    const lastCompId = (guestState.claimedCompensationIds || []).includes(APOLOGY_COMPENSATION_ID)
      ? APOLOGY_COMPENSATION_ID
      : '';
    const sig = `${guestState.uid}:${guestState.displayName}:${guestState.coins}:${guestState.freeCoins}:${guestState.paidCoins}:${guestState.totalPlays}:${guestState.totalWins}:${guestState.totalWonPoints}:${lastCompId}`;
    if (syncedGuestProfileRef.current === sig) return;

    const timer = window.setTimeout(() => {
      syncedGuestProfileRef.current = sig;
      const payload = {
        uid: guestState.uid,
        displayName: (guestState.displayName || 'ゲスト').trim().slice(0, 64) || 'ゲスト',
        coins: Math.max(0, Math.min(100_000_000, Math.round(guestState.coins || 0))),
        freeCoins: Math.max(0, Math.min(100_000_000, Math.round(guestState.freeCoins || 0))),
        paidCoins: Math.max(0, Math.min(100_000_000, Math.round(guestState.paidCoins || 0))),
        tickets: 0,
        totalPlays: Math.max(0, Math.min(10_000_000, Math.round(guestState.totalPlays || 0))),
        totalWins: Math.max(0, Math.min(10_000_000, Math.round(guestState.totalWins || 0))),
        totalWonPoints: Math.max(0, Math.min(100_000_000, Math.round(guestState.totalWonPoints || 0))),
        ...(lastCompId ? { lastCompensationId: lastCompId } : {}),
        lastSeenAt: Date.now(),
        updatedAt: serverTimestamp(),
      };
      void setDoc(doc(db, 'guests', guestState.uid), payload, { merge: true }).catch(() => {
        syncedGuestProfileRef.current = '';
      });
    }, 2500);

    return () => window.clearTimeout(timer);
  }, [
    authReady,
    firebaseUser,
    guestState.uid,
    guestState.displayName,
    guestState.coins,
    guestState.freeCoins,
    guestState.paidCoins,
    guestState.totalPlays,
    guestState.totalWins,
    guestState.totalWonPoints,
    guestState.claimedCompensationIds,
    guestState.transferredOut,
  ]);

  // Check pending admin LP grants queued in /guestGrants for unauthenticated guests
  useEffect(() => {
    if (!authReady || firebaseUser) return;
    if (guestState.transferredOut) return;
    if (!/^guest_[a-zA-Z0-9_-]{8,64}$/.test(guestState.uid)) return;
    let cancelled = false;

    const checkGuestGrants = async () => {
      if (cancelled || (typeof document !== 'undefined' && document.visibilityState !== 'visible')) return;
      try {
        const snap = await getDocs(
          query(collection(db, 'guestGrants'), where('guestId', '==', guestState.uid), limit(20))
        );
        if (cancelled || snap.empty) return;
        let latest = loadGuestState();
        for (const d of snap.docs) {
          const g = d.data() as GuestGrant;
          const res = applyGuestAdminGrant({
            id: d.id,
            kind: g.kind === 'paid' ? 'paid' : 'free',
            amount: g.amount,
            reason: g.reason,
            orderCode: g.orderCode,
          });
          latest = res.state;
          await deleteDoc(d.ref).catch(() => {});
          if (res.applied && !cancelled) {
            const delta = Math.round(g.amount);
            pushRewardNotification({
              kind: 'lp_grant',
              title: delta > 0 ? 'LPが付与されました！' : 'LP残高が調整されました',
              subtitle: g.reason || '管理者により残高が更新されました。',
              amountText: `${delta > 0 ? '+' : ''}${delta.toLocaleString()} LP`,
            });
          }
        }
        if (!cancelled) {
          setGuestState(latest);
        }
      } catch {
        // ignore transient network or rule errors
      }
    };

    const onVisible = () => {
      if (document.visibilityState === 'visible') {
        void checkGuestGrants();
      }
    };

    void checkGuestGrants();
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      cancelled = true;
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [authReady, firebaseUser, guestState.uid, guestState.transferredOut, pushRewardNotification]);

  // Watch active transfer code in Firestore so redeeming on an unauthenticated device wipes the source account/data immediately
  const wipingTransferRef = useRef<string | null>(null);
  useEffect(() => {
    if (!activeTransfer) return;
    const { code, sourceUid, sourceType, expiresAtMs } = activeTransfer;
    const codeRef = doc(db, 'transferCodes', code);

    const handleWipe = async () => {
      if (wipingTransferRef.current === code) return;
      wipingTransferRef.current = code;
      try {
        if (sourceType === 'member') {
          if (firebaseUser && firebaseUser.uid === sourceUid) {
            await deleteMigratedMemberData(sourceUid);
            setActiveTransfer(null);
            await deleteDoc(codeRef).catch(() => {});
            await signOut(auth).catch(() => {});
            showToast(
              '未ログイン利用への引き継ぎが完了したため、元のアカウントのデータを削除しログアウトしました。',
              'info'
            );
          } else {
            // Already signed out (or migrated in the same browser after logout)
            setActiveTransfer(null);
            await deleteDoc(codeRef).catch(() => {});
          }
          return;
        }
        const current = loadGuestState();
        if (current.uid === sourceUid) {
          const wiped = clearGuestDataAfterTransfer();
          setGuestState(wiped);
          showToast(
            '別端末でデータの引き継ぎが完了したため、この端末のデータを削除しました。',
            'info'
          );
        }
        setActiveTransfer(null);
        await deleteDoc(codeRef).catch(() => {});
      } finally {
        wipingTransferRef.current = null;
      }
    };

    const unsub = onSnapshot(
      codeRef,
      (snap) => {
        if (!snap.exists()) {
          if (expiresAtMs <= Date.now()) {
            setActiveTransfer(null);
          }
          return;
        }
        const data = snap.data() as { status?: string; expiresAtMs?: number };
        if (data.status === 'used') {
          void handleWipe();
        } else if (data.expiresAtMs && data.expiresAtMs <= Date.now()) {
          setActiveTransfer(null);
          void deleteDoc(codeRef).catch(() => {});
        }
      },
      () => {
        // ignore transient read errors
      }
    );

    const remainMs = expiresAtMs - Date.now();
    const expiryTimer =
      remainMs > 0
        ? window.setTimeout(() => {
            void getDoc(codeRef)
              .then((snap) => {
                if (snap.exists() && (snap.data() as { status?: string }).status === 'used') {
                  void handleWipe();
                } else {
                  setActiveTransfer(null);
                  void deleteDoc(codeRef).catch(() => {});
                }
              })
              .catch(() => {
                setActiveTransfer(null);
              });
          }, remainMs + 1000)
        : null;

    return () => {
      unsub();
      if (expiryTimer !== null) window.clearTimeout(expiryTimer);
    };
  }, [activeTransfer, firebaseUser, setActiveTransfer, showToast]);

  // Periodically auto-delete playHistory & coinHistory records older than 30 minutes
  useEffect(() => {
    if (!authReady || !firebaseUser) return;
    const run = () => {
      cleanupExpiredHistory(firebaseUser.uid, isAdmin).catch(() => {});
    };
    run();
    const timer = window.setInterval(run, 60_000);
    return () => window.clearInterval(timer);
  }, [authReady, firebaseUser?.uid, isAdmin]);

  // Periodically auto-delete winJudgments records older than 5 minutes (broadcasters/admins)
  const isBroadcaster = isAdmin || isBroadcasterDoc;
  useEffect(() => {
    if (!authReady || !firebaseUser || !isBroadcaster) return;
    const run = () => {
      cleanupExpiredWinJudgments().catch(() => {});
    };
    run();
    const timer = window.setInterval(run, 60_000);
    return () => window.clearInterval(timer);
  }, [authReady, firebaseUser?.uid, isBroadcaster]);

  // Poll pending win-reward awards for login-free guests (5-min server RAM TTL)
  useEffect(() => {
    if (!authReady || firebaseUser) return;
    let cancelled = false;
    const checkAwards = async () => {
      if (cancelled || (typeof document !== 'undefined' && document.visibilityState !== 'visible')) return;
      try {
        const current = loadGuestState();
        const res = await fetch(apiUrl('/api/guest/win-awards'), {
          headers: { 'X-Guest-Id': current.uid },
          cache: 'no-store',
        });
        if (!res.ok) return;
        const json = (await res.json()) as {
          awards?: {
            id: string;
            type?: 'win' | 'refund' | 'assist_reset';
            sessionId?: string;
            boothId?: string;
            prizeId?: string;
            points?: number;
            refundCoins?: number;
            isFirstWinner2027?: boolean;
            rewardItem?: {
              itemId: string;
              name: string;
              imageUrl?: string;
              effectId: string;
              effectKind: string;
              effectValue: number;
              rarity: ItemRarity;
              description?: string;
              targetBoothIds?: string[];
            };
            rewardCharacter?: {
              characterId: string;
              name: string;
              series?: string;
              imageUrl?: string;
              rarity: ItemRarity;
              description?: string;
            };
          }[];
        };
        if (Array.isArray(json.awards) && json.awards.length > 0) {
          let totalPts = 0;
          let totalRefund = 0;
          let hasWinAward = false;
          let hasAssistReset = false;
          let winSessionId = '';
          let latest = current;
          const grantedNames: string[] = [];
          for (const a of json.awards) {
            if (a.type === 'assist_reset') {
              if (a.boothId || a.prizeId) {
                latest = resetGuestAssistCount(a.boothId, a.prizeId);
                hasAssistReset = true;
              }
            } else if (a.type === 'refund') {
              const rCoins = Math.max(0, Math.round(Number(a.refundCoins) || 0));
              if (rCoins > 0) {
                latest = applyGuestRefund({
                  sessionId: a.sessionId,
                  coins: rCoins,
                  reason: '返金対応',
                  orderCode: `RFD-${a.id.slice(-8).toUpperCase()}`,
                });
                totalRefund += rCoins;
              }
            } else {
              const pts = Math.max(0, Math.round(Number(a.points) || 0));
              const played = lastPlayedRef.current;
              const winBoothId =
                a.boothId ||
                (played && (!a.sessionId || played.sessionId === a.sessionId)
                  ? played.boothId
                  : undefined);
              latest = applyGuestWinReward({
                sessionId: a.sessionId,
                boothId: winBoothId,
                prizeId: a.prizeId,
                points: pts,
                orderCode: `WIN-${a.id.slice(-8).toUpperCase()}`,
              });
              if (a.rewardItem) {
                latest = addGuestInventoryItem({ ...a.rewardItem, amount: 1 });
                grantedNames.push(`アイテム「${a.rewardItem.name}」`);
              }
              if (a.rewardCharacter) {
                latest = unlockGuestCharacter(a.rewardCharacter);
                grantedNames.push(`キャラ「${a.rewardCharacter.name}」`);
              }
              totalPts += pts;
              hasWinAward = true;
              if (a.sessionId) winSessionId = a.sessionId;
            }
          }
          if (!cancelled) {
            setGuestState(latest);
            if (hasWinAward) {
              void syncGuestRanking(latest);
            }
            if (grantedNames.length > 0) {
              showToast(`${grantedNames.join('・')}を獲得しました！`, 'success');
            }
            if (hasAssistReset && !hasWinAward && totalRefund === 0) {
              showToast('スタッフが景品を取れやすい位置に移動しました！アシストゲージをリセットしました。', 'success');
            }
            if (hasWinAward) {
              const played = lastPlayedRef.current;
              const matchedHistory = winSessionId
                ? latest.playHistory.find((h) => h.sessionId === winSessionId)
                : latest.playHistory[0];
              const resolvedPrizeName =
                (played && (!winSessionId || played.sessionId === winSessionId)
                  ? played.prizeName
                  : '') ||
                matchedHistory?.prizeName ||
                matchedHistory?.boothName ||
                '獲得した景品';
              lastWinAtRef.current = Date.now();
              const isOtoshi = resolveIsOtoshidama(
                json.awards.find((a) => a.prizeId)?.prizeId || played?.prizeId,
                resolvedPrizeName,
                played && (!winSessionId || played.sessionId === winSessionId)
                  ? played.isOtoshidama
                  : false
              );
              const serverClaimsFirst2027 = json.awards.some(
                (a) => a.type !== 'refund' && a.type !== 'assist_reset' && a.isFirstWinner2027 === true
              );
              const verifiedFirst2027 =
                serverClaimsFirst2027 && !hasSeenFirstWinner2027()
                  ? await checkIsMyFirstWinner2027(latest.uid, winSessionId, true)
                  : false;
              if (cancelled) return;
              const winVideoUrl = resolveWinVideoUrl(
                json.awards.find((a) => a.prizeId)?.prizeId || played?.prizeId,
                resolvedPrizeName,
                played && (!winSessionId || played.sessionId === winSessionId)
                  ? played.winVideoUrl
                  : undefined
              );
              setLastWinInfo({
                boothName:
                  (played && (!winSessionId || played.sessionId === winSessionId)
                    ? played.boothName
                    : '') ||
                  matchedHistory?.boothName ||
                  '',
                prizeName: resolvedPrizeName,
                sessionId: winSessionId || played?.sessionId || '',
                rewardPoints: totalPts,
                awardedAt: Date.now(),
                isOtoshidama: isOtoshi,
                isFirstWinner2027: verifiedFirst2027,
                ...(winVideoUrl ? { winVideoUrl } : {}),
              });
              if (routeRef.current === 'camera') {
                playGetSfx();
                showToast(
                  verifiedFirst2027
                    ? '2027年初獲得おめでとうございます！'
                    : totalPts > 0
                      ? `景品を獲得しました！（+${totalPts} LP）`
                      : '景品を獲得しました！',
                  'success'
                );
              } else {
                navigate('win');
              }
            }
            if (totalRefund > 0) {
              showToast(`返金対応で ${totalRefund} LPが戻りました。`, 'info');
              pushRewardNotification({
                kind: 'refund',
                title: '返金が行われました',
                subtitle: '運営・配信者からの返金対応によりLPが残高に戻りました。',
                amountText: `+${totalRefund.toLocaleString()} LP`,
              });
            }
          }
        }
      } catch {
        // ignore transient network errors
      }
    };
    const onVisible = () => {
      if (document.visibilityState === 'visible') {
        void checkAwards();
      }
    };
    const timer = window.setInterval(checkAwards, 8_000);
    document.addEventListener('visibilitychange', onVisible);
    checkAwards();
    return () => {
      cancelled = true;
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [authReady, firebaseUser, navigate, showToast, pushRewardNotification]);

  // Live listener for database-backed booths (NO hardcoded fallback!)
  useEffect(() => {
    const q = query(collection(db, 'booths'), limit(60));
    const unsub = onSnapshot(
      q,
      (snap) => {
        const rows = snap.docs.map((d) => ({ ...(d.data() as Booth), id: d.id }));
        rows.sort((a, b) => a.code.localeCompare(b.code));
        setBooths(rows);
        setBoothsLoading(false);
      },
      (err) => {
        console.warn('Booths listener error:', err.message);
        setBoothsLoading(false);
      }
    );
    return unsub;
  }, []);

  // Live listener for database-backed prizes (NO sample prizes!)
  useEffect(() => {
    const q = query(collection(db, 'prizes'), limit(80));
    const unsub = onSnapshot(
      q,
      (snap) => {
        const rows = snap.docs.map((d) => ({ ...(d.data() as Prize), id: d.id }));
        rows.sort((a, b) => {
          const ao =
            typeof a.sortOrder === 'number' && Number.isFinite(a.sortOrder)
              ? a.sortOrder
              : Number.MAX_SAFE_INTEGER;
          const bo =
            typeof b.sortOrder === 'number' && Number.isFinite(b.sortOrder)
              ? b.sortOrder
              : Number.MAX_SAFE_INTEGER;
          if (ao !== bo) return ao - bo;
          const at = a.createdAt?.toMillis?.() || 0;
          const bt = b.createdAt?.toMillis?.() || 0;
          if (at !== bt) return at - bt;
          return a.id.localeCompare(b.id);
        });
        prizesRef.current = rows;
        setPrizes(rows);
      },
      (err) => {
        console.warn('Prizes listener error:', err.message);
      }
    );
    return unsub;
  }, []);

  // Live listener for public item catalog
  useEffect(() => {
    const q = query(collection(db, 'items'), limit(120));
    const unsub = onSnapshot(
      q,
      (snap) => {
        const rows = snap.docs.map((d) => ({ ...(d.data() as ItemDefinition), id: d.id }));
        rows.sort((a, b) => (b.createdAt?.toMillis?.() || 0) - (a.createdAt?.toMillis?.() || 0));
        setItems(rows);
      },
      (err) => {
        console.warn('Items listener error:', err.message);
      }
    );
    return unsub;
  }, []);

  // Live listener for public character catalog (Pokedex)
  useEffect(() => {
    const q = query(collection(db, 'characters'), limit(200));
    const unsub = onSnapshot(
      q,
      (snap) => {
        const rows = snap.docs.map((d) => ({ ...(d.data() as CharacterDefinition), id: d.id }));
        setCharacters(sortCharactersByOrder(rows));
      },
      (err) => {
        console.warn('Characters listener error:', err.message);
      }
    );
    return unsub;
  }, []);

  // Live listeners for signed-in user's inventory, pokedex, and admin grants/refunds
  useEffect(() => {
    if (!authReady || !firebaseUser) {
      setInventory([]);
      setPokedex([]);
      invInitializedRef.current = null;
      prevInvMapRef.current = new Map();
      coinTxInitializedRef.current = null;
      seenCoinTxRef.current = new Set();
      return;
    }
    const uid = firebaseUser.uid;
    const unsubInv = onSnapshot(
      collection(db, 'users', uid, 'inventory'),
      (snap) => {
        const rows = snap.docs
          .map((d) => ({ ...(d.data() as InventoryItem), itemId: d.id }))
          .filter((x) => (x.quantity || 0) > 0);
        rows.sort((a, b) => (b.updatedAt?.toMillis?.() || 0) - (a.updatedAt?.toMillis?.() || 0));

        const nextMap = new Map<string, number>();
        rows.forEach((it) => nextMap.set(it.itemId, it.quantity || 0));

        if (invInitializedRef.current === uid) {
          const isFreshWin =
            routeRef.current === 'win' || Date.now() - lastWinAtRef.current < 4000;
          if (!isFreshWin) {
            for (const it of rows) {
              const prevQty = prevInvMapRef.current.get(it.itemId) || 0;
              const delta = (it.quantity || 0) - prevQty;
              if (delta > 0) {
                pushRewardNotification({
                  kind: 'ticket',
                  title: 'チケット・アイテムが付与されました！',
                  subtitle: '運営からプレゼントが届きました。マイページの持ち物から確認できます。',
                  amountText: `${it.name} ×${delta}`,
                });
              }
            }
          }
        } else {
          invInitializedRef.current = uid;
        }
        prevInvMapRef.current = nextMap;
        setInventory(rows);
      },
      (err) => {
        console.warn('Inventory listener error:', err.message);
      }
    );
    const unsubCoinTx = onSnapshot(
      query(collection(db, 'coinHistory'), where('uid', '==', uid), limit(30)),
      (snap) => {
        if (coinTxInitializedRef.current !== uid) {
          const seen = new Set<string>();
          snap.docs.forEach((d) => seen.add(d.id));
          seenCoinTxRef.current = seen;
          coinTxInitializedRef.current = uid;
          return;
        }
        for (const change of snap.docChanges()) {
          if (change.type !== 'added') continue;
          const id = change.doc.id;
          if (seenCoinTxRef.current.has(id)) continue;
          seenCoinTxRef.current.add(id);
          const tx = change.doc.data() as CoinHistory;
          const amount = Math.round(Number(tx.amount) || 0);
          if (tx.type === 'refund' && amount > 0) {
            pushRewardNotification({
              kind: 'refund',
              title: '返金が行われました',
              subtitle: tx.reason || '運営・配信者からの返金対応によりLPが戻りました。',
              amountText: `+${amount.toLocaleString()} LP`,
            });
          } else if (
            tx.createdByUid &&
            tx.createdByUid !== uid &&
            (tx.type === 'grant' || tx.type === 'adjust') &&
            amount !== 0
          ) {
            // Skip win reward notification popup if already transitioning to WinView
            const isWinGrant =
              tx.reason?.includes('獲得') &&
              (routeRef.current === 'win' || Date.now() - lastWinAtRef.current < 4000);
            if (!isWinGrant) {
              pushRewardNotification({
                kind: 'lp_grant',
                title: amount > 0 ? 'LPが付与されました！' : 'LP残高が調整されました',
                subtitle: tx.reason || '管理者により残高が更新されました。',
                amountText: `${amount > 0 ? '+' : ''}${amount.toLocaleString()} LP`,
              });
            }
          }
        }
      },
      (err) => {
        console.warn('Coin history listener error:', err.message);
      }
    );
    const unsubDex = onSnapshot(
      collection(db, 'users', uid, 'pokedex'),
      (snap) => {
        const rows = snap.docs.map((d) => ({ ...(d.data() as PokedexEntry), characterId: d.id }));
        setPokedex(rows);
      },
      (err) => {
        console.warn('Pokedex listener error:', err.message);
      }
    );
    return () => {
      unsubInv();
      unsubCoinTx();
      unsubDex();
    };
  }, [authReady, firebaseUser?.uid, pushRewardNotification]);

  // Live listener for published notices (admin sees drafts too)
  useEffect(() => {
    const noticesRef = collection(db, 'notices');
    const q = isAdmin
      ? query(noticesRef, orderBy('createdAt', 'desc'), limit(40))
      : query(noticesRef, where('published', '==', true), limit(40));
    const unsub = onSnapshot(
      q,
      (snap) => {
        const rows = snap.docs.map((d) => ({ ...(d.data() as Notice), id: d.id }));
        rows.sort((a, b) => {
          const at = a.createdAt?.toMillis?.() || 0;
          const bt = b.createdAt?.toMillis?.() || 0;
          return bt - at;
        });
        setNotices(rows);
      },
      (err) => {
        console.warn('Notices listener error:', err.message);
      }
    );
    return unsub;
  }, [isAdmin]);

  // Global non-secret settings
  useEffect(() => {
    const unsub = onSnapshot(
      doc(db, 'settings', 'global'),
      (snap) => {
        if (snap.exists()) {
          const data = snap.data() as GlobalSettings;
          setSettings(data);
          if (data.mqttBrokerWssUrl) {
            setMqttCreds((prev) =>
              prev.brokerWssUrl ? prev : { ...prev, brokerWssUrl: data.mqttBrokerWssUrl || '' }
            );
          }
        } else {
          setSettings(null);
        }
      },
      () => {
        setSettings(null);
      }
    );
    return unsub;
  }, []);

  const registrationClosed = settings ? settings.registrationClosed !== false : true;

  const loginWithGoogle = useCallback(async () => {
    try {
      const cred = await signInWithPopup(auth, googleProvider);
      const user = cred.user;
      let adminFlag =
        user.email === BOOTSTRAP_ADMIN_EMAIL && user.emailVerified === true;
      if (!adminFlag) {
        try {
          const adminDoc = await getDoc(doc(db, 'admins', user.uid));
          if (adminDoc.exists()) adminFlag = true;
        } catch {
          // non-admin read denial expected
        }
      }
      const userSnap = await getDoc(doc(db, 'users', user.uid)).catch(() => null);
      if (userSnap && !userSnap.exists() && !adminFlag) {
        const settingsSnap = await getDoc(doc(db, 'settings', 'global')).catch(() => null);
        const isClosed = settingsSnap?.exists()
          ? settingsSnap.data()?.registrationClosed !== false
          : true;
        if (isClosed) {
          registrationBlockedToastRef.current = user.uid;
          await signOut(auth).catch(() => {});
          showToast(
            '現在、新規会員登録を停止しています。登録済みのアカウントのみログインできます。',
            'error'
          );
          return;
        }
      }
      registrationBlockedToastRef.current = null;
      showToast('Googleアカウントでログインしました。', 'success');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'ログインに失敗しました。';
      showToast(`ログインできませんでした: ${msg}`, 'error');
    }
  }, [showToast]);

  const logout = useCallback(async () => {
    try {
      await signOut(auth);
      setMqttCreds((prev) => ({ ...prev, username: '', password: '' }));
      showToast('ログアウトしました。', 'info');
      navigate('home');
    } catch (err) {
      showToast('ログアウトに失敗しました。', 'error');
    }
  }, [navigate, showToast]);

  const todayJstKey = getTodayJstKey();
  const loginBonusClaimedToday = firebaseUser
    ? profile
      ? profile.lastLoginBonusDate === todayJstKey
      : true
    : guestState.lastLoginBonusDate === todayJstKey;

  useEffect(() => {
    if (!authReady || autoOpenedBonusRef.current) return;
    if (firebaseUser && !profile) return;
    if (route === 'play' || route === 'camera') return;
    if (!loginBonusClaimedToday) {
      autoOpenedBonusRef.current = true;
      setLoginBonusModalOpen(true);
    }
  }, [authReady, firebaseUser, profile, loginBonusClaimedToday, route]);

  const claimLoginBonus = useCallback(
    async (rawAmount: number): Promise<boolean> => {
      const amount = Math.max(1, Math.min(500, Math.round(rawAmount)));
      const dateKey = getTodayJstKey();
      if (firebaseUser && profile) {
        const uid = firebaseUser.uid;
        try {
          let granted = false;
          await runTransaction(db, async (trx) => {
            const userRef = doc(db, 'users', uid);
            const snap = await trx.get(userRef);
            if (!snap.exists()) return;
            const u = snap.data() as UserProfile;
            if (u.lastLoginBonusDate === dateKey) {
              granted = true;
              return;
            }
            const nextFree = (u.freeCoins || 0) + amount;
            const nextPaid = u.paidCoins || 0;
            const nextCoins = nextFree + nextPaid;
            trx.update(userRef, {
              freeCoins: nextFree,
              coins: nextCoins,
              lastLoginBonusDate: dateKey,
              updatedAt: serverTimestamp(),
            });
            const txId = `lgn_${dateKey.replace(/-/g, '')}_${Math.random().toString(16).slice(2, 8)}`;
            trx.set(doc(db, 'coinHistory', txId), {
              id: txId,
              uid,
              type: 'grant',
              amount,
              balanceAfter: nextCoins,
              reason: `ログインボーナス (${dateKey})`,
              orderCode: generateOrderCode('LGN'),
              createdByUid: uid,
              createdAt: serverTimestamp(),
              expiresAt: createHistoryExpiresAt(),
            });
            granted = true;
          });
          return granted;
        } catch (err) {
          console.warn('Login bonus claim failed:', err);
          return false;
        }
      }
      const next = claimGuestLoginBonus(amount, dateKey);
      setGuestState(next);
      return next.lastLoginBonusDate === dateKey;
    },
    [firebaseUser, profile]
  );

  return (
    <AppContext.Provider
      value={{
        authReady,
        firebaseUser,
        profile,
        guestState,
        refreshGuestState,
        activeTransfer,
        setActiveTransfer,
        winRewardPoints:
          typeof settings?.winRewardPoints === 'number' && settings.winRewardPoints >= 0
            ? settings.winRewardPoints
            : 100,
        isAdmin,
        isBroadcaster,
        dbConnected,
        booths,
        boothsLoading,
        prizes,
        items,
        characters,
        inventory,
        pokedex,
        notices,
        settings,
        activeSiteTheme,
        previewSiteTheme,
        setPreviewSiteTheme,
        registrationClosed,
        route,
        selectedBoothId,
        selectedPrizeId,
        lastWinInfo,
        setLastPlayedInfo,
        mqttCreds,
        setMqttCreds,
        navigate,
        setPlayLocked,
        setLastWinInfo,
        loginWithGoogle,
        logout,
        toasts,
        showToast,
        dismissToast,
        rewardNotifications,
        dismissRewardNotification,
        loginBonusClaimedToday,
        loginBonusModalOpen,
        setLoginBonusModalOpen,
        claimLoginBonus,
      }}
    >
      {children}
    </AppContext.Provider>
  );
}

export function useApp(): AppContextValue {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error('useApp must be used within AppProvider');
  return ctx;
}
