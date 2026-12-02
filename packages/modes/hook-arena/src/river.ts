import { pointInPolygon, type MapDefinition, type Vec2 } from '@gandaland/engine';

/**
 * The river that splits a Hook Arena map into two banks. It's a polygon region running from
 * the top edge to the bottom one; these helpers find its banks at any height, which bank a
 * point is on, and the lane runes drift along (its middle).
 */
export class River {
  private readonly points: readonly Vec2[];

  constructor(
    private readonly map: MapDefinition,
    regionId: string,
  ) {
    const region = map.regions.find((r) => r.id === regionId);
    if (!region || region.shape.type !== 'polygon') {
      throw new Error(`Map "${map.id}" needs a polygon region "${regionId}" (the river)`);
    }
    this.points = region.shape.points;
  }

  /** Where the river crosses height `y`: its west and east banks (null above/below it). */
  span(y: number): { west: number; east: number } | null {
    let west = Infinity;
    let east = -Infinity;
    const pts = this.points;
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i] as Vec2;
      const b = pts[(i + 1) % pts.length] as Vec2;
      if ((a.y <= y && b.y > y) || (b.y <= y && a.y > y)) {
        const x = a.x + ((y - a.y) / (b.y - a.y)) * (b.x - a.x);
        west = Math.min(west, x);
        east = Math.max(east, x);
      }
    }
    return west <= east ? { west, east } : null;
  }

  /** The middle of the river at height `y` (the map's middle above/below it). */
  centerX(y: number): number {
    const s = this.span(y);
    return s ? (s.west + s.east) / 2 : this.map.size.width / 2;
  }

  /** 0 for the west bank, 1 for the east bank. */
  sideOf(p: Vec2): number {
    return p.x < this.centerX(p.y) ? 0 : 1;
  }

  contains(p: Vec2): boolean {
    return pointInPolygon(p, this.points);
  }

  /** The river's middle from top to bottom, as a polyline (`steps` segments). */
  lane(steps = 24, margin = 30): Vec2[] {
    const h = this.map.size.height;
    const out: Vec2[] = [];
    for (let i = 0; i <= steps; i++) {
      const y = margin + ((h - 2 * margin) * i) / steps;
      out.push({ x: this.centerX(y), y });
    }
    return out;
  }
}
