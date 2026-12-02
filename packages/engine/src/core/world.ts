import { add, distance, dot, lerp, normalize, scale, sub, type Vec2 } from '../math/vec2.js';
import { Rng } from '../math/rng.js';
import { Terrain } from '../map/terrain.js';
import type { MapDefinition } from '../map/map-schema.js';
import { DEFAULT_MOTION, stepUnitMotion, type MotionConfig } from '../physics/movement.js';
import {
  circlesOverlap,
  clampToBounds,
  resolveUnitPair,
  resolveUnitVsCircle,
  resolveUnitVsShape,
  sweptCircleHit,
  type Rect,
} from '../physics/collision.js';
import { Teams, type FriendlyFireEffect } from '../teams/teams.js';
import type { AbilityRegistry } from '../abilities/ability.js';
import { AbilitySystem } from '../abilities/ability-system.js';
import type { ItemRegistry } from '../items/item.js';
import { ItemSystem } from '../items/item-system.js';
import { VisionSystem } from '../vision/vision.js';
import { EventBus } from './events.js';
import {
  Layer,
  MOD,
  STATUS_TAGS,
  createUnit,
  hasStatusTag,
  isLink,
  isObstacle,
  isProjectile,
  isUnit,
  isZone,
  layersInteract,
  type Contact,
  type Entity,
  type EntityBase,
  type HitResponse,
  type Link,
  type LinkOptions,
  type Obstacle,
  type ObstacleOptions,
  type Projectile,
  type ProjectileOptions,
  type StatusEffect,
  type StatusEndReason,
  type StatusOptions,
  type Unit,
  type UnitOptions,
  type Zone,
  type ZoneOptions,
} from './entity.js';
import type { EntityId, TeamId } from './ids.js';

export interface WorldConfig {
  motion: MotionConfig;
  /** Restitution when units bump into each other or walls (0 = dead stop, 1 = elastic). */
  bounce: number;
  /** Collision solver passes per tick. */
  collisionIterations: number;
  /** Seconds after the last hit during which an attacker gets the kill (e.g. lava deaths). */
  killCreditWindow: number;
  /** Seconds after the last hit during which other attackers get an assist. */
  assistWindow: number;
  /** Knockback multiplier that grows with (non-hazard) damage taken. */
  knockbackGrowth: { enabled: boolean; perDamage: number; max: number };
  /** Apply terrain damage. Off in client-side prediction worlds. */
  hazards: boolean;
  /**
   * How far past the map's edges units can go (and projectiles fly), in world units. 0: the map
   * edge is a wall that units bounce off. Lava Arena sets it high so a big hit throws you off
   * the screen and into the lava beyond, instead of off an invisible wall back toward the middle.
   */
  outOfBounds: number;
  /**
   * Fog of war: teams see enemies (and their projectiles and zones) only inside their vision
   * (`unit.sight`, zones with `sight`). See `VisionSystem`.
   */
  fogOfWar: boolean;
  seed?: number;
}

export const DEFAULT_WORLD_CONFIG: WorldConfig = {
  motion: DEFAULT_MOTION,
  bounce: 0.4,
  collisionIterations: 2,
  killCreditWindow: 6,
  assistWindow: 8,
  knockbackGrowth: { enabled: false, perDamage: 0.01, max: 3 },
  hazards: true,
  outOfBounds: 0,
  fogOfWar: false,
};

/** Bounces a projectile may make in one tick (a corner can send it back and forth). */
const MAX_BOUNCES_PER_TICK = 4;
/** How far a bounced projectile is moved off the surface, so it doesn't touch it again. */
const BOUNCE_CLEARANCE = 0.5;

export interface DamageEvent {
  targetId: EntityId;
  sourceId: EntityId | null;
  amount: number;
  /** e.g. "hazard:lava", "ability:fireball". */
  cause: string;
  hpAfter: number;
}

export interface KnockbackEvent {
  targetId: EntityId;
  sourceId: EntityId | null;
  impulse: Vec2;
}

export interface DeathEvent {
  unitId: EntityId;
  killerId: EntityId | null;
  /** What the killer last hit them with, e.g. "ability:fireball" before a lava death. */
  killerCause: string | null;
  assistIds: EntityId[];
  /** What finished them, e.g. "hazard:lava" or "ability:fireball". */
  cause: string;
}

export interface CastEvent {
  casterId: EntityId;
  abilityId: string;
}

/** An active item was used. */
export interface UseEvent {
  casterId: EntityId;
  itemId: string;
}

/**
 * A purely visual moment (explosion, shockwave ring, blink flash) for clients to render.
 * `kind` is mode-defined; clients look it up in their effect registry.
 */
export interface EffectEvent {
  kind: string;
  pos: Vec2;
  radius?: number;
  dir?: Vec2;
  to?: Vec2;
  teamId?: TeamId | null;
}

