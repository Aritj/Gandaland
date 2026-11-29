import { defineAbility, type BaseAbilityStats } from '@gandaland/engine';
import { describeBlast, radialBlast, type BlastStats } from './blast.js';

export interface ShockwaveStats extends BaseAbilityStats, BlastStats {}

/** Big, slow blast around the caster: the shop's upgrade over Shout. */
export const shockwave = defineAbility<ShockwaveStats>({
  id: 'shockwave',
  name: 'Shockwave',
  description: 'Release a huge blast around you that throws nearby enemies far outward.',
  icon: '💥',
  color: 0x38bdf8,
  targeting: 'self',
  cost: 12,
  upgradeCosts: [6, 8, 10, 12],
  levels: [
    { cooldown: 11, radius: 200, knockback: 760, damage: 5 },
    { cooldown: 10.5, radius: 215, knockback: 820, damage: 6 },
    { cooldown: 10, radius: 230, knockback: 880, damage: 7 },
    { cooldown: 9.5, radius: 245, knockback: 940, damage: 8 },
    { cooldown: 9, radius: 260, knockback: 1000, damage: 9 },
  ],
  onCast(ctx, _target, s) {
    radialBlast(ctx, s);
    ctx.world.emitEffect({ kind: 'shockwave', pos: { ...ctx.caster.pos }, radius: s.radius });
  },
  describe: describeBlast,
});
