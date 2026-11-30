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
 * Click a boulder or pillar instead and it's a grappling hook: only you are pulled in (and the
 * rope snaps if the boulder breaks).
 */
export const tether = defineAbility<TetherStats>({
  id: 'tether',
  name: 'Tether',
  description:
    'Click a player: an elastic rope ties you together and pulls the two of you in. Click a boulder or pillar to pull yourself to it.',
  icon: '🪢',
  color: 0xd97706,
  targeting: 'unit',
  targetsObstacles: true,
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
    if (target.kind === 'obstacle') return true;
    // Pulling someone counts as knockback for friendly-fire purposes.
    return target.kind === 'unit' && world.canAffect(caster, target.unit, 'knockback');
  },
  onCast({ world, caster, abilityId, cause }, target, s) {
    if (target.kind !== 'unit' && target.kind !== 'obstacle') return;
    const other = target.kind === 'unit' ? target.unit : target.obstacle;
    // If the rope drags them into the lava, it's your kill.
    if (target.kind === 'unit') world.creditHit(target.unit, caster, cause);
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
          const b = w.get(link.b);
          if (!a || !b) return;
          // An obstacle doesn't budge: measure the rope from its surface and pull only you.
          const anchored = b.kind === 'obstacle';
          const stretch = distance(a.pos, b.pos) - s.length - (anchored ? b.radius : 0);
          if (stretch <= 0) return;
          const dir = normalize(sub(b.pos, a.pos));
          const pull = s.strength * stretch * dt;
          // The caster is pulled toward the target and a player target toward the caster.
          w.applyKnockback(a, scale(dir, pull), { source: a, cause });
          if (b.kind === 'unit') w.applyKnockback(b, scale(dir, -pull), { source: a, cause });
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
