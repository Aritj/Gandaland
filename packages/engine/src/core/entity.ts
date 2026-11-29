import type { Vec2 } from '../math/vec2.js';
import type { EntityId, PlayerId, TeamId } from './ids.js';
import type { World } from './world.js';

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

/** An ability a unit owns, in a hotkey slot. */
export interface AbilitySlot {
  abilityId: string;
  level: number;
  /** World time when the ability is ready again. */
  readyAt: number;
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
  /** Can't walk or cast (e.g. during a round countdown). Knockback still applies. */
  frozen: boolean;
  /** Abilities by hotkey slot (0 = Q, 1 = W, ...). Empty slots are null. */
  abilities: (AbilitySlot | null)[];
  /** attacker entity id → sim time of their last damage/knockback. Used for kill credit. */
  recentAttackers: Map<EntityId, number>;
  /** Last sim time the unit stood on harmless terrain (hazard kill credit). */
  lastSafeAt: number;
}

export interface Obstacle extends EntityBase {
  kind: 'obstacle';
  mapObstacleId: string | null;
  blocksUnits: boolean;
  blocksProjectiles: boolean;
  color: string | null;
}

/** What happens to a projectile after it hits something. */
export type HitResponse = 'destroy' | 'pass';

/**
 * Composable projectile behavior. Every hook is optional; the defaults are "destroy on
 * contact" for units, obstacles and other projectiles, which is what most skillshots want.
 */
export interface ProjectileHooks {
  onUpdate?(world: World, self: Projectile, dt: number): void;
  onHitUnit?(world: World, self: Projectile, unit: Unit): HitResponse;
  /** `obstacle` is null when the projectile hit terrain that blocks projectiles. */
  onHitObstacle?(world: World, self: Projectile, obstacle: Obstacle | null): HitResponse;
  onHitProjectile?(world: World, self: Projectile, other: Projectile): HitResponse;
  /** Lifetime ran out (not called when destroyed by a hit). */
  onExpire?(world: World, self: Projectile): void;
}

export interface Projectile extends EntityBase {
  kind: 'projectile';
  /** The unit that fired it (gets credit for damage and kills). */
  ownerId: EntityId | null;
  abilityId: string | null;
  vel: Vec2;
  /** World time at which it expires. */
  expiresAt: number;
  /** Units already hit (projectiles that pass through hit each unit once). */
  hitIds: Set<EntityId>;
  hooks: ProjectileHooks;
}

export type Entity = Unit | Obstacle | Projectile;

export const isUnit = (e: EntityBase): e is Unit => e.kind === 'unit';
export const isObstacle = (e: EntityBase): e is Obstacle => e.kind === 'obstacle';
export const isProjectile = (e: EntityBase): e is Projectile => e.kind === 'projectile';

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
    frozen: false,
    abilities: [],
    recentAttackers: new Map(),
    lastSafeAt: 0,
  };
}

export interface ProjectileOptions {
  owner: Unit | null;
  pos: Vec2;
  vel: Vec2;
  radius: number;
  /** Seconds until it expires. */
  lifetime: number;
  renderKey: string;
  abilityId?: string | null;
  /** Defaults to the owner's team. */
  teamId?: TeamId | null;
  hooks?: ProjectileHooks;
}
