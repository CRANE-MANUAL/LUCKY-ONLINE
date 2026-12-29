import React, { useMemo, useState } from 'react';
import { Gift, Pencil, Plus, Search, Sparkles, Trash2 } from 'lucide-react';
import { deleteDoc, doc, runTransaction, serverTimestamp, setDoc, updateDoc } from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import {
  formatItemTargetBooths,
  getItemEffect,
  ITEM_EFFECT_CATEGORIES,
  ITEM_EFFECTS,
  ItemEffectCategory,
  RARITY_META,
} from '../lib/itemEffects';
import { Booth, CharacterDefinition, InventoryItem, ItemDefinition, ItemRarity, PokedexEntry, UserProfile } from '../types';

interface AdminItemsTabProps {
  items: ItemDefinition[];
  booths: Booth[];
  users: UserProfile[];
  showToast: (text: string, type?: 'info' | 'success' | 'error') => void;
}

export function AdminItemsTab({ items, booths, users, showToast }: AdminItemsTabProps) {
  const [editingId, setEditingId] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [imageUrl, setImageUrl] = useState('');
  const [rarity, setRarity] = useState<ItemRarity>('common');
  const [description, setDescription] = useState('');
  const [effectId, setEffectId] = useState(ITEM_EFFECTS[0]?.id || 'discount_pct_20');
  const [effectCategory, setEffectCategory] = useState<ItemEffectCategory | 'all'>('all');
  const [effectSearch, setEffectSearch] = useState('');
  const [targetBoothIds, setTargetBoothIds] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);

  // Quick grant item to user
  const [grantUid, setGrantUid] = useState('');
  const [grantItemId, setGrantItemId] = useState('');
  const [grantQty, setGrantQty] = useState(1);
  const [granting, setGranting] = useState(false);

  const filteredEffects = useMemo(() => {
    const q = effectSearch.trim().toLowerCase();
    return ITEM_EFFECTS.filter((ef) => {
      if (effectCategory !== 'all' && ef.category !== effectCategory) return false;
      if (q && !`${ef.label} ${ef.description} ${ef.id}`.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [effectCategory, effectSearch]);

  const selectedEffect = getItemEffect(effectId) || ITEM_EFFECTS[0];

  const resetForm = () => {
    setEditingId(null);
    setName('');
    setImageUrl('');
    setRarity('common');
    setDescription('');
    setEffectId('discount_pct_20');
    setTargetBoothIds([]);
  };

  const toggleTargetBooth = (boothId: string) => {
    setTargetBoothIds((prev) =>
      prev.includes(boothId) ? prev.filter((id) => id !== boothId) : [...prev, boothId]
    );
  };

  const handleEdit = (item: ItemDefinition) => {
    setEditingId(item.id);
    setName(item.name);
    setImageUrl(item.imageUrl || '');
    setRarity(item.rarity || 'common');
    setDescription(item.description || '');
    setEffectId(item.effectId || ITEM_EFFECTS[0].id);
    setTargetBoothIds(Array.isArray(item.targetBoothIds) ? item.targetBoothIds : []);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) {
      showToast('アイテム名を入力してください。', 'error');
      return;
    }
    const ef = getItemEffect(effectId);
    if (!ef) {
      showToast('アイテム効果を選択してください。', 'error');
      return;
    }
    setSaving(true);
    const id = editingId || `item_${Date.now()}`;
    const payload = {
      id,
      name: name.trim().slice(0, 80),
      imageUrl: imageUrl.trim().slice(0, 500),
      effectId: ef.id,
      effectKind: ef.kind,
      effectValue: ef.value,
      rarity,
      description: description.trim().slice(0, 400),
      targetBoothIds: targetBoothIds.slice(0, 60),
      updatedAt: serverTimestamp(),
    };
    try {
      if (editingId) {
        await updateDoc(doc(db, 'items', id), payload);
        showToast('アイテムを更新しました。', 'success');
      } else {
        await setDoc(doc(db, 'items', id), {
          ...payload,
          createdAt: serverTimestamp(),
        });
        showToast('アイテムを追加しました。', 'success');
      }
      resetForm();
    } catch (err) {
      handleFirestoreError(err, editingId ? OperationType.UPDATE : OperationType.CREATE, `items/${id}`);
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (id: string) => {
    try {
      await deleteDoc(doc(db, 'items', id));
      if (editingId === id) resetForm();
      showToast('アイテムを削除しました。', 'info');
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `items/${id}`);
    }
  };

  const handleGrant = async (e: React.FormEvent) => {
    e.preventDefault();
    const targetItem = items.find((i) => i.id === grantItemId);
    if (!grantUid || !targetItem) {
      showToast('ユーザーとアイテムを選択してください。', 'error');
      return;
    }
    const qty = Math.max(1, Math.min(999, Math.round(grantQty)));
    setGranting(true);
    try {
      const invRef = doc(db, 'users', grantUid, 'inventory', targetItem.id);
      await runTransaction(db, async (trx) => {
        const snap = await trx.get(invRef);
        const existingQty = snap.exists() ? (snap.data() as InventoryItem).quantity || 0 : 0;
        const payload = {
          itemId: targetItem.id,
          name: targetItem.name.slice(0, 80),
          imageUrl: (targetItem.imageUrl || '').slice(0, 500),
          effectId: targetItem.effectId,
          effectKind: targetItem.effectKind,
          effectValue: targetItem.effectValue,
          rarity: targetItem.rarity,
          description: (targetItem.description || '').slice(0, 400),
          targetBoothIds: Array.isArray(targetItem.targetBoothIds) ? targetItem.targetBoothIds : [],
          quantity: Math.min(9999, existingQty + qty),
          updatedAt: serverTimestamp(),
        };
        if (snap.exists()) {
          trx.update(invRef, payload);
        } else {
          trx.set(invRef, payload);
        }
      });
      showToast(`「${targetItem.name}」×${qty} を付与しました。`, 'success');
      setGrantQty(1);
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `users/${grantUid}/inventory/${targetItem.id}`);
    } finally {
      setGranting(false);
    }
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-[410px_minmax(0,1fr)] gap-5">
      <div className="space-y-4">
        <form
          onSubmit={handleSave}
          className="bg-[#23232b] border border-white/10 rounded-2xl p-4 space-y-3 text-xs"
        >
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-sm font-bold text-white flex items-center gap-1.5">
              <Plus className="w-4 h-4 text-violet-400" />
              {editingId ? 'アイテム編集' : '新規アイテム登録'}
            </h2>
            {editingId && (
              <button
                type="button"
                onClick={resetForm}
                className="text-[11px] text-zinc-400 hover:text-white"
              >
                新規作成に戻る
              </button>
            )}
          </div>

          <label className="block space-y-1">
            <span className="text-zinc-300">アイテム名</span>
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              required
              placeholder="例：A台限定 20%OFFチケット"
              className="w-full min-h-[40px] px-3 rounded-xl bg-[#18181f] border border-white/10 text-white"
            />
          </label>

          <div className="grid grid-cols-[1fr_110px] gap-2.5">
            <label className="space-y-1">
              <span className="text-zinc-300">アイテム画像URL（景品画像とは別）</span>
              <input
                type="url"
                value={imageUrl}
                onChange={(e) => setImageUrl(e.target.value)}
                placeholder="https://..."
                className="w-full min-h-[40px] px-3 rounded-xl bg-[#18181f] border border-white/10 text-white"
              />
            </label>
            <label className="space-y-1">
              <span className="text-zinc-300">レア度</span>
              <select
                value={rarity}
                onChange={(e) => setRarity(e.target.value as ItemRarity)}
                className="w-full min-h-[40px] px-2 rounded-xl bg-[#18181f] border border-white/10 text-white"
              >
                <option value="common">N</option>
                <option value="rare">R</option>
                <option value="sr">SR</option>
                <option value="ssr">SSR</option>
              </select>
            </label>
          </div>

          {/* 120-effect searchable & categorized picker */}
          <div className="space-y-2 rounded-xl bg-[#18181f] border border-white/10 p-3">
            <div className="flex items-center justify-between gap-2">
              <span className="text-zinc-200 font-semibold">
                効果を選択（全 {ITEM_EFFECTS.length} 種類）
              </span>
              <span className="text-[10px] text-violet-300 font-semibold truncate">
                {selectedEffect?.label}
              </span>
            </div>
            <div className="flex items-center gap-1.5">
              <div className="relative flex-1 min-w-0">
                <Search className="w-3.5 h-3.5 text-zinc-500 absolute left-2.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={effectSearch}
                  onChange={(e) => setEffectSearch(e.target.value)}
                  placeholder="効果を検索..."
                  className="w-full min-h-[34px] pl-8 pr-2.5 rounded-lg bg-[#23232b] border border-white/10 text-[11px] text-white"
                />
              </div>
              <select
                value={effectCategory}
                onChange={(e) => setEffectCategory(e.target.value as ItemEffectCategory | 'all')}
                className="min-h-[34px] px-2 rounded-lg bg-[#23232b] border border-white/10 text-[11px] text-white"
              >
                <option value="all">全カテゴリ</option>
                {ITEM_EFFECT_CATEGORIES.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.label}
                  </option>
                ))}
              </select>
            </div>
            <select
              value={effectId}
              onChange={(e) => setEffectId(e.target.value)}
              size={5}
              className="w-full p-1.5 rounded-lg bg-[#23232b] border border-white/10 text-[11px] text-white"
            >
              {filteredEffects.map((ef) => (
                <option key={ef.id} value={ef.id} className="py-1">
                  {ef.label} — {ef.description.slice(0, 28)}
                </option>
              ))}
            </select>
            {selectedEffect && (
              <p className="text-[11px] text-zinc-400 leading-snug">
                {selectedEffect.description}
              </p>
            )}
          </div>

          {/* Target Booths Restriction */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-zinc-300">対象台（未選択なら全台対象）</span>
              {targetBoothIds.length > 0 && (
                <button
                  type="button"
                  onClick={() => setTargetBoothIds([])}
                  className="text-[10px] text-violet-300 hover:underline"
                >
                  全台対象にする
                </button>
              )}
            </div>
            {booths.length === 0 ? (
              <p className="text-[11px] text-zinc-500">登録済みブースはありません。</p>
            ) : (
              <div className="max-h-32 overflow-y-auto grid grid-cols-1 sm:grid-cols-2 gap-1.5 p-2 rounded-xl bg-[#18181f] border border-white/10">
                {booths.map((b) => {
                  const checked = targetBoothIds.includes(b.id);
                  return (
                    <label
                      key={b.id}
                      className={`flex items-center gap-2 px-2 py-1.5 rounded-lg cursor-pointer text-[11px] border ${
                        checked
                          ? 'bg-violet-600/25 border-violet-400/50 text-white'
                          : 'bg-[#23232b] border-white/5 text-zinc-300 hover:border-white/20'
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => toggleTargetBooth(b.id)}
                        className="accent-violet-500"
                      />
                      <span className="truncate">
                        {b.code} {b.name}
                      </span>
                    </label>
                  );
                })}
              </div>
            )}
          </div>

          <label className="block space-y-1">
            <span className="text-zinc-300">説明（任意）</span>
            <textarea
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              rows={2}
              className="w-full p-2.5 rounded-xl bg-[#18181f] border border-white/10 text-white"
            />
          </label>

          <button
            type="submit"
            disabled={saving}
            className="w-full min-h-[44px] rounded-xl bg-violet-600 hover:bg-violet-500 disabled:opacity-50 text-white font-semibold"
          >
            {saving ? '保存中...' : editingId ? '変更を保存' : 'アイテムを登録'}
          </button>
        </form>

        {/* Grant Item to User */}
        <form
          onSubmit={handleGrant}
          className="bg-[#23232b] border border-white/10 rounded-2xl p-4 space-y-3 text-xs"
        >
          <h3 className="text-sm font-bold text-white flex items-center gap-1.5">
            <Gift className="w-4 h-4 text-emerald-400" />
            ユーザーにアイテム付与
          </h3>
          <select
            value={grantUid}
            onChange={(e) => setGrantUid(e.target.value)}
            required
            className="w-full min-h-[40px] px-3 rounded-xl bg-[#18181f] border border-white/10 text-white"
          >
            <option value="">対象ユーザーを選択</option>
            {users.map((u) => (
              <option key={u.uid} value={u.uid}>
                {u.displayName} ({u.shortId})
              </option>
            ))}
          </select>
          <div className="grid grid-cols-[1fr_80px] gap-2">
            <select
              value={grantItemId}
              onChange={(e) => setGrantItemId(e.target.value)}
              required
              className="w-full min-h-[40px] px-3 rounded-xl bg-[#18181f] border border-white/10 text-white"
            >
              <option value="">アイテムを選択</option>
              {items.map((it) => (
                <option key={it.id} value={it.id}>
                  {it.name}
                </option>
              ))}
            </select>
            <input
              type="number"
              min={1}
              max={999}
              value={grantQty}
              onChange={(e) => setGrantQty(Number(e.target.value))}
              className="w-full min-h-[40px] px-2.5 rounded-xl bg-[#18181f] border border-white/10 text-white tabular-nums"
            />
          </div>
          <button
            type="submit"
            disabled={granting || items.length === 0}
            className="w-full min-h-[40px] rounded-xl bg-emerald-600/25 hover:bg-emerald-600/35 border border-emerald-500/40 text-emerald-200 font-semibold disabled:opacity-45"
          >
            {granting ? '付与中...' : 'アイテムを付与'}
          </button>
        </form>
      </div>

      {/* Item List */}
      <div className="space-y-3">
        {items.length === 0 ? (
          <div className="bg-[#23232b] border border-white/10 rounded-2xl p-8 text-center text-xs text-zinc-400">
            登録されたアイテムはまだありません。左のフォームから追加してください。
          </div>
        ) : (
          items.map((item) => {
            const ef = getItemEffect(item.effectId);
            const rMeta = RARITY_META[item.rarity || 'common'];
            return (
              <div
                key={item.id}
                className={`bg-[#23232b] border ${rMeta.borderClass} rounded-xl p-3.5 flex items-center gap-3 text-xs`}
              >
                <div className="w-14 h-14 rounded-xl bg-[#18181f] border border-white/10 overflow-hidden shrink-0 flex items-center justify-center">
                  {item.imageUrl ? (
                    <img src={item.imageUrl} alt={item.name} className="w-full h-full object-cover" />
                  ) : (
                    <Gift className="w-6 h-6 text-violet-400" />
                  )}
                </div>
                <div className="flex-1 min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className={`px-1.5 py-0.5 rounded border text-[10px] font-bold ${rMeta.badgeClass}`}>
                      {rMeta.shortLabel}
                    </span>
                    <span className="text-sm font-bold text-white truncate">{item.name}</span>
                  </div>
                  <p className="text-[11px] text-violet-300 font-semibold truncate">
                    効果: {ef?.label || item.effectId}
                  </p>
                  <p className="text-[11px] text-zinc-400 truncate">
                    {formatItemTargetBooths(item.targetBoothIds, booths)}
                  </p>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => handleEdit(item)}
                    className="min-h-[34px] px-2.5 rounded-lg bg-[#2f2f3b] hover:bg-[#3a3a48] text-zinc-100 font-semibold inline-flex items-center gap-1"
                  >
                    <Pencil className="w-3.5 h-3.5" />
                    編集
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDelete(item.id)}
                    className="p-2 rounded-lg text-zinc-400 hover:text-red-300 hover:bg-red-500/15"
                    aria-label="削除"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}

interface AdminCharactersTabProps {
  characters: CharacterDefinition[];
  users: UserProfile[];
  showToast: (text: string, type?: 'info' | 'success' | 'error') => void;
}

export function AdminCharactersTab({ characters, users, showToast }: AdminCharactersTabProps) {
  const [editingId, setEditingId] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [series, setSeries] = useState('');
  const [imageUrl, setImageUrl] = useState('');
  const [rarity, setRarity] = useState<ItemRarity>('common');
  const [description, setDescription] = useState('');
  const [saving, setSaving] = useState(false);

  const [grantUid, setGrantUid] = useState('');
  const [grantCharId, setGrantCharId] = useState('');
  const [granting, setGranting] = useState(false);

  const resetForm = () => {
    setEditingId(null);
    setName('');
    setSeries('');
    setImageUrl('');
    setRarity('common');
    setDescription('');
  };

  const handleEdit = (ch: CharacterDefinition) => {
    setEditingId(ch.id);
    setName(ch.name);
    setSeries(ch.series || '');
    setImageUrl(ch.imageUrl || '');
    setRarity(ch.rarity || 'common');
    setDescription(ch.description || '');
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) {
      showToast('キャラクター名を入力してください。', 'error');
      return;
    }
    setSaving(true);
    const id = editingId || `char_${Date.now()}`;
    const payload = {
      id,
      name: name.trim().slice(0, 80),
      series: series.trim().slice(0, 60),
      imageUrl: imageUrl.trim().slice(0, 500),
      rarity,
      description: description.trim().slice(0, 500),
      updatedAt: serverTimestamp(),
    };
    try {
      if (editingId) {
        await updateDoc(doc(db, 'characters', id), payload);
        showToast('キャラクターを更新しました。', 'success');
      } else {
        await setDoc(doc(db, 'characters', id), {
          ...payload,
          createdAt: serverTimestamp(),
        });
        showToast('キャラクターを図鑑に追加しました。', 'success');
      }
      resetForm();
    } catch (err) {
      handleFirestoreError(err, editingId ? OperationType.UPDATE : OperationType.CREATE, `characters/${id}`);
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (id: string) => {
    try {
      await deleteDoc(doc(db, 'characters', id));
      if (editingId === id) resetForm();
      showToast('キャラクターを削除しました。', 'info');
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `characters/${id}`);
    }
  };

  const handleGrant = async (e: React.FormEvent) => {
    e.preventDefault();
    const ch = characters.find((c) => c.id === grantCharId);
    if (!grantUid || !ch) {
      showToast('ユーザーとキャラクターを選択してください。', 'error');
      return;
    }
    setGranting(true);
    try {
      const dexRef = doc(db, 'users', grantUid, 'pokedex', ch.id);
      await runTransaction(db, async (trx) => {
        const snap = await trx.get(dexRef);
        const existingCount = snap.exists() ? (snap.data() as PokedexEntry).obtainCount || 0 : 0;
        if (snap.exists()) {
          trx.update(dexRef, {
            name: ch.name.slice(0, 80),
            series: (ch.series || '').slice(0, 60),
            imageUrl: (ch.imageUrl || '').slice(0, 500),
            rarity: ch.rarity,
            description: (ch.description || '').slice(0, 500),
            obtainCount: Math.min(99999, existingCount + 1),
            updatedAt: serverTimestamp(),
          });
        } else {
          trx.set(dexRef, {
            characterId: ch.id,
            name: ch.name.slice(0, 80),
            series: (ch.series || '').slice(0, 60),
            imageUrl: (ch.imageUrl || '').slice(0, 500),
            rarity: ch.rarity,
            description: (ch.description || '').slice(0, 500),
            obtainCount: 1,
            firstObtainedAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        }
      });
      showToast(`「${ch.name}」を図鑑に付与しました。`, 'success');
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `users/${grantUid}/pokedex/${ch.id}`);
    } finally {
      setGranting(false);
    }
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-[380px_minmax(0,1fr)] gap-5">
      <div className="space-y-4">
        <form
          onSubmit={handleSave}
          className="bg-[#23232b] border border-white/10 rounded-2xl p-4 space-y-3 text-xs"
        >
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-sm font-bold text-white flex items-center gap-1.5">
              <Plus className="w-4 h-4 text-violet-400" />
              {editingId ? 'キャラクター編集' : '新規キャラクター登録'}
            </h2>
            {editingId && (
              <button
                type="button"
                onClick={resetForm}
                className="text-[11px] text-zinc-400 hover:text-white"
              >
                新規作成に戻る
              </button>
            )}
          </div>

          <label className="block space-y-1">
            <span className="text-zinc-300">キャラクター名</span>
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              required
              className="w-full min-h-[40px] px-3 rounded-xl bg-[#18181f] border border-white/10 text-white"
            />
          </label>
          <div className="grid grid-cols-[1fr_110px] gap-2.5">
            <label className="space-y-1">
              <span className="text-zinc-300">シリーズ名（任意）</span>
              <input
                value={series}
                onChange={(e) => setSeries(e.target.value)}
                placeholder="例：オリジナル"
                className="w-full min-h-[40px] px-3 rounded-xl bg-[#18181f] border border-white/10 text-white"
              />
            </label>
            <label className="space-y-1">
              <span className="text-zinc-300">レア度</span>
              <select
                value={rarity}
                onChange={(e) => setRarity(e.target.value as ItemRarity)}
                className="w-full min-h-[40px] px-2 rounded-xl bg-[#18181f] border border-white/10 text-white"
              >
                <option value="common">N</option>
                <option value="rare">R</option>
                <option value="sr">SR</option>
                <option value="ssr">SSR</option>
              </select>
            </label>
          </div>
          <label className="block space-y-1">
            <span className="text-zinc-300">キャラクター画像URL（景品画像とは別）</span>
            <input
              type="url"
              value={imageUrl}
              onChange={(e) => setImageUrl(e.target.value)}
              placeholder="https://..."
              className="w-full min-h-[40px] px-3 rounded-xl bg-[#18181f] border border-white/10 text-white"
            />
          </label>
          <label className="block space-y-1">
            <span className="text-zinc-300">図鑑説明（任意）</span>
            <textarea
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              rows={3}
              className="w-full p-2.5 rounded-xl bg-[#18181f] border border-white/10 text-white"
            />
          </label>
          <button
            type="submit"
            disabled={saving}
            className="w-full min-h-[44px] rounded-xl bg-violet-600 hover:bg-violet-500 disabled:opacity-50 text-white font-semibold"
          >
            {saving ? '保存中...' : editingId ? '変更を保存' : 'キャラクターを登録'}
          </button>
        </form>

        <form
          onSubmit={handleGrant}
          className="bg-[#23232b] border border-white/10 rounded-2xl p-4 space-y-3 text-xs"
        >
          <h3 className="text-sm font-bold text-white flex items-center gap-1.5">
            <Sparkles className="w-4 h-4 text-amber-300" />
            ユーザーにキャラ付与（図鑑解放）
          </h3>
          <select
            value={grantUid}
            onChange={(e) => setGrantUid(e.target.value)}
            required
            className="w-full min-h-[40px] px-3 rounded-xl bg-[#18181f] border border-white/10 text-white"
          >
            <option value="">対象ユーザーを選択</option>
            {users.map((u) => (
              <option key={u.uid} value={u.uid}>
                {u.displayName} ({u.shortId})
              </option>
            ))}
          </select>
          <select
            value={grantCharId}
            onChange={(e) => setGrantCharId(e.target.value)}
            required
            className="w-full min-h-[40px] px-3 rounded-xl bg-[#18181f] border border-white/10 text-white"
          >
            <option value="">キャラクターを選択</option>
            {characters.map((ch) => (
              <option key={ch.id} value={ch.id}>
                {ch.name}
              </option>
            ))}
          </select>
          <button
            type="submit"
            disabled={granting || characters.length === 0}
            className="w-full min-h-[40px] rounded-xl bg-amber-500/20 hover:bg-amber-500/30 border border-amber-400/40 text-amber-200 font-semibold disabled:opacity-45"
          >
            {granting ? '付与中...' : 'キャラクターを付与'}
          </button>
        </form>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 h-fit">
        {characters.length === 0 ? (
          <div className="sm:col-span-2 bg-[#23232b] border border-white/10 rounded-2xl p-8 text-center text-xs text-zinc-400">
            登録されたキャラクターはまだありません。
          </div>
        ) : (
          characters.map((ch, idx) => {
            const rMeta = RARITY_META[ch.rarity || 'common'];
            return (
              <div
                key={ch.id}
                className={`bg-[#23232b] border ${rMeta.borderClass} rounded-xl p-3 flex items-center gap-3 text-xs`}
              >
                <div className="w-16 h-16 rounded-xl bg-[#18181f] border border-white/10 overflow-hidden shrink-0 flex items-center justify-center relative">
                  {ch.imageUrl ? (
                    <img src={ch.imageUrl} alt={ch.name} className="w-full h-full object-cover" />
                  ) : (
                    <Sparkles className="w-6 h-6 text-amber-300" />
                  )}
                  <span className="absolute top-1 left-1 px-1 py-0.5 rounded bg-black/75 text-[9px] font-mono text-zinc-200 leading-none tabular-nums">
                    No.{idx + 1}
                  </span>
                </div>
                <div className="flex-1 min-w-0 space-y-1">
                  <div className="flex items-center gap-1.5">
                    <span className={`px-1.5 py-0.5 rounded border text-[10px] font-bold ${rMeta.badgeClass}`}>
                      {rMeta.shortLabel}
                    </span>
                    <span className="font-bold text-white truncate">{ch.name}</span>
                  </div>
                  <p className="text-[10px] text-zinc-500">
                    {idx === 0 ? '解放順 #1（最初からプレイ可）' : `解放順 #${idx + 1}（#${idx}獲得で解放）`}
                  </p>
                  {ch.series && <p className="text-[11px] text-zinc-400 truncate">{ch.series}</p>}
                  <div className="flex items-center gap-1.5 pt-0.5">
                    <button
                      type="button"
                      onClick={() => handleEdit(ch)}
                      className="min-h-[30px] px-2.5 rounded-lg bg-[#2f2f3b] hover:bg-[#3a3a48] text-zinc-100 text-[11px] font-semibold"
                    >
                      編集
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDelete(ch.id)}
                      className="p-1.5 rounded-lg text-zinc-400 hover:text-red-300 hover:bg-red-500/15"
                      aria-label="削除"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}
