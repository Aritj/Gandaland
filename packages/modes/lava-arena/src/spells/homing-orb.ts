import {
  add,
  angleOf,
  defineAbility,
  distance,
  fromAngle,
  normalize,
  scale,
  sub,
  type BaseAbilityStats,
  type Unit,
} from '@gandaland/engine';
import { structureDamage } from './structures.js';

export interface HomingOrbStats extends BaseAbilityStats {
  speed: number;
  /** Seconds it flies before fizzling. */
  lifetime: number;
  /** Radians per second it can turn. */
  turnRate: number;
  /** How far away it notices enemies. */
  seek: number;
  damage: number;
  knockback: number;
}

/** A slow orb that steers toward the nearest visible enemy. */
export const homingOrb = defineAbility<HomingOrbStats>({
  id: 'homing-orb',
  name: 'Homing Orb',
  description: 'Release a slow orb that curves toward the nearest enemy it can see.',
  icon: '🔮',
  color: 0xc084fc,
  targeting: 'direction',
  cost: 12,
  upgradeCosts: [6, 8, 10, 12],
  levels: [
    { cooldown: 9, speed: 400, lifetime: 3, turnRate: 2.4, seek: 550, damage: 8, knockback: 960 },
    {
      cooldown: 8.5,
      speed: 420,
      lifetime: 3.2,
      turnRate: 2.6,
      seek: 575,
      damage: 9,
      knockback: 1040,
    },
    {
      cooldown: 8,
      speed: 440,
      lifetime: 3.4,
      turnRate: 2.9,
      seek: 600,
      damage: 10,
      knockback: 1120,
    },
    {
      cooldown: 7.5,
      speed: 460,
      lifetime: 3.6,
      turnRate: 3.1,
      seek: 625,
      damage: 11,
      knockback: 1200,
    },
    {
      cooldown: 7,
      speed: 480,
      lifetime: 3.8,
      turnRate: 3.4,
      seek: 650,
      damage: 12,
      knockback: 1280,
    },
  ],
  onCast({ world, caster, abilityId, cause }, target, s) {
    if (target.kind !== 'direction') return;
    world.spawnProjectile({
      owner: caster,
      abilityId,
      renderKey: 'homing-orb',
      pos: add(caster.pos, scale(target.dir, caster.radius + 16)),
      vel: scale(target.dir, s.speed),
      radius: 12,
      lifetime: s.lifetime,
      structureDamage: structureDamage(s.damage),
      hooks: {
        onUpdate(w, self, dt) {
          let best: Unit | null = null;
          let bestDist = s.seek;
          for (const u of w.units()) {
            if (!u.alive || u.id === self.ownerId || !w.isEnemy(self, u) || w.isHidden(u)) continue;
            const d = distance(u.pos, self.pos);
            if (d < bestDist) [best, bestDist] = [u, d];
          }
          if (!best) return;
          const heading = angleOf(self.vel);
          let turn = angleOf(sub(best.pos, self.pos)) - heading;
          while (turn > Math.PI) turn -= Math.PI * 2;
          while (turn < -Math.PI) turn += Math.PI * 2;
          const max = s.turnRate * dt;
          self.vel = fromAngle(heading + Math.max(-max, Math.min(max, turn)), s.speed);
        },
        onHitUnit(w, self, unit) {
          const source = w.projectileOwner(self) ?? self;
          w.dealDamage(unit, s.damage, { source, cause });
          w.applyKnockback(unit, scale(normalize(self.vel), s.knockback), { source, cause });
          w.emitEffect({ kind: 'orb-burst', pos: { ...self.pos }, radius: 34 });
          return 'destroy';
        },
        onExpire(w, self) {
          w.emitEffect({ kind: 'orb-burst', pos: { ...self.pos }, radius: 16 });
        },
      },
    });
  },
  describe: (s) => [
    `Damage ${s.damage}`,
    `Knockback ${s.knockback}`,
    `Turn rate ${s.turnRate}`,
    `Cooldown ${s.cooldown}s`,
  ],
});
