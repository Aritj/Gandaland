/** Local control preferences (per browser), editable in the Controls dialog. */

const KEYS_KEY = 'gandaland.abilityKeys';
const ITEM_KEYS_KEY = 'gandaland.itemKeys';
const QUICK_CAST_KEY = 'gandaland.quickCast';
const CHANGED_EVENT = 'gandaland:controls';

export const DEFAULT_ABILITY_KEYS = ['q', 'w', 'e', 'r', 'd', 'f'] as const;
/** Inventory slots, in modes with items. */
export const DEFAULT_ITEM_KEYS = ['1', '2', '3', '4', '5', '6'] as const;

/** Keys the game already uses for something else (lowercase `KeyboardEvent.key` values). */
export const RESERVED_KEYS: ReadonlySet<string> = new Set([
  'escape',
  'tab',
  's',
  'h',
  'b',
  'f3',
  'enter',
  ' ',
  'shift',
  'control',
  'alt',
  'meta',
  'capslock',
]);

function loadKeys(storageKey: string, defaults: readonly string[]): string[] {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(storageKey) ?? 'null');
    if (
      Array.isArray(raw) &&
      raw.length === defaults.length &&
      raw.every((k) => typeof k === 'string' && k.length > 0 && k.length <= 12)
    ) {
      return raw.map((k: string) => k.toLowerCase());
    }
  } catch {
    // fall through to defaults
  }
  return [...defaults];
}

/** Hotkey per ability slot (index 0 = first slot), as lowercase `KeyboardEvent.key` values. */
export function abilityKeys(): string[] {
  return loadKeys(KEYS_KEY, DEFAULT_ABILITY_KEYS);
}

export function setAbilityKeys(keys: string[]): void {
  localStorage.setItem(KEYS_KEY, JSON.stringify(keys));
  window.dispatchEvent(new Event(CHANGED_EVENT));
}

/** Hotkey per inventory slot. */
export function itemKeys(): string[] {
  return loadKeys(ITEM_KEYS_KEY, DEFAULT_ITEM_KEYS);
}

export function setItemKeys(keys: string[]): void {
  localStorage.setItem(ITEM_KEYS_KEY, JSON.stringify(keys));
  window.dispatchEvent(new Event(CHANGED_EVENT));
}

/** Quick cast: pressing the key casts at the cursor immediately (no left-click). */
export function quickCast(): boolean {
  return localStorage.getItem(QUICK_CAST_KEY) === '1';
}

export function setQuickCast(on: boolean): void {
  localStorage.setItem(QUICK_CAST_KEY, on ? '1' : '0');
  window.dispatchEvent(new Event(CHANGED_EVENT));
}

export type SoundChannel = 'announcer' | 'effects';
const VOLUME_DEFAULTS: Record<SoundChannel, number> = { announcer: 0.8, effects: 0.5 };

/** Volume 0..1 for a sound channel. */
export function soundVolume(channel: SoundChannel): number {
  const raw = Number(localStorage.getItem(`gandaland.volume.${channel}`));
  const stored = localStorage.getItem(`gandaland.volume.${channel}`);
  return stored !== null && Number.isFinite(raw)
    ? Math.min(1, Math.max(0, raw))
    : VOLUME_DEFAULTS[channel];
}

export function setSoundVolume(channel: SoundChannel, volume: number): void {
  localStorage.setItem(`gandaland.volume.${channel}`, String(Math.min(1, Math.max(0, volume))));
  window.dispatchEvent(new Event(CHANGED_EVENT));
}

/** Run `fn` whenever keys or quick cast change (e.g. a running match). Returns unsubscribe. */
export function onControlsChanged(fn: () => void): () => void {
  window.addEventListener(CHANGED_EVENT, fn);
  return () => window.removeEventListener(CHANGED_EVENT, fn);
}

/** How a key is shown: "Q", "1", "ArrowUp" → "↑", "PageDown". */
export function keyLabel(key: string): string {
  const arrows: Record<string, string> = {
    arrowup: '↑',
    arrowdown: '↓',
    arrowleft: '←',
    arrowright: '→',
  };
  if (arrows[key]) return arrows[key];
  return key.length === 1 ? key.toUpperCase() : key.charAt(0).toUpperCase() + key.slice(1);
}
