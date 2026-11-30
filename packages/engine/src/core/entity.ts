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

/** An enemy's latest hit on a unit (for kill credit and the kill announcer). */
export interface AttackRecord {
  /** Sim time of the hit. */
  at: number;
  /** What it was, e.g. "ability:fireball". */
  cause: string;
}

/** An ability a unit owns, in a hotkey slot. */
export interface AbilitySlot {
  abilityId: string;
  level: number;
  /** World time when the ability is ready again. */
  readyAt: number;
}

/**
 * Status tags the engine itself understands. Modes can use other tags freely (clients get
 * every tag for rendering).
 * - `hidden`: enemies don't receive the unit in snapshots; allies see it faded.
 */
export const STATUS_TAGS = { hidden: 'hidden' } as const;

/** Why a status ended. */
export type StatusEndReason = 'expired' | 'removed' | 'death' | 'cast' | 'replaced';

export interface StatusHooks {
  /** Every tick, before movement. */
  onTick?(world: World, unit: Unit, status: StatusEffect, dt: number): void;
  onRemove?(world: World, unit: Unit, status: StatusEffect, reason: StatusEndReason): void;
  /**
   * A projectile is about to hit this unit. Return true if the status handled it (e.g.
   * reflected it): the projectile's own `onHitUnit` is then skipped, and it stays where it
   * touched the unit until next tick.
   */
  interceptProjectile?(world: World, unit: Unit, status: StatusEffect, p: Projectile): boolean;
}

/** A timed condition on a unit (shield, invisibility, a dash...). */
export interface StatusEffect {
  /** Applying an id the unit already has replaces the old one. */
  id: string;
  sourceId: EntityId | null;
  appliedAt: number;
  expiresAt: number;
  tags: readonly string[];
  /** Removed (reason "cast") when the unit casts an ability. */
  breaksOnCast: boolean;
  /** 0xRRGGBB for the countdown bar clients draw under the unit (null: default color). */
  color: number | null;
  hooks: StatusHooks;
}

export interface StatusOptions {
  id: string;
  /** Seconds. */
  duration: number;
  source?: EntityBase | null;
  tags?: readonly string[];
  breaksOnCast?: boolean;
  /** Countdown bar color, usually the ability's color. */
  color?: number;
  hooks?: StatusHooks;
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
  recentAttackers: Map<EntityId, AttackRecord>;
  /** Last sim time the unit stood on harmless terrain (hazard kill credit). */
  lastSafeAt: number;
  statuses: StatusEffect[];
}

export interface Obstacle extends EntityBase {
  kind: 'obstacle';
  mapObstacleId: string | null;
  blocksUnits: boolean;
  blocksProjectiles: boolean;
  color: string | null;
  /** Breakable obstacles have hit points; null = indestructible. */
  hp: number | null;
  maxHp: number | null;
}

export interface ObstacleOptions {
  pos: Vec2;
  radius: number;
  /** Hit points for a breakable obstacle; omit for indestructible. */
  hp?: number;
  color?: string | null;
  blocksUnits?: boolean;
  blocksProjectiles?: boolean;
  renderKey?: string;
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
  /** Damage dealt to a breakable obstacle it hits (before `onHitObstacle`). */
  structureDamage: number;
  hooks: ProjectileHooks;
}

export interface TimedHooks<T> {
  /** Every tick while it lasts. */
  onTick?(world: World, self: T, dt: number): void;
  /** Its time ran out (not called when removed early). */
  onExpire?(world: World, self: T): void;
}

/**
 * A lasting area on the ground (a meteor's warning marker, a gravity well). Doesn't collide
 * with anything; its hooks do the work.
 */
export interface Zone extends EntityBase {
  kind: 'zone';
  ownerId: EntityId | null;
  abilityId: string | null;
  createdAt: number;
  expiresAt: number;
  hooks: TimedHooks<Zone>;
}

/**
 * A connection between two entities (a tether). `pos` follows their midpoint. It breaks when
 * either end dies or is removed.
 */
export interface Link extends EntityBase {
  kind: 'link';
  ownerId: EntityId | null;
  abilityId: string | null;
  a: EntityId;
  b: EntityId;
  createdAt: number;
  expiresAt: number;
  hooks: TimedHooks<Link> & { onBreak?(world: World, self: Link): void };
}

export type Entity = Unit | Obstacle | Projectile | Zone | Link;

export const isUnit = (e: EntityBase): e is Unit => e.kind === 'unit';
export const isObstacle = (e: EntityBase): e is Obstacle => e.kind === 'obstacle';
export const isProjectile = (e: EntityBase): e is Projectile => e.kind === 'projectile';
export const isZone = (e: EntityBase): e is Zone => e.kind === 'zone';
export const isLink = (e: EntityBase): e is Link => e.kind === 'link';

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
    statuses: [],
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
  /** Damage to breakable obstacles it hits (default 0). */
  structureDamage?: number;
  hooks?: ProjectileHooks;
}

export interface ZoneOptions {
  owner: Unit | null;
  pos: Vec2;
  radius: number;
  /** Seconds until it expires. */
  lifetime: number;
  renderKey: string;
  abilityId?: string | null;
  hooks?: TimedHooks<Zone>;
}

export interface LinkOptions {
  owner: Unit | null;
  a: EntityBase;
  b: EntityBase;
  /** Seconds until it expires. */
  lifetime: number;
  renderKey: string;
  abilityId?: string | null;
  hooks?: Link['hooks'];
}
