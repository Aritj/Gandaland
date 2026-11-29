import {
  World,
  type MapDefinition,
  type Teams,
  type UnitOptions,
  type Unit,
} from '@gandaland/engine';
import { LAVA_ARENA_CONFIG, type LavaArenaConfig } from './config.js';
import { LAVA_SPELLS } from './spells/index.js';

/** Build a World for a Lava Arena map with the mode's physics, spells and lava balance. */
export function createArenaWorld(
  map: MapDefinition,
  config: LavaArenaConfig = LAVA_ARENA_CONFIG,
  teams?: Teams,
  seed?: number,
): World {
  const world = new World({
    map,
    abilities: LAVA_SPELLS,
    ...(teams ? { teams } : {}),
    config: {
      motion: {
        friction: config.physics.friction,
        knockbackControlLoss: config.physics.knockbackControlLoss,
        minKnockbackSpeed: 4,
      },
      bounce: config.physics.bounce,
      knockbackGrowth: { ...config.physics.knockbackGrowth },
      killCreditWindow: config.killCreditWindowSeconds,
      ...(seed !== undefined ? { seed } : {}),
    },
  });
  world.terrain.setTypeProps(config.lava.terrainId, {
    damagePerSecond: config.lava.damagePerSecond,
  });
  return world;
}

export function spawnWizard(
  world: World,
  opts: Omit<UnitOptions, 'radius' | 'maxHp' | 'moveSpeed' | 'mass'>,
  config: LavaArenaConfig = LAVA_ARENA_CONFIG,
): Unit {
  return world.spawnUnit({
    renderKey: 'wizard',
    ...opts,
    radius: config.wizard.radius,
    maxHp: config.wizard.maxHp,
    moveSpeed: config.wizard.moveSpeed,
    mass: config.wizard.mass,
  });
}

/** Shrink the platform by one step. Returns the new radius. */
export function shrinkPlatform(world: World, config: LavaArenaConfig = LAVA_ARENA_CONFIG): number {
  const region = world.terrain.region(config.platform.regionId);
  if (!region || region.shape.type !== 'circle') return 0;
  const radius = Math.max(
    config.platform.minRadius,
    region.shape.radius * (1 - config.platform.shrinkFraction),
  );
  world.terrain.setRegionShape(config.platform.regionId, { ...region.shape, radius });
  return radius;
}
