import { add, dot, length, scale, sub, type Vec2 } from '../math/vec2.js';
import type { Unit } from '../core/entity.js';
import { signedDistance, type SignedDistance } from '../map/geometry.js';
import type { Shape } from '../map/map-schema.js';

/**
 * A circle of radius `r` moving from `from` to `to`: the fraction t ∈ [0, 1] of the path at
 * which it first touches a static circle (`center`, `radius`), or null if it never does.
 * Swept tests keep fast projectiles from tunneling through targets between ticks.
 */
export function sweptCircleHit(
  from: Vec2,
  to: Vec2,
  r: number,
  center: Vec2,
  radius: number,
): number | null {
  const d = sub(to, from);
  const f = sub(from, center);
  const rr = r + radius;
  const c = dot(f, f) - rr * rr;
  if (c <= 0) return 0; // already touching
  const a = dot(d, d);
  if (a <= 1e-12) return null;
  const b = 2 * dot(f, d);
  const disc = b * b - 4 * a * c;
  if (disc < 0) return null;
  const t = (-b - Math.sqrt(disc)) / (2 * a);
  return t >= 0 && t <= 1 ? t : null;
}

export function circlesOverlap(a: Vec2, ra: number, b: Vec2, rb: number): boolean {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const r = ra + rb;
  return dx * dx + dy * dy < r * r;
}

/** Remove the part of the unit's knockback that points into a surface with outward normal `n`. */
function bounceOff(unit: Unit, n: Vec2, bounce: number): void {
  const vn = dot(unit.knockbackVel, n);
  if (vn < 0) unit.knockbackVel = sub(unit.knockbackVel, scale(n, (1 + bounce) * vn));
}

function pushOut(unit: Unit, sd: SignedDistance, bounce: number): boolean {
  const penetration = unit.radius - sd.distance;
  if (penetration <= 0) return false;
  unit.pos = add(unit.pos, scale(sd.normal, penetration));
  bounceOff(unit, sd.normal, bounce);
  return true;
}

/**
 * Separate two overlapping units (mass-weighted) and exchange knockback momentum, so a unit
 * knocked into another one shoves it along. Returns true if they were touching.
 */
export function resolveUnitPair(a: Unit, b: Unit, bounce: number): boolean {
  const d = sub(b.pos, a.pos);
  const dist = length(d);
  const minDist = a.radius + b.radius;
  if (dist >= minDist) return false;
  const n = dist > 1e-9 ? scale(d, 1 / dist) : { x: 1, y: 0 };
  const invA = 1 / a.mass;
  const invB = 1 / b.mass;
  const invSum = invA + invB;
  const penetration = minDist - dist;
  a.pos = sub(a.pos, scale(n, (penetration * invA) / invSum));
  b.pos = add(b.pos, scale(n, (penetration * invB) / invSum));

  const vn = dot(sub(a.knockbackVel, b.knockbackVel), n);
  if (vn > 0) {
    const j = ((1 + bounce) * vn) / invSum;
    a.knockbackVel = sub(a.knockbackVel, scale(n, j * invA));
    b.knockbackVel = add(b.knockbackVel, scale(n, j * invB));
  }
  return true;
}

/** Push a unit out of a static circle (obstacle). */
export function resolveUnitVsCircle(
  unit: Unit,
  center: Vec2,
  radius: number,
  bounce: number,
): boolean {
  return pushOut(unit, signedDistance({ type: 'circle', center, radius }, unit.pos), bounce);
}

/** Push a unit out of a static shape (impassable terrain). */
export function resolveUnitVsShape(unit: Unit, shape: Shape, bounce: number): boolean {
  return pushOut(unit, signedDistance(shape, unit.pos), bounce);
}

/** An axis-aligned rectangle. */
export interface Rect {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

/** Keep a unit fully inside a rectangle (the world's bounds), bouncing off its sides. */
export function clampToBounds(unit: Unit, bounds: Rect, bounce: number): void {
  const r = unit.radius;
  if (unit.pos.x < bounds.minX + r) {
    unit.pos = { x: bounds.minX + r, y: unit.pos.y };
    bounceOff(unit, { x: 1, y: 0 }, bounce);
  } else if (unit.pos.x > bounds.maxX - r) {
    unit.pos = { x: bounds.maxX - r, y: unit.pos.y };
    bounceOff(unit, { x: -1, y: 0 }, bounce);
  }
  if (unit.pos.y < bounds.minY + r) {
    unit.pos = { x: unit.pos.x, y: bounds.minY + r };
    bounceOff(unit, { x: 0, y: 1 }, bounce);
  } else if (unit.pos.y > bounds.maxY - r) {
    unit.pos = { x: unit.pos.x, y: bounds.maxY - r };
    bounceOff(unit, { x: 0, y: -1 }, bounce);
  }
}
