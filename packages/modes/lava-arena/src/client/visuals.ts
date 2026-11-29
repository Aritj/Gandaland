import { Container, Graphics } from 'pixi.js';
import {
  drawCountdownBar,
  easeOut,
  unitRenderer,
  type EffectRegistry,
  type EntityView,
  type RenderComponent,
  type RenderContext,
  type RenderRegistry,
} from '@gandaland/client-kit';
import {
  isLink,
  isProjectile,
  isUnit,
  isZone,
  timeLeftFraction,
  type EffectEvent,
  type Projectile,
  type Vec2,
} from '@gandaland/engine';

/** Draw order: zones on the ground, ropes above them, then units and projectiles. */
const Z_ZONE = -10;
const Z_LINK = -5;

/** A projectile drawn by `draw(g, entity, ctx)` around its own origin. */
function projectileView(
  draw: (g: Graphics, p: Projectile, ctx: RenderContext) => void,
): RenderComponent {
  return {
    create(): EntityView {
      const root = new Container();
      const g = new Graphics();
      root.addChild(g);
      return {
        root,
        update(entity, pos, ctx) {
          root.position.set(pos.x, pos.y);
          if (isProjectile(entity)) draw(g.clear(), entity, ctx);
        },
      };
    },
  };
}

const backOf = (vel: Vec2): Vec2 => {
  const speed = Math.hypot(vel.x, vel.y) || 1;
  return { x: -vel.x / speed, y: -vel.y / speed };
};

/** Glowing core with a short trail pointing back along its velocity. */
export const fireballRenderer = projectileView((g, p, ctx) => {
  const r = p.radius;
  const back = backOf(p.vel);
  const flicker = 0.85 + 0.15 * Math.sin(ctx.time * 40 + p.id);
  for (let i = 4; i >= 1; i--) {
    g.circle(back.x * r * i * 0.9, back.y * r * i * 0.9, r * (1 - i * 0.15)).fill({
      color: 0xf97316,
      alpha: 0.12 * (5 - i),
    });
  }
  g.circle(0, 0, r * 2.2 * flicker).fill({ color: 0xfb923c, alpha: 0.18 });
  g.circle(0, 0, r).fill(0xfdba74);
  g.circle(0, 0, r * 0.55).fill(0xfffbeb);
});

const homingOrbRenderer = projectileView((g, p, ctx) => {
  const r = p.radius;
  const pulse = 1 + 0.15 * Math.sin(ctx.time * 12 + p.id);
  const back = backOf(p.vel);
  for (let i = 1; i <= 3; i++) {
    g.circle(back.x * r * i, back.y * r * i, r * (0.7 - i * 0.15)).fill({
      color: 0xa855f7,
      alpha: 0.25 - i * 0.06,
    });
  }
  g.circle(0, 0, r * 2 * pulse).fill({ color: 0xc084fc, alpha: 0.18 });
  g.circle(0, 0, r).fill(0x9333ea);
  g.circle(0, 0, r * 0.5).fill(0xf5d0fe);
});

const boomerangRenderer = projectileView((g, p, ctx) => {
  const r = p.radius;
  const spin = ctx.time * 18 + p.id;
  for (let arm = 0; arm < 2; arm++) {
    const a = spin + arm * Math.PI;
    const tip = { x: Math.cos(a) * r * 1.4, y: Math.sin(a) * r * 1.4 };
    const side = { x: Math.cos(a + 0.9) * r * 0.5, y: Math.sin(a + 0.9) * r * 0.5 };
    g.poly([0, 0, side.x, side.y, tip.x, tip.y]).fill(0xa3e635);
  }
  g.circle(0, 0, r * 0.35).fill(0x365314);
});

const tetherHookRenderer = projectileView((g, p) => {
  const back = backOf(p.vel);
  const fwd = { x: -back.x, y: -back.y };
  const side = { x: -fwd.y, y: fwd.x };
  const r = p.radius;
  g.moveTo(back.x * r * 3, back.y * r * 3)
    .lineTo(0, 0)
    .stroke({ width: 3, color: 0x92400e });
  g.poly([
    fwd.x * r * 1.3,
    fwd.y * r * 1.3,
    side.x * r * 0.9,
    side.y * r * 0.9,
    -side.x * r * 0.9,
    -side.y * r * 0.9,
  ]).fill(0xfbbf24);
});

