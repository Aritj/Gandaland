import type { Vec2 } from '../math/vec2.js';
import type { EntityId, PlayerId, TeamId } from './ids.js';

/** Collision layer bits. Two entities interact only if each one's layer is in the other's mask. */
export const Layer = {
  None: 0,
  Unit: 1 << 0,
  Projectile: 1 << 1,
  Obstacle: 1 << 2,
} as const;

export interface EntityBase {
  id: EntityId;
  kind: string;
  /** Key into the client render-component registry. */
  renderKey: string;
  pos: Vec2;
  radius: number;
  teamId: TeamId | null;
  layers: number;
  collidesWith: number;
}

export interface Unit extends EntityBase {
  kind: 'unit';
  playerId: PlayerId | null;
  alive: boolean;
  hp: number;
  maxHp: number;
  moveSpeed: number;
  mass: number;
  /** Voluntary movement velocity this tick (derived from the move order). */
  vel: Vec2;
  /** Externally applied velocity (knockback, pulls). Decays with friction. */
  knockbackVel: Vec2;
  /** Multiplies incoming knockback. Can grow with damage taken (world config). */
  knockbackMul: number;
  moveTarget: Vec2 | null;
  /** Facing angle in radians. */
  facing: number;
  /** attacker entity id → sim time of their last damage/knockback. Used for kill credit. */
  recentAttackers: Map<EntityId, number>;
}

export interface Obstacle extends EntityBase {
  kind: 'obstacle';
  mapObstacleId: string | null;
  blocksUnits: boolean;
  blocksProjectiles: boolean;
  color: string | null;
}

export type Entity = Unit | Obstacle;

export const isUnit = (e: EntityBase): e is Unit => e.kind === 'unit';
export const isObstacle = (e: EntityBase): e is Obstacle => e.kind === 'obstacle';

export function layersInteract(a: EntityBase, b: EntityBase): boolean {
  return (a.layers & b.collidesWith) !== 0 && (b.layers & a.collidesWith) !== 0;
}

export interface UnitOptions {
  pos: Vec2;
  teamId: TeamId | null;
  playerId?: PlayerId | null;
  renderKey?: string;
  radius?: number;
  maxHp?: number;
  moveSpeed?: number;
  mass?: number;
  facing?: number;
}

export function createUnit(id: EntityId, opts: UnitOptions): Unit {
  const maxHp = opts.maxHp ?? 100;
  return {
    id,
    kind: 'unit',
    renderKey: opts.renderKey ?? 'unit',
    pos: { ...opts.pos },
    radius: opts.radius ?? 20,
    teamId: opts.teamId,
    layers: Layer.Unit,
    collidesWith: Layer.Unit | Layer.Projectile | Layer.Obstacle,
    playerId: opts.playerId ?? null,
    alive: true,
    hp: maxHp,
    maxHp,
    moveSpeed: opts.moveSpeed ?? 200,
    mass: opts.mass ?? 1,
    vel: { x: 0, y: 0 },
    knockbackVel: { x: 0, y: 0 },
    knockbackMul: 1,
    moveTarget: null,
    facing: opts.facing ?? 0,
    recentAttackers: new Map(),
  };
}
