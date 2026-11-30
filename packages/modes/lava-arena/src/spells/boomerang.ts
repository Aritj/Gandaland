import {
  add,
  defineAbility,
  length,
  normalize,
  scale,
  sub,
  type BaseAbilityStats,
  type EntityId,
} from '@gandaland/engine';
import { structureDamage } from './structures.js';

export interface BoomerangStats extends BaseAbilityStats {
  /** How far it flies before turning back. */
  range: number;
  speed: number;
  damage: number;
  knockback: number;
}

/**
 * Flies out, turns around and comes back to whoever owns it, hitting each enemy on the way
 * out and again on the way back. Bouncing off a pillar turns it around early.
 */
export const boomerang = defineAbility<BoomerangStats>({
  id: 'boomerang',
  name: 'Boomerang',
  description: 'Throw a blade that flies out and comes back, hitting enemies both ways.',
  icon: '🪃',
  color: 0x84cc16,
  targeting: 'direction',
  cost: 12,
  upgradeCosts: [6, 8, 10, 12],
  levels: [
    { cooldown: 7, range: 450, speed: 700, damage: 7, knockback: 900 },
    { cooldown: 6.5, range: 500, speed: 720, damage: 8, knockback: 980 },
    { cooldown: 6, range: 550, speed: 740, damage: 9, knockback: 1060 },
    { cooldown: 5.5, range: 600, speed: 760, damage: 10, knockback: 1140 },
    { cooldown: 5, range: 650, speed: 780, damage: 11, knockback: 1220 },
  ],
  onCast({ world, caster, abilityId, cause }, target, s) {
    if (target.kind !== 'direction') return;
    const outbound = s.range / s.speed;
    const turnAt = world.time + outbound;
    let returning = false;
    const turnBack = (hitIds: Set<EntityId>): void => {
      returning = true;
      hitIds.clear(); // everyone can be hit again on the way back
    };
    world.spawnProjectile({
      owner: caster,
      abilityId,
      renderKey: 'boomerang',
      pos: add(caster.pos, scale(target.dir, caster.radius + 14)),
      vel: scale(target.dir, s.speed),
      radius: 13,
      lifetime: outbound * 3.5, // a safety net; normally it's caught
      structureDamage: structureDamage(s.damage),
      hooks: {
        onUpdate(w, self) {
          if (!returning && w.time >= turnAt) turnBack(self.hitIds);
          if (!returning) return;
          // Home in on the owner (a reflected boomerang returns to its new owner).
          const owner = w.projectileOwner(self);
          if (!owner?.alive) return;
          const toOwner = sub(owner.pos, self.pos);
          if (length(toOwner) <= owner.radius + self.radius) {
            w.remove(self.id); // caught
            return;
          }
          self.vel = scale(normalize(toOwner), s.speed * 1.1);
        },
        onHitUnit(w, self, unit) {
          const source = w.projectileOwner(self) ?? self;
          w.dealDamage(unit, s.damage, { source, cause });
          w.applyKnockback(unit, scale(normalize(self.vel), s.knockback), { source, cause });
          w.emitEffect({ kind: 'impact', pos: { ...self.pos }, dir: normalize(self.vel) });
          return 'pass';
        },
        onHitObstacle(_w, self) {
          if (returning) return 'destroy';
          turnBack(self.hitIds);
          return 'pass';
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