const swapBoltRenderer = projectileView((g, p, ctx) => {
  const r = p.radius;
  const spin = ctx.time * 10;
  g.circle(0, 0, r * 1.8).fill({ color: 0x2dd4bf, alpha: 0.2 });
  g.arc(0, 0, r, spin, spin + Math.PI).stroke({ width: 3, color: 0x5eead4 });
  g.arc(0, 0, r, spin + Math.PI, spin + Math.PI * 2).stroke({ width: 3, color: 0xccfbf1 });
  g.circle(0, 0, r * 0.35).fill(0xf0fdfa);
});

/** Ground marker that fills up until the meteor lands. */
const meteorMarkerRenderer: RenderComponent = {
  create(): EntityView {
    const root = new Container();
    root.zIndex = Z_ZONE;
    const g = new Graphics();
    root.addChild(g);
    return {
      root,
      update(entity, pos, ctx) {
        root.position.set(pos.x, pos.y);
        if (!isZone(entity)) return;
        const dur = entity.expiresAt - entity.createdAt;
        const progress = dur > 0 ? Math.min(1, -entity.createdAt / dur) : 1;
        const r = entity.radius;
        const blink = 0.6 + 0.4 * Math.sin(ctx.time * (8 + progress * 20));
        g.clear();
        g.circle(0, 0, r).fill({ color: 0xdc2626, alpha: 0.12 + 0.2 * progress });
        g.circle(0, 0, r).stroke({ width: 3, color: 0xfca5a5, alpha: blink });
        g.circle(0, 0, r * progress).stroke({ width: 2, color: 0xfef2f2, alpha: 0.7 });
        // The meteor's shadow grows as it approaches.
        g.circle(0, 0, 10 + 22 * progress).fill({ color: 0x000000, alpha: 0.25 + 0.3 * progress });
      },
    };
  },
};

/** A slowly turning vortex. */
const gravityWellRenderer: RenderComponent = {
  create(): EntityView {
    const root = new Container();
    root.zIndex = Z_ZONE;
    const g = new Graphics();
    root.addChild(g);
    return {
      root,
      update(entity, pos, ctx) {
        root.position.set(pos.x, pos.y);
        if (!isZone(entity)) return;
        const r = entity.radius;
        g.clear();
        g.circle(0, 0, r).fill({ color: 0x4c1d95, alpha: 0.28 });
        g.circle(0, 0, r).stroke({ width: 2, color: 0xa78bfa, alpha: 0.6 });
        const turn = ctx.time * 2.5;
        for (let arm = 0; arm < 4; arm++) {
          const a0 = turn + (arm * Math.PI) / 2;
          g.moveTo(Math.cos(a0) * r, Math.sin(a0) * r);
          for (let k = 1; k <= 12; k++) {
            const f = 1 - k / 12;
            const a = a0 + k * 0.22;
            g.lineTo(Math.cos(a) * r * f, Math.sin(a) * r * f);
          }
          g.stroke({ width: 3, color: 0xc4b5fd, alpha: 0.55 });
        }
        g.circle(0, 0, 10).fill({ color: 0x1e1b4b, alpha: 0.9 });
        // Time left, under the vortex.
        const left = timeLeftFraction(entity.createdAt, entity.expiresAt);
        drawCountdownBar(g, r + 8, 70, left, 0xa78bfa, 5);
      },
    };
  },
};

/** A rope between the two ends of a link, with its time left over the middle. */
const tetherRopeRenderer: RenderComponent = {
  create(): EntityView {
    const root = new Container();
    root.zIndex = Z_LINK;
    const g = new Graphics();
    const timer = new Graphics();
    root.addChild(g, timer);
    return {
      root,
      update(entity, _pos, ctx) {
        g.clear();
        timer.clear();
        if (!isLink(entity)) return;
        const a = ctx.entity?.(entity.a);
        const b = ctx.entity?.(entity.b);
        if (!a || !b) return;
        g.moveTo(a.pos.x, a.pos.y).lineTo(b.pos.x, b.pos.y).stroke({ width: 5, color: 0x78350f });
        g.moveTo(a.pos.x, a.pos.y).lineTo(b.pos.x, b.pos.y).stroke({ width: 2, color: 0xfbbf24 });
        timer.position.set((a.pos.x + b.pos.x) / 2, (a.pos.y + b.pos.y) / 2 - 14);
        const left = timeLeftFraction(entity.createdAt, entity.expiresAt);
        drawCountdownBar(timer, 0, 50, left, 0xfbbf24);
      },
    };
  },
};

