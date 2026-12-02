import {
  World,
  scaleShape,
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
      outOfBounds: config.physics.outOfBounds,
      knockbackGrowth: { ...config.physics.knockbackGrowth },
      killCreditWindow: config.killCreditWindowSeconds,
      fogOfWar: config.fogOfWar,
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
  opts: Omit<UnitOptions, 'radius' | 'maxHp' | 'moveSpeed' | 'mass' | 'sight'>,
  config: LavaArenaConfig = LAVA_ARENA_CONFIG,
): Unit {
  return world.spawnUnit({
    renderKey: 'wizard',
    ...opts,
    radius: config.wizard.radius,
    maxHp: config.wizard.maxHp,
    moveSpeed: config.wizard.moveSpeed,
    mass: config.wizard.mass,
    sight: config.wizard.sight,
  });
}

/**
 * Shrink the arena by one step: the whole layout (platform, moats, islands, bridges, lakes)
 * scales toward the platform's center, so rings get thinner and gaps tighter. Stops once the
 * platform reaches `minRadius`. Returns the platform's new radius.
 */
export function shrinkPlatform(world: World, config: LavaArenaConfig = LAVA_ARENA_CONFIG): number {
  const region = world.terrain.region(config.platform.regionId);
  if (!region || region.shape.type !== 'circle') return 0;
  const { center, radius: before } = region.shape;
  const radius = Math.max(config.platform.minRadius, before * (1 - config.platform.shrinkFraction));
  const factor = radius / before;
  if (factor < 1) {
    world.terrain.setRegions(
      world.terrain.regions.map((r) => ({ ...r, shape: scaleShape(r.shape, center, factor) })),
    );
  }
  return radius;
}
