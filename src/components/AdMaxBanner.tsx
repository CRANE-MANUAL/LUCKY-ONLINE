import React, { useEffect, useRef, useState } from 'react';

export const ADMAX_GLOBAL_URL = 'https://adm.shinobi.jp/s/151e7e1d3b52e26a91fa6e89893cc234';
export const ADMAX_WIN_DEX_URL = 'https://adm.shinobi.jp/s/ec7568e7d8284d2a8375e883c60a9841';

function buildAdMaxSrcDoc(scriptUrl: string): string {
  return `<!doctype html>
<html lang="ja">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <base target="_blank" />
    <style>
      html, body {
        margin: 0;
        padding: 0;
        width: 100%;
        background: transparent;
        overflow: hidden;
        display: flex;
        justify-content: center;
        align-items: center;
      }
      body > * {
        max-width: 100%;
      }
    </style>
  </head>
  <body>
    <!-- admax -->
    <script src="${scriptUrl}"></script>
    <!-- admax -->
  </body>
</html>`;
}

interface AdMaxBannerProps {
  /** Ninja AdMax script URL (defaults to the site-wide footer banner) */
  scriptUrl?: string;
  /** Compact inline styling for mid-content or card placements */
  compact?: boolean;
  /** Extra bottom clearance so fixed mobile BottomNav never covers the ad */
  withBottomNavPadding?: boolean;
  /** Optional key to refresh the ad slot on route change */
  slotKey?: string;
}

/**
 * Isolated Ninja AdMax banner rendered inside an iframe with srcDoc so
 * synchronous document.write() inside the AdMax script works safely in React.
 */
export function AdMaxBanner({
  scriptUrl = ADMAX_GLOBAL_URL,
  compact = false,
  withBottomNavPadding = false,
  slotKey,
}: AdMaxBannerProps) {
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const [height, setHeight] = useState<number>(compact ? 90 : 100);
  const srcDoc = buildAdMaxSrcDoc(scriptUrl);

  useEffect(() => {
    let active = true;
    const measure = () => {
      if (!active) return;
      const iframe = iframeRef.current;
      if (!iframe) return;
      try {
        const doc = iframe.contentDocument;
        if (!doc) return;
        const bodyH = doc.body?.scrollHeight || 0;
        const docH = doc.documentElement?.scrollHeight || 0;
        let maxChildH = 0;
        if (doc.body) {
          for (const child of Array.from(doc.body.children)) {
            const rect = child.getBoundingClientRect();
            if (rect.height > maxChildH) maxChildH = rect.height;
          }
        }
        const next = Math.ceil(Math.max(bodyH, docH, maxChildH));
        if (next >= 20) {
          setHeight(Math.min(600, next));
        }
      } catch {
        // Ignore cross-origin access errors if iframe navigates
      }
    };

    const timer = window.setInterval(measure, 600);
    const stopTimer = window.setTimeout(() => {
      window.clearInterval(timer);
    }, 15_000);

    return () => {
      active = false;
      window.clearInterval(timer);
      window.clearTimeout(stopTimer);
    };
  }, [slotKey, scriptUrl]);

  return (
    <aside
      aria-label="スポンサー広告"
      className={
        compact
          ? 'w-full rounded-2xl border border-white/10 bg-[#1a1921] px-2 py-2.5'
          : `w-full border-t border-white/5 bg-[#141418] px-2 pt-3 ${
              withBottomNavPadding ? 'pb-24 md:pb-5' : 'pb-5'
            }`
      }
    >
      <div className="max-w-7xl mx-auto flex flex-col items-center justify-center gap-1">
        <span className="text-[10px] tracking-wider text-zinc-500">広告</span>
        <iframe
          key={`${scriptUrl}:${slotKey || ''}`}
          ref={iframeRef}
          title="忍者AdMax 広告"
          srcDoc={srcDoc}
          scrolling="no"
          loading="lazy"
          referrerPolicy="no-referrer-when-downgrade"
          sandbox="allow-scripts allow-same-origin allow-popups allow-popups-to-escape-sandbox allow-top-navigation-by-user-activation"
          className="w-full max-w-[728px] border-0 bg-transparent overflow-hidden"
          style={{ height: `${height}px` }}
        />
      </div>
    </aside>
  );
}
