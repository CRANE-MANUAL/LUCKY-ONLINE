import { useCallback, useEffect, useState } from 'react';

export const SOUND_ASSETS = {
  bgm: '/assets/aistudio/three_more_coins_a7d74420.mp3',
  playStart: '/assets/aistudio/play_start_9c892573.mp3',
  craneMove: '/assets/aistudio/crane_move_096fd06d.mp3',
  craneDown: '/assets/aistudio/crane_down_ab73a796.mp3',
  craneUp: '/assets/aistudio/crane_up_81acd57f.mp3',
  craneGet: '/assets/aistudio/crane_get_5444a6e4.mp3',
} as const;

export interface SoundPreferences {
  bgmEnabled: boolean;
  sfxEnabled: boolean;
  bgmVolume: number;
  sfxVolume: number;
}

const STORAGE_KEY = 'lucky_online_sound_prefs_v1';

const DEFAULT_PREFS: SoundPreferences = {
  bgmEnabled: true,
  sfxEnabled: true,
  bgmVolume: 0.25,
  sfxVolume: 0.8,
};

function clampVolume(value: number, fallback: number): number {
  if (!Number.isFinite(value)) return fallback;
  return Math.max(0, Math.min(1, Math.round(value * 100) / 100));
}

function loadPrefs(): SoundPreferences {
  if (typeof window === 'undefined') return { ...DEFAULT_PREFS };
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return { ...DEFAULT_PREFS };
    const parsed = JSON.parse(raw) as Partial<SoundPreferences>;
    return {
      bgmEnabled: typeof parsed.bgmEnabled === 'boolean' ? parsed.bgmEnabled : DEFAULT_PREFS.bgmEnabled,
      sfxEnabled: typeof parsed.sfxEnabled === 'boolean' ? parsed.sfxEnabled : DEFAULT_PREFS.sfxEnabled,
      bgmVolume: typeof parsed.bgmVolume === 'number' ? clampVolume(parsed.bgmVolume, DEFAULT_PREFS.bgmVolume) : DEFAULT_PREFS.bgmVolume,
      sfxVolume: typeof parsed.sfxVolume === 'number' ? clampVolume(parsed.sfxVolume, DEFAULT_PREFS.sfxVolume) : DEFAULT_PREFS.sfxVolume,
    };
  } catch {
    return { ...DEFAULT_PREFS };
  }
}

function savePrefs(next: SoundPreferences): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Ignore storage quota or restricted iframe errors
  }
}

let prefs: SoundPreferences = loadPrefs();
let audioUnlocked = false;
let bgmSuppressed = false;
let bgmEl: HTMLAudioElement | null = null;
let moveEl: HTMLAudioElement | null = null;
let startEl: HTMLAudioElement | null = null;
let downEl: HTMLAudioElement | null = null;
let upEl: HTMLAudioElement | null = null;
let getEl: HTMLAudioElement | null = null;
let listenersInstalled = false;

const subscribers = new Set<(next: SoundPreferences) => void>();

function notify(): void {
  const snapshot = { ...prefs };
  subscribers.forEach((fn) => fn(snapshot));
}

function createAudio(src: string, loop = false, volume = 1): HTMLAudioElement | null {
  if (typeof window === 'undefined' || typeof Audio === 'undefined') return null;
  const el = new Audio(src);
  el.preload = 'auto';
  el.loop = loop;
  el.volume = clampVolume(volume, 1);
  return el;
}

function ensureBgmEl(): HTMLAudioElement | null {
  if (!bgmEl) {
    bgmEl = createAudio(SOUND_ASSETS.bgm, true, prefs.bgmVolume);
  }
  return bgmEl;
}

function ensureMoveEl(): HTMLAudioElement | null {
  if (!moveEl) {
    moveEl = createAudio(SOUND_ASSETS.craneMove, true, prefs.sfxVolume);
  }
  return moveEl;
}

function getOneShotEl(kind: 'start' | 'down' | 'up' | 'get'): HTMLAudioElement | null {
  if (kind === 'start') {
    if (!startEl) startEl = createAudio(SOUND_ASSETS.playStart, false, prefs.sfxVolume);
    return startEl;
  }
  if (kind === 'down') {
    if (!downEl) downEl = createAudio(SOUND_ASSETS.craneDown, false, prefs.sfxVolume);
    return downEl;
  }
  if (kind === 'up') {
    if (!upEl) upEl = createAudio(SOUND_ASSETS.craneUp, false, prefs.sfxVolume);
    return upEl;
  }
  if (!getEl) getEl = createAudio(SOUND_ASSETS.craneGet, false, prefs.sfxVolume);
  return getEl;
}

function syncBgmPlayback(): void {
  if (typeof window === 'undefined') return;
  const el = ensureBgmEl();
  if (!el) return;
  el.volume = prefs.bgmVolume;

  const shouldPlay =
    audioUnlocked &&
    prefs.bgmEnabled &&
    prefs.bgmVolume > 0 &&
    !bgmSuppressed &&
    !(typeof document !== 'undefined' && document.hidden);

  if (shouldPlay) {
    if (el.paused) {
      el.play().catch(() => {
        // Autoplay policy blocked playback until next user gesture
      });
    }
  } else if (!el.paused) {
    el.pause();
  }
}

export function setBgmSuppressed(suppressed: boolean): void {
  bgmSuppressed = suppressed;
  syncBgmPlayback();
}

