import { distance, fromAngle, normalize, scale, sub, type AbilityContext } from '@gandaland/engine';

export interface BlastStats {
  radius: number;
  /** Knockback at the center; falls off toward the edge. */
  knockback: number;
  damage: number;
}

/**
 * Throw every other unit within `radius` of the caster outward (Shout, Shockwave). Knockback
 * falls off linearly to `1 - edgeFalloff` of full strength at the edge. Friendly fire rules
 * are applied inside applyKnockback / dealDamage.
 */
export function radialBlast(
  { world, caster, cause }: AbilityContext,
  s: BlastStats,
  edgeFalloff = 0.4,
): void {
  for (const unit of world.unitsInRadius(caster.pos, s.radius)) {
    if (unit === caster) continue;
    const d = distance(unit.pos, caster.pos);
    const dir =
      d > 1 ? normalize(sub(unit.pos, caster.pos)) : fromAngle(world.rng.range(0, Math.PI * 2));
    const falloff = 1 - edgeFalloff * Math.min(1, d / s.radius);
    world.applyKnockback(unit, scale(dir, s.knockback * falloff), { source: caster, cause });
    if (s.damage > 0) world.dealDamage(unit, s.damage, { source: caster, cause });
  }
}

export const describeBlast = (s: BlastStats & { cooldown: number }): string[] => [
  `Radius ${s.radius}`,
  `Knockback ${s.knockback}`,
  `Damage ${s.damage}`,
  `Cooldown ${s.cooldown}s`,
];
