import { Container, Graphics } from 'pixi.js';
import { Rng, type Shape, type Terrain } from '@gandaland/engine';
import { drawShape } from './draw-shape.js';

/** World units of background drawn beyond the map edges, so it fills the whole screen. */
const BACKGROUND_EXTEND = 2600;
/** Shimmer blob density on the map (one per this many square units), and sparser outside it. */
const BLOB_AREA = 22000;
const OUTSIDE_BLOB_AREA = 110000;

/** One shimmer blob: a white circle drawn once, animated by position, scale, alpha and tint. */
interface Blob {
  g: Graphics;
  x: number;
  y: number;
  phase: number;
  speed: number;
  /** Tint at the bright and dark ends of its pulse. */
  tint: Tint;
}

interface Tint {
  light: number;
  dark: number;
}

const LAVA_TINT: Tint = { light: 0xfb923c, dark: 0x9a3412 };

/** A shimmer tint from a terrain's `shimmer` color: that color, and a darker shade of it. */
function tintFor(shimmer: string | undefined): Tint {
  if (!shimmer) return LAVA_TINT;
  const light = parseInt(shimmer.slice(1), 16);
  const r = (light >> 16) & 0xff;
  const g = (light >> 8) & 0xff;
  const b = light & 0xff;
  const dark = (Math.round(r * 0.45) << 16) | (Math.round(g * 0.45) << 8) | Math.round(b * 0.45);
  return { light, dark };
}

interface Box {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

function boundsOf(shape: Shape): Box {
  switch (shape.type) {
    case 'circle':
      return {
        minX: shape.center.x - shape.radius,
        minY: shape.center.y - shape.radius,
        maxX: shape.center.x + shape.radius,
        maxY: shape.center.y + shape.radius,
      };
    case 'rect':
      return {
        minX: shape.center.x - shape.width / 2,
        minY: shape.center.y - shape.height / 2,
        maxX: shape.center.x + shape.width / 2,
        maxY: shape.center.y + shape.height / 2,
      };
    case 'polygon':
      return {
        minX: Math.min(...shape.points.map((p) => p.x)),
        minY: Math.min(...shape.points.map((p) => p.y)),
        maxX: Math.max(...shape.points.map((p) => p.x)),
        maxY: Math.max(...shape.points.map((p) => p.y)),
      };
  }
}

/**
 * Draws any map's terrain from data: the background (extended past the map edges so it fills
 * the screen), regions in order with an outline glow, and an animated shimmer on emissive
 * terrain (lava), both on the background and in emissive regions (lava lakes inside a
 * platform). Rebuilds regions only when `terrain.version` changes.
 */
export class TerrainRenderer {
  readonly root = new Container();
  private readonly base = new Graphics();
  private readonly backgroundShimmer = new Container();
  private readonly regionLayer = new Container();
  private readonly backgroundBlobs: Blob[] = [];
  private regionBlobs: Blob[] = [];
  private drawnVersion = -1;
  private readonly rng = new Rng(1234);

  constructor(
    private readonly terrain: Terrain,
    private readonly width: number,
    private readonly height: number,
  ) {
    this.root.addChild(this.base, this.backgroundShimmer, this.regionLayer);
    const e = BACKGROUND_EXTEND;
    // Dense on the map, sparse in the extended surroundings.
    this.addBlobs(this.backgroundBlobs, this.backgroundShimmer, {
      box: { minX: 0, minY: 0, maxX: width, maxY: height },
      area: BLOB_AREA,
    });
    for (const box of [
      { minX: -e, minY: -e, maxX: width + e, maxY: 0 },
      { minX: -e, minY: height, maxX: width + e, maxY: height + e },
      { minX: -e, minY: 0, maxX: 0, maxY: height },
      { minX: width, minY: 0, maxX: width + e, maxY: height },
    ]) {
      this.addBlobs(this.backgroundBlobs, this.backgroundShimmer, { box, area: OUTSIDE_BLOB_AREA });
    }
  }

  update(time: number): void {
    if (this.drawnVersion !== this.terrain.version) this.redraw();
    const bg = this.terrain.type(this.terrain.background);
    this.backgroundShimmer.visible = bg.emissive;
    if (bg.emissive) {
      const tint = tintFor(bg.shimmer);
      for (const b of this.backgroundBlobs) b.tint = tint;
      this.animate(this.backgroundBlobs, time);
    }
    this.animate(this.regionBlobs, time);
  }

  private redraw(): void {
    this.drawnVersion = this.terrain.version;
    const bg = this.terrain.type(this.terrain.background);
    const e = BACKGROUND_EXTEND;
    this.base
      .clear()
      .rect(-e, -e, this.width + 2 * e, this.height + 2 * e)
      .fill(bg.color);

    for (const child of this.regionLayer.removeChildren()) child.destroy({ children: true });
    this.regionBlobs = [];
    for (const region of this.terrain.regions) {
      const t = this.terrain.type(region.terrain);
      const g = new Graphics();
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
      this.regionLayer.addChild(g);

      if (t.emissive) {
        // Its own shimmer, clipped to the region; later regions still paint over it.
        const mask = drawShape(new Graphics(), region.shape).fill(0xffffff);
        const shimmer = new Container();
        shimmer.mask = mask;
        this.regionLayer.addChild(mask, shimmer);
        this.addBlobs(this.regionBlobs, shimmer, {
          box: boundsOf(region.shape),
          area: BLOB_AREA,
          tint: tintFor(t.shimmer),
        });
      }
    }
  }

  private addBlobs(
    into: Blob[],
    parent: Container,
    opts: { box: Box; area: number; tint?: Tint },
  ): void {
    const { box } = opts;
    const w = box.maxX - box.minX;
    const h = box.maxY - box.minY;
    const count = Math.max(1, Math.round((w * h) / opts.area));
    for (let i = 0; i < count; i++) {
      const r = this.rng.range(14, 50);
      const g = new Graphics().circle(0, 0, r).fill(0xffffff);
      parent.addChild(g);
      into.push({
        g,
        x: this.rng.range(box.minX, box.maxX),
        y: this.rng.range(box.minY, box.maxY),
        phase: this.rng.range(0, Math.PI * 2),
        speed: this.rng.range(0.4, 1.2),
        tint: opts.tint ?? LAVA_TINT,
      });
    }
  }

  private animate(blobs: readonly Blob[], time: number): void {
    for (const b of blobs) {
      const pulse = 0.5 + 0.5 * Math.sin(time * b.speed + b.phase);
      b.g.position.set(
        b.x + Math.sin(time * 0.3 + b.phase) * 8,
        b.y + Math.cos(time * 0.25 + b.phase) * 8,
      );
      b.g.scale.set(0.8 + 0.3 * pulse);
      b.g.tint = pulse > 0.5 ? b.tint.light : b.tint.dark;
      b.g.alpha = 0.18 + 0.22 * pulse;
    }
  }
}