export interface EngineEvents {
  damage: DamageEvent;
  knockback: KnockbackEvent;
  death: DeathEvent;
  cast: CastEvent;
  use: UseEvent;
  effect: EffectEvent;
}

export interface WorldOptions {
  map: MapDefinition;
  teams?: Teams;
  config?: Partial<WorldConfig>;
  /** Abilities units in this world can own and cast. */
  abilities?: AbilityRegistry;
  /** Items units in this world can carry and use. */
  items?: ItemRegistry;
}

export interface EffectOptions {
  /** The entity responsible (the caster, not the projectile). Null for environment. */
  source?: EntityBase | null;
  cause?: string;
}

/** What a line trace touched first. */
export interface TraceHit {
  /** Where the trace stopped (the center of the traced circle at contact). */
  point: Vec2;
  /** 0..1 along the line. */
  t: number;
  unit: Unit | null;
  /** Null for a unit hit, or for terrain that blocks projectiles. */
  obstacle: Obstacle | null;
}

/** The generic simulation. Knows nothing about any game mode. */
export class World {
  readonly config: WorldConfig;
  readonly map: MapDefinition;
  readonly terrain: Terrain;
  readonly teams: Teams;
  readonly events = new EventBus<EngineEvents>();
  readonly rng: Rng;
  readonly entities = new Map<EntityId, Entity>();
  readonly abilities: AbilitySystem;
  readonly items: ItemSystem;
  readonly vision: VisionSystem;
  time = 0;
  tick = 0;
  private nextId = 1;

  constructor(opts: WorldOptions) {
    this.config = { ...DEFAULT_WORLD_CONFIG, ...opts.config };
    this.map = opts.map;
    this.terrain = new Terrain(opts.map);
    this.teams = opts.teams ?? new Teams();
    this.rng = new Rng(this.config.seed);
    this.abilities = new AbilitySystem(this, opts.abilities);
    this.items = new ItemSystem(this, opts.items);
    this.vision = new VisionSystem(this);
    for (const o of opts.map.obstacles) {
      const obstacle = this.spawnObstacle({
        pos: o.center,
        radius: o.radius,
        color: o.color ?? null,
        blocksUnits: o.blocksUnits,
        blocksProjectiles: o.blocksProjectiles,
        ...(o.hp !== undefined ? { hp: o.hp } : {}),
      });
      obstacle.mapObstacleId = o.id ?? null;
    }
  }

  /** Add an obstacle (pillar, boulder...). With `hp` it's breakable. */
  spawnObstacle(opts: ObstacleOptions): Obstacle {
    const blocksUnits = opts.blocksUnits ?? true;
    const blocksProjectiles = opts.blocksProjectiles ?? true;
    const obstacle: Obstacle = {
      id: this.nextId++,
      kind: 'obstacle',
      renderKey: opts.renderKey ?? 'obstacle',
      pos: { ...opts.pos },
      radius: opts.radius,
      teamId: null,
      layers: Layer.Obstacle,
      collidesWith: (blocksUnits ? Layer.Unit : 0) | (blocksProjectiles ? Layer.Projectile : 0),
      mapObstacleId: null,
      blocksUnits,
      blocksProjectiles,
      color: opts.color ?? null,
      hp: opts.hp ?? null,
      maxHp: opts.hp ?? null,
    };
    this.entities.set(obstacle.id, obstacle);
    return obstacle;
  }

  /**
   * Damage a breakable obstacle. At 0 hp it shatters: it's removed and an `obstacle-break`
   * effect is emitted. Returns the damage dealt (0 for indestructible ones).
   */
  damageObstacle(obstacle: Obstacle, amount: number): number {
    if (obstacle.hp === null || amount <= 0 || !this.entities.has(obstacle.id)) return 0;
    const dealt = Math.min(amount, obstacle.hp);
    obstacle.hp -= dealt;
    if (obstacle.hp <= 0) {
      this.entities.delete(obstacle.id);
      this.emitEffect({
        kind: 'obstacle-break',
        pos: { ...obstacle.pos },
        radius: obstacle.radius,
      });
    }
    return dealt;
  }

  /** Obstacles overlapping a circle. */
  obstaclesInRadius(center: Vec2, radius: number): Obstacle[] {
    return [...this.obstacles()].filter((o) => distance(o.pos, center) <= radius + o.radius);
  }

  // ---- entities -------------------------------------------------------------------------

  spawnUnit(opts: UnitOptions): Unit {
    const unit = createUnit(this.nextId++, opts);
    this.entities.set(unit.id, unit);
    return unit;
  }

  get(id: EntityId): Entity | undefined {
    return this.entities.get(id);
  }

  getObstacle(id: EntityId): Obstacle | undefined {
    const e = this.entities.get(id);
    return e && isObstacle(e) ? e : undefined;
  }

  getUnit(id: EntityId): Unit | undefined {
    const e = this.entities.get(id);
    return e && isUnit(e) ? e : undefined;
  }

