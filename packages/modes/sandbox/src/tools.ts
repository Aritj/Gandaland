/**
 * Sandbox testing tools: client → server messages (inside the core `modeMessage` envelope)
 * and the per-player state, shared by the match (server) and the panel (client).
 */

export const SANDBOX_MESSAGES = {
  /** { ability, level }: set one of your spells to a level; 0 removes it. */
  setLevel: 'sandbox.setLevel',
  /** { on }: your spells have no cooldowns. */
  freeSpells: 'sandbox.freeSpells',
  /** { x, y }: place a practice dummy. */
  placeDummy: 'sandbox.placeDummy',
  /** { x, y }: remove the dummy at (or nearest to) that point. */
  removeDummy: 'sandbox.removeDummy',
  clearDummies: 'sandbox.clearDummies',
} as const;

export const SANDBOX_LIMITS = {
  maxDummies: 24,
  /** Spell slots (Q W E R D F). */
  maxSlots: 6,
  /** How far from a dummy's edge a remove click still counts. */
  removeReach: 30,
} as const;

export interface SandboxState {
  /** Seconds until you respawn, while dead. */
  respawnIn: number | null;
  freeSpells: boolean;
  dummies: number;
}

const record = (p: unknown): Record<string, unknown> | null =>
  typeof p === 'object' && p !== null && !Array.isArray(p) ? (p as Record<string, unknown>) : null;

const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

export function parseSetLevel(payload: unknown): { ability: string; level: number } | null {
  const p = record(payload);
  if (!p || typeof p.ability !== 'string' || p.ability.length > 64) return null;
  return typeof p.level === 'number' && Number.isInteger(p.level)
    ? { ability: p.ability, level: p.level }
    : null;
}

export function parseToggle(payload: unknown): { on: boolean } | null {
  const p = record(payload);
  return p && typeof p.on === 'boolean' ? { on: p.on } : null;
}

export function parsePoint(payload: unknown): { x: number; y: number } | null {
  const p = record(payload);
  return p && finite(p.x) && finite(p.y) ? { x: p.x, y: p.y } : null;
}
