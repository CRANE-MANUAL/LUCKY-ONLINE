import React, { useEffect } from 'react';
import { Volume2, VolumeX, X } from 'lucide-react';
import { AdMaxBanner } from './components/AdMaxBanner';
import { AdminView } from './components/AdminView';
import {
  CoinHistoryView,
  LoginView,
  MyPageView,
  NoticesView,
  PlayHistoryView,
  SupportView,
} from './components/AccountViews';
import { BottomNav } from './components/BottomNav';
import { CameraPublisherView } from './components/CameraPublisherView';
import { ErrorBoundary } from './components/ErrorBoundary';
import { HomeAndBoothsView } from './components/HomeAndBoothsView';
import { ItemsView } from './components/ItemsView';
import { PrivacyView, TermsView } from './components/LegalViews';
import { LoginBonusModal } from './components/LoginBonusModal';
import { Logo } from './components/Logo';
import { NewYear2027Countdown } from './components/NewYear2027Countdown';
import { NewYearFireworks } from './components/NewYearFireworks';
import { PlayView } from './components/PlayView';
import { PokedexView } from './components/PokedexView';
import { RankingView } from './components/RankingView';
import { RewardNoticeModal } from './components/RewardNoticeModal';
import { SeasonalBackdrop } from './components/SeasonalBackdrop';
import { WinView } from './components/WinView';
import { AppProvider, useApp } from './context/AppContext';
import { installAudioUnlockListeners, useSoundPreferences } from './lib/sound';
import { RouteId } from './types';

function ToastStack() {
  const { toasts, dismissToast } = useApp();
  if (toasts.length === 0) return null;
  return (
    <div className="fixed top-16 right-4 z-50 flex flex-col gap-2 max-w-sm pointer-events-none">
      {toasts.map((t) => (
        <div
          key={t.id}
          className={`pointer-events-auto rounded-xl px-4 py-3 text-xs font-medium shadow-xl border flex items-start justify-between gap-3 ${
            t.type === 'error'
              ? 'bg-red-950/95 border-red-500/40 text-red-100'
              : t.type === 'success'
                ? 'bg-[#282238]/95 border-violet-400/50 text-violet-100'
                : 'bg-[#262630]/95 border-white/15 text-zinc-100'
          }`}
        >
          <span className="leading-relaxed">{t.text}</span>
          <button
            type="button"
            onClick={() => dismissToast(t.id)}
            className="text-zinc-400 hover:text-white shrink-0"
            aria-label="閉じる"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      ))}
    </div>
  );
}

