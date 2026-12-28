import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { onAuthStateChanged, signInWithPopup, signOut, User } from 'firebase/auth';
import {
  collection,
  doc,
  getDoc,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  where,
} from 'firebase/firestore';
import {
  auth,
  BOOTSTRAP_ADMIN_EMAIL,
  db,
  generateShortId,
  googleProvider,
  handleFirestoreError,
  OperationType,
  testFirestoreConnection,
} from '../lib/firebase';
import { cleanupExpiredHistory } from '../lib/historyCleanup';
import {
  Booth,
  GlobalSettings,
  MqttCredentials,
  Notice,
  Prize,
  RouteId,
  UserProfile,
} from '../types';

export interface ToastMessage {
  id: string;
  text: string;
  type: 'info' | 'success' | 'error';
}

interface AppContextValue {
  authReady: boolean;
  firebaseUser: User | null;
  profile: UserProfile | null;
  isAdmin: boolean;
  isBroadcaster: boolean;
  dbConnected: boolean;
  booths: Booth[];
  boothsLoading: boolean;
  prizes: Prize[];
  notices: Notice[];
  settings: GlobalSettings | null;
  route: RouteId;
  selectedBoothId: string | null;
  lastWinInfo: { boothName: string; prizeName: string; sessionId: string } | null;
  mqttCreds: MqttCredentials;
  setMqttCreds: (creds: MqttCredentials) => void;
  navigate: (nextRoute: RouteId, boothId?: string | null) => void;
  setLastWinInfo: (info: { boothName: string; prizeName: string; sessionId: string } | null) => void;
  loginWithGoogle: () => Promise<void>;
  logout: () => Promise<void>;
  toasts: ToastMessage[];
  showToast: (text: string, type?: 'info' | 'success' | 'error') => void;
  dismissToast: (id: string) => void;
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
  const [isAdmin, setIsAdmin] = useState(false);
  const [isBroadcasterDoc, setIsBroadcasterDoc] = useState(false);
  const [dbConnected, setDbConnected] = useState(false);

  const [booths, setBooths] = useState<Booth[]>([]);
  const [boothsLoading, setBoothsLoading] = useState(true);
  const [prizes, setPrizes] = useState<Prize[]>([]);
  const [notices, setNotices] = useState<Notice[]>([]);
  const [settings, setSettings] = useState<GlobalSettings | null>(null);

  const [route, setRoute] = useState<RouteId>(() => {
    const hash = window.location.hash.replace(/^#\/?/, '').split('?')[0];
    if (hash === 'camera') return 'camera';
    if (hash === 'admin') return 'admin';
    if (hash === 'booths') return 'booths';
    if (hash === 'notices') return 'notices';
    if (hash === 'mypage') return 'mypage';
    if (hash === 'support') return 'support';
    return 'home';
  });
  const [selectedBoothId, setSelectedBoothId] = useState<string | null>(() => {
    const parts = window.location.hash.split('booth=');
    return parts[1] ? decodeURIComponent(parts[1].split('&')[0]) : null;
  });
  const [lastWinInfo, setLastWinInfo] = useState<{ boothName: string; prizeName: string; sessionId: string } | null>(null);

  // Kept strictly in JS memory (never written to localStorage or source code)
  const [mqttCreds, setMqttCreds] = useState<MqttCredentials>(INITIAL_MQTT_CREDS);
  const [toasts, setToasts] = useState<ToastMessage[]>([]);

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

  const navigate = useCallback((nextRoute: RouteId, boothId?: string | null) => {
    setRoute(nextRoute);
    if (boothId !== undefined) {
      setSelectedBoothId(boothId);
    }
    const qs = boothId ? `?booth=${encodeURIComponent(boothId)}` : '';
    window.location.hash = `#/${nextRoute}${qs}`;
    window.scrollTo({ top: 0, behavior: 'auto' });
  }, []);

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
  useEffect(() => {
    if (!authReady || !firebaseUser) return;
    const uid = firebaseUser.uid;
    const userRef = doc(db, 'users', uid);

    const ensureProfile = async () => {
      try {
        const snap = await getDoc(userRef);
        if (!snap.exists()) {
          await setDoc(userRef, {
            uid,
            displayName: (firebaseUser.displayName || 'プレイヤー').slice(0, 64),
            email: firebaseUser.email || '',
            shortId: generateShortId(uid),
            coins: 0,
            freeCoins: 0,
            paidCoins: 0,
            tickets: 0,
            totalPlays: 0,
            totalWins: 0,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        }
      } catch (err) {
        handleFirestoreError(err, OperationType.WRITE, `users/${uid}`);
      }
    };

    ensureProfile().catch(() => {});

    const unsub = onSnapshot(
      userRef,
      (snap) => {
        if (snap.exists()) {
          setProfile(snap.data() as UserProfile);
        }
      },
      (err) => {
        console.warn('User profile listener error:', err.message);
      }
    );
    return unsub;
  }, [authReady, firebaseUser]);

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
        setPrizes(rows);
      },
      (err) => {
        console.warn('Prizes listener error:', err.message);
      }
    );
    return unsub;
  }, []);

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

  const loginWithGoogle = useCallback(async () => {
    try {
      await signInWithPopup(auth, googleProvider);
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

  return (
    <AppContext.Provider
      value={{
        authReady,
        firebaseUser,
        profile,
        isAdmin,
        isBroadcaster: isAdmin || isBroadcasterDoc,
        dbConnected,
        booths,
        boothsLoading,
        prizes,
        notices,
        settings,
        route,
        selectedBoothId,
        lastWinInfo,
        mqttCreds,
        setMqttCreds,
        navigate,
        setLastWinInfo,
        loginWithGoogle,
        logout,
        toasts,
        showToast,
        dismissToast,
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
