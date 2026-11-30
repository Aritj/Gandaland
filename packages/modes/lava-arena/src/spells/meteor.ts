import {
  defineAbility,
  distance,
  fromAngle,
  normalize,
  scale,
  sub,
  type BaseAbilityStats,
} from '@gandaland/engine';
import { damageObstaclesIn } from './structures.js';

export interface MeteorStats extends BaseAbilityStats {
  radius: number;
  /** Seconds between the warning marker appearing and the impact. */
  delay: number;
  damage: number;
  knockback: number;
}

/**
 * Delayed area blast anywhere on the map (no range limit): a warning marker appears, then the
 * meteor lands and throws everyone under it outward.
 */
export const meteor = defineAbility<MeteorStats>({
  id: 'meteor',
  name: 'Meteor',
  description:
    'Call a meteor down anywhere on the map. After a short warning it lands, hurling everyone caught under it outward.',
  icon: '☄️',
  color: 0xef4444,
  targeting: 'point', // no `range` in the stats: castable anywhere
  cost: 14,
  upgradeCosts: [7, 9, 11, 13],
  levels: [
    { cooldown: 12, radius: 110, delay: 1.3, damage: 14, knockback: 1640 },
    { cooldown: 11.5, radius: 120, delay: 1.25, damage: 16, knockback: 1740 },
    { cooldown: 11, radius: 130, delay: 1.2, damage: 18, knockback: 1840 },
    { cooldown: 10.5, radius: 140, delay: 1.15, damage: 20, knockback: 1940 },
    { cooldown: 10, radius: 150, delay: 1.1, damage: 22, knockback: 2040 },
  ],
  onCast({ world, caster, abilityId, cause }, target, s) {
    if (target.kind !== 'point') return;
    const { width, height } = world.map.size;
    world.spawnZone({
      owner: caster,
      abilityId,
      renderKey: 'meteor-marker',
      pos: {
        x: Math.min(Math.max(target.point.x, 0), width),
        y: Math.min(Math.max(target.point.y, 0), height),
      },
      radius: s.radius,
      lifetime: s.delay,
      hooks: {
        onExpire(w, zone) {
          const source = w.getUnit(caster.id) ?? null; // null if the caster left the match
          for (const unit of w.unitsInRadius(zone.pos, zone.radius)) {
            if (unit.id === caster.id) continue;
            const d = distance(unit.pos, zone.pos);
            const dir =
              d > 1 ? normalize(sub(unit.pos, zone.pos)) : fromAngle(w.rng.range(0, Math.PI * 2));
            const falloff = 1 - 0.35 * Math.min(1, d / zone.radius);
            w.applyKnockback(unit, scale(dir, s.knockback * falloff), { source, cause });
            w.dealDamage(unit, s.damage, { source, cause });
          }
          damageObstaclesIn(w, zone.pos, zone.radius, s.damage);
          w.emitEffect({ kind: 'meteor', pos: { ...zone.pos }, radius: zone.radius });
        },
      },
    });
  },
  describe: (s) => [
    `Radius ${s.radius}`,
    `Damage ${s.damage}`,
    `Knockback ${s.knockback}`,
    `Delay ${s.delay}s`,
    `Cooldown ${s.cooldown}s`,
  ],
});