/** The generic unit, plus Lava Arena status visuals (spell shield bubble, dash streaks). */
export const wizardRenderer: RenderComponent = {
  create(entity, ctx): EntityView {
    const base = unitRenderer.create(entity, ctx);
    const overlay = new Graphics();
    base.root.addChild(overlay);
    return {
      root: base.root,
      update(e, pos, c) {
        base.update(e, pos, c);
        overlay.clear();
        if (!isUnit(e) || !e.alive) return;
        const r = e.radius;
        const has = (id: string): boolean => e.statuses.some((s) => s.id === id);
        if (has('spell-shield')) {
          const pulse = 0.6 + 0.4 * Math.sin(c.time * 14);
          overlay.circle(0, 0, r + 11).fill({ color: 0x22d3ee, alpha: 0.15 });
          overlay.circle(0, 0, r + 11).stroke({ width: 3, color: 0xa5f3fc, alpha: pulse });
        }
        if (has('thrust')) {
          const back = backOf(e.knockbackVel);
          const side = { x: -back.y, y: back.x };
          for (const k of [-0.6, 0, 0.6]) {
            const sx = side.x * r * k;
            const sy = side.y * r * k;
            overlay
              .moveTo(sx + back.x * r, sy + back.y * r)
              .lineTo(sx + back.x * r * 2.6, sy + back.y * r * 2.6)
              .stroke({ width: 3, color: 0xfda4af, alpha: 0.8 });
          }
        }
      },
      destroy: () => base.destroy?.(),
    };
  },
};

export function registerLavaRenderers(registry: RenderRegistry): void {
  registry
    .register('wizard', wizardRenderer)
    .register('fireball', fireballRenderer)
    .register('homing-orb', homingOrbRenderer)
    .register('boomerang', boomerangRenderer)
    .register('tether-hook', tetherHookRenderer)
    .register('swap-bolt', swapBoltRenderer)
    .register('meteor-marker', meteorMarkerRenderer)
    .register('gravity-well', gravityWellRenderer)
    .register('tether-rope', tetherRopeRenderer);
}

/** A cheap deterministic wobble so a lightning bolt keeps its shape while it fades. */
const wobble = (seed: number): number => {
  const x = Math.sin(seed * 12.9898) * 43758.5453;
  return x - Math.floor(x) - 0.5;
};

function burst(
  g: Graphics,
  e: EffectEvent,
  t: number,
  colors: { outer: number; inner: number },
  base: number,
): void {
  const r = (e.radius ?? base) * (0.4 + 0.8 * easeOut(t));
  g.circle(e.pos.x, e.pos.y, r).fill({ color: colors.outer, alpha: 0.45 * (1 - t) });
  g.circle(e.pos.x, e.pos.y, r * 0.55).fill({ color: colors.inner, alpha: 0.7 * (1 - t) });
}

