import { add, scale, type Vec2 } from '../math/vec2.js';
import { Rng } from '../math/rng.js';
import { Terrain } from '../map/terrain.js';
import type { MapDefinition } from '../map/map-schema.js';
import { DEFAULT_MOTION, stepUnitMotion, type MotionConfig } from '../physics/movement.js';
import {
  clampToBounds,
  resolveUnitPair,
  resolveUnitVsCircle,
  resolveUnitVsShape,
} from '../physics/collision.js';
import { Teams, type FriendlyFireEffect } from '../teams/teams.js';
import { EventBus } from './events.js';
import {
  Layer,
  createUnit,
  isObstacle,
  isUnit,
  layersInteract,
  type Entity,
  type EntityBase,
  type Obstacle,
  type Unit,
  type UnitOptions,
} from './entity.js';
import type { EntityId } from './ids.js';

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
};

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
  assistIds: EntityId[];
  cause: string;
}

export interface EngineEvents {
  damage: DamageEvent;
  knockback: KnockbackEvent;
  death: DeathEvent;
}

export interface WorldOptions {
  map: MapDefinition;
  teams?: Teams;
  config?: Partial<WorldConfig>;
}

export interface EffectOptions {
  /** The entity responsible (the caster, not the projectile). Null for environment. */
  source?: EntityBase | null;
  cause?: string;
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
  time = 0;
  tick = 0;
  private nextId = 1;

  constructor(opts: WorldOptions) {
    this.config = { ...DEFAULT_WORLD_CONFIG, ...opts.config };
    this.map = opts.map;
    this.terrain = new Terrain(opts.map);
    this.teams = opts.teams ?? new Teams();
    this.rng = new Rng(this.config.seed);
    for (const o of opts.map.obstacles) {
      const obstacle: Obstacle = {
        id: this.nextId++,
        kind: 'obstacle',
        renderKey: 'obstacle',
        pos: { ...o.center },
        radius: o.radius,
        teamId: null,
        layers: Layer.Obstacle,
        collidesWith:
          (o.blocksUnits ? Layer.Unit : 0) | (o.blocksProjectiles ? Layer.Projectile : 0),
        mapObstacleId: o.id ?? null,
        blocksUnits: o.blocksUnits,
        blocksProjectiles: o.blocksProjectiles,
        color: o.color ?? null,
      };
      this.entities.set(obstacle.id, obstacle);
    }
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
    const r = unit.radius;
    unit.moveTarget = {
      x: Math.min(Math.max(point.x, r), this.map.size.width - r),
      y: Math.min(Math.max(point.y, r), this.map.size.height - r),
    };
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
    target.hp -= dealt;
    this.recordAttacker(target, source);
    const growth = this.config.knockbackGrowth;
    if (growth.enabled && source) {
      target.knockbackMul = Math.min(growth.max, target.knockbackMul + dealt * growth.perDamage);
    }
    const cause = opts.cause ?? 'unknown';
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

  /** Add an impulse (velocity change before mass / multiplier) to a unit's knockback. */
  applyKnockback(target: Unit, impulse: Vec2, opts: EffectOptions = {}): boolean {
    if (!target.alive) return false;
    const source = opts.source ?? null;
    if (!this.canAffect(source, target, 'knockback')) return false;
    const effective = scale(impulse, target.knockbackMul / target.mass);
    target.knockbackVel = add(target.knockbackVel, effective);
    this.recordAttacker(target, source);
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
    const { killerId, assistIds } = this.creditFor(unit);
    this.events.emit('death', { unitId: unit.id, killerId, assistIds, cause });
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
  }

  private recordAttacker(target: Unit, source: EntityBase | null): void {
    if (source && source.id !== target.id && this.isEnemy(source, target)) {
      target.recentAttackers.set(source.id, this.time);
    }
  }

  private creditFor(unit: Unit): { killerId: EntityId | null; assistIds: EntityId[] } {
    let killerId: EntityId | null = null;
    let latest = -Infinity;
    for (const [id, t] of unit.recentAttackers) {
      if (this.time - t <= this.config.killCreditWindow && t > latest) {
        latest = t;
        killerId = id;
      }
    }
    const assistIds = [...unit.recentAttackers]
      .filter(([id, t]) => id !== killerId && this.time - t <= this.config.assistWindow)
      .map(([id]) => id);
    return { killerId, assistIds };
  }

  // ---- simulation -------------------------------------------------------------------------

  step(dt: number): void {
    const units = [...this.units()].filter((u) => u.alive);

    for (const u of units) {
      stepUnitMotion(u, dt, this.config.motion, this.terrain.sample(u.pos).type.speedMultiplier);
    }

    this.resolveCollisions(units);

    for (const u of units) {
      if (!u.alive || !this.config.hazards) continue;
      const t = this.terrain.sample(u.pos);
      if (t.type.damagePerSecond > 0) {
        this.dealDamage(u, t.type.damagePerSecond * dt, { cause: `hazard:${t.id}` });
      }
    }

    this.time += dt;
    this.tick++;
  }

  private resolveCollisions(units: Unit[]): void {
    const { bounce } = this.config;
    const obstacles = [...this.obstacles()].filter((o) => o.blocksUnits);
    const walls = [...this.terrain.impassableRegions()];
    const { width, height } = this.map.size;
    for (let iter = 0; iter < this.config.collisionIterations; iter++) {
      for (let i = 0; i < units.length; i++) {
        const a = units[i] as Unit;
        for (let j = i + 1; j < units.length; j++) {
          const b = units[j] as Unit;
          if (layersInteract(a, b)) resolveUnitPair(a, b, bounce);
        }
        for (const o of obstacles) {
          if (layersInteract(a, o)) resolveUnitVsCircle(a, o.pos, o.radius, bounce);
        }
        for (const w of walls) resolveUnitVsShape(a, w.shape, bounce);
        clampToBounds(a, width, height, bounce);
      }
    }
  }
}
