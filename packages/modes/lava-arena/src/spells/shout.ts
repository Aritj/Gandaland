import { defineAbility, type BaseAbilityStats } from '@gandaland/engine';
import { describeBlast, radialBlast, type BlastStats } from './blast.js';

export interface ShoutStats extends BaseAbilityStats, BlastStats {}

/** Small, quick blast around the caster: the starting "get off me" button. */
export const shout = defineAbility<ShoutStats>({
  id: 'shout',
  name: 'Shout',
  description: 'A short-range blast that pushes anyone right next to you away.',
  icon: '📣',
  color: 0xfacc15,
  targeting: 'self',
  cost: 0, // everyone starts with it
  upgradeCosts: [5, 7, 9, 11],
  levels: [
    { cooldown: 6, radius: 120, knockback: 560, damage: 3 },
    { cooldown: 5.5, radius: 130, knockback: 600, damage: 3 },
    { cooldown: 5, radius: 140, knockback: 640, damage: 4 },
    { cooldown: 4.5, radius: 150, knockback: 680, damage: 4 },
    { cooldown: 4, radius: 160, knockback: 720, damage: 5 },
  ],
  onCast(ctx, _target, s) {
    radialBlast(ctx, s, 0.3);
    ctx.world.emitEffect({ kind: 'shout', pos: { ...ctx.caster.pos }, radius: s.radius });
  },
  describe: describeBlast,
});
