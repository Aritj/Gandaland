import { distance, type Unit, type Vec2, type World } from '@gandaland/engine';

/** Runes are units (hooks catch them) with a `rune-*` render key. Nothing damages them. */
export const RUNE_RENDER_PREFIX = 'rune-';

export const isRune = (unit: Unit): boolean => unit.renderKey.startsWith(RUNE_RENDER_PREFIX);

/** Living players' units (not runes) whose bodies overlap a circle, nearest first. */
export function brutesNear(world: World, center: Vec2, radius: number): Unit[] {
  return world
    .unitsInRadius(center, radius)
    .filter((u) => !isRune(u))
    .sort((a, b) => distance(a.pos, center) - distance(b.pos, center));
}

/** Enemies of `source` (not runes) overlapping a circle, nearest first. */
export function enemiesNear(world: World, source: Unit, center: Vec2, radius: number): Unit[] {
  return brutesNear(world, center, radius).filter((u) => world.isEnemy(source, u));
}

/** Damage every enemy of `source` in a circle. Returns how many were hit. */
export function damageEnemiesInRadius(
  world: World,
  source: Unit,
  center: Vec2,
  radius: number,
  amount: number,
  cause: string,
): number {
  const hit = enemiesNear(world, source, center, radius);
  for (const u of hit) world.dealDamage(u, amount, { source, cause });
  return hit.length;
}
