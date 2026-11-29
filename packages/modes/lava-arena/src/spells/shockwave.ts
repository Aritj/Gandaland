import {
  distance,
  defineAbility,
  fromAngle,
  normalize,
  scale,
  sub,
  type BaseAbilityStats,
} from '@gandaland/engine';

export interface ShockwaveStats extends BaseAbilityStats {
  radius: number;
  /** Knockback at the center; falls off to 60% at the edge. */
  knockback: number;
  damage: number;
}

/** Instant blast around the caster that throws nearby units outward. */
export const shockwave = defineAbility<ShockwaveStats>({
  id: 'shockwave',
  name: 'Shockwave',
  description: 'Release a blast around you that throws nearby enemies outward.',
  icon: '💥',
  color: 0x38bdf8,
  targeting: 'self',
  cost: 12,
  upgradeCosts: [6, 8, 10, 12],
  levels: [
    { cooldown: 11, radius: 200, knockback: 760, damage: 5 },
    { cooldown: 10.5, radius: 215, knockback: 820, damage: 6 },
    { cooldown: 10, radius: 230, knockback: 880, damage: 7 },
    { cooldown: 9.5, radius: 245, knockback: 940, damage: 8 },
    { cooldown: 9, radius: 260, knockback: 1000, damage: 9 },
  ],
  onCast({ world, caster, cause }, _target, s) {
    for (const unit of world.unitsInRadius(caster.pos, s.radius)) {
      if (unit === caster) continue;
      const d = distance(unit.pos, caster.pos);
      const dir =
        d > 1 ? normalize(sub(unit.pos, caster.pos)) : fromAngle(world.rng.range(0, Math.PI * 2));
      const falloff = 1 - 0.4 * Math.min(1, d / s.radius);
      // Friendly fire rules are applied inside applyKnockback / dealDamage.
      world.applyKnockback(unit, scale(dir, s.knockback * falloff), { source: caster, cause });
      world.dealDamage(unit, s.damage, { source: caster, cause });
    }
    world.emitEffect({ kind: 'shockwave', pos: { ...caster.pos }, radius: s.radius });
  },
  describe: (s) => [
    `Radius ${s.radius}`,
    `Knockback ${s.knockback}`,
    `Damage ${s.damage}`,
    `Cooldown ${s.cooldown}s`,
  ],
});
