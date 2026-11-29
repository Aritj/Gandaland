import { Container, Graphics } from 'pixi.js';
import type { EffectEvent } from '@gandaland/engine';
import type { RenderContext } from './render-registry.js';

/** How one kind of visual effect looks. Drawn fresh every frame with progress t ∈ [0, 1]. */
export interface EffectRenderer {
  /** Seconds. */
  duration: number;
  draw(g: Graphics, effect: EffectEvent, t: number, ctx: RenderContext): void;
}

/** Maps effect kinds (emitted by abilities via `world.emitEffect`) to renderers. */
export class EffectRegistry {
  private readonly renderers = new Map<string, EffectRenderer>();

  register(kind: string, renderer: EffectRenderer): this {
    this.renderers.set(kind, renderer);
    return this;
  }

  get(kind: string): EffectRenderer | undefined {
    return this.renderers.get(kind);
  }
}

interface ActiveEffect {
  g: Graphics;
  effect: EffectEvent;
  renderer: EffectRenderer;
  age: number;
}

/** Plays short-lived effects. Unknown kinds are ignored. */
export class EffectLayer {
  readonly root = new Container();
  private readonly active: ActiveEffect[] = [];

  constructor(private readonly registry: EffectRegistry) {}

  spawn(effect: EffectEvent): void {
    const renderer = this.registry.get(effect.kind);
    if (!renderer) return;
    const g = new Graphics();
    this.root.addChild(g);
    this.active.push({ g, effect, renderer, age: 0 });
  }

  update(dt: number, ctx: RenderContext): void {
    for (let i = this.active.length - 1; i >= 0; i--) {
      const a = this.active[i] as ActiveEffect;
      a.age += dt;
      const t = a.age / a.renderer.duration;
      if (t >= 1) {
        a.g.destroy();
        this.active.splice(i, 1);
        continue;
      }
      a.renderer.draw(a.g.clear(), a.effect, t, ctx);
    }
  }
}

/** Ease-out for expanding rings. */
export const easeOut = (t: number): number => 1 - (1 - t) * (1 - t);
