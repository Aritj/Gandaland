import { defineAbility, type BaseAbilityStats } from '@gandaland/engine';

export interface BlinkStats extends BaseAbilityStats {
  range: number;
}

/** Teleport to a point within range. Cancels any knockback you were flying with. */
export const blink = defineAbility<BlinkStats>({
  id: 'blink',
  name: 'Blink',
  description: 'Teleport to a nearby point. Cancels any knockback you are flying with.',
  icon: '✨',
  color: 0xa78bfa,
  targeting: 'point',
  cost: 0, // everyone starts with it
  upgradeCosts: [6, 8, 10, 12],
  levels: [
    { cooldown: 9, range: 360 },
    { cooldown: 8.5, range: 390 },
    { cooldown: 8, range: 420 },
    { cooldown: 7.5, range: 450 },
    { cooldown: 7, range: 480 },
  ],
  onCast({ world, caster }, target) {
    if (target.kind !== 'point') return;
    const from = { ...caster.pos };
    world.teleport(caster, target.point);
    caster.knockbackVel = { x: 0, y: 0 };
    world.emitEffect({ kind: 'blink', pos: from, to: { ...caster.pos }, teamId: caster.teamId });
  },
  describe: (s) => [`Range ${s.range}`, `Cooldown ${s.cooldown}s`],
});
