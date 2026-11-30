import type { Vec2 } from '../math/vec2.js';
import { cloneShape, containsPoint } from './geometry.js';
import type { MapDefinition, Shape, TerrainType } from './map-schema.js';

export interface RuntimeRegion {
  id: string | null;
  terrain: string;
  shape: Shape;
}

export interface TerrainSample {
  id: string;
  type: TerrainType;
}

/**
 * Mutable runtime copy of a map's terrain. Modes may change it during a match (e.g. shrink the
 * platform); call `markChanged()` (or use the setters) so renderers know to redraw.
 */
export class Terrain {
  readonly types = new Map<string, TerrainType>();
  readonly regions: RuntimeRegion[];
  readonly background: string;
  /** Increments on every change. Renderers compare it to decide when to redraw. */
  version = 0;

  constructor(map: MapDefinition) {
    for (const [id, t] of Object.entries(map.terrain)) this.types.set(id, { ...t });
    this.background = map.background;
    this.regions = map.regions.map((r) => ({
      id: r.id ?? null,
      terrain: r.terrain,
      shape: cloneShape(r.shape),
    }));
  }

  type(id: string): TerrainType {
    const t = this.types.get(id);
    if (!t) throw new Error(`Unknown terrain type "${id}"`);
    return t;
  }

  /** Terrain at a point: the last region containing it, else the background. */
  sample(p: Vec2): TerrainSample {
    for (let i = this.regions.length - 1; i >= 0; i--) {
      const r = this.regions[i] as RuntimeRegion;
      if (containsPoint(r.shape, p)) return { id: r.terrain, type: this.type(r.terrain) };
    }
    return { id: this.background, type: this.type(this.background) };
  }

  region(id: string): RuntimeRegion | undefined {
    return this.regions.find((r) => r.id === id);
  }

  setRegionShape(id: string, shape: Shape): void {
    const r = this.region(id);
    if (!r) throw new Error(`Unknown region "${id}"`);
    r.shape = cloneShape(shape);
    this.markChanged();
  }

  /** Replace every region at once (e.g. a new generated layout each round). */
  setRegions(regions: readonly { id?: string | null; terrain: string; shape: Shape }[]): void {
    for (const r of regions) this.type(r.terrain); // throws on unknown terrain
    this.regions.splice(
      0,
      this.regions.length,
      ...regions.map((r) => ({ id: r.id ?? null, terrain: r.terrain, shape: cloneShape(r.shape) })),
    );
    this.markChanged();
  }

  /** Is the terrain at a point harmful (damages units standing on it)? */
  isHazard(p: Vec2): boolean {
    return this.sample(p).type.damagePerSecond > 0;
  }

  setTypeProps(id: string, props: Partial<TerrainType>): void {
    Object.assign(this.type(id), props);
    this.markChanged();
  }

  *impassableRegions(): Iterable<RuntimeRegion> {
    for (const r of this.regions) if (this.type(r.terrain).impassable) yield r;
  }

  markChanged(): void {
    this.version++;
  }
}
