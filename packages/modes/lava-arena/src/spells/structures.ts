import type { Vec2, World } from '@gandaland/engine';
import { LAVA_ARENA_CONFIG } from '../config.js';

/** What a spell hit of `damage` does to a breakable boulder. */
export function structureDamage(damage: number): number {
  return damage * LAVA_ARENA_CONFIG.boulders.spellDamageMultiplier;
}

/** Damage every breakable obstacle within `radius` of `center` (area spells). */
export function damageObstaclesIn(
  world: World,
  center: Vec2,
  radius: number,
  damage: number,
): void {
  for (const o of world.obstaclesInRadius(center, radius)) {
    world.damageObstacle(o, structureDamage(damage));
  }
}
