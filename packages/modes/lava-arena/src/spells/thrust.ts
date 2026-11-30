import { defineAbility, lerp, scale, type BaseAbilityStats } from '@gandaland/engine';

export interface ThrustStats extends BaseAbilityStats {
  /** Dash distance. */
  range: number;
  speed: number;
  damage: number;
  knockback: number;
}

/** Dash forward. The first enemy you run into is knocked back hard and the dash ends. */
export const thrust = defineAbility<ThrustStats>({
  id: 'thrust',
  name: 'Thrust',
  description: 'Dash forward. Ram an enemy to knock them back hard.',
  icon: '🐏',
  color: 0xf43f5e,
  targeting: 'direction',
  cost: 12,
  upgradeCosts: [6, 8, 10, 12],
  levels: [
    { cooldown: 8, range: 300, speed: 900, damage: 6, knockback: 1600 },
    { cooldown: 7.5, range: 330, speed: 950, damage: 7, knockback: 1750 },
    { cooldown: 7, range: 360, speed: 1000, damage: 8, knockback: 1900 },
    { cooldown: 6.5, range: 390, speed: 1050, damage: 9, knockback: 2050 },
    { cooldown: 6, range: 420, speed: 1100, damage: 10, knockback: 2200 },
  ],
  onCast({ world, caster, cause }, target, s) {
    if (target.kind !== 'direction') return;
    const dir = target.dir;
    caster.moveTarget = null;
    world.addStatus(caster, {
      id: 'thrust',
      duration: s.range / s.speed,
      source: caster,
      tags: ['dashing'],
      color: 0xf43f5e,
      hooks: {
        onTick(w, unit) {
          // Moving by knockback velocity means walking is suppressed while dashing.
          unit.knockbackVel = scale(dir, s.speed);
          for (const other of w.unitsInRadius(unit.pos, unit.radius + 8)) {
            if (other === unit) continue;
            if (!w.isEnemy(unit, other) && !w.canAffect(unit, other, 'collide')) continue;
            w.applyKnockback(other, scale(dir, s.knockback), { source: unit, cause });
            w.dealDamage(other, s.damage, { source: unit, cause });
            w.emitEffect({ kind: 'impact', pos: lerp(unit.pos, other.pos, 0.5), dir });
            w.removeStatus(unit, 'thrust');
            return;
          }
        },
        onRemove(_w, unit, _status, reason) {
          if (reason !== 'death') unit.knockbackVel = scale(unit.knockbackVel, 0.2);
        },
      },
    });
  },
  describe: (s) => [
    `Distance ${s.range}`,
    `Damage ${s.damage}`,
    `Knockback ${s.knockback}`,
    `Cooldown ${s.cooldown}s`,
  ],
});
