import type { Unit } from '../core/entity.js';
import type { World } from '../core/world.js';
import {
  add,
  angleOf,
  distance,
  fromAngle,
  isNearZero,
  normalize,
  scale,
  sub,
} from '../math/vec2.js';
import type { CastTarget } from '../net/protocol.js';
import type { ResolvedTarget, Targeting } from './ability.js';

/** Extra range for unit-targeted casts, covering the ~100 ms the client sees others late. */
export const UNIT_TARGET_SLACK = 40;

/** How something castable (an ability, or an item's active part) is aimed. */
export interface TargetSpec {
  targeting: Targeting;
  /** Unit-targeted only: may also be cast on an obstacle. */
  targetsObstacles?: boolean | undefined;
  range?: number | undefined;
}

/**
 * Turn a client's raw cast target into a validated one: directions normalized, points clamped
 * to range, units alive, visible to the caster's team and in range. Null if invalid.
 */
export function resolveTarget(
  world: World,
  unit: Unit,
  spec: TargetSpec,
  raw: CastTarget,
): ResolvedTarget | null {
  const { range } = spec;
  const facingDir = fromAngle(unit.facing);
  switch (spec.targeting) {
    case 'self':
      return { kind: 'self' };
    case 'direction': {
      let dir = facingDir;
      if (raw.kind === 'direction') dir = { x: raw.x, y: raw.y };
      else if (raw.kind === 'point') dir = sub({ x: raw.x, y: raw.y }, unit.pos);
      return { kind: 'direction', dir: isNearZero(dir) ? facingDir : normalize(dir) };
    }
    case 'point': {
      let point = add(unit.pos, scale(facingDir, range ?? 0));
      if (raw.kind === 'point') point = { x: raw.x, y: raw.y };
      else if (raw.kind === 'direction') {
        point = add(unit.pos, scale(normalize({ x: raw.x, y: raw.y }), range ?? 0));
      }
      if (range !== undefined && distance(point, unit.pos) > range) {
        point = add(unit.pos, scale(normalize(sub(point, unit.pos)), range));
      }
      return { kind: 'point', point };
    }
    case 'unit': {
      if (raw.kind === 'obstacle' && spec.targetsObstacles) {
        const target = world.getObstacle(raw.id);
        if (!target) return null;
        if (distance(target.pos, unit.pos) > (range ?? Infinity) + target.radius) return null;
        return { kind: 'obstacle', obstacle: target };
      }
      if (raw.kind !== 'unit') return null;
      const target = world.getUnit(raw.id);
      if (!target?.alive || target.id === unit.id) return null;
      // Invisible or in the fog: the caster's team can't see it, so it can't be clicked.
      if (!world.vision.canSee(unit.teamId, target)) return null;
      // Players click where they see the target, slightly in the past: allow some slack.
      const reach = (range ?? Infinity) + target.radius + UNIT_TARGET_SLACK;
      if (distance(target.pos, unit.pos) > reach) return null;
      return { kind: 'unit', unit: target };
    }
  }
}

/** Turn the caster toward what it's casting at. */
export function faceTarget(unit: Unit, target: ResolvedTarget): void {
  if (target.kind === 'direction') unit.facing = angleOf(target.dir);
  else if (target.kind === 'point' && !isNearZero(sub(target.point, unit.pos))) {
    unit.facing = angleOf(sub(target.point, unit.pos));
  } else if (target.kind === 'unit') unit.facing = angleOf(sub(target.unit.pos, unit.pos));
  else if (target.kind === 'obstacle') {
    unit.facing = angleOf(sub(target.obstacle.pos, unit.pos));
  }
}