  remove(id: EntityId): void {
    this.entities.delete(id);
  }

  *units(): Iterable<Unit> {
    for (const e of this.entities.values()) if (isUnit(e)) yield e;
  }

  *obstacles(): Iterable<Obstacle> {
    for (const e of this.entities.values()) if (isObstacle(e)) yield e;
  }

  *projectiles(): Iterable<Projectile> {
    for (const e of this.entities.values()) if (isProjectile(e)) yield e;
  }

  spawnProjectile(opts: ProjectileOptions): Projectile {
    const p: Projectile = {
      id: this.nextId++,
      kind: 'projectile',
      renderKey: opts.renderKey,
      pos: { ...opts.pos },
      radius: opts.radius,
      teamId: opts.teamId !== undefined ? opts.teamId : (opts.owner?.teamId ?? null),
      layers: Layer.Projectile,
      collidesWith: Layer.Unit | Layer.Obstacle | Layer.Projectile,
      ownerId: opts.owner?.id ?? null,
      abilityId: opts.abilityId ?? null,
      vel: { ...opts.vel },
      expiresAt: this.time + opts.lifetime,
      hitIds: new Set(),
      structureDamage: opts.structureDamage ?? 0,
      bounces: 0,
      trail: null,
      hooks: opts.hooks ?? {},
    };
    this.entities.set(p.id, p);
    return p;
  }

  /** The unit that fired a projectile, if it still exists. */
  projectileOwner(p: Projectile): Unit | undefined {
    return p.ownerId === null ? undefined : this.getUnit(p.ownerId);
  }

  *zones(): Iterable<Zone> {
    for (const e of this.entities.values()) if (isZone(e)) yield e;
  }

  *links(): Iterable<Link> {
    for (const e of this.entities.values()) if (isLink(e)) yield e;
  }

  spawnZone(opts: ZoneOptions): Zone {
    const z: Zone = {
      id: this.nextId++,
      kind: 'zone',
      renderKey: opts.renderKey,
      pos: { ...opts.pos },
      radius: opts.radius,
      teamId: opts.teamId !== undefined ? opts.teamId : (opts.owner?.teamId ?? null),
      layers: Layer.None,
      collidesWith: Layer.None,
      ownerId: opts.owner?.id ?? null,
      abilityId: opts.abilityId ?? null,
      createdAt: this.time,
      expiresAt: this.time + opts.lifetime,
      sight: opts.sight ?? 0,
      hidden: opts.hidden ?? false,
      hooks: opts.hooks ?? {},
    };
    this.entities.set(z.id, z);
    return z;
  }

  spawnLink(opts: LinkOptions): Link {
    const l: Link = {
      id: this.nextId++,
      kind: 'link',
      renderKey: opts.renderKey,
      pos: lerp(opts.a.pos, opts.b.pos, 0.5),
      radius: 0,
      teamId: opts.owner?.teamId ?? null,
      layers: Layer.None,
      collidesWith: Layer.None,
      ownerId: opts.owner?.id ?? null,
      abilityId: opts.abilityId ?? null,
      a: opts.a.id,
      b: opts.b.id,
      createdAt: this.time,
      expiresAt: this.time + opts.lifetime,
      hooks: opts.hooks ?? {},
    };
    this.entities.set(l.id, l);
    return l;
  }

  /** Remove every projectile (e.g. between rounds). */
  clearProjectiles(): void {
    for (const p of [...this.projectiles()]) this.entities.delete(p.id);
  }

  /** Remove every projectile, zone and link (between rounds). Statuses end on revive. */
  clearTransient(): void {
    for (const e of [...this.entities.values()]) {
      if (isProjectile(e) || isZone(e) || isLink(e)) this.entities.delete(e.id);
    }
  }

  /** Living units whose bodies overlap a circle. */
  unitsInRadius(center: Vec2, radius: number): Unit[] {
    return [...this.units()].filter((u) => u.alive && distance(u.pos, center) <= radius + u.radius);
  }

  /**
   * Trace a circle of `radius` (0 for a thin line) from `from` to `to`: the first living unit
   * passing `filter`, obstacle or projectile-blocking terrain it touches. Null if none.
   */
  traceLine(
    from: Vec2,
    to: Vec2,
    radius: number,
    filter: (unit: Unit) => boolean = () => true,
  ): TraceHit | null {
    let best: TraceHit | null = null;
    const consider = (t: number, unit: Unit | null, obstacle: Obstacle | null): void => {
      if (!best || t < best.t) best = { t, point: lerp(from, to, t), unit, obstacle };
    };
    for (const u of this.units()) {
      if (!u.alive || !filter(u)) continue;
      const t = sweptCircleHit(from, to, radius, u.pos, u.radius);
      if (t !== null) consider(t, u, null);
    }
    for (const o of this.obstacles()) {
      if (!o.blocksProjectiles) continue;
      const t = sweptCircleHit(from, to, radius, o.pos, o.radius);
      if (t !== null) consider(t, null, o);
    }
    const samples = Math.max(4, Math.ceil(distance(from, to) / 24));
    for (let i = 1; i <= samples; i++) {
      if (this.terrain.sample(lerp(from, to, i / samples)).type.blocksProjectiles) {
        consider((i - 1) / samples, null, null);
        break;
      }
    }
    return best;
  }

