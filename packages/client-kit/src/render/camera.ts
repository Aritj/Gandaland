import type { Container } from 'pixi.js';
import type { Vec2 } from '@gandaland/engine';

/**
 * Centers and scales a world container on screen; converts screen ↔ world coordinates.
 * `shake` adds a short, decaying jolt (it doesn't affect `screenToWorld`).
 */
export class Camera {
  center: Vec2 = { x: 0, y: 0 };
  zoom = 1;
  private base: Vec2 = { x: 0, y: 0 };
  private shakeAmount = 0;

  constructor(private readonly target: Container) {}

  /** Zoom so a `width`×`height` world area fits the screen with a margin. */
  fit(width: number, height: number, screenW: number, screenH: number, margin = 0.92): void {
    this.zoom = Math.min(screenW / width, screenH / height) * margin;
    this.center = { x: width / 2, y: height / 2 };
  }

  /** Jolt the view by up to `pixels` (screen pixels); it settles within a fraction of a second. */
  shake(pixels: number): void {
    this.shakeAmount = Math.min(18, Math.max(this.shakeAmount, pixels));
  }

  apply(screenW: number, screenH: number, dt = 0): void {
    this.base = {
      x: screenW / 2 - this.center.x * this.zoom,
      y: screenH / 2 - this.center.y * this.zoom,
    };
    let ox = 0;
    let oy = 0;
    if (this.shakeAmount > 0.2) {
      ox = (Math.random() * 2 - 1) * this.shakeAmount;
      oy = (Math.random() * 2 - 1) * this.shakeAmount;
      this.shakeAmount *= Math.exp(-14 * dt);
    } else {
      this.shakeAmount = 0;
    }
    this.target.scale.set(this.zoom);
    this.target.position.set(this.base.x + ox, this.base.y + oy);
  }

  screenToWorld(p: Vec2): Vec2 {
    return {
      x: (p.x - this.base.x) / this.zoom,
      y: (p.y - this.base.y) / this.zoom,
    };
  }
}