export function registerLavaEffects(registry: EffectRegistry): void {
  registry
    .register('explosion', {
      duration: 0.4,
      draw(g, e, t) {
        burst(g, e, t, { outer: 0xf97316, inner: 0xfde68a }, 30);
        const r = (e.radius ?? 30) * (0.4 + 0.8 * easeOut(t));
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
      duration: 0.35,
      draw(g, e, t) {
        const r = (e.radius ?? 150) * easeOut(t);
        g.circle(e.pos.x, e.pos.y, r).fill({ color: 0x38bdf8, alpha: 0.15 * (1 - t) });
        g.circle(e.pos.x, e.pos.y, r).stroke({
          width: 8 * (1 - t) + 2,
          color: 0x7dd3fc,
          alpha: 1 - t,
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
    })
    .register('meteor', {
      duration: 0.6,
      draw(g, e, t) {
        const r = e.radius ?? 120;
        burst(g, e, t, { outer: 0xdc2626, inner: 0xfde68a }, r);
        g.circle(e.pos.x, e.pos.y, r * (0.6 + 0.9 * easeOut(t))).stroke({
          width: 10 * (1 - t) + 2,
          color: 0xf97316,
          alpha: 1 - t,
        });
      },
    })
    .register('lightning', {
      duration: 0.25,
      draw(g, e, t) {
        if (!e.to) return;
        const segments = 9;
        const dx = e.to.x - e.pos.x;
        const dy = e.to.y - e.pos.y;
        const len = Math.hypot(dx, dy) || 1;
        const nx = -dy / len;
        const ny = dx / len;
        const seed = e.pos.x * 7 + e.pos.y * 13 + Math.floor(t * 6);
        const pts: number[] = [];
        for (let i = 0; i <= segments; i++) {
          const f = i / segments;
          const off = i === 0 || i === segments ? 0 : wobble(seed + i) * 36;
          pts.push(e.pos.x + dx * f + nx * off, e.pos.y + dy * f + ny * off);
        }
        g.poly(pts, false).stroke({ width: 9, color: 0xfde047, alpha: 0.35 * (1 - t) });
        g.poly(pts, false).stroke({ width: 3, color: 0xffffff, alpha: 1 - t });
        g.circle(e.to.x, e.to.y, 16 * (1 + t)).fill({ color: 0xfef08a, alpha: 0.5 * (1 - t) });
      },
    })
    .register('swap', {
      duration: 0.45,
      draw(g, e, t) {
        const fade = 1 - t;
        for (const p of [e.pos, e.to]) {
          if (!p) continue;
          g.circle(p.x, p.y, 14 + 26 * easeOut(t)).stroke({
            width: 3,
            color: 0x5eead4,
            alpha: fade,
          });
        }
        if (e.to) {
          g.moveTo(e.pos.x, e.pos.y)
            .lineTo(e.to.x, e.to.y)
            .stroke({ width: 3 * fade, color: 0x99f6e4, alpha: 0.6 * fade });
        }
      },
    })
    .register('reflect', {
      duration: 0.25,
      draw(g, e, t) {
        g.circle(e.pos.x, e.pos.y, 10 + 18 * easeOut(t)).stroke({
          width: 3,
          color: 0xa5f3fc,
          alpha: 1 - t,
        });
        if (e.dir) {
          g.moveTo(e.pos.x, e.pos.y)
            .lineTo(e.pos.x + e.dir.x * 40 * easeOut(t), e.pos.y + e.dir.y * 40 * easeOut(t))
            .stroke({ width: 3, color: 0xffffff, alpha: 1 - t });
        }
      },
    })
    .register('shield-up', {
      duration: 0.3,
      draw(g, e, t) {
        const r = (e.radius ?? 32) * (0.6 + 0.6 * easeOut(t));
        g.circle(e.pos.x, e.pos.y, r).stroke({ width: 4, color: 0x67e8f9, alpha: 1 - t });
      },
    })
    .register('vanish', {
      duration: 0.5,
      draw(g, e, t) {
        for (let i = 0; i < 6; i++) {
          const a = (i / 6) * Math.PI * 2;
          const d = 8 + 30 * easeOut(t);
          g.circle(e.pos.x + Math.cos(a) * d, e.pos.y + Math.sin(a) * d, 10 * (1 - t) + 2).fill({
            color: 0xcbd5e1,
            alpha: 0.5 * (1 - t),
          });
        }
      },
    })
    .register('impact', {
      duration: 0.3,
      draw(g, e, t) {
        burst(g, e, t, { outer: 0xfef3c7, inner: 0xffffff }, 26);
        if (!e.dir) return;
        const side = { x: -e.dir.y, y: e.dir.x };
        for (const k of [-1, 0, 1]) {
          const sx = e.pos.x + side.x * k * 10;
          const sy = e.pos.y + side.y * k * 10;
          const len = 12 + 30 * easeOut(t);
          g.moveTo(sx, sy)
            .lineTo(sx + e.dir.x * len, sy + e.dir.y * len)
            .stroke({ width: 3, color: 0xffffff, alpha: 1 - t });
        }
      },
    })
    .register('orb-burst', {
      duration: 0.35,
      draw(g, e, t) {
        burst(g, e, t, { outer: 0xa855f7, inner: 0xf5d0fe }, 30);
      },
    });
}
