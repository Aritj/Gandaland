import {
  World,
  type MapDefinition,
  type Teams,
  type Unit,
  type UnitOptions,
} from '@gandaland/engine';
import { HOOK_ARENA_CONFIG, type HookArenaConfig } from './config.js';
import { HOOK_ABILITIES } from './abilities.js';
import { HOOK_ITEMS } from './items/index.js';

/** Build a World for a Hook Arena map: walls at the map's edge, the hook and the items. */
export function createHookWorld(
  map: MapDefinition,
  opts: { config?: HookArenaConfig; teams?: Teams; seed?: number; fogOfWar?: boolean } = {},
): World {
  const config = opts.config ?? HOOK_ARENA_CONFIG;
  return new World({
    map,
    abilities: HOOK_ABILITIES,
    items: HOOK_ITEMS,
    ...(opts.teams ? { teams: opts.teams } : {}),
    config: {
      // The map's edge is a wall: brutes stop at it, and hooks bounce off it.
      outOfBounds: 0,
      bounce: 0,
      killCreditWindow: config.killCreditWindowSeconds,
      fogOfWar: opts.fogOfWar ?? false,
      ...(opts.seed !== undefined ? { seed: opts.seed } : {}),
    },
  });
}

/** What every brute is made of (the match adds position, team and player). */
export function bruteOptions(
  config: HookArenaConfig = HOOK_ARENA_CONFIG,
): Omit<UnitOptions, 'pos' | 'teamId' | 'playerId'> {
  return {
    renderKey: 'brute',
    radius: config.brute.radius,
    maxHp: config.brute.maxHp,
    moveSpeed: config.brute.moveSpeed,
    mass: config.brute.mass,
    sight: config.brute.sight,
  };
}

/** Spawn a brute with the hook in its first slot (handy for tests and the sandbox). */
export function spawnBrute(
  world: World,
  opts: Pick<UnitOptions, 'pos' | 'teamId' | 'playerId' | 'facing'>,
  config: HookArenaConfig = HOOK_ARENA_CONFIG,
): Unit {
  const unit = world.spawnUnit({ ...bruteOptions(config), ...opts });
  world.abilities.grant(unit, 0, 'hook');
  return unit;
}
