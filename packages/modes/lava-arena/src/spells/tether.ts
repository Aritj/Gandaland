import {
  add,
  defineAbility,
  distance,
  normalize,
  scale,
  sub,
  type BaseAbilityStats,
} from '@gandaland/engine';

export interface TetherStats extends BaseAbilityStats {
  range: number;
  speed: number;
  /** Seconds the link holds. */
  duration: number;
  /** Rope length: no pull while closer than this. */
  length: number;
  /** Pull per second per unit of stretch (a spring constant). */
  strength: number;
}

/**
 * A hook that, on hitting an enemy, ties you together with an elastic rope: the further apart
 * you are, the harder you're both pulled in. Great for yanking someone off the edge, or for
 * getting yanked yourself.
 */
export const tether = defineAbility<TetherStats>({
  id: 'tether',
  name: 'Tether',
  description:
    'Throw a hook. If it catches an enemy, an elastic rope pulls the two of you together.',
  icon: '🪢',
  color: 0xd97706,
  targeting: 'direction',
  cost: 12,
  upgradeCosts: [6, 8, 10, 12],
  levels: [
    { cooldown: 12, range: 550, speed: 900, duration: 2, length: 90, strength: 5 },
    { cooldown: 11.5, range: 600, speed: 920, duration: 2.3, length: 90, strength: 5.5 },
    { cooldown: 11, range: 650, speed: 940, duration: 2.6, length: 90, strength: 6 },
    { cooldown: 10.5, range: 700, speed: 960, duration: 2.9, length: 90, strength: 6.5 },
    { cooldown: 10, range: 750, speed: 980, duration: 3.2, length: 90, strength: 7 },
  ],
  onCast({ world, caster, abilityId, cause }, target, s) {
    if (target.kind !== 'direction') return;
    world.spawnProjectile({
      owner: caster,
      abilityId,
      renderKey: 'tether-hook',
      pos: add(caster.pos, scale(target.dir, caster.radius + 12)),
      vel: scale(target.dir, s.speed),
      radius: 10,
      lifetime: s.range / s.speed,
      hooks: {
        onHitUnit(w, self, unit) {
          const owner = w.projectileOwner(self);
          if (!owner?.alive) return 'destroy';
          w.creditHit(unit, owner, cause);
          w.spawnLink({
            owner,
            abilityId,
            renderKey: 'tether-rope',
            a: owner,
            b: unit,
            lifetime: s.duration,
            hooks: {
              onTick(w2, link, dt) {
                const a = w2.getUnit(link.a);
                const b = w2.getUnit(link.b);
                if (!a || !b) return;
                const stretch = distance(a.pos, b.pos) - s.length;
                if (stretch <= 0) return;
                const dir = normalize(sub(b.pos, a.pos));
                const pull = s.strength * stretch * dt;
                // The caster is pulled toward the target and the target toward the caster.
                w2.applyKnockback(a, scale(dir, pull), { source: a, cause });
                w2.applyKnockback(b, scale(dir, -pull), { source: a, cause });
              },
            },
          });
          return 'destroy';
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
