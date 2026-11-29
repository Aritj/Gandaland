import {
  defineAbility,
  dot,
  normalize,
  scale,
  sub,
  type BaseAbilityStats,
} from '@gandaland/engine';

export interface SpellShieldStats extends BaseAbilityStats {
  duration: number;
}

/**
 * A short-lived shield that reflects enemy projectiles. A reflected projectile becomes the
 * shield owner's: it hits its former owner's team and its kills count for the reflector.
 */
export const spellShield = defineAbility<SpellShieldStats>({
  id: 'spell-shield',
  name: 'Spell Shield',
  description: 'For a moment, enemy projectiles that hit you bounce back, and now they are yours.',
  icon: '🛡️',
  color: 0x22d3ee,
  targeting: 'self',
  cost: 12,
  upgradeCosts: [6, 8, 10, 12],
  levels: [
    { cooldown: 14, duration: 1.2 },
    { cooldown: 13, duration: 1.4 },
    { cooldown: 12, duration: 1.6 },
    { cooldown: 11, duration: 1.8 },
    { cooldown: 10, duration: 2 },
  ],
  onCast({ world, caster }, _target, s) {
    world.addStatus(caster, {
      id: 'spell-shield',
      duration: s.duration,
      source: caster,
      color: 0x22d3ee,
      hooks: {
        interceptProjectile(w, unit, _status, p) {
          if (!w.isEnemy(p, unit)) return false;
          // Mirror the velocity off the shield's surface (only if it's moving inward).
          const n = normalize(sub(p.pos, unit.pos));
          const along = dot(p.vel, n);
          if (along < 0) p.vel = sub(p.vel, scale(n, 2 * along));
          p.ownerId = unit.id;
          p.teamId = unit.teamId;
          p.hitIds.clear();
          p.expiresAt = Math.max(p.expiresAt, w.time + 0.8);
          w.emitEffect({ kind: 'reflect', pos: { ...p.pos }, dir: normalize(p.vel) });
          return true;
        },
      },
    });
    world.emitEffect({ kind: 'shield-up', pos: { ...caster.pos }, radius: caster.radius + 12 });
  },
  describe: (s) => [`Duration ${s.duration}s`, `Cooldown ${s.cooldown}s`],
});