export function unlockAudio(): void {
  if (typeof window === 'undefined') return;
  audioUnlocked = true;
  // Pre-warm audio elements lazily so subsequent SFX feel immediate
  ensureBgmEl();
  ensureMoveEl();
  getOneShotEl('start');
  getOneShotEl('down');
  getOneShotEl('up');
  getOneShotEl('get');
  syncBgmPlayback();
}

export function installAudioUnlockListeners(): () => void {
  if (typeof window === 'undefined') return () => {};
  if (listenersInstalled) return () => {};
  listenersInstalled = true;

  const onGesture = () => {
    unlockAudio();
  };

  const onVisibility = () => {
    if (document.hidden) {
      stopMoveSfx();
    }
    syncBgmPlayback();
  };

  window.addEventListener('pointerdown', onGesture, { passive: true });
  window.addEventListener('keydown', onGesture, { passive: true });
  window.addEventListener('touchstart', onGesture, { passive: true });
  document.addEventListener('visibilitychange', onVisibility);

  return () => {
    window.removeEventListener('pointerdown', onGesture);
    window.removeEventListener('keydown', onGesture);
    window.removeEventListener('touchstart', onGesture);
    document.removeEventListener('visibilitychange', onVisibility);
    listenersInstalled = false;
  };
}

export function getSoundPreferences(): SoundPreferences {
  return { ...prefs };
}

export function updateSoundPreferences(partial: Partial<SoundPreferences>): void {
  prefs = {
    bgmEnabled: typeof partial.bgmEnabled === 'boolean' ? partial.bgmEnabled : prefs.bgmEnabled,
    sfxEnabled: typeof partial.sfxEnabled === 'boolean' ? partial.sfxEnabled : prefs.sfxEnabled,
    bgmVolume: typeof partial.bgmVolume === 'number' ? clampVolume(partial.bgmVolume, prefs.bgmVolume) : prefs.bgmVolume,
    sfxVolume: typeof partial.sfxVolume === 'number' ? clampVolume(partial.sfxVolume, prefs.sfxVolume) : prefs.sfxVolume,
  };
  savePrefs(prefs);
  if (moveEl) moveEl.volume = prefs.sfxVolume;
  if (!prefs.sfxEnabled || prefs.sfxVolume <= 0) {
    stopMoveSfx();
  }
  syncBgmPlayback();
  notify();
}

export function toggleAllSound(): void {
  audioUnlocked = true;
  const anyEnabled = prefs.bgmEnabled || prefs.sfxEnabled;
  updateSoundPreferences({
    bgmEnabled: !anyEnabled,
    sfxEnabled: !anyEnabled,
  });
}

function playOneShot(kind: 'start' | 'down' | 'up' | 'get'): void {
  if (typeof window === 'undefined') return;
  audioUnlocked = true;
  if (!prefs.sfxEnabled || prefs.sfxVolume <= 0) return;
  const el = getOneShotEl(kind);
  if (!el) return;
  try {
    el.volume = prefs.sfxVolume;
    el.currentTime = 0;
    el.play().catch(() => {});
  } catch {
    // Ignore media playback failures
  }
}

export function playStartSfx(): void {
  playOneShot('start');
}

export function startMoveSfx(): void {
  if (typeof window === 'undefined') return;
  audioUnlocked = true;
  if (!prefs.sfxEnabled || prefs.sfxVolume <= 0) return;
  const el = ensureMoveEl();
  if (!el) return;
  try {
    el.volume = prefs.sfxVolume;
    if (el.paused) {
      el.currentTime = 0;
      el.play().catch(() => {});
    }
  } catch {
    // Ignore media playback failures
  }
}

export function stopMoveSfx(): void {
  if (!moveEl) return;
  try {
    if (!moveEl.paused) {
      moveEl.pause();
    }
    moveEl.currentTime = 0;
  } catch {
    // Ignore media pause failures
  }
}

export function playDownSfx(): void {
  playOneShot('down');
}

export function playUpSfx(): void {
  playOneShot('up');
}

export function playGetSfx(): void {
  playOneShot('get');
}

export function stopAllLoopSfx(): void {
  stopMoveSfx();
}

export function useSoundPreferences() {
  const [state, setState] = useState<SoundPreferences>(() => getSoundPreferences());

  useEffect(() => {
    const listener = (next: SoundPreferences) => setState(next);
    subscribers.add(listener);
    return () => {
      subscribers.delete(listener);
    };
  }, []);

  const setBgmEnabled = useCallback((enabled: boolean) => {
    audioUnlocked = true;
    updateSoundPreferences({ bgmEnabled: enabled });
  }, []);

  const setSfxEnabled = useCallback((enabled: boolean) => {
    audioUnlocked = true;
    updateSoundPreferences({ sfxEnabled: enabled });
  }, []);

  const setBgmVolume = useCallback((volume: number) => {
    audioUnlocked = true;
    updateSoundPreferences({ bgmVolume: volume, bgmEnabled: volume > 0 ? true : prefs.bgmEnabled });
  }, []);

  const setSfxVolume = useCallback((volume: number) => {
    audioUnlocked = true;
    updateSoundPreferences({ sfxVolume: volume, sfxEnabled: volume > 0 ? true : prefs.sfxEnabled });
  }, []);

  return {
    prefs: state,
    setBgmEnabled,
    setSfxEnabled,
    setBgmVolume,
    setSfxVolume,
    toggleAllSound,
  };
}
