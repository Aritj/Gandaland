import { Container, Graphics, Text } from 'pixi.js';
import {
  STATUS_TAGS,
  isObstacle,
  isUnit,
  timeLeftFraction,
  type Entity,
  type Vec2,
} from '@gandaland/engine';
import type { EntityView, RenderComponent, RenderContext } from './render-registry.js';

const NEUTRAL_COLOR = 0x9ca3af;
const STATUS_BAR_COLOR = 0x93c5fd;

/**
 * A countdown bar (HP-bar style) centered at (0, y): `frac` of it filled. Used for timed
 * statuses under units, and by modes for zones and links.
 */
export function drawCountdownBar(
  g: Graphics,
  y: number,
  width: number,
  frac: number,
  color = STATUS_BAR_COLOR,
  height = 4,
): void {
  g.rect(-width / 2, y, width, height).fill({ color: 0x000000, alpha: 0.7 });
  g.rect(-width / 2, y, width * Math.max(0, Math.min(1, frac)), height).fill(color);
}

function teamColor(entity: Entity, ctx: RenderContext): number {
  return entity.teamId ? (ctx.teams.get(entity.teamId)?.color ?? NEUTRAL_COLOR) : NEUTRAL_COLOR;
}

/** Seconds a dead unit takes to shrink and fade away. */
const DEATH_FADE_SECONDS = 0.5;

/**
 * Generic unit: body with a soft highlight, facing marker, a ring under your own unit, a name
 * tag (`ctx.unitLabel`), HP bar with a countdown bar per timed status above it, hit flash and
 * ally outline. Dying units shrink and fade instead of vanishing. Hidden units (only allies
 * receive them) are drawn see-through. Modes can wrap or replace it.
 */
export const unitRenderer: RenderComponent = {
  create(): EntityView {
    const root = new Container();
    const marker = new Graphics();
    const body = new Graphics();
    const bar = new Graphics();
    root.addChild(marker, body, bar);
    let label: Text | null = null;
    let lastHp = Number.NaN;
    let flash = 0;
    let deathAge: number | null = null;

    const setLabel = (text: string | null, y: number): void => {
      if (!text) {
        if (label) label.visible = false;
        return;
      }
      if (!label) {
        label = new Text({
          text,
          style: {
            fontFamily: 'system-ui, "Segoe UI", sans-serif',
            fontSize: 26,
            fontWeight: '700',
            fill: 0xffffff,
            stroke: { color: 0x000000, width: 4 },
          },
        });
        label.anchor.set(0.5, 1);
        root.addChild(label);
      }
      if (label.text !== text) label.text = text;
      label.visible = true;
      label.position.set(0, y);
    };

    return {
      root,
      update(entity: Entity, pos: Vec2, ctx: RenderContext) {
        if (!isUnit(entity)) return;
        root.position.set(pos.x, pos.y);

        // Death: shrink and fade where they fell, then hide.
        if (!entity.alive) {
          deathAge = deathAge === null ? 0 : deathAge + ctx.dt;
          const t = deathAge / DEATH_FADE_SECONDS;
          root.visible = t < 1;
          root.alpha = Math.max(0, 1 - t);
          body.scale.set(Math.max(0.05, 1 - 0.7 * t));
          bar.visible = false;
          marker.visible = false;
          if (label) label.visible = false;
          return;
        }
        deathAge = null;
        root.visible = true;
        bar.visible = true;
        body.scale.set(1);
        // Hidden units only reach allies (and their owner): draw them see-through.
        const hidden = entity.statuses.some((s) => s.tags.includes(STATUS_TAGS.hidden));
        root.alpha = hidden ? 0.4 : 1;

        if (entity.hp < lastHp) flash = 0.12;
        lastHp = entity.hp;
        flash = Math.max(0, flash - ctx.dt);

        const color = teamColor(entity, ctx);
        const r = entity.radius;
        const ally = ctx.viewerTeamId !== null && ctx.teams.isAlly(ctx.viewerTeamId, entity.teamId);

        // You: a slowly pulsing golden ring on the ground.
        const mine = ctx.localUnitId === entity.id;
        marker.visible = mine;
        if (mine) {
          const pulse = 0.5 + 0.5 * Math.sin(ctx.time * 4);
          marker.clear();
          marker.circle(0, 0, r + 10 + pulse * 3).stroke({ width: 3, color: 0xfde047, alpha: 0.7 });
          marker.circle(0, 0, r + 10).fill({ color: 0xfde047, alpha: 0.08 });
        }

        body.clear();
        body.circle(3, 5, r).fill({ color: 0x000000, alpha: 0.35 }); // shadow
        body.circle(0, 0, r).fill(flash > 0 ? 0xffffff : color);
        body.circle(-r * 0.3, -r * 0.35, r * 0.45).fill({ color: 0xffffff, alpha: 0.18 }); // shine
        body.circle(0, 0, r).stroke({ width: ally ? 4 : 2, color: ally ? 0xffffff : 0x111111 });
        const tip = { x: Math.cos(entity.facing), y: Math.sin(entity.facing) };
        const side = { x: -tip.y, y: tip.x };
        body
          .poly([
            tip.x * (r + 9),
            tip.y * (r + 9),
            tip.x * (r - 4) + side.x * 7,
            tip.y * (r - 4) + side.y * 7,
            tip.x * (r - 4) - side.x * 7,
            tip.y * (r - 4) - side.y * 7,
          ])
          .fill(0xffffff);

        // HP bar: dark frame, colored fill, a light stripe on top.
        const w = r * 2.6;
        const h = 7;
        const top = -r - 18;
        const frac = Math.max(0, entity.hp / entity.maxHp);
        const hpColor = frac > 0.5 ? 0x4ade80 : frac > 0.25 ? 0xfacc15 : 0xef4444;
        bar.clear();
        bar
          .roundRect(-w / 2 - 1.5, top - 1.5, w + 3, h + 3, 3)
          .fill({ color: 0x000000, alpha: 0.8 });
        if (frac > 0) {
          bar.roundRect(-w / 2, top, w * frac, h, 2).fill(hpColor);
          bar.rect(-w / 2, top, w * frac, 2).fill({ color: 0xffffff, alpha: 0.3 });
        }
        // Timed statuses count down in thin bars stacked above the HP bar.
        let y = top - 7;
        for (const s of entity.statuses) {
          if (!Number.isFinite(s.expiresAt)) continue;
          const left = timeLeftFraction(s.appliedAt, s.expiresAt);
          drawCountdownBar(bar, y, w, left, s.color ?? undefined, 5);
          y -= 6;
        }
        setLabel(ctx.unitLabel?.(entity) ?? null, y - 1);
      },
    };
  },
};

export const obstacleRenderer: RenderComponent = {
  create(entity: Entity): EntityView {
    const root = new Container();
    const g = new Graphics();
    root.addChild(g);
    const color = isObstacle(entity) && entity.color ? entity.color : '#57534e';
    g.circle(6, 8, entity.radius).fill({ color: 0x000000, alpha: 0.4 });
    g.circle(0, 0, entity.radius).fill(color);
    g.circle(0, 0, entity.radius).stroke({ width: 3, color: 0x1c1917 });
    g.circle(-entity.radius * 0.3, -entity.radius * 0.3, entity.radius * 0.35).fill({
      color: 0xffffff,
      alpha: 0.08,
    });
    return {
      root,
      update(_entity, pos) {
        root.position.set(pos.x, pos.y);
      },
    };
  },
};
