import React, { useMemo, useState } from 'react';
import { BookOpen, ChevronLeft, Gift, Lock, Sparkles, X } from 'lucide-react';
import { useApp } from '../context/AppContext';
import { RARITY_META } from '../lib/itemEffects';
import { CharacterDefinition } from '../types';
import { ADMAX_WIN_DEX_URL, AdMaxBanner } from './AdMaxBanner';

export function PokedexView() {
  const { firebaseUser, guestState, characters, pokedex, navigate } = useApp();
  const [selectedChar, setSelectedChar] = useState<{
    char: CharacterDefinition;
    obtainCount: number;
  } | null>(null);

  const ownedMap = useMemo(() => {
    const map = new Map<string, number>();
    if (firebaseUser) {
      for (const entry of pokedex) {
        map.set(entry.characterId, entry.obtainCount || 1);
      }
    } else {
      for (const entry of guestState.pokedex || []) {
        map.set(entry.characterId, entry.obtainCount || 1);
      }
    }
    return map;
  }, [firebaseUser, pokedex, guestState.pokedex]);

  const unlockedCount = useMemo(
    () => characters.filter((c) => ownedMap.has(c.id)).length,
    [characters, ownedMap]
  );
  const totalCount = characters.length;
  const pct = totalCount > 0 ? Math.min(100, Math.round((unlockedCount / totalCount) * 100)) : 0;

  return (
    <div className="max-w-4xl mx-auto space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => navigate('mypage')}
            className="min-h-[40px] px-2 inline-flex items-center gap-1 text-xs text-zinc-300 hover:text-white"
          >
            <ChevronLeft className="w-4 h-4" />
            戻る
          </button>
          <h1 className="text-lg font-bold text-white flex items-center gap-2">
            <BookOpen className="w-5 h-5 text-amber-300" />
            キャラクター図鑑
          </h1>
        </div>
        <button
          type="button"
          onClick={() => navigate('items')}
          className="min-h-[38px] px-3.5 rounded-xl bg-[#23232b] hover:bg-[#2d2d38] border border-white/10 text-xs font-semibold text-zinc-200 inline-flex items-center gap-1.5"
        >
          <Gift className="w-4 h-4 text-violet-400" />
          所持アイテムへ
        </button>
      </div>

      {/* Progress Bar */}
      <div className="bg-[#23232b] border border-white/10 rounded-2xl p-4 space-y-2.5">
        <div className="flex items-center justify-between gap-2 text-xs">
          <span className="font-semibold text-zinc-200">コンプリート率</span>
          <span className="font-mono font-bold text-amber-300 tabular-nums">
            {unlockedCount} / {totalCount} ({pct}%)
          </span>
        </div>
        <div className="h-2.5 rounded-full bg-[#15141c] overflow-hidden">
          <div
            className="h-full bg-gradient-to-r from-violet-500 to-amber-400 transition-all duration-300"
            style={{ width: `${pct}%` }}
          />
        </div>
        {!firebaseUser && (
          <p className="text-[11px] text-zinc-400">
            ※ ゲストモード中は、この端末に図鑑データが保存されます。
          </p>
        )}
      </div>

      {characters.length === 0 ? (
        <div className="bg-[#23232b] border border-white/10 rounded-2xl p-10 text-center space-y-2">
          <Sparkles className="w-10 h-10 text-zinc-600 mx-auto" />
          <p className="text-sm font-semibold text-zinc-200">図鑑キャラクターがまだ登録されていません</p>
          <p className="text-xs text-zinc-400">
            管理画面の「キャラ管理」からキャラクターを追加するとここに表示されます。
          </p>
        </div>
      ) : (
        <div className="space-y-4">
          {Array.from({ length: Math.ceil(characters.length / 6) }, (_, chunkIdx) => {
            const start = chunkIdx * 6;
            const slice = characters.slice(start, start + 6);
            return (
              <React.Fragment key={`dex_chunk_${chunkIdx}`}>
                <div className="grid grid-cols-3 gap-2 sm:gap-3.5">
                  {slice.map((ch, localIdx) => {
                    const idx = start + localIdx;
                    const obtainCount = ownedMap.get(ch.id) || 0;
                    const unlocked = obtainCount > 0;
                    const prevChar = idx > 0 ? characters[idx - 1] : null;
                    const canChallenge = idx === 0 || (prevChar !== null && ownedMap.has(prevChar.id));
                    const rMeta = RARITY_META[ch.rarity || 'common'];
                    return (
                      <button
                        key={ch.id}
                        type="button"
                        onClick={() => {
                          if (unlocked) setSelectedChar({ char: ch, obtainCount });
                        }}
                        disabled={!unlocked}
                        className={`text-left bg-[#23232b] border rounded-2xl p-2 sm:p-3 space-y-2 transition-all ${
                          unlocked
                            ? `${rMeta.borderClass} hover:bg-[#2a2a34] cursor-pointer`
                            : canChallenge
                              ? 'border-violet-400/40 opacity-90 cursor-default'
                              : 'border-white/5 opacity-70 cursor-default'
                        }`}
                      >
                        <div
                          className={`aspect-square rounded-xl border border-white/10 overflow-hidden relative flex items-center justify-center ${
                            !unlocked && !canChallenge ? 'bg-black' : 'bg-[#16151d]'
                          }`}
                        >
                          {!unlocked && !canChallenge ? (
                            <div className="w-full h-full bg-black flex items-center justify-center">
                              <Lock className="w-6 h-6 sm:w-7 sm:h-7 text-zinc-600" />
                            </div>
                          ) : ch.imageUrl ? (
                            <img
                              src={ch.imageUrl}
                              alt={unlocked ? ch.name : '未獲得'}
                              className={`w-full h-full object-cover ${
                                unlocked ? '' : 'brightness-0'
                              }`}
                            />
                          ) : unlocked ? (
                            <Sparkles className="w-7 h-7 sm:w-8 sm:h-8 text-amber-300" />
                          ) : (
                            <Lock className="w-6 h-6 sm:w-7 sm:h-7 text-zinc-600" />
                          )}
                          <span className="absolute top-1 left-1 px-1 py-0.5 rounded bg-black/75 text-[9px] sm:text-[10px] font-mono text-zinc-300 tabular-nums leading-none">
                            No.{String(idx + 1).padStart(3, '0')}
                          </span>
                          {unlocked && (
                            <span className="absolute bottom-1 right-1 px-1 py-0.5 rounded bg-black/75 text-[9px] sm:text-[10px] font-mono font-bold text-amber-300 tabular-nums leading-none">
                              ×{obtainCount}
                            </span>
                          )}
                          {!unlocked && canChallenge && (
                            <span className="absolute bottom-1 right-1 px-1.5 py-0.5 rounded bg-violet-600/90 text-[8px] sm:text-[9px] font-bold text-white leading-none">
                              挑戦可
                            </span>
                          )}
                        </div>
                        <div className="space-y-1">
                          <div className="flex items-center gap-1 min-w-0">
                            <span className={`px-1 py-0.5 rounded border text-[8px] sm:text-[9px] font-bold shrink-0 leading-none ${unlocked ? rMeta.badgeClass : 'bg-zinc-800 text-zinc-500 border-zinc-700'}`}>
                              {rMeta.shortLabel}
                            </span>
                            <span className="text-[11px] sm:text-xs font-bold text-white truncate">
                              {unlocked ? ch.name : '???'}
                            </span>
                          </div>
                          <p className={`text-[9px] sm:text-[10px] truncate ${!unlocked && canChallenge ? 'text-violet-300 font-semibold' : 'text-zinc-400'}`}>
                            {unlocked
                              ? ch.series || 'シリーズ未設定'
                              : canChallenge
                                ? 'アンロック済み'
                                : `No.${String(idx).padStart(3, '0')}獲得で解放`}
                          </p>
                        </div>
                      </button>
                    );
                  })}
                </div>
                {slice.length === 6 && (
                  <AdMaxBanner
                    scriptUrl={ADMAX_WIN_DEX_URL}
                    compact
                    slotKey={`pokedex_chunk_${chunkIdx}`}
                  />
                )}
              </React.Fragment>
            );
          })}
        </div>
      )}

      {/* Character detail modal */}
      {selectedChar && (
        <div
          className="fixed inset-0 z-50 bg-black/80 flex items-center justify-center p-4"
          onClick={() => setSelectedChar(null)}
        >
          <div
            className="w-full max-w-sm bg-[#23232b] border border-white/15 rounded-2xl p-5 space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-2">
              <div className="space-y-1">
                <span className={`inline-block px-2 py-0.5 rounded border text-[10px] font-bold ${RARITY_META[selectedChar.char.rarity || 'common'].badgeClass}`}>
                  {RARITY_META[selectedChar.char.rarity || 'common'].label}
                </span>
                <h2 className="text-base font-bold text-white">{selectedChar.char.name}</h2>
                {selectedChar.char.series && (
                  <p className="text-xs text-zinc-400">{selectedChar.char.series}</p>
                )}
              </div>
              <button
                type="button"
                onClick={() => setSelectedChar(null)}
                className="p-1.5 rounded-lg text-zinc-400 hover:text-white hover:bg-white/10"
                aria-label="閉じる"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="aspect-square rounded-xl bg-[#16151d] border border-white/10 overflow-hidden flex items-center justify-center">
              {selectedChar.char.imageUrl ? (
                <img
                  src={selectedChar.char.imageUrl}
                  alt={selectedChar.char.name}
                  className="w-full h-full object-cover"
                />
              ) : (
                <Sparkles className="w-14 h-14 text-amber-300" />
              )}
            </div>
            <p className="text-xs text-zinc-300 leading-relaxed whitespace-pre-wrap">
              {selectedChar.char.description || '獲得済みのキャラクターです。'}
            </p>
            <p className="text-[11px] font-mono text-amber-300 tabular-nums text-right">
              累計獲得数: {selectedChar.obtainCount} 回
            </p>
          </div>
        </div>
      )}
    </div>
  );
}
