import { STATUS_TAGS, defineAbility, type BaseAbilityStats } from '@gandaland/engine';

export interface InvisibilityStats extends BaseAbilityStats {
  duration: number;
}

/**
 * Vanish from enemy view. The server stops sending your position to enemies (allies see you
 * faded). Casting anything breaks it.
 */
export const invisibility = defineAbility<InvisibilityStats>({
  id: 'invisibility',
  name: 'Invisibility',
  description: 'Vanish from enemy sight until it wears off or you cast a spell.',
  icon: '👻',
  color: 0x94a3b8,
  targeting: 'self',
  cost: 12,
  upgradeCosts: [6, 8, 10, 12],
  levels: [
    { cooldown: 16, duration: 3 },
    { cooldown: 15, duration: 3.5 },
    { cooldown: 14, duration: 4 },
    { cooldown: 13, duration: 4.5 },
    { cooldown: 12, duration: 5 },
  ],
  onCast({ world, caster }, _target, s) {
    // Effect first: it's emitted while the caster is still visible.
    world.emitEffect({ kind: 'vanish', pos: { ...caster.pos }, radius: caster.radius });
    world.addStatus(caster, {
      id: 'invisibility',
      duration: s.duration,
      source: caster,
      tags: [STATUS_TAGS.hidden],
      breaksOnCast: true,
      color: 0xe2e8f0,
    });
  },
  describe: (s) => [`Duration ${s.duration}s`, `Cooldown ${s.cooldown}s`],
});
