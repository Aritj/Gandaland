import { Container } from 'pixi.js';
import { lerp, type Entity, type EntityId, type Vec2 } from '@gandaland/engine';
import type { EntityView, RenderContext, RenderRegistry } from './render-registry.js';

/**
 * Keeps one EntityView per entity in sync with the simulation, drawing each entity at a
 * position interpolated between the previous and current tick. Views can set `root.zIndex`
 * to draw below others (zones under units, for example).
 */
export class EntityLayer {
  readonly root = new Container({ sortableChildren: true });
  private readonly views = new Map<EntityId, EntityView>();

  constructor(private readonly registry: RenderRegistry) {}

  sync(
    entities: Iterable<Entity>,
    previous: ReadonlyMap<EntityId, Vec2>,
    alpha: number,
    ctx: RenderContext,
  ): void {
    const list = [...entities];
    const byId = new Map(list.map((e) => [e.id, e]));
    ctx = { ...ctx, entity: (id) => byId.get(id) };
    const seen = new Set<EntityId>();
    for (const entity of list) {
      seen.add(entity.id);
      let view = this.views.get(entity.id);
      if (!view) {
        const component = this.registry.get(entity.renderKey);
        if (!component) continue;
        view = component.create(entity, ctx);
        this.views.set(entity.id, view);
        this.root.addChild(view.root);
      }
      const prev = previous.get(entity.id);
      view.update(entity, prev ? lerp(prev, entity.pos, alpha) : entity.pos, ctx);
    }
    for (const [id, view] of this.views) {
      if (seen.has(id)) continue;
      view.destroy?.();
      view.root.destroy({ children: true });
      this.views.delete(id);
    }
  }
}
