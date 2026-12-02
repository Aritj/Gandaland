import { parseMap, type MapDefinition } from '@gandaland/engine';
import gorge from '../maps/gorge.json';
import { HOOK_ARENA_CONFIG, type HookArenaConfig } from './config.js';
import { River } from './river.js';

export const HOOK_ARENA_MODE_ID = 'hook-arena';

/**
 * Hook Arena's extra requirements on top of the generic map schema: a river (an impassable
 * polygon region from the top edge to the bottom one) and spawns for exactly two teams.
 * Returns a list of problems (empty = OK).
 */
export function hookMapProblems(
  map: MapDefinition,
  config: HookArenaConfig = HOOK_ARENA_CONFIG,
): string[] {
  const problems: string[] = [];
  if (!map.modes.includes(HOOK_ARENA_MODE_ID)) {
    problems.push(`"modes" must include "${HOOK_ARENA_MODE_ID}"`);
  }
  const region = map.regions.find((r) => r.id === config.river.regionId);
  if (!region) {
    problems.push(`needs a region with id "${config.river.regionId}" (the river)`);
  } else if (region.shape.type !== 'polygon') {
    problems.push('the river region must be a polygon');
  } else {
    if (!map.terrain[region.terrain]?.impassable)
      problems.push("the river's terrain must be impassable");
    const river = new River(map, config.river.regionId);
    const h = map.size.height;
    if (!river.span(1) || !river.span(h - 1))
      problems.push('the river must run from the top edge to the bottom one');
  }
  if (map.spawns.type === 'fixed' && !map.spawns.layouts.some((l) => l.teams === 2)) {
    problems.push('needs a fixed spawn layout for 2 teams');
  }
  return problems;
}

/** Parse + validate a Hook Arena map; throws with all problems listed. */
export function loadHookMap(json: unknown): MapDefinition {
  const map = parseMap(json);
  const problems = hookMapProblems(map);
  if (problems.length > 0) {
    throw new Error(`Map "${map.id}" is not a valid Hook Arena map:\n- ${problems.join('\n- ')}`);
  }
  return map;
}

/** Bundled maps. To add one: drop a JSON file in ../maps and list it here. */
export const HOOK_MAPS: readonly MapDefinition[] = [gorge].map(loadHookMap);

export function getHookMap(id: string): MapDefinition {
  const map = HOOK_MAPS.find((m) => m.id === id);
  if (!map) throw new Error(`Unknown Hook Arena map "${id}"`);
  return map;
}
