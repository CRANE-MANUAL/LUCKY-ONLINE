import React from 'react';
import { Bell, Gamepad2, HelpCircle, LayoutGrid, User } from 'lucide-react';
import { useApp } from '../context/AppContext';
import { RouteId } from '../types';

const NAV_ITEMS: { id: RouteId; label: string; icon: React.ComponentType<{ className?: string }> }[] = [
  { id: 'notices', label: 'お知らせ', icon: Bell },
  { id: 'booths', label: '景品一覧', icon: LayoutGrid },
  { id: 'home', label: 'ホーム', icon: Gamepad2 },
  { id: 'mypage', label: 'マイページ', icon: User },
  { id: 'support', label: 'ヘルプ', icon: HelpCircle },
];

export function BottomNav() {
  const { route, navigate } = useApp();

  if (route === 'play' || route === 'camera') {
    return null;
  }

  return (
    <nav
      aria-label="メインナビゲーション"
      className="fixed bottom-0 left-0 right-0 z-40 md:hidden bg-[#1e1e26]/95 backdrop-blur-md border-t border-white/10 pb-safe"
    >
      <div className="grid grid-cols-5 h-15">
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          const active =
            route === item.id ||
            (item.id === 'mypage' &&
              (route === 'items' || route === 'pokedex' || route === 'play_history' || route === 'coin_history' || route === 'terms' || route === 'privacy'));
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => navigate(item.id)}
              className={`flex flex-col items-center justify-center gap-0.5 min-h-[44px] transition-colors ${
                active ? 'text-violet-400' : 'text-zinc-400 hover:text-zinc-200'
              }`}
            >
              <Icon className="w-5 h-5" />
              <span className="text-[10px] font-medium whitespace-nowrap">{item.label}</span>
            </button>
          );
        })}
      </div>
    </nav>
  );
}
