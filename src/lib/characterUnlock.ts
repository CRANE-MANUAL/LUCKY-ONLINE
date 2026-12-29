import { CharacterDefinition, PokedexEntry, Prize } from '../types';

export interface CharacterUnlockInfo {
  locked: boolean;
  orderNumber: number; // 1-based index in added order
  alreadyOwned: boolean;
  character: CharacterDefinition | null;
  prevCharacter: CharacterDefinition | null;
  prevOrderNumber: number | null;
}

function getCharacterSortMillis(ch: CharacterDefinition): number {
  const ts = ch.createdAt?.toMillis?.();
  if (typeof ts === 'number' && Number.isFinite(ts) && ts > 0) {
    return ts;
  }
  const match = /^char_(\d+)/.exec(ch.id);
  if (match) {
    const parsed = Number(match[1]);
    if (Number.isFinite(parsed) && parsed > 0) return parsed;
  }
  return 0;
}

/**
 * Sorts characters strictly in the order they were added (oldest first).
 * Falls back to the numeric timestamp inside `char_<ts>` and then lexicographical ID.
 */
export function sortCharactersByOrder(characters: CharacterDefinition[]): CharacterDefinition[] {
  return [...characters].sort((a, b) => {
    const diff = getCharacterSortMillis(a) - getCharacterSortMillis(b);
    if (diff !== 0) return diff;
    return a.id.localeCompare(b.id);
  });
}

export function buildOwnedCharacterIdSet(
  pokedex: Array<Pick<PokedexEntry, 'characterId' | 'obtainCount'>>
): Set<string> {
  const set = new Set<string>();
  for (const entry of pokedex) {
    if (entry.characterId && (entry.obtainCount ?? 1) > 0) {
      set.add(entry.characterId);
    }
  }
  return set;
}

/**
 * Sequential unlock check:
 * - Character #1 (index 0) is always unlocked.
 * - Character #N (index N-1) is unlocked once Character #(N-1) is owned,
 *   or if the user already owns Character #N (e.g. direct admin grant).
 */
export function getCharacterUnlockInfo(
  characterId: string,
  characters: CharacterDefinition[],
  ownedCharIds: Set<string>
): CharacterUnlockInfo {
  const ordered = sortCharactersByOrder(characters);
  const idx = ordered.findIndex((c) => c.id === characterId);
  if (idx === -1) {
    return {
      locked: false,
      orderNumber: 0,
      alreadyOwned: ownedCharIds.has(characterId),
      character: null,
      prevCharacter: null,
      prevOrderNumber: null,
    };
  }
  const character = ordered[idx];
  const alreadyOwned = ownedCharIds.has(characterId);
  const prevCharacter = idx > 0 ? ordered[idx - 1] : null;
  const prevOrderNumber = idx > 0 ? idx : null;
  const unlocked = idx === 0 || alreadyOwned || (prevCharacter !== null && ownedCharIds.has(prevCharacter.id));
  return {
    locked: !unlocked,
    orderNumber: idx + 1,
    alreadyOwned,
    character,
    prevCharacter,
    prevOrderNumber,
  };
}

export function getPrizeCharacterUnlockInfo(
  prize: Pick<Prize, 'prizeType' | 'rewardCharacterId'> | null | undefined,
  characters: CharacterDefinition[],
  ownedCharIds: Set<string>
): CharacterUnlockInfo | null {
  if (!prize || prize.prizeType !== 'character' || !prize.rewardCharacterId) {
    return null;
  }
  return getCharacterUnlockInfo(prize.rewardCharacterId, characters, ownedCharIds);
}
