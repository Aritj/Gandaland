import { Container, Graphics, Text } from 'pixi.js';
import {
  easeOut,
  obstacleRenderer,
  unitRenderer,
  type EffectRegistry,
  type EntityView,
  type RenderComponent,
  type RenderRegistry,
} from '@gandaland/client-kit';
import {
  isLink,
  isProjectile,
  isUnit,
  isZone,
  timeLeftFraction,
  type EffectEvent,
  type Vec2,
} from '@gandaland/engine';
import { HOOKED_STATUS } from '../hook.js';
import { RUNE_TYPES, RUNES, type RuneType } from '../runes.js';

/** Draw order: ground patches, then chains, then units and hook heads. */
const Z_GROUND = -10;
const Z_CHAIN = -2;

const CHAIN_DARK = 0x292524;
const CHAIN_LIGHT = 0xa8a29e;

/** A chain of links along a polyline. */
function drawChain(g: Graphics, points: readonly Vec2[], width = 1): void {
  if (points.length < 2) return;
  const flat = points.flatMap((p) => [p.x, p.y]);
  g.poly(flat, false).stroke({ width: 7 * width, color: CHAIN_DARK, alpha: 0.85 });
  // Links: short dashes every 14 units, alternating across and along the chain.
  let k = 0;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1] as Vec2;
    const b = points[i] as Vec2;
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    if (len < 1) continue;
    const dx = (b.x - a.x) / len;
    const dy = (b.y - a.y) / len;
    for (let d = 0; d < len; d += 14, k++) {
      const x = a.x + dx * d;
      const y = a.y + dy * d;
      if (k % 2 === 0) g.ellipse(x + dx * 5, y + dy * 5, 6 * width, 3 * width);
      else g.moveTo(x, y).lineTo(x + dx * 10, y + dy * 10);
    }
  }
  g.stroke({ width: 2 * width, color: CHAIN_LIGHT });
}

/** The hook's head: a barbed curve pointing along `dir`. */
function drawHookHead(
  g: Graphics,
  at: Vec2,
  dir: Vec2,
  r: number,
  dynamite: boolean,
  time: number,
): void {
  const side = { x: -dir.y, y: dir.x };
  const p = (f: number, s: number): [number, number] => [
    at.x + dir.x * r * f + side.x * r * s,
    at.y + dir.y * r * f + side.y * r * s,
  ];
  g.circle(at.x, at.y, r).fill({ color: 0x000000, alpha: 0.25 });
  // Shank and two curved prongs.
  g.moveTo(...p(-0.6, 0))
    .lineTo(...p(0.5, 0))
    .stroke({ width: Math.max(4, r * 0.35), color: 0x57534e });
  for (const s of [-1, 1]) {
    g.moveTo(...p(0.3, 0))
      .quadraticCurveTo(...p(0.9, s * 1.1), ...p(0.1, s * 1.05))
      .stroke({ width: Math.max(3, r * 0.28), color: 0xd6d3d1 });
    g.poly([...p(0.1, s * 1.05), ...p(0.45, s * 0.85), ...p(0.15, s * 0.6)]).fill(0xe7e5e4);
  }
  g.circle(...p(-0.6, 0), Math.max(3, r * 0.22)).fill(0x44403c);
  if (dynamite) {
    g.roundRect(at.x - r * 0.35, at.y - r * 0.9, r * 0.7, r * 0.6, 2).fill(0xdc2626);
    const spark = 0.6 + 0.4 * Math.sin(time * 30);
    g.circle(at.x, at.y - r * 1.05, 3 + 2 * spark).fill({ color: 0xfde047, alpha: spark });
  }
}

