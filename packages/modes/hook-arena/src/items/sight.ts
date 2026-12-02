import { defineItem, type BaseItemStats } from '@gandaland/engine';

interface FlareStats extends BaseItemStats {
  range: number;
  radius: number;
  seconds: number;
}

/** Light up an area anywhere on the map for a few seconds. */
export const flare = defineItem<FlareStats>({
  id: 'flare',
  name: 'Flare',
  description: 'Light up an area anywhere on the map for a few seconds.',
  icon: '🎆',
  color: 0xfbbf24,
  cost: 20,
  upgradeCosts: [],
  charges: { perPurchase: 2, max: 6 },
  targeting: 'point',
  levels: [{ cooldown: 2, range: 3000, radius: 400, seconds: 5 }],
  onUse({ world, caster, itemId }, target, s) {
    if (target.kind !== 'point') return;
    world.emitEffect({ kind: 'flare', pos: target.point, radius: s.radius, teamId: caster.teamId });
    world.spawnZone({
      owner: caster,
      abilityId: itemId,
      pos: target.point,
      radius: s.radius,
      lifetime: s.seconds,
      renderKey: 'flare',
      sight: s.radius,
    });
  },
  describe: (s) => [`Reveals radius ${s.radius} for ${s.seconds}s`, '2 per purchase'],
});

interface WardStats extends BaseItemStats {
  range: number;
  sight: number;
  seconds: number;
}

/** A hidden eye on the ground that lets your team see around it. */
export const ward = defineItem<WardStats>({
  id: 'ward',
  name: 'Ward',
  description: 'Plant a hidden eye that lets your team see around it. Enemies never see it.',
  icon: '👁️',
  color: 0x22d3ee,
  cost: 35,
  upgradeCosts: [],
  charges: { perPurchase: 1, max: 3 },
  targeting: 'point',
  levels: [{ cooldown: 1, range: 500, sight: 650, seconds: 90 }],
  onUse({ world, caster, itemId }, target, s) {
    if (target.kind !== 'point') return;
    world.spawnZone({
      owner: caster,
      abilityId: itemId,
      pos: target.point,
      radius: 16,
      lifetime: s.seconds,
      renderKey: 'ward',
      sight: s.sight,
      hidden: true,
    });
  },
  describe: (s) => [`Sight ${s.sight} for ${s.seconds}s`, `Range ${s.range}`],
});
