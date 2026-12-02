import { Container, Graphics } from 'pixi.js';

/** World units of fog drawn beyond the map edges (matches the terrain's background). */
const EXTEND = 2600;
/** Fog bands from the edge of vision outward: extra radius and darkness of each. */
const BANDS: readonly { grow: number; alpha: number }[] = [
  { grow: 0, alpha: 0.26 },
  { grow: 28, alpha: 0.24 },
  { grow: 60, alpha: 0.22 },
];

/**
 * Fog of war: darkens everything outside your team's vision circles (sent by the server in
 * each snapshot), with a soft edge made of a few stacked bands. Enemies in the fog aren't
 * drawn at all (the server never sends them); the fog shows you where you can't see.
 */
export class FogLayer {
  readonly root = new Container();
  private readonly bands: { fog: Graphics; holes: Graphics; grow: number }[] = [];
  private shownKey = '';

  constructor(width: number, height: number, color = 0x05070d) {
    this.root.visible = false;
    for (const band of BANDS) {
      const fog = new Graphics()
        .rect(-EXTEND, -EXTEND, width + 2 * EXTEND, height + 2 * EXTEND)
        .fill({ color, alpha: band.alpha });
      const holes = new Graphics();
      this.root.addChild(holes, fog);
      fog.setMask({ mask: holes, inverse: true });
      this.bands.push({ fog, holes, grow: band.grow });
    }
  }

  /** The current vision circles (`[x, y, radius]`), or null to hide the fog. */
  update(circles: readonly (readonly [number, number, number])[] | null | undefined): void {
    this.root.visible = !!circles;
    if (!circles) return;
    const key = circles.map((c) => c.join(',')).join(';');
    if (key === this.shownKey) return;
    this.shownKey = key;
    for (const band of this.bands) {
      const g = band.holes.clear();
      for (const [x, y, r] of circles) g.circle(x, y, r + band.grow);
      g.fill(0xffffff);
    }
  }
}
