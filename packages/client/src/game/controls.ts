/** Local control preferences (per browser). A rebinding UI comes with the polish milestone. */

const KEYS_KEY = 'gandaland.abilityKeys';
const QUICK_CAST_KEY = 'gandaland.quickCast';

export const DEFAULT_ABILITY_KEYS = ['q', 'w', 'e', 'r', 'd', 'f'] as const;

/** Hotkey per ability slot (index 0 = first slot). */
export function abilityKeys(): string[] {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(KEYS_KEY) ?? 'null');
    if (
      Array.isArray(raw) &&
      raw.length === DEFAULT_ABILITY_KEYS.length &&
      raw.every((k) => typeof k === 'string' && k.length > 0 && k.length <= 12)
    ) {
      return raw.map((k: string) => k.toLowerCase());
    }
  } catch {
    // fall through to defaults
  }
  return [...DEFAULT_ABILITY_KEYS];
}

export function setAbilityKeys(keys: string[]): void {
  localStorage.setItem(KEYS_KEY, JSON.stringify(keys));
}

/** Quick cast: pressing the key casts at the cursor immediately (no left-click). */
export function quickCast(): boolean {
  return localStorage.getItem(QUICK_CAST_KEY) === '1';
}

export function setQuickCast(on: boolean): void {
  localStorage.setItem(QUICK_CAST_KEY, on ? '1' : '0');
}