/** The hook: its chain from the thrower through every bounce, and its head. */
const hookRenderer: RenderComponent = {
  create(): EntityView {
    const root = new Container();
    root.zIndex = Z_CHAIN;
    const chain = new Graphics();
    const head = new Graphics();
    root.addChild(chain, head);
    return {
      root,
      update(entity, pos, ctx) {
        chain.clear();
        head.clear();
        if (!isProjectile(entity)) return;
        const owner = entity.ownerId !== null ? ctx.entity?.(entity.ownerId) : undefined;
        const points: Vec2[] = [];
        if (owner) points.push(owner.pos);
        points.push(...(entity.trail ?? []), pos);
        drawChain(chain, points, 1.2);
        // The head points away from the chain behind it.
        const prev = points[points.length - 2] ?? {
          x: pos.x - entity.vel.x,
          y: pos.y - entity.vel.y,
        };
        const len = Math.hypot(pos.x - prev.x, pos.y - prev.y);
        const dir =
          len > 0.5 ? { x: (pos.x - prev.x) / len, y: (pos.y - prev.y) / len } : { x: 1, y: 0 };
        // Drawn a bit bigger than its hit circle, so it reads at a glance.
        const size = Math.max(18, entity.radius * 1.3);
        drawHookHead(head, pos, dir, size, entity.renderKey === 'hook-dynamite', ctx.time);
      },
    };
  },
};

/** A brute: the generic unit, plus rune and hook status visuals. */
export const bruteRenderer: RenderComponent = {
  create(entity, ctx): EntityView {
    const base = unitRenderer.create(entity, ctx);
    const under = new Graphics();
    const over = new Graphics();
    base.root.addChildAt(under, 0);
    base.root.addChild(over);
    return {
      root: base.root,
      update(e, pos, c) {
        // Being dragged lasts as long as the hook holds on: no countdown bar for it.
        base.update(
          isUnit(e) ? { ...e, statuses: e.statuses.filter((s) => s.id !== HOOKED_STATUS) } : e,
          pos,
          c,
        );
        under.clear();
        over.clear();
        if (!isUnit(e) || !e.alive) return;
        const r = e.radius;
        const has = (id: string): boolean => e.statuses.some((s) => s.id === id);
        const t = c.time;
        if (has('rune-haste')) {
          const v = e.vel;
          const speed = Math.hypot(v.x, v.y);
          if (speed > 10) {
            const back = { x: -v.x / speed, y: -v.y / speed };
            const side = { x: -back.y, y: back.x };
            for (const k of [-0.6, 0, 0.6]) {
              under
                .moveTo(side.x * r * k + back.x * r, side.y * r * k + back.y * r)
                .lineTo(side.x * r * k + back.x * r * 2.4, side.y * r * k + back.y * r * 2.4)
                .stroke({ width: 3, color: 0x7dd3fc, alpha: 0.7 });
            }
          }
        }
        if (has('rune-fire')) {
          const flicker = 0.7 + 0.3 * Math.sin(t * 25 + e.id);
          under.circle(0, 0, r + 9 * flicker).fill({ color: 0xf97316, alpha: 0.28 });
        }
        if (has('rune-shield')) {
          const pulse = 0.6 + 0.4 * Math.sin(t * 10);
          under.circle(0, 0, 130).fill({ color: 0xa78bfa, alpha: 0.06 });
          over.circle(0, 0, r + 10).fill({ color: 0xa78bfa, alpha: 0.18 });
          over.circle(0, 0, r + 10).stroke({ width: 3, color: 0xddd6fe, alpha: pulse });
        }
        if (has('rune-thunder')) {
          for (let i = 0; i < 3; i++) {
            const a = t * 3 + (i * Math.PI * 2) / 3;
            over.circle(Math.cos(a) * (r + 8), Math.sin(a) * (r + 8), 3).fill(0xfde047);
          }
        }
        if (has('rune-dynamite')) {
          over.roundRect(r * 0.4, -r - 4, 8, 14, 2).fill(0xdc2626);
          const spark = 0.5 + 0.5 * Math.sin(t * 30);
          over.circle(r * 0.4 + 4, -r - 7, 2 + 2 * spark).fill({ color: 0xfde047, alpha: spark });
        }
        if (has(HOOKED_STATUS)) {
          over.circle(0, 0, r + 4).stroke({ width: 3, color: CHAIN_LIGHT, alpha: 0.9 });
        }
      },
      destroy: () => base.destroy?.(),
    };
  },
};

