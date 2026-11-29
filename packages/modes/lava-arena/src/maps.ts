import { parseMap, type MapDefinition } from '@gandaland/engine';
import classic from '../maps/classic.json';
import pillars from '../maps/pillars.json';
import { LAVA_ARENA_CONFIG, type LavaArenaConfig } from './config.js';

export const LAVA_ARENA_MODE_ID = 'lava-arena';

/**
 * Lava Arena's extra requirements on top of the generic map schema.
 * Returns a list of problems (empty = OK).
 */
export function lavaMapProblems(
  map: MapDefinition,
  config: LavaArenaConfig = LAVA_ARENA_CONFIG,
): string[] {
  const problems: string[] = [];
  if (!map.modes.includes(LAVA_ARENA_MODE_ID)) {
    problems.push(`"modes" must include "${LAVA_ARENA_MODE_ID}"`);
  }
  if (!(config.lava.terrainId in map.terrain)) {
    problems.push(`needs a terrain type "${config.lava.terrainId}"`);
  }
  const platform = map.regions.find((r) => r.id === config.platform.regionId);
  if (!platform) problems.push(`needs a region with id "${config.platform.regionId}"`);
  else if (platform.shape.type !== 'circle') problems.push('the platform region must be a circle');
  return problems;
}

/** Parse + validate a Lava Arena map; throws with all problems listed. */
export function loadLavaMap(json: unknown): MapDefinition {
  const map = parseMap(json);
  const problems = lavaMapProblems(map);
  if (problems.length > 0) {
    throw new Error(`Map "${map.id}" is not a valid Lava Arena map:\n- ${problems.join('\n- ')}`);
  }
  return map;
}

/** Bundled maps. To add one: drop a JSON file in ../maps and list it here. */
export const LAVA_MAPS: readonly MapDefinition[] = [classic, pillars].map(loadLavaMap);

export function getLavaMap(id: string): MapDefinition {
  const map = LAVA_MAPS.find((m) => m.id === id);
  if (!map) throw new Error(`Unknown Lava Arena map "${id}"`);
  return map;
}
