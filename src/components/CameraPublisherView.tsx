import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Camera,
  ChevronLeft,
  RefreshCw,
  ShieldAlert,
  Square,
  Sun,
  Users,
  Video,
  VideoOff,
} from 'lucide-react';
import { doc, serverTimestamp, updateDoc } from 'firebase/firestore';
import { useApp } from '../context/AppContext';
import { db } from '../lib/firebase';
import {
  acquireCameraStream,
  startCameraPublisher,
  WebRtcPublisherHandle,
  WebRtcStats,
} from '../lib/webrtc';

interface WakeLockSentinelLike {
  release: () => Promise<void>;
  released?: boolean;
}

export function CameraPublisherView() {
  const { firebaseUser, isAdmin, isBroadcaster, booths, settings, navigate, showToast } = useApp();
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

  useEffect(() => {
    if (!boothId && booths.length > 0) setBoothId(booths[0].id);
  }, [booths, boothId]);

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

  const handleStart = async () => {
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
        <span className={`text-[11px] font-semibold ${publishing ? 'text-emerald-400' : 'text-zinc-500'}`}>
          {publishing ? 'LIVE' : '停止中'}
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
            <div className="absolute inset-0 flex flex-col items-center justify-center text-center text-zinc-500 space-y-2 p-4">
              <VideoOff className="w-10 h-10 mx-auto" />
              <p className="text-xs">カメラ配信停止中（未配信）</p>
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

          <div className="pt-2 flex gap-2.5">
            {!publishing ? (
              <button
                type="button"
                disabled={booths.length === 0}
                onClick={handleStart}
                className="flex-1 min-h-[48px] rounded-xl bg-violet-600 hover:bg-violet-500 disabled:opacity-50 text-white text-sm font-bold inline-flex items-center justify-center gap-2"
              >
                <Video className="w-4 h-4" />
                配信を開始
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
            <button
              type="button"
              onClick={handleSwitchCamera}
              disabled={switchingCamera}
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