/** A rune: a glowing orb with its symbol, bobbing on the river. */
function runeRenderer(type: RuneType): RenderComponent {
  const info = RUNES[type];
  return {
    create(entity): EntityView {
      const root = new Container();
      const g = new Graphics();
      const glyph = new Text({ text: info.icon, style: { fontSize: 22 } });
      glyph.anchor.set(0.5);
      root.addChild(g, glyph);
      return {
        root,
        update(e, pos, ctx) {
          const r = e.radius;
          const bob = Math.sin(ctx.time * 3 + entity.id) * 3;
          root.position.set(pos.x, pos.y + bob);
          const pulse = 0.75 + 0.25 * Math.sin(ctx.time * 5 + entity.id);
          g.clear();
          g.circle(0, 6 - bob, r).fill({ color: 0x000000, alpha: 0.25 });
          g.circle(0, 0, r * 1.9 * pulse).fill({ color: info.color, alpha: 0.18 });
          g.circle(0, 0, r).fill({ color: 0x0c0a09, alpha: 0.75 });
          g.circle(0, 0, r).stroke({ width: 3, color: info.color });
          glyph.rotation = Math.sin(ctx.time * 2 + entity.id) * 0.15;
        },
        destroy: () => glyph.destroy(),
      };
    },
  };
}

/** A zone drawn around its center, under the units. */
function groundView(
  draw: (g: Graphics, radius: number, frac: number, time: number, id: number) => void,
): RenderComponent {
  return {
    create(): EntityView {
      const root = new Container();
      root.zIndex = Z_GROUND;
      const g = new Graphics();
      root.addChild(g);
      return {
        root,
        update(entity, pos, ctx) {
          root.position.set(pos.x, pos.y);
          g.clear();
          if (!isZone(entity)) return;
          draw(
            g,
            entity.radius,
            timeLeftFraction(entity.createdAt, entity.expiresAt),
            ctx.time,
            entity.id,
          );
        },
      };
    },
  };
}

const fireRenderer = groundView((g, r, left, time, id) => {
  const fade = Math.min(1, left * 3);
  for (let i = 0; i < 5; i++) {
    const a = id * 1.7 + i * 1.3;
    const flicker = 0.7 + 0.3 * Math.sin(time * 18 + i * 2 + id);
    const x = Math.cos(a) * r * 0.45;
    const y = Math.sin(a) * r * 0.45;
    g.circle(x, y, r * 0.5 * flicker).fill({
      color: i % 2 ? 0xf97316 : 0xfbbf24,
      alpha: 0.35 * fade,
    });
  }
  g.circle(0, 0, r).fill({ color: 0xdc2626, alpha: 0.12 * fade });
});

const flareRenderer = groundView((g, r, left, time) => {
  g.circle(0, 0, r).fill({ color: 0xfef3c7, alpha: 0.05 + 0.04 * left });
  g.circle(0, 0, r).stroke({ width: 2, color: 0xfbbf24, alpha: 0.35 * left });
  const pulse = 0.7 + 0.3 * Math.sin(time * 8);
  g.circle(0, 0, 10 * pulse).fill({ color: 0xfde68a, alpha: 0.9 });
});

const revealRenderer = groundView((g, r, left) => {
  g.circle(0, 0, r).stroke({ width: 2, color: 0xfde047, alpha: 0.3 * left });
});

/** Allies see their wards (enemies never get them). */
const wardRenderer = groundView((g, _r, left, time) => {
  const blink = 0.75 + 0.25 * Math.sin(time * 2);
  g.circle(0, 0, 16).fill({ color: 0x0e7490, alpha: 0.85 });
  g.ellipse(0, 0, 11, 7).fill({ color: 0xecfeff, alpha: blink });
  g.circle(0, 0, 4).fill(0x164e63);
  g.circle(0, 0, 16).stroke({ width: 2, color: 0x67e8f9 });
  g.rect(-14, 22, 28 * left, 3).fill({ color: 0x67e8f9, alpha: 0.8 });
});

