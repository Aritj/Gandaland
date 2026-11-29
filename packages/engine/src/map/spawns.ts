import { add, fromAngle, type Vec2 } from '../math/vec2.js';
import type { SpawnsDefinition } from './map-schema.js';

/**
 * Spawn points for each team. `teamSizes[i]` is the number of players on team i;
 * the result is `points[teamIndex][slotIndex]`. FFA is simply all sizes = 1.
 */
export function computeSpawnPoints(
  spawns: SpawnsDefinition,
  teamSizes: readonly number[],
): Vec2[][] {
  const teamCount = teamSizes.length;
  if (teamCount === 0) return [];

  if (spawns.type === 'ring') {
    const step = (Math.PI * 2) / teamCount;
    const base = (spawns.angleOffset * Math.PI) / 180;
    // Angle between neighbouring teammates, so they sit `groupSpacing` apart on the ring.
    const mateStep = spawns.groupSpacing / spawns.radius;
    return teamSizes.map((size, teamIndex) => {
      const center = base + step * teamIndex;
      return Array.from({ length: size }, (_, slot) => {
        const offset = (slot - (size - 1) / 2) * mateStep;
        return add(spawns.center, fromAngle(center + offset, spawns.radius));
      });
    });
  }

  const layout = spawns.layouts.find((l) => l.teams === teamCount);
  if (!layout) throw new Error(`Map has no spawn layout for ${teamCount} teams`);
  return teamSizes.map((size, teamIndex) => {
    const pts = layout.points[teamIndex];
    if (!pts || pts.length < size) {
      throw new Error(`Spawn layout for ${teamCount} teams lacks slots for team ${teamIndex}`);
    }
    return pts.slice(0, size).map((p) => ({ ...p }));
  });
}

/** Whether a map's spawns can host the given team layout. */
export function supportsTeamLayout(
  spawns: SpawnsDefinition,
  teamSizes: readonly number[],
): boolean {
  try {
    computeSpawnPoints(spawns, teamSizes);
    return true;
  } catch {
    return false;
  }
}