  // ---- statuses ---------------------------------------------------------------------------

  /** Put a status on a unit, replacing one with the same id. */
  addStatus(unit: Unit, opts: StatusOptions): StatusEffect {
    const old = unit.statuses.find((s) => s.id === opts.id);
    if (old) this.endStatus(unit, old, 'replaced');
    const status: StatusEffect = {
      id: opts.id,
      sourceId: opts.source?.id ?? null,
      appliedAt: this.time,
      expiresAt: this.time + opts.duration,
      tags: opts.tags ?? [],
      breaksOnCast: opts.breaksOnCast ?? false,
      color: opts.color ?? null,
      mods: opts.mods ?? {},
      hooks: opts.hooks ?? {},
    };
    unit.statuses.push(status);
    return status;
  }

  removeStatus(unit: Unit, id: string, reason: StatusEndReason = 'removed'): boolean {
    const s = unit.statuses.find((x) => x.id === id);
    if (s) this.endStatus(unit, s, reason);
    return s !== undefined;
  }

  hasStatus(unit: Unit, id: string): boolean {
    return unit.statuses.some((s) => s.id === id);
  }

  hasTag(unit: Unit, tag: string): boolean {
    return hasStatusTag(unit, tag);
  }

  // ---- modifiers --------------------------------------------------------------------------

  /**
   * A named bonus on a unit: its permanent `bonuses`, plus every status's `mods`, plus every
   * carried item's `mods`. Abilities read their own keys (`world.mod(caster, 'hookDamage')`);
   * the engine applies `MOD.moveSpeed`, `MOD.moveSpeedPct` and `MOD.sight` itself.
   */
  mod(unit: Unit, key: string): number {
    let sum = unit.bonuses[key] ?? 0;
    for (const s of unit.statuses) sum += s.mods[key] ?? 0;
    return sum + this.items.modSum(unit, key);
  }

  /** Walking speed with bonuses (before terrain): (base + flat) × (1 + percent). */
  moveSpeed(unit: Unit): number {
    const flat = unit.moveSpeed + this.mod(unit, MOD.moveSpeed);
    return Math.max(0, flat * Math.max(0, 1 + this.mod(unit, MOD.moveSpeedPct)));
  }

  /** Invisible to enemies (they don't get it in snapshots and shouldn't be able to target it). */
  isHidden(unit: Unit): boolean {
    return this.hasTag(unit, STATUS_TAGS.hidden);
  }

  /** End statuses that break when the unit casts (called by the ability system). */
  breakStatusesOnCast(unit: Unit): void {
    for (const s of unit.statuses.filter((x) => x.breaksOnCast)) this.endStatus(unit, s, 'cast');
  }

  private clearStatuses(unit: Unit, reason: StatusEndReason): void {
    for (const s of [...unit.statuses]) this.endStatus(unit, s, reason);
  }

  private endStatus(unit: Unit, status: StatusEffect, reason: StatusEndReason): void {
    const i = unit.statuses.indexOf(status);
    if (i < 0) return;
    unit.statuses.splice(i, 1);
    status.hooks.onRemove?.(this, unit, status, reason);
  }

  /** Instantly move a unit (clamped to the world's bounds); cancels its move order. */
  teleport(unit: Unit, point: Vec2): void {
    unit.pos = this.clampPoint(point, unit.radius);
    unit.moveTarget = null;
    this.vision.invalidate();
  }

  /** Where units (and projectiles) can be: the map, plus `config.outOfBounds` all around. */
  bounds(): Rect {
    const m = this.config.outOfBounds;
    return { minX: -m, minY: -m, maxX: this.map.size.width + m, maxY: this.map.size.height + m };
  }

  /** A point moved inside the bounds, at least `radius` from their edges. */
  private clampPoint(point: Vec2, radius: number): Vec2 {
    const b = this.bounds();
    return {
      x: Math.min(Math.max(point.x, b.minX + radius), b.maxX - radius),
      y: Math.min(Math.max(point.y, b.minY + radius), b.maxY - radius),
    };
  }

  /** Announce a visual effect to clients (explosions, rings, flashes). */
  emitEffect(effect: EffectEvent): void {
    this.events.emit('effect', effect);
  }

  // ---- alliances --------------------------------------------------------------------------

  isAlly(a: EntityBase, b: EntityBase): boolean {
    return this.teams.isAlly(a.teamId, b.teamId);
  }

  isEnemy(a: EntityBase, b: EntityBase): boolean {
    return this.teams.isEnemy(a.teamId, b.teamId);
  }