/** Draws nothing (timers that only exist for their hooks). */
const invisible: RenderComponent = {
  create: () => ({ root: new Container(), update() {} }),
};

/** A Barrier Totem's stone: the usual obstacle with a faint glow. */
const barrierRenderer: RenderComponent = {
  create(entity, ctx): EntityView {
    const base = obstacleRenderer.create(entity, ctx);
    const glow = new Graphics();
    base.root.addChildAt(glow, 0);
    return {
      root: base.root,
      update(e, pos, c) {
        base.update(e, pos, c);
        const pulse = 0.6 + 0.4 * Math.sin(c.time * 4);
        glow.clear();
        glow.circle(0, 0, e.radius + 8).fill({ color: 0xa78bfa, alpha: 0.18 * pulse });
      },
      destroy: () => base.destroy?.(),
    };
  },
};

/** The grapple's chain, from the brute to the rock. */
const grappleRenderer: RenderComponent = {
  create(): EntityView {
    const root = new Container();
    root.zIndex = Z_CHAIN;
    const g = new Graphics();
    root.addChild(g);
    return {
      root,
      update(entity, _pos, ctx) {
        g.clear();
        if (!isLink(entity)) return;
        const a = ctx.entity?.(entity.a);
        const b = ctx.entity?.(entity.b);
        if (a && b) drawChain(g, [a.pos, b.pos], 0.8);
      },
    };
  },
};

export function registerHookRenderers(registry: RenderRegistry): void {
  registry
    .register('brute', bruteRenderer)
    .register('hook', hookRenderer)
    .register('hook-dynamite', hookRenderer)
    .register('fire', fireRenderer)
    .register('flare', flareRenderer)
    .register('reveal', revealRenderer)
    .register('ward', wardRenderer)
    .register('barrier', barrierRenderer)
    .register('grapple', grappleRenderer)
    .register('none', invisible);
  for (const type of RUNE_TYPES) registry.register(`rune-${type}`, runeRenderer(type));
}

/** A cheap deterministic wobble so a lightning bolt keeps its shape while it fades. */
const wobble = (seed: number): number => {
  const x = Math.sin(seed * 12.9898) * 43758.5453;
  return x - Math.floor(x) - 0.5;
};

function bolt(g: Graphics, from: Vec2, to: Vec2, t: number): void {
  const segments = 9;
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const len = Math.hypot(dx, dy) || 1;
  const nx = -dy / len;
  const ny = dx / len;
  const seed = from.x * 7 + from.y * 13 + Math.floor(t * 6);
  const pts: number[] = [];
  for (let i = 0; i <= segments; i++) {
    const f = i / segments;
    const off = i === 0 || i === segments ? 0 : wobble(seed + i) * Math.min(36, len * 0.15);
    pts.push(from.x + dx * f + nx * off, from.y + dy * f + ny * off);
  }
  g.poly(pts, false).stroke({ width: 9, color: 0xfde047, alpha: 0.35 * (1 - t) });
  g.poly(pts, false).stroke({ width: 3, color: 0xffffff, alpha: 1 - t });
}

function ring(
  g: Graphics,
  e: EffectEvent,
  t: number,
  color: number,
  base: number,
  width = 3,
): void {
  const r = (e.radius ?? base) * (0.3 + 0.9 * easeOut(t));
  g.circle(e.pos.x, e.pos.y, r).stroke({ width, color, alpha: 1 - t });
}

function burst(
  g: Graphics,
  e: EffectEvent,
  t: number,
  outer: number,
  inner: number,
  base: number,
): void {
  const r = (e.radius ?? base) * (0.4 + 0.8 * easeOut(t));
  g.circle(e.pos.x, e.pos.y, r).fill({ color: outer, alpha: 0.45 * (1 - t) });
  g.circle(e.pos.x, e.pos.y, r * 0.55).fill({ color: inner, alpha: 0.7 * (1 - t) });
}

