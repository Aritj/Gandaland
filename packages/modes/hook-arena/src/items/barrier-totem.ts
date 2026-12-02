import { defineItem, type BaseItemStats } from '@gandaland/engine';

interface BarrierStats extends BaseItemStats {
  cooldown: number;
  range: number;
  radius: number;
  seconds: number;
}

/** Raise a stone barrier that blocks the way and that hooks bounce off. */
export const barrierTotem = defineItem<BarrierStats>({
  id: 'barrier-totem',
  name: 'Barrier Totem',
  description:
    'Raise a stone barrier for a few seconds. Hooks bounce off it, so it blocks or banks them.',
  icon: '🗿',
  color: 0xa78bfa,
  cost: 90,
  upgradeCosts: [60, 90],
  targeting: 'point',
  levels: [
    { cooldown: 16, range: 450, radius: 26, seconds: 8 },
    { cooldown: 13, range: 450, radius: 30, seconds: 10 },
    { cooldown: 10, range: 450, radius: 34, seconds: 12 },
  ],
  onUse({ world, caster, itemId }, target, s) {
    if (target.kind !== 'point') return;
    const barrier = world.spawnObstacle({
      pos: target.point,
      radius: s.radius,
      color: '#8b7fb8',
      renderKey: 'barrier',
    });
    world.emitEffect({ kind: 'barrier-up', pos: target.point, radius: s.radius });
    // The barrier crumbles when this (invisible) timer runs out.
    world.spawnZone({
      owner: caster,
      abilityId: itemId,
      pos: target.point,
      radius: 0,
      lifetime: s.seconds,
      renderKey: 'none',
      hooks: {
        onExpire(w) {
          w.remove(barrier.id);
          w.emitEffect({ kind: 'barrier-down', pos: barrier.pos, radius: barrier.radius });
        },
      },
    });
  },
  describe: (s) => [
    `Lasts ${s.seconds}s`,
    `Size ${s.radius}`,
    `Range ${s.range}`,
    `Cooldown ${s.cooldown}s`,
  ],
});
