import type { Container } from 'pixi.js';
import type { Entity, TeamId, Teams, Vec2 } from '@gandaland/engine';

export interface RenderContext {
  /** Seconds since the renderer started (for animation). */
  time: number;
  /** Seconds since the last frame. */
  dt: number;
  /** Team of the local player, for ally/enemy styling. */
  viewerTeamId: TeamId | null;
  teams: Teams;
}

/** A live view of one entity. Created by a RenderComponent and updated every frame. */
export interface EntityView {
  readonly root: Container;
  /** `pos` is the interpolated position to draw at. */
  update(entity: Entity, pos: Vec2, ctx: RenderContext): void;
  destroy?(): void;
}

export interface RenderComponent {
  create(entity: Entity, ctx: RenderContext): EntityView;
}

/** Maps an entity's `renderKey` to how it is drawn. Modes register their own keys. */
export class RenderRegistry {
  private readonly components = new Map<string, RenderComponent>();

  constructor(private readonly fallbackKey?: string) {}

  register(renderKey: string, component: RenderComponent): this {
    this.components.set(renderKey, component);
    return this;
  }

  get(renderKey: string): RenderComponent | undefined {
    return (
      this.components.get(renderKey) ??
      (this.fallbackKey ? this.components.get(this.fallbackKey) : undefined)
    );
  }
}
