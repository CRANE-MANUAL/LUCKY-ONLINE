import React, { useState } from 'react';
import { Download, MoreVertical, Share, Smartphone, X } from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';

export function PWAInstallButton({
  onInstalled,
}: {
  onInstalled?: () => void;
}) {
  const { isInstallable, isInstalled, isIOS, isAndroid, inIframe, install } = usePWAInstall();
  const [showGuide, setShowGuide] = useState(false);

  // Already running as an installed standalone PWA
  if (isInstalled) {
    return null;
  }

  const handleClick = async () => {
    if (isInstallable) {
      const outcome = await install();
      if (outcome === 'accepted') {
        onInstalled?.();
        return;
      }
      if (outcome === 'dismissed') {
        return;
      }
    }
    setShowGuide(true);
  };

  return (
    <>
      <div className="bg-[#23232b] border border-white/10 rounded-2xl p-4 flex items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-10 h-10 rounded-xl bg-violet-500/15 border border-violet-400/30 flex items-center justify-center shrink-0">
            <Smartphone className="w-5 h-5 text-violet-300" />
          </div>
          <div className="min-w-0">
            <p className="text-sm font-bold text-white leading-snug">アプリとしてインストール</p>
            <p className="text-[11px] text-zinc-400 leading-relaxed">
              ホーム画面に追加して全画面で素早く起動できます
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={handleClick}
          className="min-h-[42px] px-3.5 py-2 rounded-xl bg-violet-600 hover:bg-violet-500 active:scale-[0.98] text-white text-xs font-bold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors"
        >
          <Download className="w-4 h-4 shrink-0" />
          <span>{isInstallable ? 'インストール' : '追加手順'}</span>
        </button>
      </div>

      {showGuide && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4"
          onClick={() => setShowGuide(false)}
          role="dialog"
          aria-modal="true"
          aria-labelledby="pwa-install-guide-title"
        >
          <div
            className="w-full max-w-sm rounded-2xl bg-[#23232b] border border-white/15 p-5 space-y-4 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <img
                  src="/pwa-192x192.png"
                  alt="LUCKY ONLINE"
                  className="w-10 h-10 rounded-xl bg-black shrink-0"
                />
                <div>
                  <h3 id="pwa-install-guide-title" className="text-sm font-bold text-white">
                    ホーム画面に追加
                  </h3>
                  <p className="text-[11px] text-zinc-400">LUCKY ONLINE をアプリ化</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowGuide(false)}
                aria-label="閉じる"
                className="p-1.5 rounded-lg text-zinc-400 hover:text-white hover:bg-white/10"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {inIframe && (
              <div className="rounded-xl bg-amber-500/10 border border-amber-500/30 px-3 py-2 text-[11px] text-amber-200 leading-relaxed">
                ※ プレビュー枠内ではインストール画面が開かない場合があります。ブラウザで直接URLを開いて操作してください。
              </div>
            )}

            {isIOS ? (
              <ol className="space-y-2.5 text-xs text-zinc-200 leading-relaxed">
                <li className="flex items-start gap-2.5">
                  <span className="w-5 h-5 rounded-md bg-violet-600/30 text-violet-200 font-bold flex items-center justify-center shrink-0 tabular-nums">
                    1
                  </span>
                  <span>
                    Safariの画面下（または右上）にある
                    <strong className="inline-flex items-center gap-1 mx-1 text-white">
                      <Share className="w-3.5 h-3.5 text-sky-300" />
                      共有
                    </strong>
                    ボタンをタップします。
                  </span>
                </li>
                <li className="flex items-start gap-2.5">
                  <span className="w-5 h-5 rounded-md bg-violet-600/30 text-violet-200 font-bold flex items-center justify-center shrink-0 tabular-nums">
                    2
                  </span>
                  <span>
                    メニューを下にスクロールして「<strong className="text-white">ホーム画面に追加</strong>」を選びます。
                  </span>
                </li>
                <li className="flex items-start gap-2.5">
                  <span className="w-5 h-5 rounded-md bg-violet-600/30 text-violet-200 font-bold flex items-center justify-center shrink-0 tabular-nums">
                    3
                  </span>
                  <span>
                    右上の「<strong className="text-white">追加</strong>」をタップするとホーム画面にアイコンが追加されます。
                  </span>
                </li>
              </ol>
            ) : isAndroid ? (
              <ol className="space-y-2.5 text-xs text-zinc-200 leading-relaxed">
                <li className="flex items-start gap-2.5">
                  <span className="w-5 h-5 rounded-md bg-violet-600/30 text-violet-200 font-bold flex items-center justify-center shrink-0 tabular-nums">
                    1
                  </span>
                  <span>
                    Chromeの右上にある
                    <strong className="inline-flex items-center gap-0.5 mx-1 text-white">
                      <MoreVertical className="w-3.5 h-3.5 text-zinc-300" />
                      メニュー
                    </strong>
                    をタップします。
                  </span>
                </li>
                <li className="flex items-start gap-2.5">
                  <span className="w-5 h-5 rounded-md bg-violet-600/30 text-violet-200 font-bold flex items-center justify-center shrink-0 tabular-nums">
                    2
                  </span>
                  <span>
                    「<strong className="text-white">ホーム画面に追加</strong>」または「<strong className="text-white">アプリをインストール</strong>」をタップします。
                  </span>
                </li>
                <li className="flex items-start gap-2.5">
                  <span className="w-5 h-5 rounded-md bg-violet-600/30 text-violet-200 font-bold flex items-center justify-center shrink-0 tabular-nums">
                    3
                  </span>
                  <span>確認画面で「<strong className="text-white">インストール</strong>」を選ぶと完了です。</span>
                </li>
              </ol>
            ) : (
              <ol className="space-y-2.5 text-xs text-zinc-200 leading-relaxed">
                <li className="flex items-start gap-2.5">
                  <span className="w-5 h-5 rounded-md bg-violet-600/30 text-violet-200 font-bold flex items-center justify-center shrink-0 tabular-nums">
                    1
                  </span>
                  <span>
                    ブラウザのアドレスバー右端の「<strong className="text-white">インストール</strong>」アイコン、またはメニューを開きます。
                  </span>
                </li>
                <li className="flex items-start gap-2.5">
                  <span className="w-5 h-5 rounded-md bg-violet-600/30 text-violet-200 font-bold flex items-center justify-center shrink-0 tabular-nums">
                    2
                  </span>
                  <span>
                    「<strong className="text-white">LUCKY ONLINE をインストール</strong>」または「<strong className="text-white">ホーム画面に追加</strong>」を選択してください。
                  </span>
                </li>
              </ol>
            )}

            <button
              type="button"
              onClick={() => setShowGuide(false)}
              className="w-full min-h-[42px] rounded-xl bg-[#2f2f3b] hover:bg-[#3a3a48] text-white text-xs font-bold transition-colors"
            >
              閉じる
            </button>
          </div>
        </div>
      )}
    </>
  );
}