  /** Friendly-fire aware check. Environment (no source) and self-effects always apply. */
  canAffect(
    source: EntityBase | null | undefined,
    target: EntityBase,
    effect: FriendlyFireEffect,
  ): boolean {
    if (!source || source.id === target.id) return true;
    return this.teams.canAffect(source.teamId, target.teamId, effect);
  }

  // ---- commands ---------------------------------------------------------------------------

  commandMove(unit: Unit, point: Vec2): void {
    if (!unit.alive) return;
    unit.moveTarget = this.clampPoint(point, unit.radius);
  }

  commandStop(unit: Unit): void {
    unit.moveTarget = null;
  }

  // ---- combat -----------------------------------------------------------------------------

  /** Deal damage, respecting friendly fire. Returns the damage actually dealt. */
  dealDamage(target: Unit, amount: number, opts: EffectOptions = {}): number {
    if (!target.alive || amount <= 0) return 0;
    const source = opts.source ?? null;
    if (!this.canAffect(source, target, 'damage')) return 0;
    const dealt = Math.min(amount, target.hp);
    const cause = opts.cause ?? 'unknown';
    target.hp -= dealt;
    this.creditHit(target, source, cause);
    const growth = this.config.knockbackGrowth;
    if (growth.enabled && source) {
      target.knockbackMul = Math.min(growth.max, target.knockbackMul + dealt * growth.perDamage);
    }
    this.events.emit('damage', {
      targetId: target.id,
      sourceId: source?.id ?? null,
      amount: dealt,
      cause,
      hpAfter: target.hp,
    });
    if (target.hp <= 0) this.kill(target, cause);
    return dealt;
  }

  /** Restore hit points (capped at max). Returns how much was healed. */
  heal(target: Unit, amount: number): number {
    if (!target.alive || amount <= 0) return 0;
    const healed = Math.min(amount, target.maxHp - target.hp);
    target.hp += healed;
    return healed;
  }

  /** Add an impulse (velocity change before mass / multiplier) to a unit's knockback. */
  applyKnockback(target: Unit, impulse: Vec2, opts: EffectOptions = {}): boolean {
    if (!target.alive) return false;
    const source = opts.source ?? null;
    if (!this.canAffect(source, target, 'knockback')) return false;
    const effective = scale(impulse, target.knockbackMul / target.mass);
    target.knockbackVel = add(target.knockbackVel, effective);
    this.creditHit(target, source, opts.cause ?? 'unknown');
    this.events.emit('knockback', { targetId: target.id, sourceId: source?.id ?? null, impulse });
    return true;
  }

  kill(unit: Unit, cause: string): void {
    if (!unit.alive) return;
    unit.alive = false;
    unit.hp = 0;
    unit.moveTarget = null;
    unit.vel = { x: 0, y: 0 };
    unit.knockbackVel = { x: 0, y: 0 };
    this.clearStatuses(unit, 'death');
    const { killerId, killerCause, assistIds } = this.creditFor(unit);
    this.events.emit('death', { unitId: unit.id, killerId, killerCause, assistIds, cause });
  }

  revive(unit: Unit, pos: Vec2, hp = unit.maxHp): void {
    unit.alive = true;
    unit.hp = Math.min(hp, unit.maxHp);
    unit.pos = { ...pos };
    unit.moveTarget = null;
    unit.vel = { x: 0, y: 0 };
    unit.knockbackVel = { x: 0, y: 0 };
    unit.knockbackMul = 1;
    unit.recentAttackers.clear();
    unit.lastSafeAt = this.time;
    this.clearStatuses(unit, 'removed');
    this.vision.invalidate();
  }

  /**
   * Remember an enemy's hit for kill credit. `dealDamage` and `applyKnockback` do this; call it
   * directly for effects that are neither (e.g. swapping positions with someone).
   */
  creditHit(target: Unit, source: EntityBase | null, cause = 'unknown'): void {
    if (source && source.id !== target.id && this.isEnemy(source, target)) {
      target.recentAttackers.set(source.id, { at: this.time, cause });
    }
  }

  /**
   * Who gets the kill: the most recent enemy attacker whose hit was within the credit window,
   * or who knocked the victim off safe ground within the window and the victim never made it
   * back (so a long, hopeless swim in lava still counts as their kill). `killerCause` is what
   * the killer last hit them with.
   */
  private creditFor(unit: Unit): {
    killerId: EntityId | null;
    killerCause: string | null;
    assistIds: EntityId[];
  } {
    const window = this.config.killCreditWindow;
    const stillSwimming = unit.lastSafeAt < this.time;
    let killerId: EntityId | null = null;
    let killerCause: string | null = null;
    let latest = -Infinity;
    for (const [id, { at, cause }] of unit.recentAttackers) {
      const recent = this.time - at <= window;
      const sentIntoHazard =
        stillSwimming && unit.lastSafeAt >= at && unit.lastSafeAt - at <= window;
      if ((recent || sentIntoHazard) && at > latest) {
        latest = at;
        killerId = id;
        killerCause = cause;
      }
    }
    const assistIds = [...unit.recentAttackers]
      .filter(([id, hit]) => id !== killerId && this.time - hit.at <= this.config.assistWindow)
      .map(([id]) => id);
    return { killerId, killerCause, assistIds };
  }

