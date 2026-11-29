import { Container, Graphics } from 'pixi.js';
import { Rng, type Terrain } from '@gandaland/engine';
import { drawShape } from './draw-shape.js';

interface Blob {
  x: number;
  y: number;
  r: number;
  phase: number;
  speed: number;
}

/**
 * Draws any map's terrain from data: background, regions (with outline glow) and an animated
 * shimmer on emissive terrain (lava). Redraws only when `terrain.version` changes.
 */
export class TerrainRenderer {
  readonly root = new Container();
  private readonly base = new Graphics();
  private readonly shimmer = new Graphics();
  private readonly regions = new Graphics();
  private drawnVersion = -1;
  private readonly blobs: Blob[] = [];

  constructor(
    private readonly terrain: Terrain,
    private readonly width: number,
    private readonly height: number,
  ) {
    this.root.addChild(this.base, this.shimmer, this.regions);
    const rng = new Rng(1234);
    const count = Math.round((width * height) / 22000);
    for (let i = 0; i < count; i++) {
      const r = rng.range(14, 50);
      // Keep blobs (incl. drift and pulse) inside the map bounds.
      const m = r * 1.1 + 8;
      this.blobs.push({
        x: rng.range(m, width - m),
        y: rng.range(m, height - m),
        r,
        phase: rng.range(0, Math.PI * 2),
        speed: rng.range(0.4, 1.2),
      });
    }
  }

  update(time: number): void {
    if (this.drawnVersion !== this.terrain.version) this.redraw();
    this.drawShimmer(time);
  }

  private redraw(): void {
    this.drawnVersion = this.terrain.version;
    const bg = this.terrain.type(this.terrain.background);
    this.base.clear().rect(0, 0, this.width, this.height).fill(bg.color);

    const g = this.regions.clear();
    for (const region of this.terrain.regions) {
      const t = this.terrain.type(region.terrain);
      if (t.outline) {
        // Soft outer glow, then a crisp edge.
        for (const [w, a] of [
          [34, 0.08],
          [20, 0.16],
          [10, 0.3],
        ] as const) {
          drawShape(g, region.shape).stroke({ width: w, color: t.outline, alpha: a });
        }
      }
      drawShape(g, region.shape).fill(t.color);
      if (t.outline) drawShape(g, region.shape).stroke({ width: 3, color: t.outline, alpha: 0.9 });
    }
  }

  private drawShimmer(time: number): void {
    const bg = this.terrain.type(this.terrain.background);
    const g = this.shimmer.clear();
    if (!bg.emissive) return;
    for (const b of this.blobs) {
      const pulse = 0.5 + 0.5 * Math.sin(time * b.speed + b.phase);
      g.circle(
        b.x + Math.sin(time * 0.3 + b.phase) * 8,
        b.y + Math.cos(time * 0.25 + b.phase) * 8,
        b.r * (0.8 + 0.3 * pulse),
      ).fill({ color: pulse > 0.5 ? '#fb923c' : '#9a3412', alpha: 0.18 + 0.22 * pulse });
    }
  }
}
