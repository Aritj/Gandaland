import { add, defineAbility, scale, type BaseAbilityStats } from '@gandaland/engine';

export interface SwapStats extends BaseAbilityStats {
  range: number;
  speed: number;
}

/** A bolt that swaps your position with whoever it hits (if that drops them in lava, it's your kill). */
export const swap = defineAbility<SwapStats>({
  id: 'swap',
  name: 'Swap',
  description: 'Fire a bolt. Whoever it hits trades places with you.',
  icon: '🔄',
  color: 0x2dd4bf,
  targeting: 'direction',
  cost: 12,
  upgradeCosts: [6, 8, 10, 12],
  levels: [
    { cooldown: 12, range: 520, speed: 850 },
    { cooldown: 11, range: 570, speed: 880 },
    { cooldown: 10, range: 620, speed: 910 },
    { cooldown: 9, range: 670, speed: 940 },
    { cooldown: 8, range: 720, speed: 970 },
  ],
  onCast({ world, caster, abilityId, cause }, target, s) {
    if (target.kind !== 'direction') return;
    world.spawnProjectile({
      owner: caster,
      abilityId,
      renderKey: 'swap-bolt',
      pos: add(caster.pos, scale(target.dir, caster.radius + 12)),
      vel: scale(target.dir, s.speed),
      radius: 10,
      lifetime: s.range / s.speed,
      hooks: {
        onHitUnit(w, self, unit) {
          const owner = w.projectileOwner(self);
          if (!owner?.alive) return 'destroy';
          const from = { ...owner.pos };
          w.teleport(owner, unit.pos);
          w.teleport(unit, from);
          w.creditHit(unit, owner, cause);
          w.emitEffect({ kind: 'swap', pos: from, to: { ...owner.pos } });
          return 'destroy';
        },
      },
    });
  },
  describe: (s) => [`Range ${s.range}`, `Cooldown ${s.cooldown}s`],
});