  // ---- simulation -------------------------------------------------------------------------

  /**
   * One tick: statuses, zones and links act (they may push units) → movement → collisions →
   * projectiles → terrain hazards → expired statuses end.
   */
  step(dt: number): void {
    const units = [...this.units()].filter((u) => u.alive);

    this.tickStatuses(units, dt);
    this.stepZones(dt);
    this.stepLinks(dt);

    for (const u of units) {
      if (!u.alive) continue;
      const terrainSpeed = this.terrain.sample(u.pos).type.speedMultiplier;
      stepUnitMotion(u, dt, this.config.motion, terrainSpeed, this.moveSpeed(u));
    }

    this.resolveCollisions(units.filter((u) => u.alive));
    this.stepProjectiles(dt);

    for (const u of units) {
      if (!u.alive || !this.config.hazards) continue;
      const t = this.terrain.sample(u.pos);
      if (t.type.damagePerSecond > 0) {
        this.dealDamage(u, t.type.damagePerSecond * dt, { cause: `hazard:${t.id}` });
      } else {
        u.lastSafeAt = this.time + dt; // safe through the end of this step
      }
    }

    this.time += dt;
    this.tick++;
    for (const u of this.units()) {
      for (const s of [...u.statuses])
        if (this.expired(s.expiresAt)) this.endStatus(u, s, 'expired');
    }
    for (const l of this.links()) this.placeLink(l);
  }

  /**
   * Has `at` passed by the end of the next `dt`? With a little slack, so summed-up float steps
   * (15 × 1/30 = 0.49999…) don't run timers one tick long.
   */
  private expired(at: number, dt = 0): boolean {
    return this.time + dt >= at - 1e-6;
  }

  private tickStatuses(units: readonly Unit[], dt: number): void {
    for (const u of units) {
      for (const s of [...u.statuses]) {
        if (u.alive && u.statuses.includes(s)) s.hooks.onTick?.(this, u, s, dt);
      }
    }
  }

  // ---- zones and links ----------------------------------------------------------------------

  private stepZones(dt: number): void {
    for (const z of [...this.zones()]) {
      if (!this.entities.has(z.id)) continue;
      z.hooks.onTick?.(this, z, dt);
      if (this.entities.has(z.id) && this.expired(z.expiresAt, dt)) {
        z.hooks.onExpire?.(this, z);
        this.entities.delete(z.id);
      }
    }
  }

  private stepLinks(dt: number): void {
    for (const l of [...this.links()]) {
      if (!this.entities.has(l.id)) continue;
      if (!this.linkIntact(l)) {
        l.hooks.onBreak?.(this, l);
        this.entities.delete(l.id);
        continue;
      }
      l.hooks.onTick?.(this, l, dt);
      if (this.entities.has(l.id) && this.expired(l.expiresAt, dt)) {
        l.hooks.onExpire?.(this, l);
        this.entities.delete(l.id);
      }
    }
  }

  private linkIntact(l: Link): boolean {
    const alive = (e: Entity | undefined): boolean => !!e && (!isUnit(e) || e.alive);
    return alive(this.entities.get(l.a)) && alive(this.entities.get(l.b));
  }

  private placeLink(l: Link): void {
    const a = this.entities.get(l.a);
    const b = this.entities.get(l.b);
    if (a && b) l.pos = lerp(a.pos, b.pos, 0.5);
  }

  // ---- projectiles --------------------------------------------------------------------------

  private stepProjectiles(dt: number): void {
    const bounds = this.bounds();
    const starts = new Map<EntityId, Vec2>();
    for (const p of [...this.projectiles()]) {
      if (!this.entities.has(p.id)) continue; // destroyed earlier this tick
      p.hooks.onUpdate?.(this, p, dt);
      if (!this.entities.has(p.id)) continue;
      const from = p.pos;
      starts.set(p.id, from);
      const to = add(from, scale(p.vel, dt));
      const result = this.sweepProjectile(p, from, to);
      if (result === 'destroyed') continue;
      const r = p.radius;
      const out =
        p.pos.x < bounds.minX - r ||
        p.pos.y < bounds.minY - r ||
        p.pos.x > bounds.maxX + r ||
        p.pos.y > bounds.maxY + r;
      if (out && result === 'moved') {
        this.entities.delete(p.id);
      } else if (this.expired(p.expiresAt, dt)) {
        p.hooks.onExpire?.(this, p);
        this.entities.delete(p.id);
      }
    }
    this.collideProjectiles(starts);
  }

