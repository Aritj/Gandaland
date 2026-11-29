import { Container, Graphics } from 'pixi.js';
import {
  easeOut,
  type EffectRegistry,
  type EntityView,
  type RenderComponent,
  type RenderRegistry,
} from '@gandaland/client-kit';
import { isProjectile, type Entity, type Vec2 } from '@gandaland/engine';

/** Glowing core with a short trail pointing back along its velocity. */
export const fireballRenderer: RenderComponent = {
  create(): EntityView {
    const root = new Container();
    const g = new Graphics();
    root.addChild(g);
    return {
      root,
      update(entity: Entity, pos: Vec2, ctx) {
        root.position.set(pos.x, pos.y);
        if (!isProjectile(entity)) return;
        const r = entity.radius;
        const speed = Math.hypot(entity.vel.x, entity.vel.y) || 1;
        const back = { x: -entity.vel.x / speed, y: -entity.vel.y / speed };
        const flicker = 0.85 + 0.15 * Math.sin(ctx.time * 40 + entity.id);
        g.clear();
        for (let i = 4; i >= 1; i--) {
          g.circle(back.x * r * i * 0.9, back.y * r * i * 0.9, r * (1 - i * 0.15)).fill({
            color: 0xf97316,
            alpha: 0.12 * (5 - i),
          });
        }
        g.circle(0, 0, r * 2.2 * flicker).fill({ color: 0xfb923c, alpha: 0.18 });
        g.circle(0, 0, r).fill(0xfdba74);
        g.circle(0, 0, r * 0.55).fill(0xfffbeb);
      },
    };
  },
};

export function registerLavaRenderers(registry: RenderRegistry): void {
  registry.register('fireball', fireballRenderer);
}

export function registerLavaEffects(registry: EffectRegistry): void {
  registry
    .register('explosion', {
      duration: 0.4,
      draw(g, e, t) {
        const r = (e.radius ?? 30) * (0.4 + 0.8 * easeOut(t));
        g.circle(e.pos.x, e.pos.y, r).fill({ color: 0xf97316, alpha: 0.45 * (1 - t) });
        g.circle(e.pos.x, e.pos.y, r * 0.55).fill({ color: 0xfde68a, alpha: 0.7 * (1 - t) });
        g.circle(e.pos.x, e.pos.y, r * 1.2).stroke({ width: 3, color: 0xfb923c, alpha: 1 - t });
      },
    })
    .register('fizzle', {
      duration: 0.3,
      draw(g, e, t) {
        g.circle(e.pos.x, e.pos.y, (e.radius ?? 12) * (1 + t)).fill({
          color: 0x78716c,
          alpha: 0.5 * (1 - t),
        });
      },
    })
    .register('shockwave', {
      duration: 0.45,
      draw(g, e, t) {
        const r = (e.radius ?? 200) * easeOut(t);
        g.circle(e.pos.x, e.pos.y, r).fill({ color: 0x38bdf8, alpha: 0.12 * (1 - t) });
        g.circle(e.pos.x, e.pos.y, r).stroke({
          width: 8 * (1 - t) + 2,
          color: 0x7dd3fc,
          alpha: 1 - t,
        });
      },
    })
    .register('shout', {
      // Three quick rings, like a sound wave.
      duration: 0.35,
      draw(g, e, t) {
        const radius = e.radius ?? 120;
        for (let i = 0; i < 3; i++) {
          const k = t - i * 0.12;
          if (k <= 0) continue;
          const r = radius * easeOut(Math.min(1, k / 0.76));
          g.circle(e.pos.x, e.pos.y, r).stroke({ width: 3, color: 0xfde047, alpha: 1 - t });
        }
        g.circle(e.pos.x, e.pos.y, radius * easeOut(t)).fill({
          color: 0xfacc15,
          alpha: 0.1 * (1 - t),
        });
      },
    })
    .register('blink', {
      duration: 0.4,
      draw(g, e, t) {
        const fade = 1 - t;
        g.circle(e.pos.x, e.pos.y, 24 * (1 - t * 0.5)).fill({ color: 0xa78bfa, alpha: 0.5 * fade });
        if (e.to) {
          g.moveTo(e.pos.x, e.pos.y)
            .lineTo(e.to.x, e.to.y)
            .stroke({ width: 4 * fade, color: 0xc4b5fd, alpha: 0.6 * fade });
          g.circle(e.to.x, e.to.y, 30 * easeOut(t)).stroke({
            width: 3,
            color: 0xddd6fe,
            alpha: fade,
          });
        }
      },
    });
}
