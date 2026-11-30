import { defineAbility, type BaseAbilityStats } from '@gandaland/engine';

export interface SwapStats extends BaseAbilityStats {
  /** How far away the player you click can be. */
  range: number;
}

/**
 * Click a player: you instantly trade places and momentum with them. Flying toward the lava?
 * Swap with someone, and now they're the one flying (and it's your kill if they fall in).
 */
export const swap = defineAbility<SwapStats>({
  id: 'swap',
  name: 'Swap',
  description:
    'Click a player: you trade places and momentum with them. If you were flying into the lava, now they are.',
  icon: '🔄',
  color: 0x2dd4bf,
  targeting: 'unit',
  cost: 12,
  upgradeCosts: [6, 8, 10, 12],
  levels: [
    { cooldown: 12, range: 450 },
    { cooldown: 11, range: 500 },
    { cooldown: 10, range: 550 },
    { cooldown: 9, range: 600 },
    { cooldown: 8, range: 650 },
  ],
  canCast({ world, caster }, target) {
    // Moving someone counts as knockback for friendly-fire purposes.
    return target.kind === 'unit' && world.canAffect(caster, target.unit, 'knockback');
  },
  onCast({ world, caster, cause }, target) {
    if (target.kind !== 'unit') return;
    const other = target.unit;
    const from = { ...caster.pos };
    const casterMomentum = { ...caster.knockbackVel };
    world.teleport(caster, other.pos);
    world.teleport(other, from);
    caster.knockbackVel = { ...other.knockbackVel };
    other.knockbackVel = casterMomentum;
    world.creditHit(other, caster, cause); // if they fall into the lava, it's your kill
    world.emitEffect({ kind: 'swap', pos: from, to: { ...caster.pos } });
  },
  describe: (s) => [`Range ${s.range}`, `Cooldown ${s.cooldown}s`],
});
