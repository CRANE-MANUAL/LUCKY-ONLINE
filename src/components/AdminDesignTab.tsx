import React, { useEffect, useState } from 'react';
import { Check, Eye, MessageSquareText, Palette, Play, RotateCcw, Save, Sparkles, Square } from 'lucide-react';
import { doc, serverTimestamp, setDoc, updateDoc } from 'firebase/firestore';
import { useApp } from '../context/AppContext';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import {
  getSiteTheme,
  SITE_THEME_CATEGORIES,
  SITE_THEMES,
  SiteThemeCategory,
  SiteThemeConfig,
  SiteThemeId,
} from '../lib/siteThemes';
import { GlobalSettings } from '../types';
import { triggerFireworksTest } from './NewYearFireworks';
import { SeasonalBanner, SeasonalIllustration } from './SeasonalBackdrop';

export function AdminDesignTab({
  settings,
  showToast,
}: {
  settings: GlobalSettings | null;
  showToast: (text: string, type?: 'info' | 'success' | 'error') => void;
}) {
  const { previewSiteTheme, setPreviewSiteTheme } = useApp();
  const [category, setCategory] = useState<'all' | SiteThemeCategory>('all');
  const [savingId, setSavingId] = useState<SiteThemeId | null>(null);
  const [resetMessageOnSwitch, setResetMessageOnSwitch] = useState(true);
  const [bannerTitle, setBannerTitle] = useState(settings?.themeBannerTitle || '');
  const [bannerSubtitle, setBannerSubtitle] = useState(settings?.themeBannerSubtitle || '');
  const [savingMsg, setSavingMsg] = useState(false);
  const [savingFireworks, setSavingFireworks] = useState(false);
  const [testingFireworks, setTestingFireworks] = useState(false);
  const fireworksEnabled = settings?.newYearFireworksEnabled !== false;

  const savedThemeId: SiteThemeId = getSiteTheme(settings?.siteTheme).id;
  const savedTheme = getSiteTheme(savedThemeId);
  const previewTheme = previewSiteTheme ? getSiteTheme(previewSiteTheme) : null;

  useEffect(() => {
    setBannerTitle(settings?.themeBannerTitle || '');
    setBannerSubtitle(settings?.themeBannerSubtitle || '');
  }, [settings?.themeBannerTitle, settings?.themeBannerSubtitle]);

  // Clear preview and stop local fireworks test if admin leaves the design tab
  useEffect(() => {
    return () => {
      setPreviewSiteTheme(null);
      triggerFireworksTest(false);
    };
  }, [setPreviewSiteTheme]);

  const filteredThemes =
    category === 'all'
      ? SITE_THEMES
      : SITE_THEMES.filter((t) => t.category === category);

  const writeGlobalSettings = async (patch: Record<string, unknown>) => {
    const ref = doc(db, 'settings', 'global');
    if (settings) {
      await updateDoc(ref, {
        ...patch,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(ref, {
        maintenanceMode: false,
        maintenanceMessage: '',
        registrationClosed: true,
        mqttBrokerWssUrl: '',
        mqttTopicRoot: 'lucky-online',
        stunUrls: 'stun:stun.l.google.com:19302',
        defaultTurnTimeSec: 45,
        defaultMaxMoveMs: 5000,
        winRewardPoints: 100,
        siteTheme: savedThemeId,
        themeBannerTitle: '',
        themeBannerSubtitle: '',
        ...patch,
        updatedAt: serverTimestamp(),
      });
    }
  };

  const handleApplyTheme = async (theme: SiteThemeConfig) => {
    setSavingId(theme.id);
    try {
      const patch: Record<string, unknown> = { siteTheme: theme.id };
      if (resetMessageOnSwitch) {
        patch.themeBannerTitle = '';
        patch.themeBannerSubtitle = '';
      }
      await writeGlobalSettings(patch);
      setPreviewSiteTheme(null);
      if (resetMessageOnSwitch) {
        setBannerTitle('');
        setBannerSubtitle('');
      }
      showToast(`サイトデザインを「${theme.name}」に変更しました。`, 'success');
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, 'settings/global');
    } finally {
      setSavingId(null);
    }
  };

  const handleSaveMessage = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingMsg(true);
    try {
      await writeGlobalSettings({
        themeBannerTitle: bannerTitle.trim().slice(0, 100),
        themeBannerSubtitle: bannerSubtitle.trim().slice(0, 300),
      });
      showToast('ホームの季節メッセージを保存しました。', 'success');
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, 'settings/global');
    } finally {
      setSavingMsg(false);
    }
  };

  const handleResetMessage = async () => {
    setSavingMsg(true);
    try {
      await writeGlobalSettings({
        themeBannerTitle: '',
        themeBannerSubtitle: '',
      });
      setBannerTitle('');
      setBannerSubtitle('');
      showToast('メッセージをテーマ初期文言に戻しました。', 'info');
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, 'settings/global');
    } finally {
      setSavingMsg(false);
    }
  };

  const handleToggleFireworks = async () => {
    setSavingFireworks(true);
    const nextEnabled = !fireworksEnabled;
    try {
      await writeGlobalSettings({ newYearFireworksEnabled: nextEnabled });
      showToast(
        nextEnabled
          ? '2027年年越し花火をONにしました（0:00 JSTから全画面背景で打ち上がります）。'
          : '2027年年越し花火をOFFにしました。',
        nextEnabled ? 'success' : 'info'
      );
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, 'settings/global');
    } finally {
      setSavingFireworks(false);
    }
  };

  const handleToggleFireworksTest = () => {
    const next = !testingFireworks;
    setTestingFireworks(next);
    triggerFireworksTest(next);
    showToast(
      next
        ? '花火テスト再生を開始しました（25秒で自動停止）。'
        : '花火テスト再生を停止しました。',
      'info'
    );
  };

  const displayThemeId = previewTheme?.id || savedThemeId;

  return (
    <div className="space-y-4 text-xs">
      {/* Current active theme summary */}
      <div className="bg-[#23232b] border border-white/10 rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <div
            className="w-12 h-12 rounded-xl border flex items-center justify-center shrink-0 overflow-hidden"
            style={{
              background: `linear-gradient(135deg, ${savedTheme.brand} 0%, ${savedTheme.brandDeep} 100%)`,
              borderColor: savedTheme.borderTint,
            }}
          >
            {savedThemeId !== 'default' ? (
              <SeasonalIllustration themeId={savedThemeId} className="w-11 h-11" />
            ) : (
              <Palette className="w-5 h-5 text-white" />
            )}
          </div>
          <div className="min-w-0">
            <p className="text-[11px] text-zinc-400">現在の公開デザイン</p>
            <p className="text-sm font-bold text-white truncate">
              {savedTheme.name}{' '}
              <span className="text-xs font-normal text-zinc-400">（{savedTheme.seasonLabel}）</span>
            </p>
          </div>
        </div>
        {savedThemeId !== 'default' && (
          <button
            type="button"
            disabled={savingId !== null}
            onClick={() => handleApplyTheme(SITE_THEMES[0])}
            className="min-h-[40px] px-3.5 rounded-xl bg-[#2f2f3b] hover:bg-[#3a3a48] disabled:opacity-50 text-zinc-100 font-semibold inline-flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            通常デザインに戻す
          </button>
        )}
      </div>

      {/* 2027 New Year Background Fireworks Control */}
      <div className="bg-[#23232b] border border-amber-400/30 rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-start gap-3 min-w-0">
          <div className="w-10 h-10 rounded-xl bg-amber-500/15 border border-amber-400/40 text-amber-300 flex items-center justify-center shrink-0">
            <Sparkles className="w-5 h-5" />
          </div>
          <div className="min-w-0 space-y-0.5">
            <div className="flex items-center gap-2 flex-wrap">
              <p className="text-sm font-bold text-white">2027年 年越し花火（全画面背景）</p>
              <span
                className={`px-2 py-0.5 rounded text-[10px] font-bold leading-none ${
                  fireworksEnabled
                    ? 'bg-emerald-600/25 text-emerald-300 border border-emerald-500/40'
                    : 'bg-zinc-700/60 text-zinc-300 border border-white/10'
                }`}
              >
                {fireworksEnabled ? 'ON（0:00 JST自動開始）' : 'OFF'}
              </span>
            </div>
            <p className="text-[11px] text-zinc-400 leading-relaxed">
              2027年1月1日0:00（日本時間）になった瞬間、全ユーザーの背景で花火が打ち上がります。
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2 shrink-0 flex-wrap">
          <button
            type="button"
            onClick={handleToggleFireworksTest}
            className={`min-h-[38px] px-3.5 rounded-xl font-semibold inline-flex items-center justify-center gap-1.5 whitespace-nowrap transition-colors ${
              testingFireworks
                ? 'bg-rose-600 hover:bg-rose-500 text-white'
                : 'bg-[#2f2f3b] hover:bg-[#3a3a48] text-amber-200 border border-amber-400/30'
            }`}
          >
            {testingFireworks ? <Square className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
            {testingFireworks ? 'テスト停止' : '花火テスト'}
          </button>
          <button
            type="button"
            disabled={savingFireworks}
            onClick={handleToggleFireworks}
            className={`min-h-[38px] px-3.5 rounded-xl font-bold inline-flex items-center justify-center gap-1.5 whitespace-nowrap disabled:opacity-50 transition-colors ${
              fireworksEnabled
                ? 'bg-zinc-700 hover:bg-zinc-600 text-white'
                : 'bg-emerald-600 hover:bg-emerald-500 text-white'
            }`}
          >
            {savingFireworks ? '更新中...' : fireworksEnabled ? '花火をOFFにする' : '花火をONにする'}
          </button>
        </div>
      </div>

      {/* Live Preview Action Bar */}
      {previewTheme && previewTheme.id !== savedThemeId && (
        <div className="sticky top-16 z-20 bg-[#18181f]/95 backdrop-blur-md border border-violet-400/50 rounded-2xl p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-xl">
          <div className="flex items-center gap-2.5 min-w-0">
            <Eye className="w-4 h-4 text-violet-300 shrink-0" />
            <p className="text-xs font-semibold text-white truncate">
              プレビュー中：「{previewTheme.name}」（まだ他ユーザーには反映されていません）
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setPreviewSiteTheme(null)}
              className="min-h-[38px] px-3 rounded-xl bg-[#2f2f3b] hover:bg-[#3a3a48] text-zinc-200 font-semibold whitespace-nowrap"
            >
              解除
            </button>
            <button
              type="button"
              disabled={savingId !== null}
              onClick={() => handleApplyTheme(previewTheme)}
              className="min-h-[38px] px-4 rounded-xl bg-violet-600 hover:bg-violet-500 disabled:opacity-50 text-white font-bold inline-flex items-center gap-1.5 whitespace-nowrap"
            >
              <Check className="w-4 h-4" />
              {savingId === previewTheme.id ? '適用中...' : '全ユーザーに適用'}
            </button>
          </div>
        </div>
      )}

      {/* Editable Home Seasonal Banner Message */}
      <form
        onSubmit={handleSaveMessage}
        className="bg-[#23232b] border border-white/10 rounded-2xl p-4 space-y-3"
      >
        <div className="flex items-center gap-2 text-white font-bold text-sm">
          <MessageSquareText className="w-4 h-4 text-violet-300" />
          ホームの季節メッセージ編集
        </div>

        {/* Live Banner Preview */}
        <SeasonalBanner
          themeId={displayThemeId}
          customTitle={bannerTitle}
          customSubtitle={bannerSubtitle}
        />

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <label className="block space-y-1">
            <span className="text-[11px] text-zinc-400">
              見出しタイトル（空欄ならテーマ標準）
            </span>
            <input
              value={bannerTitle}
              onChange={(e) => setBannerTitle(e.target.value)}
              maxLength={100}
              placeholder={getSiteTheme(displayThemeId).bannerTitle || '例: お年玉イベント開催中！'}
              className="w-full min-h-[40px] px-3 py-2 rounded-xl bg-[#18181f] border border-white/10 text-white text-xs"
            />
          </label>
          <label className="block space-y-1">
            <span className="text-[11px] text-zinc-400">
              サブメッセージ（空欄ならテーマ標準）
            </span>
            <input
              value={bannerSubtitle}
              onChange={(e) => setBannerSubtitle(e.target.value)}
              maxLength={300}
              placeholder={
                getSiteTheme(displayThemeId).bannerSubtitle ||
                '例: 期間限定お年玉タグ付き景品が登場！'
              }
              className="w-full min-h-[40px] px-3 py-2 rounded-xl bg-[#18181f] border border-white/10 text-white text-xs"
            />
          </label>
        </div>

        <label className="inline-flex items-center gap-2 text-[11px] text-zinc-300 cursor-pointer">
          <input
            type="checkbox"
            checked={resetMessageOnSwitch}
            onChange={(e) => setResetMessageOnSwitch(e.target.checked)}
            className="w-4 h-4 rounded accent-violet-500"
          />
          デザイン切り替え時にメッセージをそのテーマの初期文言へ戻す
        </label>

        <div className="flex flex-wrap items-center gap-2 pt-1">
          <button
            type="submit"
            disabled={savingMsg}
            className="min-h-[40px] px-4 rounded-xl bg-violet-600 hover:bg-violet-500 disabled:opacity-50 text-white font-bold inline-flex items-center gap-1.5"
          >
            <Save className="w-3.5 h-3.5" />
            {savingMsg ? '保存中...' : 'メッセージを保存'}
          </button>
          <button
            type="button"
            disabled={savingMsg}
            onClick={handleResetMessage}
            className="min-h-[40px] px-3.5 rounded-xl bg-[#2f2f3b] hover:bg-[#3a3a48] disabled:opacity-50 text-zinc-200 font-semibold inline-flex items-center gap-1.5"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            初期文言に戻す
          </button>
        </div>
      </form>

      {/* Category Filter */}
      <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
        {SITE_THEME_CATEGORIES.map((cat) => (
          <button
            key={cat.id}
            type="button"
            onClick={() => setCategory(cat.id)}
            className={`min-h-[36px] px-3.5 rounded-xl text-xs font-semibold whitespace-nowrap shrink-0 transition-colors ${
              category === cat.id
                ? 'bg-violet-600 text-white'
                : 'bg-[#23232b] text-zinc-400 hover:text-white border border-white/10'
            }`}
          >
            {cat.label}
          </button>
        ))}
      </div>

      {/* Visual Theme Grid with real illustrations */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3">
        {filteredThemes.map((t) => {
          const isActive = savedThemeId === t.id;
          const isPreviewing = previewTheme?.id === t.id;
          const isBusy = savingId === t.id;
          return (
            <div
              key={t.id}
              className={`rounded-2xl overflow-hidden border transition-all flex flex-col ${
                isActive
                  ? 'border-emerald-400/70 bg-[#23232b]'
                  : isPreviewing
                    ? 'border-violet-400/80 bg-[#23232b]'
                    : 'border-white/10 bg-[#23232b] hover:border-white/25'
              }`}
            >
              {/* Illustrated mini preview */}
              <button
                type="button"
                onClick={() => setPreviewSiteTheme(t.id === savedThemeId ? null : t.id)}
                className="w-full h-24 p-2.5 text-left relative flex items-center justify-center overflow-hidden"
                style={{
                  backgroundColor: t.canvas,
                  backgroundImage: `radial-gradient(circle at 20% 20%, ${t.glow1}, transparent 65%), radial-gradient(circle at 80% 85%, ${t.glow2}, transparent 65%)`,
                }}
              >
                {t.id !== 'default' ? (
                  <SeasonalIllustration themeId={t.id} className="w-24 h-20 drop-shadow-md" />
                ) : (
                  <div className="flex items-center gap-1.5">
                    <span className="w-5 h-5 rounded-full" style={{ backgroundColor: t.brand }} />
                    <span className="w-5 h-5 rounded-full" style={{ backgroundColor: t.brandSoft }} />
                    <span className="w-5 h-5 rounded-full" style={{ backgroundColor: t.accentSecondary }} />
                  </div>
                )}

                {isActive && (
                  <span className="absolute top-1.5 right-1.5 px-1.5 py-0.5 rounded bg-emerald-600 text-[9px] font-bold text-white leading-none">
                    適用中
                  </span>
                )}
                {!isActive && isPreviewing && (
                  <span className="absolute top-1.5 right-1.5 px-1.5 py-0.5 rounded bg-violet-600 text-[9px] font-bold text-white leading-none">
                    プレビュー
                  </span>
                )}
              </button>

              <div className="p-2.5 space-y-2 flex-1 flex flex-col">
                <div className="min-w-0">
                  <p className="text-xs font-bold text-white truncate">{t.name}</p>
                  <p className="text-[10px] text-zinc-400 truncate">{t.seasonLabel}</p>
                </div>
                <div className="mt-auto flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setPreviewSiteTheme(isPreviewing ? null : t.id)}
                    className="flex-1 min-h-[34px] px-2 rounded-lg bg-[#2f2f3b] hover:bg-[#3a3a48] text-zinc-200 text-[11px] font-semibold inline-flex items-center justify-center gap-1"
                  >
                    <Eye className="w-3 h-3 shrink-0" />
                    試す
                  </button>
                  <button
                    type="button"
                    disabled={isActive || isBusy}
                    onClick={() => handleApplyTheme(t)}
                    className={`flex-1 min-h-[34px] px-2 rounded-lg text-[11px] font-bold inline-flex items-center justify-center gap-1 transition-colors ${
                      isActive
                        ? 'bg-emerald-600/20 text-emerald-300 border border-emerald-500/40 cursor-default'
                        : 'bg-violet-600 hover:bg-violet-500 disabled:opacity-50 text-white'
                    }`}
                  >
                    {isActive ? '適用中' : isBusy ? '...' : '適用'}
                  </button>
                </div>
              </div>
            </div>
          );
        })}
      </div>

      <p className="text-[11px] text-zinc-400 leading-relaxed">
        ※ デザインを「適用」すると、ログイン中ユーザー・未ログインユーザー全員の画面にリアルタイムで反映されます（プレイ画面と配信カメラ映像は操作しやすい暗色を維持します）。
      </p>
    </div>
  );
}
