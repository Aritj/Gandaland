import { Container, Graphics } from 'pixi.js';
import { STATUS_TAGS, isObstacle, isUnit, type Entity, type Vec2 } from '@gandaland/engine';
import type { EntityView, RenderComponent, RenderContext } from './render-registry.js';

const NEUTRAL_COLOR = 0x9ca3af;

function teamColor(entity: Entity, ctx: RenderContext): number {
  return entity.teamId ? (ctx.teams.get(entity.teamId)?.color ?? NEUTRAL_COLOR) : NEUTRAL_COLOR;
}

/** Generic unit: body, facing marker, HP bar, hit flash, ally outline. Modes can replace it. */
export const unitRenderer: RenderComponent = {
  create(): EntityView {
    const root = new Container();
    const body = new Graphics();
    const bar = new Graphics();
    root.addChild(body, bar);
    let lastHp = Number.NaN;
    let flash = 0;

    return {
      root,
      update(entity: Entity, pos: Vec2, ctx: RenderContext) {
        if (!isUnit(entity)) return;
        root.position.set(pos.x, pos.y);
        root.visible = entity.alive;
        if (!entity.alive) return;
        // Hidden units only reach allies (and their owner): draw them see-through.
        const hidden = entity.statuses.some((s) => s.tags.includes(STATUS_TAGS.hidden));
        root.alpha = hidden ? 0.4 : 1;

        if (entity.hp < lastHp) flash = 0.12;
        lastHp = entity.hp;
        flash = Math.max(0, flash - ctx.dt);

        const color = teamColor(entity, ctx);
        const r = entity.radius;
        const ally = ctx.viewerTeamId !== null && ctx.teams.isAlly(ctx.viewerTeamId, entity.teamId);
        body.clear();
        body.circle(3, 5, r).fill({ color: 0x000000, alpha: 0.35 }); // shadow
        body.circle(0, 0, r).fill(flash > 0 ? 0xffffff : color);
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

        const w = r * 2.4;
        const frac = Math.max(0, entity.hp / entity.maxHp);
        const hpColor = frac > 0.5 ? 0x4ade80 : frac > 0.25 ? 0xfacc15 : 0xef4444;
        bar.clear();
        bar.rect(-w / 2, -r - 16, w, 6).fill({ color: 0x000000, alpha: 0.7 });
        bar.rect(-w / 2, -r - 16, w * frac, 6).fill(hpColor);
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