export function registerHookEffects(registry: EffectRegistry): void {
  registry
    .register('hook-catch', {
      duration: 0.3,
      draw(g, e, t) {
        burst(g, e, t, 0xfecaca, 0xffffff, 24);
      },
    })
    .register('hook-clang', {
      duration: 0.3,
      draw(g, e, t) {
        for (let i = 0; i < 6; i++) {
          const a = (i / 6) * Math.PI * 2 + 0.4;
          const d0 = 6 + 10 * t;
          const d1 = 14 + 26 * easeOut(t);
          g.moveTo(e.pos.x + Math.cos(a) * d0, e.pos.y + Math.sin(a) * d0)
            .lineTo(e.pos.x + Math.cos(a) * d1, e.pos.y + Math.sin(a) * d1)
            .stroke({ width: 2, color: 0xfef9c3, alpha: 1 - t });
        }
      },
    })
    .register('headshot', {
      duration: 0.8,
      draw(g, e, t) {
        burst(g, e, t, 0xdc2626, 0xfecaca, 70);
        ring(g, e, t, 0xfca5a5, 110, 6 * (1 - t) + 2);
      },
    })
    .register('rune-taken', {
      duration: 0.5,
      draw(g, e, t) {
        ring(g, e, t, 0xfde68a, 50);
        for (let i = 0; i < 8; i++) {
          const a = (i / 8) * Math.PI * 2;
          const d = 10 + 40 * easeOut(t);
          g.circle(e.pos.x + Math.cos(a) * d, e.pos.y + Math.sin(a) * d, 3 * (1 - t) + 1).fill({
            color: 0xfef9c3,
            alpha: 1 - t,
          });
        }
      },
    })
    .register('thunder', {
      duration: 0.35,
      draw(g, e, t) {
        // A strike from the sky, or an arc to the next enemy.
        bolt(g, e.to ? e.pos : { x: e.pos.x - 30, y: e.pos.y - 420 }, e.to ?? e.pos, t);
        g.circle((e.to ?? e.pos).x, (e.to ?? e.pos).y, 18 * (1 + t)).fill({
          color: 0xfef08a,
          alpha: 0.5 * (1 - t),
        });
      },
    })
    .register('dynamite', {
      duration: 0.55,
      draw(g, e, t) {
        burst(g, e, t, 0xef4444, 0xfde68a, 200);
        ring(g, e, t, 0xf97316, 200, 10 * (1 - t) + 2);
      },
    })
    .register('flare', {
      duration: 0.6,
      draw(g, e, t) {
        g.circle(e.pos.x, e.pos.y, 30 + 30 * easeOut(t)).fill({
          color: 0xfef3c7,
          alpha: 0.6 * (1 - t),
        });
        ring(g, e, t, 0xfbbf24, 400, 2);
      },
    })
    .register('grapple', {
      duration: 0.25,
      draw(g, e, t) {
        if (!e.to) return;
        g.moveTo(e.pos.x, e.pos.y)
          .lineTo(e.to.x, e.to.y)
          .stroke({ width: 3, color: 0xe7e5e4, alpha: 0.6 * (1 - t) });
      },
    })
    .register('hurl', {
      duration: 0.5,
      draw(g, e, t) {
        if (!e.to) return;
        // A dotted arc where they'll land.
        g.circle(e.to.x, e.to.y, 110 * (1 - 0.3 * t)).stroke({
          width: 2,
          color: 0xfdba74,
          alpha: 0.8 * (1 - t),
        });
      },
    })
    .register('hurl-land', {
      duration: 0.45,
      draw(g, e, t) {
        burst(g, e, t, 0xa8a29e, 0xe7e5e4, 110);
        ring(g, e, t, 0xd6d3d1, 110);
      },
    })
    .register('barrier-up', {
      duration: 0.4,
      draw(g, e, t) {
        ring(g, e, t, 0xc4b5fd, (e.radius ?? 30) * 2);
      },
    })
    .register('barrier-down', {
      duration: 0.4,
      draw(g, e, t) {
        burst(g, e, t, 0x8b7fb8, 0xddd6fe, e.radius ?? 30);
      },
    });
}
