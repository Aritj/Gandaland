import { closestPointOnSegment, distanceSq, length, scale, sub, type Vec2 } from '../math/vec2.js';
import type { Shape } from './map-schema.js';

export interface SignedDistance {
  /** Negative inside the shape, positive outside. */
  distance: number;
  /** Unit vector pointing away from the shape's interior (direction to push things out). */
  normal: Vec2;
}

export function pointInPolygon(p: Vec2, points: readonly Vec2[]): boolean {
  let inside = false;
  for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
    const a = points[i] as Vec2;
    const b = points[j] as Vec2;
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) {
      inside = !inside;
    }
  }
  return inside;
}

export function signedDistance(shape: Shape, p: Vec2): SignedDistance {
  switch (shape.type) {
    case 'circle': {
      const d = sub(p, shape.center);
      const len = length(d);
      return {
        distance: len - shape.radius,
        normal: len > 1e-9 ? scale(d, 1 / len) : { x: 1, y: 0 },
      };
    }
    case 'rect': {
      const dx = p.x - shape.center.x;
      const dy = p.y - shape.center.y;
      const qx = Math.abs(dx) - shape.width / 2;
      const qy = Math.abs(dy) - shape.height / 2;
      const sx = dx < 0 ? -1 : 1;
      const sy = dy < 0 ? -1 : 1;
      if (qx > 0 || qy > 0) {
        const ox = Math.max(qx, 0);
        const oy = Math.max(qy, 0);
        const len = Math.hypot(ox, oy);
        return { distance: len, normal: { x: (ox / len) * sx, y: (oy / len) * sy } };
      }
      return qx > qy
        ? { distance: qx, normal: { x: sx, y: 0 } }
        : { distance: qy, normal: { x: 0, y: sy } };
    }
    case 'polygon': {
      const pts = shape.points;
      let bestSq = Infinity;
      let closest: Vec2 = p;
      for (let i = 0; i < pts.length; i++) {
        const a = pts[i] as Vec2;
        const b = pts[(i + 1) % pts.length] as Vec2;
        const c = closestPointOnSegment(p, a, b);
        const dSq = distanceSq(p, c);
        if (dSq < bestSq) {
          bestSq = dSq;
          closest = c;
        }
      }
      const dist = Math.sqrt(bestSq);
      const inside = pointInPolygon(p, pts);
      const away = dist > 1e-9 ? scale(sub(p, closest), 1 / dist) : { x: 1, y: 0 };
      return {
        distance: inside ? -dist : dist,
        normal: inside ? scale(away, -1) : away,
      };
    }
  }
}

export function containsPoint(shape: Shape, p: Vec2): boolean {
  if (shape.type === 'polygon') return pointInPolygon(p, shape.points);
  return signedDistance(shape, p).distance <= 0;
}

export function cloneShape(shape: Shape): Shape {
  switch (shape.type) {
    case 'circle':
      return { type: 'circle', center: { ...shape.center }, radius: shape.radius };
    case 'rect':
      return { ...shape, center: { ...shape.center } };
    case 'polygon':
      return { type: 'polygon', points: shape.points.map((pt) => ({ ...pt })) };
  }
}

/** The shape scaled by `factor` about `origin` (e.g. a whole arena layout shrinking inward). */
export function scaleShape(shape: Shape, origin: Vec2, factor: number): Shape {
  const at = (p: Vec2): Vec2 => ({
    x: origin.x + (p.x - origin.x) * factor,
    y: origin.y + (p.y - origin.y) * factor,
  });
  switch (shape.type) {
    case 'circle':
      return { type: 'circle', center: at(shape.center), radius: shape.radius * factor };
    case 'rect':
      return {
        type: 'rect',
        center: at(shape.center),
        width: shape.width * factor,
        height: shape.height * factor,
      };
    case 'polygon':
      return { type: 'polygon', points: shape.points.map(at) };
  }
}