  /**
   * Move a projectile along its path, resolving hits in order. A status on the unit hit (a
   * spell shield) may intercept it, which stops it at the contact point for this tick. A
   * `bounce` off an obstacle, a wall or the map's edge reflects it and sweeps the rest of the
   * way in the new direction (up to `MAX_BOUNCES_PER_TICK` times).
   */
  private sweepProjectile(
    p: Projectile,
    from: Vec2,
    to: Vec2,
  ): 'destroyed' | 'intercepted' | 'moved' {
    for (let leg = 0; ; leg++) {
      const result = this.sweepLeg(p, from, to, leg < MAX_BOUNCES_PER_TICK);
      if (typeof result === 'string') return result;
      ({ from, to } = result);
    }
  }

  /** One straight leg of a projectile's move. Returns the next leg after a bounce. */
  private sweepLeg(
    p: Projectile,
    from: Vec2,
    to: Vec2,
    mayBounce: boolean,
  ): 'destroyed' | 'intercepted' | 'moved' | { from: Vec2; to: Vec2 } {
    type Hit =
      | { t: number; unit: Unit }
      | { t: number; obstacle: Obstacle | null; normal: (point: Vec2) => Vec2 };
    const hits: Hit[] = [];
    for (const u of this.units()) {
      if (!u.alive || u.id === p.ownerId || p.hitIds.has(u.id) || !layersInteract(p, u)) continue;
      // Allies are only hit when friendly fire says spells collide with them.
      if (!this.isEnemy(p, u) && !this.canAffect(p, u, 'collide')) continue;
      const t = sweptCircleHit(from, to, p.radius, u.pos, u.radius);
      if (t !== null) hits.push({ t, unit: u });
    }
    for (const o of this.obstacles()) {
      if (!o.blocksProjectiles) continue;
      const t = sweptCircleHit(from, to, p.radius, o.pos, o.radius);
      if (t !== null) hits.push({ t, obstacle: o, normal: (at) => normalize(sub(at, o.pos)) });
    }
    const wall = this.terrainHit(from, to, p.radius);
    if (wall) hits.push({ t: wall.t, obstacle: null, normal: () => wall.normal });
    const edge = this.boundsHit(from, to, p.radius);
    if (edge) hits.push({ t: edge.t, obstacle: null, normal: () => edge.normal });
    hits.sort((a, b) => a.t - b.t);

    for (const hit of hits) {
      p.pos = lerp(from, to, hit.t);
      const vel = { ...p.vel };
      let response: HitResponse;
      if ('unit' in hit) {
        if (!hit.unit.alive) continue;
        if (this.interceptedByStatus(p, hit.unit)) {
          // It still overlaps the unit: don't let it be intercepted (or hit it) again.
          p.hitIds.add(hit.unit.id);
          return this.entities.has(p.id) ? 'intercepted' : 'destroyed';
        }
        p.hitIds.add(hit.unit.id);
        response = p.hooks.onHitUnit?.(this, p, hit.unit) ?? 'destroy';
        if (response === 'bounce') response = 'pass'; // units aren't walls
      } else {
        const contact: Contact = { point: { ...p.pos }, normal: hit.normal(p.pos) };
        // Already moving away from it (e.g. it started out touching): not a hit.
        if (dot(p.vel, contact.normal) >= 0 && hit.t === 0) continue;
        if (hit.obstacle && p.structureDamage > 0) {
          this.damageObstacle(hit.obstacle, p.structureDamage);
        }
        response = p.hooks.onHitObstacle?.(this, p, hit.obstacle, contact) ?? 'destroy';
        if (response === 'bounce' && this.entities.has(p.id)) {
          const vn = dot(p.vel, contact.normal);
          if (vn < 0) p.vel = sub(p.vel, scale(contact.normal, 2 * vn));
          p.bounces++;
          p.pos = add(p.pos, scale(contact.normal, BOUNCE_CLEARANCE));
          if (!mayBounce) return 'moved';
          const rest = distance(from, to) * (1 - hit.t);
          return { from: p.pos, to: add(p.pos, scale(normalize(p.vel), rest)) };
        }
      }
      if (response === 'destroy' || !this.entities.has(p.id)) {
        this.entities.delete(p.id);
        return 'destroyed';
      }
      // The handler stopped or turned it (a hook that caught someone): its move ends here.
      if (p.vel.x !== vel.x || p.vel.y !== vel.y) return 'moved';
    }
    p.pos = to;
    return 'moved';
  }

