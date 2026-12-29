import React, { useState } from 'react';
import { BookOpen, ChevronLeft, Coins, Gamepad2, Gift } from 'lucide-react';
import { doc, runTransaction, serverTimestamp } from 'firebase/firestore';
import { useApp } from '../context/AppContext';
import { db, generateOrderCode, handleFirestoreError, OperationType } from '../lib/firebase';
import { claimGuestLpItem } from '../lib/guestStore';
import { createHistoryExpiresAt } from '../lib/historyCleanup';
import { formatItemTargetBooths, getItemEffect, RARITY_META } from '../lib/itemEffects';
import { InventoryItem, UserProfile } from '../types';

export function ItemsView() {
  const {
    firebaseUser,
    guestState,
    refreshGuestState,
    inventory,
    booths,
    navigate,
    showToast,
  } = useApp();
  const [usingId, setUsingId] = useState<string | null>(null);

  const ownedItems: InventoryItem[] = firebaseUser
    ? inventory
    : (guestState.inventory || []).map((x) => ({
        itemId: x.itemId,
        name: x.name,
        imageUrl: x.imageUrl,
        effectId: x.effectId,
        effectKind: x.effectKind,
        effectValue: x.effectValue,
        rarity: x.rarity,
        description: x.description,
        targetBoothIds: x.targetBoothIds,
        quantity: x.quantity,
      }));

  const handleUseItem = async (item: InventoryItem) => {
    if (item.effectKind === 'grant_lp') {
      setUsingId(item.itemId);
      try {
        if (!firebaseUser) {
          const res = claimGuestLpItem(item.itemId);
          if (res.ok) {
            refreshGuestState();
            showToast(`+${res.lpGranted} LP を受け取りました！`, 'success');
          } else {
            showToast('アイテムを使用できませんでした。', 'error');
          }
          return;
        }
        let granted = 0;
        await runTransaction(db, async (trx) => {
          const uRef = doc(db, 'users', firebaseUser.uid);
          const invRef = doc(db, 'users', firebaseUser.uid, 'inventory', item.itemId);
          const [uSnap, invSnap] = await Promise.all([trx.get(uRef), trx.get(invRef)]);
          if (!uSnap.exists() || !invSnap.exists()) {
            throw new Error('対象のアイテムが見つかりません。');
          }
          const invData = invSnap.data() as InventoryItem;
          if (invData.effectKind !== 'grant_lp' || (invData.quantity || 0) < 1) {
            throw new Error('このアイテムは現在使用できません。');
          }
          const u = uSnap.data() as UserProfile;
          granted = Math.max(0, Math.min(100_000, Math.round(invData.effectValue || 0)));
          const nextFree = (u.freeCoins || 0) + granted;
          const nextPaid = u.paidCoins || 0;
          const nextCoins = nextFree + nextPaid;

          if (invData.quantity <= 1) {
            trx.delete(invRef);
          } else {
            trx.update(invRef, {
              quantity: invData.quantity - 1,
              updatedAt: serverTimestamp(),
            });
          }
          trx.update(uRef, {
            freeCoins: nextFree,
            coins: nextCoins,
            usedInventoryId: item.itemId,
            updatedAt: serverTimestamp(),
          });
          const txId = `itm_${Date.now()}_${Math.random().toString(16).slice(2, 8)}`;
          trx.set(doc(db, 'coinHistory', txId), {
            id: txId,
            uid: firebaseUser.uid,
            type: 'grant',
            amount: granted,
            balanceAfter: nextCoins,
            reason: `アイテム使用: ${invData.name}`.slice(0, 160),
            orderCode: generateOrderCode('ITM'),
            createdByUid: firebaseUser.uid,
            createdAt: serverTimestamp(),
            expiresAt: createHistoryExpiresAt(),
          });
        });
        showToast(`+${granted} LP を受け取りました！`, 'success');
      } catch (err) {
        handleFirestoreError(err, OperationType.WRITE, `users/${firebaseUser?.uid}/inventory/${item.itemId}`);
      } finally {
        setUsingId(null);
      }
      return;
    }

    // Play-boost items: navigate to an eligible booth if specified, otherwise booth list
    const targetIds = item.targetBoothIds || [];
    const targetBooth =
      targetIds.length > 0 ? booths.find((b) => targetIds.includes(b.id)) : undefined;
    if (targetBooth) {
      showToast(`「${item.name}」はプレイ画面の「アイテム使用」から使えます。`, 'info');
      navigate('play', targetBooth.id);
    } else {
      showToast(`ブースに入って「アイテム使用」から「${item.name}」を使ってください。`, 'info');
      navigate('booths');
    }
  };

  return (
    <div className="max-w-3xl mx-auto space-y-5">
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
            <Gift className="w-5 h-5 text-violet-400" />
            所持アイテム
          </h1>
        </div>
        <button
          type="button"
          onClick={() => navigate('pokedex')}
          className="min-h-[38px] px-3.5 rounded-xl bg-[#23232b] hover:bg-[#2d2d38] border border-white/10 text-xs font-semibold text-zinc-200 inline-flex items-center gap-1.5"
        >
          <BookOpen className="w-4 h-4 text-amber-300" />
          キャラ図鑑へ
        </button>
      </div>

      {!firebaseUser && (
        <p className="text-[11px] text-zinc-400">
          ※ ゲストモード中は、この端末にアイテムが保存されます。
        </p>
      )}

      {ownedItems.length === 0 ? (
        <div className="bg-[#23232b] border border-white/10 rounded-2xl p-10 text-center space-y-3">
          <Gift className="w-10 h-10 text-zinc-600 mx-auto" />
          <p className="text-sm font-semibold text-zinc-200">所持しているアイテムはありません</p>
          <p className="text-xs text-zinc-400">
            アイテム景品を獲得するとここに表示され、対象台のプレイやLP交換に使えます。
          </p>
          <button
            type="button"
            onClick={() => navigate('booths')}
            className="min-h-[42px] px-5 rounded-xl bg-violet-600 hover:bg-violet-500 text-xs font-bold text-white inline-flex items-center gap-1.5"
          >
            <Gamepad2 className="w-4 h-4" />
            景品一覧を見る
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
          {ownedItems.map((item) => {
            const ef = getItemEffect(item.effectId);
            const rMeta = RARITY_META[item.rarity || 'common'];
            const isLpPack = item.effectKind === 'grant_lp';
            return (
              <div
                key={item.itemId}
                className={`bg-[#23232b] border ${rMeta.borderClass} rounded-2xl p-4 flex flex-col gap-3`}
              >
                <div className="flex items-start gap-3">
                  <div className="w-16 h-16 rounded-xl bg-[#18181f] border border-white/10 overflow-hidden shrink-0 flex items-center justify-center">
                    {item.imageUrl ? (
                      <img src={item.imageUrl} alt={item.name} className="w-full h-full object-cover" />
                    ) : isLpPack ? (
                      <Coins className="w-7 h-7 text-amber-300" />
                    ) : (
                      <Gift className="w-7 h-7 text-violet-400" />
                    )}
                  </div>
                  <div className="flex-1 min-w-0 space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className={`px-1.5 py-0.5 rounded border text-[10px] font-bold ${rMeta.badgeClass}`}>
                        {rMeta.shortLabel}
                      </span>
                      <span className="font-mono text-xs font-bold text-white tabular-nums">
                        ×{item.quantity}
                      </span>
                    </div>
                    <h2 className="text-sm font-bold text-white leading-snug">{item.name}</h2>
                    <p className="text-[11px] font-semibold text-violet-300">
                      {ef?.label || item.effectId}
                    </p>
                  </div>
                </div>

                <div className="text-[11px] text-zinc-400 space-y-1 flex-1">
                  <p>{item.description || ef?.description || ''}</p>
                  <p className="text-zinc-300 font-medium">
                    {formatItemTargetBooths(item.targetBoothIds, booths)}
                  </p>
                </div>

                <button
                  type="button"
                  disabled={usingId === item.itemId}
                  onClick={() => handleUseItem(item)}
                  className={`w-full min-h-[40px] rounded-xl text-xs font-bold transition-colors disabled:opacity-50 ${
                    isLpPack
                      ? 'bg-amber-500/20 hover:bg-amber-500/30 border border-amber-400/40 text-amber-200'
                      : 'bg-violet-600 hover:bg-violet-500 text-white'
                  }`}
                >
                  {usingId === item.itemId
                    ? '処理中...'
                    : isLpPack
                      ? `使う（+${item.effectValue} LP受取）`
                      : '対象台で使う'}
                </button>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