function AppShell() {
  const { route, navigate, firebaseUser, profile, isAdmin, authReady, activeSiteTheme, settings } = useApp();
  const { prefs: soundPrefs, toggleAllSound } = useSoundPreferences();
  const isSoundEnabled = soundPrefs.bgmEnabled || soundPrefs.sfxEnabled;
  const fireworksEnabled = settings?.newYearFireworksEnabled !== false;

  useEffect(() => {
    return installAudioUnlockListeners();
  }, []);

  if (!authReady) {
    return (
      <div className="min-h-screen bg-[#18181c] flex items-center justify-center">
        <div className="flex flex-col items-center gap-3">
          <Logo size="md" />
          <p className="text-xs text-zinc-400">読み込み中...</p>
        </div>
      </div>
    );
  }

  // Fullscreen dedicated views (play & camera publisher)
  if (route === 'play') {
    return (
      <div className="min-h-screen bg-[#141418] flex flex-col">
        <NewYearFireworks enabled={fireworksEnabled} zClass="z-[1]" />
        <PlayView />
        <AdMaxBanner slotKey="play" />
        <ToastStack />
        <RewardNoticeModal />
        <NewYear2027Countdown />
      </div>
    );
  }
  if (route === 'camera') {
    return (
      <div className="min-h-screen bg-[#141418] flex flex-col">
        <NewYearFireworks enabled={fireworksEnabled} zClass="z-[1]" />
        <CameraPublisherView />
        <AdMaxBanner slotKey="camera" />
        <ToastStack />
        <NewYear2027Countdown />
      </div>
    );
  }

  const navLinks: { id: RouteId; label: string }[] = [
    { id: 'home', label: 'ホーム' },
    { id: 'booths', label: '景品一覧' },
    { id: 'ranking', label: 'ランキング' },
    { id: 'notices', label: 'お知らせ' },
    { id: 'mypage', label: 'マイページ' },
    { id: 'support', label: 'サポート' },
  ];

  return (
    <div className="min-h-screen bg-[#18181c] text-[#f2f1f6] flex flex-col relative">
      <SeasonalBackdrop themeId={activeSiteTheme} />
      <NewYearFireworks enabled={fireworksEnabled} zClass="z-[2]" />
      {/* Top Bar Contract: 1-line brand | 4-5 concise links | 1 primary action */}
      <header className="sticky top-0 z-30 h-14 bg-[#1c1b22]/95 backdrop-blur-md border-b border-white/10">
        <div className="max-w-7xl mx-auto h-full px-4 flex items-center justify-between gap-6">
          <button
            type="button"
            onClick={() => navigate('home')}
            className="flex items-center gap-2.5 whitespace-nowrap shrink-0"
          >
            <Logo size="sm" />
            <span className="font-display text-base font-extrabold tracking-tight text-white">
              LUCKY ONLINE
            </span>
          </button>

          <nav className="hidden md:flex items-center gap-6 text-sm font-medium text-zinc-400">
            {navLinks.map((link) => (
              <button
                key={link.id}
                type="button"
                onClick={() => navigate(link.id)}
                className={`whitespace-nowrap shrink-0 transition-colors hover:text-white ${
                  route === link.id ? 'text-violet-400 font-semibold' : ''
                }`}
              >
                {link.label}
              </button>
            ))}
          </nav>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={toggleAllSound}
              aria-label={isSoundEnabled ? '音声をミュート' : '音声をオン'}
              className={`min-h-[38px] min-w-[38px] rounded-xl border flex items-center justify-center transition-colors ${
                isSoundEnabled
                  ? 'bg-[#262530] border-white/10 text-violet-300 hover:bg-[#302e3d]'
                  : 'bg-[#201f27] border-white/10 text-zinc-500 hover:text-zinc-300'
              }`}
            >
              {isSoundEnabled ? <Volume2 className="w-4 h-4" /> : <VolumeX className="w-4 h-4" />}
            </button>
            {firebaseUser ? (
              <button
                type="button"
                onClick={() => navigate(isAdmin ? 'admin' : 'mypage')}
                className="min-h-[38px] px-4 py-1.5 rounded-xl bg-violet-600 hover:bg-violet-500 text-white text-xs font-semibold whitespace-nowrap shrink-0 tabular-nums"
              >
                {isAdmin ? '管理者画面' : `${profile?.coins ?? 0} LP`}
              </button>
            ) : (
              <button
                type="button"
                onClick={() => navigate('login')}
                className="min-h-[38px] px-4 py-1.5 rounded-xl bg-violet-600 hover:bg-violet-500 text-white text-xs font-semibold whitespace-nowrap shrink-0"
              >
                ログイン
              </button>
            )}
          </div>
        </div>
      </header>

      <main className="relative z-10 flex-1 w-full max-w-7xl mx-auto px-4 pt-5 pb-8 md:pb-12">
        {(route === 'home' || route === 'booths') && <HomeAndBoothsView mode={route} />}
        {route === 'mypage' && <MyPageView />}
        {route === 'items' && <ItemsView />}
        {route === 'pokedex' && <PokedexView />}
        {route === 'play_history' && <PlayHistoryView />}
        {route === 'coin_history' && <CoinHistoryView />}
        {route === 'notices' && <NoticesView />}
        {route === 'ranking' && <RankingView />}
        {route === 'support' && <SupportView />}
        {route === 'terms' && <TermsView />}
        {route === 'privacy' && <PrivacyView />}
        {route === 'admin' && <AdminView />}
        {route === 'win' && <WinView />}
        {route === 'login' && <LoginView />}
      </main>

      <footer className="relative z-10 hidden md:block border-t border-white/10 py-6 text-center text-xs text-zinc-500 space-y-2">
        <div className="flex items-center justify-center gap-5">
          <button
            type="button"
            onClick={() => navigate('terms')}
            className="hover:text-zinc-200 transition-colors"
          >
            利用規約
          </button>
          <button
            type="button"
            onClick={() => navigate('privacy')}
            className="hover:text-zinc-200 transition-colors"
          >
            プライバシーポリシー
          </button>
          <button
            type="button"
            onClick={() => navigate('support')}
            className="hover:text-zinc-200 transition-colors"
          >
            サポート
          </button>
        </div>
        <p>© LUCKY ONLINE — 実機連動オンラインクレーンゲーム</p>
      </footer>

      <AdMaxBanner slotKey={route} withBottomNavPadding />

      <BottomNav />
      <ToastStack />
      <LoginBonusModal />
      <RewardNoticeModal />
      <NewYear2027Countdown hasBottomNav />
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <AppProvider>
        <AppShell />
      </AppProvider>
    </ErrorBoundary>
  );
}
