import type { Container } from 'pixi.js';
import type { Vec2 } from '@gandaland/engine';

/** Centers and scales a world container on screen; converts screen ↔ world coordinates. */
export class Camera {
  center: Vec2 = { x: 0, y: 0 };
  zoom = 1;

  constructor(private readonly target: Container) {}

  /** Zoom so a `width`×`height` world area fits the screen with a margin. */
  fit(width: number, height: number, screenW: number, screenH: number, margin = 0.92): void {
    this.zoom = Math.min(screenW / width, screenH / height) * margin;
    this.center = { x: width / 2, y: height / 2 };
  }

  apply(screenW: number, screenH: number): void {
    this.target.scale.set(this.zoom);
    this.target.position.set(
      screenW / 2 - this.center.x * this.zoom,
      screenH / 2 - this.center.y * this.zoom,
    );
  }

  screenToWorld(p: Vec2): Vec2 {
    return {
      x: (p.x - this.target.position.x) / this.zoom,
      y: (p.y - this.target.position.y) / this.zoom,
    };
  }
}
