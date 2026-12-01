import type { Container } from 'pixi.js';
import type { Vec2 } from '@gandaland/engine';

/** Screen space (pixels) kept clear for HUD along each edge. */
export interface ScreenInsets {
  top: number;
  bottom: number;
  left: number;
  right: number;
}

const NO_INSETS: ScreenInsets = { top: 0, bottom: 0, left: 0, right: 0 };

/**
 * Centers and scales a world container on screen; converts screen ↔ world coordinates.
 * `shake` adds a short, decaying jolt (it doesn't affect `screenToWorld`).
 */
export class Camera {
  center: Vec2 = { x: 0, y: 0 };
  zoom = 1;
  /** Screen point the world `center` is drawn at. */
  private anchor: Vec2 | null = null;
  private base: Vec2 = { x: 0, y: 0 };
  private shakeAmount = 0;

  constructor(private readonly target: Container) {}

  /**
   * Zoom so a `width`×`height` world area fits the screen with a margin, inside the area left
   * free by `insets` (so HUD bars never cover the map).
   */
  fit(
    width: number,
    height: number,
    screenW: number,
    screenH: number,
    margin = 0.96,
    insets: ScreenInsets = NO_INSETS,
  ): void {
    const w = Math.max(50, screenW - insets.left - insets.right);
    const h = Math.max(50, screenH - insets.top - insets.bottom);
    this.zoom = Math.min(w / width, h / height) * margin;
    this.center = { x: width / 2, y: height / 2 };
    this.anchor = { x: insets.left + w / 2, y: insets.top + h / 2 };
  }

  /** Jolt the view by up to `pixels` (screen pixels); it settles within a fraction of a second. */
  shake(pixels: number): void {
    this.shakeAmount = Math.min(18, Math.max(this.shakeAmount, pixels));
  }

  apply(screenW: number, screenH: number, dt = 0): void {
    const anchor = this.anchor ?? { x: screenW / 2, y: screenH / 2 };
    this.base = {
      x: anchor.x - this.center.x * this.zoom,
      y: anchor.y - this.center.y * this.zoom,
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

  worldToScreen(p: Vec2): Vec2 {
    return { x: p.x * this.zoom + this.base.x, y: p.y * this.zoom + this.base.y };
  }

  screenToWorld(p: Vec2): Vec2 {
    return {
      x: (p.x - this.base.x) / this.zoom,
      y: (p.y - this.base.y) / this.zoom,
    };
  }
}
