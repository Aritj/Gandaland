import {
  defineAbility,
  distance,
  normalize,
  scale,
  sub,
  type BaseAbilityStats,
} from '@gandaland/engine';

export interface TetherStats extends BaseAbilityStats {
  /** How far away the player you click can be. */
  range: number;
  /** Seconds the link holds. */
  duration: number;
  /** Rope length: no pull while closer than this. */
  length: number;
  /** Pull per second per unit of stretch (a spring constant). */
  strength: number;
}

/**
 * Click a player: an elastic rope ties you together, and the further apart you are, the harder
 * you're both pulled in. Great for yanking someone off the edge, or for getting yanked yourself.
 */
export const tether = defineAbility<TetherStats>({
  id: 'tether',
  name: 'Tether',
  description: 'Click a player: an elastic rope ties you together and pulls the two of you in.',
  icon: '🪢',
  color: 0xd97706,
  targeting: 'unit',
  cost: 12,
  upgradeCosts: [6, 8, 10, 12],
  levels: [
    { cooldown: 12, range: 550, duration: 2, length: 90, strength: 5 },
    { cooldown: 11.5, range: 600, duration: 2.3, length: 90, strength: 5.5 },
    { cooldown: 11, range: 650, duration: 2.6, length: 90, strength: 6 },
    { cooldown: 10.5, range: 700, duration: 2.9, length: 90, strength: 6.5 },
    { cooldown: 10, range: 750, duration: 3.2, length: 90, strength: 7 },
  ],
  canCast({ world, caster }, target) {
    // Pulling someone counts as knockback for friendly-fire purposes.
    return target.kind === 'unit' && world.canAffect(caster, target.unit, 'knockback');
  },
  onCast({ world, caster, abilityId, cause }, target, s) {
    if (target.kind !== 'unit') return;
    const other = target.unit;
    world.creditHit(other, caster, cause); // if the rope drags them into the lava, your kill
    world.spawnLink({
      owner: caster,
      abilityId,
      renderKey: 'tether-rope',
      a: caster,
      b: other,
      lifetime: s.duration,
      hooks: {
        onTick(w, link, dt) {
          const a = w.getUnit(link.a);
          const b = w.getUnit(link.b);
          if (!a || !b) return;
          const stretch = distance(a.pos, b.pos) - s.length;
          if (stretch <= 0) return;
          const dir = normalize(sub(b.pos, a.pos));
          const pull = s.strength * stretch * dt;
          // The caster is pulled toward the target and the target toward the caster.
          w.applyKnockback(a, scale(dir, pull), { source: a, cause });
          w.applyKnockback(b, scale(dir, -pull), { source: a, cause });
        },
      },
    });
  },
  describe: (s) => [
    `Range ${s.range}`,
    `Duration ${s.duration}s`,
    `Pull ${s.strength}`,
    `Cooldown ${s.cooldown}s`,
  ],
});
