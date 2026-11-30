import { add, defineAbility, normalize, scale, type BaseAbilityStats } from '@gandaland/engine';
import { structureDamage } from './structures.js';

export interface FireballStats extends BaseAbilityStats {
  damage: number;
  knockback: number;
  speed: number;
  range: number;
  radius: number;
}

/**
 * Skillshot. Explodes on the first thing it touches: an enemy (damage + knockback), an
 * obstacle, or another projectile (both are destroyed).
 */
export const fireball = defineAbility<FireballStats>({
  id: 'fireball',
  name: 'Fireball',
  description:
    'Hurl a ball of fire that explodes on the first thing it touches, knocking enemies back.',
  icon: '🔥',
  color: 0xf97316,
  targeting: 'direction',
  cost: 0, // everyone starts with it
  upgradeCosts: [6, 8, 10, 12],
  // Short range at first: you have to walk into danger. Upgrades mostly buy reach.
  levels: [
    { cooldown: 6, damage: 5, knockback: 1000, speed: 720, range: 500, radius: 10 },
    { cooldown: 5, damage: 10, knockback: 1200, speed: 750, range: 580, radius: 11 },
    { cooldown: 4, damage: 15, knockback: 1400, speed: 780, range: 660, radius: 12 },
    { cooldown: 3, damage: 20, knockback: 1600, speed: 810, range: 740, radius: 13 },
    { cooldown: 2, damage: 25, knockback: 1800, speed: 840, range: 820, radius: 14 },
  ],
  onCast({ world, caster, abilityId, cause }, target, s) {
    if (target.kind !== 'direction') return;
    world.spawnProjectile({
      owner: caster,
      abilityId,
      renderKey: 'fireball',
      pos: add(caster.pos, scale(target.dir, caster.radius + s.radius + 2)),
      vel: scale(target.dir, s.speed),
      radius: s.radius,
      lifetime: s.range / s.speed,
      structureDamage: structureDamage(s.damage),
      hooks: {
        onHitUnit(w, self, unit) {
          const source = w.projectileOwner(self) ?? self;
          w.dealDamage(unit, s.damage, { source, cause });
          w.applyKnockback(unit, scale(normalize(self.vel), s.knockback), { source, cause });
          w.emitEffect({ kind: 'explosion', pos: self.pos, radius: 36 });
          return 'destroy';
        },
        onHitObstacle(w, self) {
          w.emitEffect({ kind: 'explosion', pos: self.pos, radius: 24 });
          return 'destroy';
        },
        onHitProjectile(w, self) {
          w.emitEffect({ kind: 'explosion', pos: self.pos, radius: 24 });
          return 'destroy';
        },
        onExpire(w, self) {
          w.emitEffect({ kind: 'fizzle', pos: self.pos, radius: 14 });
        },
      },
    });
  },
  describe: (s) => [
    `Damage ${s.damage}`,
    `Knockback ${s.knockback}`,
    `Range ${s.range}`,
    `Cooldown ${s.cooldown}s`,
  ],
});
