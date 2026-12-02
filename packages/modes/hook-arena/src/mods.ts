/**
 * Modifier keys the hook reads with `world.mod(caster, key)`. Upgrades put them in a brute's
 * `bonuses`, items in their `mods`, runes in their statuses' `mods`; the hook just adds them up.
 */
export const HOOK_MOD = {
  /** Extra speed, size, range and damage over the level-1 hook (upgrades). */
  speed: 'hookSpeed',
  size: 'hookRadius',
  range: 'hookRange',
  damage: 'hookDamage',
  /** Speed multiplier: 0.3 = 30% faster. */
  speedPct: 'hookSpeedPct',
  /** Extra damage for each time the hook bounced before it caught someone. */
  damagePerBounce: 'hookDamagePerBounce',
  /** Share of the hook's damage that heals you. */
  lifesteal: 'hookLifesteal',
  /** Damage per unit of distance an enemy is dragged. */
  rend: 'hookRend',
  /** Extra damage per point of your move speed. */
  speedDamage: 'hookSpeedDamage',
  /** Damage per second of the fire the hook leaves behind. */
  fireTrail: 'hookFireTrail',
  /** Damage of the lightning a catch calls down. */
  thunder: 'hookThunder',
  /** Damage of the dynamite the next hook carries. */
  dynamite: 'hookDynamite',
} as const;
