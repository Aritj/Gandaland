import { add, defineAbility, scale, type BaseAbilityStats } from '@gandaland/engine';
import { structureDamage } from './structures.js';

export interface LightningStats extends BaseAbilityStats {
  range: number;
  damage: number;
  knockback: number;
}

/** Instant bolt along a line: hits the first enemy in its path. Pillars stop it. */
export const lightning = defineAbility<LightningStats>({
  id: 'lightning',
  name: 'Lightning',
  description: 'An instant bolt that strikes the first enemy in a line. No dodging this one.',
  icon: '⚡',
  color: 0xfde047,
  targeting: 'direction',
  cost: 14,
  upgradeCosts: [7, 9, 11, 13],
  levels: [
    { cooldown: 8, range: 520, damage: 10, knockback: 840 },
    { cooldown: 7.5, range: 570, damage: 11, knockback: 940 },
    { cooldown: 7, range: 620, damage: 13, knockback: 1040 },
    { cooldown: 6.5, range: 670, damage: 14, knockback: 1140 },
    { cooldown: 6, range: 720, damage: 16, knockback: 1240 },
  ],
  onCast({ world, caster, cause }, target, s) {
    if (target.kind !== 'direction') return;
    const from = add(caster.pos, scale(target.dir, caster.radius + 2));
    const to = add(caster.pos, scale(target.dir, s.range));
    // Same rule as projectiles: allies only block it when friendly fire says spells collide.
    const hit = world.traceLine(
      from,
      to,
      4,
      (u) =>
        u.id !== caster.id && (world.isEnemy(caster, u) || world.canAffect(caster, u, 'collide')),
    );
    if (hit?.unit) {
      world.dealDamage(hit.unit, s.damage, { source: caster, cause });
      world.applyKnockback(hit.unit, scale(target.dir, s.knockback), { source: caster, cause });
    } else if (hit?.obstacle) {
      world.damageObstacle(hit.obstacle, structureDamage(s.damage));
    }
    world.emitEffect({ kind: 'lightning', pos: from, to: hit?.point ?? to });
  },
  describe: (s) => [
    `Damage ${s.damage}`,
    `Knockback ${s.knockback}`,
    `Range ${s.range}`,
    `Cooldown ${s.cooldown}s`,
  ],
});
