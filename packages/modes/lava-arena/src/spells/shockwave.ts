import {
  distance,
  defineAbility,
  fromAngle,
  normalize,
  scale,
  sub,
  type BaseAbilityStats,
} from '@gandaland/engine';
import { damageObstaclesIn } from './structures.js';

export interface ShockwaveStats extends BaseAbilityStats {
  radius: number;
  /** Knockback at the center; falls off to 70% at the edge. */
  knockback: number;
  damage: number;
}

/** Quick, short-range blast around the caster that throws anyone close by hard outward. */
export const shockwave = defineAbility<ShockwaveStats>({
  id: 'shockwave',
  name: 'Shockwave',
  description: 'A quick blast around you that throws anyone close by hard outward.',
  icon: '💥',
  color: 0x38bdf8,
  targeting: 'self',
  cost: 0, // everyone starts with it
  upgradeCosts: [5, 7, 9, 11],
  levels: [
    { cooldown: 5, radius: 130, knockback: 1900, damage: 4 },
    { cooldown: 4.6, radius: 140, knockback: 2000, damage: 5 },
    { cooldown: 4.2, radius: 150, knockback: 2100, damage: 6 },
    { cooldown: 3.8, radius: 160, knockback: 2200, damage: 7 },
    { cooldown: 3.5, radius: 170, knockback: 2300, damage: 8 },
  ],
  onCast({ world, caster, cause }, _target, s) {
    for (const unit of world.unitsInRadius(caster.pos, s.radius)) {
      if (unit === caster) continue;
      const d = distance(unit.pos, caster.pos);
      const dir =
        d > 1 ? normalize(sub(unit.pos, caster.pos)) : fromAngle(world.rng.range(0, Math.PI * 2));
      const falloff = 1 - 0.3 * Math.min(1, d / s.radius);
      // Friendly fire rules are applied inside applyKnockback / dealDamage.
      world.applyKnockback(unit, scale(dir, s.knockback * falloff), { source: caster, cause });
      world.dealDamage(unit, s.damage, { source: caster, cause });
    }
    damageObstaclesIn(world, caster.pos, s.radius, s.damage);
    world.emitEffect({ kind: 'shockwave', pos: { ...caster.pos }, radius: s.radius });
  },
  describe: (s) => [
    `Radius ${s.radius}`,
    `Knockback ${s.knockback}`,
    `Damage ${s.damage}`,
    `Cooldown ${s.cooldown}s`,
  ],
});