  /**
   * Where a circle of `radius` moving from `from` to `to` first runs into terrain that blocks
   * projectiles (its leading edge, found by sampling then bisecting), and the wall's normal.
   */
  private terrainHit(from: Vec2, to: Vec2, radius: number): { t: number; normal: Vec2 } | null {
    const len = distance(from, to);
    if (len < 1e-9) return null;
    const dir = scale(sub(to, from), 1 / len);
    const edge = (t: number): Vec2 => add(lerp(from, to, t), scale(dir, radius));
    const blocks = (t: number): boolean => this.terrain.sample(edge(t)).type.blocksProjectiles;
    if (blocks(0)) {
      // Already touching a wall (fired point-blank into it).
      return { t: 0, normal: this.terrain.wallNormal(from, edge(0)) ?? scale(dir, -1) };
    }
    const samples = Math.max(4, Math.ceil(len / 12));
    for (let i = 1; i <= samples; i++) {
      if (!blocks(i / samples)) continue;
      let lo = (i - 1) / samples;
      let hi = i / samples;
      for (let k = 0; k < 8; k++) {
        const mid = (lo + hi) / 2;
        if (blocks(mid)) hi = mid;
        else lo = mid;
      }
      const normal = this.terrain.wallNormal(edge(lo), edge(hi)) ?? scale(dir, -1);
      return { t: lo, normal };
    }
    return null;
  }

  /** Where a circle moving from `from` to `to` reaches the world's bounds (if it starts inside). */
  private boundsHit(from: Vec2, to: Vec2, radius: number): { t: number; normal: Vec2 } | null {
    const b = this.bounds();
    const minX = b.minX + radius;
    const minY = b.minY + radius;
    const maxX = b.maxX - radius;
    const maxY = b.maxY - radius;
    if (from.x < minX || from.x > maxX || from.y < minY || from.y > maxY) return null;
    let best: { t: number; normal: Vec2 } | null = null;
    const consider = (t: number, normal: Vec2): void => {
      if (t >= 0 && t <= 1 && (!best || t < best.t)) best = { t, normal };
    };
    const dx = to.x - from.x;
    const dy = to.y - from.y;
    if (to.x < minX && dx < 0) consider((minX - from.x) / dx, { x: 1, y: 0 });
    if (to.x > maxX && dx > 0) consider((maxX - from.x) / dx, { x: -1, y: 0 });
    if (to.y < minY && dy < 0) consider((minY - from.y) / dy, { x: 0, y: 1 });
    if (to.y > maxY && dy > 0) consider((maxY - from.y) / dy, { x: 0, y: -1 });
    return best;
  }

  private interceptedByStatus(p: Projectile, unit: Unit): boolean {
    for (const s of [...unit.statuses]) {
      if (s.hooks.interceptProjectile?.(this, unit, s, p)) return true;
    }
    return false;
  }

  /**
   * Projectile vs projectile, swept in the frame of one of them so two fast projectiles
   * flying head-on can't pass through each other between ticks.
   */
  private collideProjectiles(starts: ReadonlyMap<EntityId, Vec2>): void {
    const list = [...this.projectiles()];
    const ORIGIN = { x: 0, y: 0 };
    for (let i = 0; i < list.length; i++) {
      const a = list[i] as Projectile;
      for (let j = i + 1; j < list.length; j++) {
        const b = list[j] as Projectile;
        if (!this.entities.has(a.id)) break;
        if (!this.entities.has(b.id)) continue;
        if (a.ownerId !== null && a.ownerId === b.ownerId) continue;
        if (!this.isEnemy(a, b) && !this.canAffect(a, b, 'collide')) continue;
        const a0 = starts.get(a.id) ?? a.pos;
        const b0 = starts.get(b.id) ?? b.pos;
        const touched =
          circlesOverlap(a.pos, a.radius, b.pos, b.radius) ||
          sweptCircleHit(
            { x: a0.x - b0.x, y: a0.y - b0.y },
            { x: a.pos.x - b.pos.x, y: a.pos.y - b.pos.y },
            a.radius,
            ORIGIN,
            b.radius,
          ) !== null;
        if (!touched) continue;
        const ra = a.hooks.onHitProjectile?.(this, a, b) ?? 'destroy';
        const rb = b.hooks.onHitProjectile?.(this, b, a) ?? 'destroy';
        if (ra === 'destroy') this.entities.delete(a.id);
        if (rb === 'destroy') this.entities.delete(b.id);
      }
    }
  }

  private resolveCollisions(units: Unit[]): void {
    const { bounce } = this.config;
    const obstacles = [...this.obstacles()].filter((o) => o.blocksUnits);
    const walls = [...this.terrain.impassableRegions()];
    const bounds = this.bounds();
    for (let iter = 0; iter < this.config.collisionIterations; iter++) {
      for (let i = 0; i < units.length; i++) {
        const a = units[i] as Unit;
        for (let j = i + 1; j < units.length; j++) {
          const b = units[j] as Unit;
          if (layersInteract(a, b)) resolveUnitPair(a, b, bounce);
        }
        if (!hasStatusTag(a, STATUS_TAGS.flying)) {
          for (const o of obstacles) {
            if (layersInteract(a, o)) resolveUnitVsCircle(a, o.pos, o.radius, bounce);
          }
          for (const w of walls) resolveUnitVsShape(a, w.shape, bounce);
        }
        clampToBounds(a, bounds, bounce);
      }
    }
  }
}
