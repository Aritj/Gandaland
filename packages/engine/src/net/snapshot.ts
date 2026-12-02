import { statsAt } from '../abilities/ability.js';
import {
  Layer,
  createUnit,
  type Entity,
  type Link,
  type Obstacle,
  type Projectile,
  type StatusEffect,
  type Unit,
  type Zone,
} from '../core/entity.js';
import type { EntityId, PlayerId, TeamId } from '../core/ids.js';
import type { Vec2 } from '../math/vec2.js';
import type { EngineEvents, World } from '../core/world.js';
import { cloneShape } from '../map/geometry.js';
import type { TerrainType } from '../map/map-schema.js';
import type { Callout } from '../mode/kill-streaks.js';
import type { RuntimeRegion, Terrain } from '../map/terrain.js';

/** Wire format for entities. Short keys keep snapshots small; numbers are rounded. */
export interface UnitSnapshot {
  kind: 'unit';
  id: EntityId;
  rk: string;
  x: number;
  y: number;
  r: number;
  team: TeamId | null;
  player: PlayerId | null;
  hp: number;
  maxHp: number;
  alive: boolean;
  facing: number;
  /** Knockback velocity (needed for prediction). */
  kx: number;
  ky: number;
  /** Move target or null. */
  mt: [number, number] | null;
  speed: number;
  mass: number;
  kbm: number;
  /** Frozen (can't walk or cast). */
  fz: boolean;
  /** Active statuses (omitted when none), for rendering. */
  st?: StatusSnapshot[];
}

export interface StatusSnapshot {
  id: string;
  tags: readonly string[];
  left: number;
  dur: number;
  /** Countdown bar color, if the status has one. */
  c?: number;
}

/**
 * Statuses, zones and links carry their timing as seconds `left` of a `dur` total. On clients
 * their start / `expiresAt` times are relative to the latest snapshot: 0 is "now", so the
 * fraction left is `expiresAt / (expiresAt - start)` (see `timeLeftFraction`).
 */
export interface ZoneSnapshot {
  kind: 'zone';
  id: EntityId;
  rk: string;
  x: number;
  y: number;
  r: number;
  team: TeamId | null;
  owner: EntityId | null;
  left: number;
  dur: number;
}

export interface LinkSnapshot {
  kind: 'link';
  id: EntityId;
  rk: string;
  x: number;
  y: number;
  team: TeamId | null;
  owner: EntityId | null;
  a: EntityId;
  b: EntityId;
  left: number;
  dur: number;
}

export interface ProjectileSnapshot {
  kind: 'projectile';
  id: EntityId;
  rk: string;
  x: number;
  y: number;
  r: number;
  team: TeamId | null;
  /** The unit that fired it. */
  owner: EntityId | null;
  /** Velocity, for trails and orientation. */
  vx: number;
  vy: number;
  /** Its `trail` points (a hook's chain), if any. Points in the viewer's fog are left out. */
  pts?: [number, number][];
}

/** The local player's ability slots (sent only to the owner). */
export interface AbilitySlotSnapshot {
  id: string;
  level: number;
  /** Seconds until ready. */
  cd: number;
  /** Full cooldown at this level (for the sweep). */
  cdMax: number;
}

/** The local player's inventory slots (sent only to the owner). */
export interface ItemSlotSnapshot {
  id: string;
  level: number;
  /** Seconds until its active part is ready. */
  cd: number;
  /** Full cooldown at this level (for the sweep). */
  cdMax: number;
  /** Uses left, for consumables. */
  ch?: number;
}

export interface ObstacleSnapshot {
  kind: 'obstacle';
  id: EntityId;
  rk: string;
  x: number;
  y: number;
  r: number;
  color: string | null;
  bu: boolean;
  bp: boolean;
  /** Breakable obstacles only: hit points and max. */
  hp?: number;
  mhp?: number;
}

export type EntitySnapshot =
  UnitSnapshot | ObstacleSnapshot | ProjectileSnapshot | ZoneSnapshot | LinkSnapshot;

export interface TerrainSnapshot {
  version: number;
  types: Record<string, TerrainType>;
  regions: RuntimeRegion[];
}

/** Gameplay events forwarded to clients (effects, kill feed, sounds). */
export type GameEventSnapshot =
  | ({ type: 'damage' } & EngineEvents['damage'])
  /**
   * Death events carry the announcer's callouts for the kill (first blood, streaks...) and the
   * players involved, so the kill feed can name them even when their units are in the fog.
   */
  | ({
      type: 'death';
      callouts: Callout[];
      victimPlayerId: PlayerId | null;
      killerPlayerId: PlayerId | null;
    } & EngineEvents['death'])
  | ({ type: 'cast' } & EngineEvents['cast'])
  | ({ type: 'effect' } & EngineEvents['effect']);

const r2 = (n: number): number => Math.round(n * 100) / 100;
const r3 = (n: number): number => Math.round(n * 1000) / 1000;

/**
 * Every entity as a viewer on `viewer.teamId` may see it (see `VisionSystem.canSee`): hidden
 * enemies (invisibility, wards) and, with fog of war, everything of theirs outside the team's
 * vision is left out, so their positions never reach that client. Projectile trails lose the
 * points the viewer can't see. Without a viewer, everything is included.
 */
export function snapshotEntities(
  world: World,
  viewer?: { teamId: TeamId | null },
): EntitySnapshot[] {
  const out: EntitySnapshot[] = [];
  for (const e of world.entities.values()) {
    if (viewer && !world.vision.canSee(viewer.teamId, e)) continue;
    const snap = snapshotEntity(e, world.time, { world });
    if (snap.kind === 'projectile' && snap.pts && viewer && world.vision.fogOfWar) {
      if (!world.teams.isAlly(viewer.teamId, e.teamId)) {
        snap.pts = snap.pts.filter(([x, y]) => world.vision.inVision(viewer.teamId, { x, y }));
      }
    }
    out.push(snap);
  }
  return out;
}

/** The viewer team's vision circles as `[x, y, radius]`, for drawing the fog. */
export function snapshotVision(world: World, teamId: TeamId | null): [number, number, number][] {
  return world.vision
    .sources(teamId)
    .map((c) => [Math.round(c.x), Math.round(c.y), Math.round(c.r)] as [number, number, number]);
}

/**
 * The events a team may know about. Without fog of war, all of them. With it: effects only
 * where the team can see (or of its own team), damage and casts only on units it can see, and
 * every death (the kill feed is public).
 */
export function eventsForTeam(
  world: World,
  events: readonly GameEventSnapshot[],
  teamId: TeamId | null,
): GameEventSnapshot[] {
  if (!world.vision.fogOfWar) return [...events];
  const sees = (id: EntityId): boolean => {
    const e = world.get(id);
    return !!e && world.vision.canSee(teamId, e);
  };
  return events.filter((ev) => {
    switch (ev.type) {
      case 'death':
        return true;
      case 'damage':
        return sees(ev.targetId);
      case 'cast':
        return sees(ev.casterId);
      case 'effect':
        return (
          (ev.teamId != null && world.teams.isAlly(teamId, ev.teamId)) ||
          world.vision.inVision(teamId, ev.pos, ev.radius ?? 0) ||
          (ev.to !== undefined && world.vision.inVision(teamId, ev.to))
        );
    }
  });
}

/**
 * One entity in wire format. `time` is the world time (for zone and link timers); with
 * `opts.world`, units carry their walking speed with bonuses (what client prediction needs).
 */
export function snapshotEntity(e: Entity, time = 0, opts: { world?: World } = {}): EntitySnapshot {
  const { world } = opts;
  if (e.kind === 'zone') {
    return {
      kind: 'zone',
      id: e.id,
      rk: e.renderKey,
      x: r2(e.pos.x),
      y: r2(e.pos.y),
      r: e.radius,
      team: e.teamId,
      owner: e.ownerId,
      left: r2(Math.max(0, e.expiresAt - time)),
      dur: r2(e.expiresAt - e.createdAt),
    };
  }
  if (e.kind === 'link') {
    return {
      kind: 'link',
      id: e.id,
      rk: e.renderKey,
      x: r2(e.pos.x),
      y: r2(e.pos.y),
      team: e.teamId,
      owner: e.ownerId,
      a: e.a,
      b: e.b,
      left: r2(Math.max(0, e.expiresAt - time)),
      dur: r2(e.expiresAt - e.createdAt),
    };
  }
  if (e.kind === 'unit') {
    return {
      ...(e.statuses.length > 0
        ? {
            st: e.statuses.map((s) => ({
              id: s.id,
              tags: [...s.tags],
              left: r2(Math.max(0, s.expiresAt - time)),
              dur: r2(s.expiresAt - s.appliedAt),
              ...(s.color !== null ? { c: s.color } : {}),
            })),
          }
        : {}),
      kind: 'unit',
      id: e.id,
      rk: e.renderKey,
      x: r2(e.pos.x),
      y: r2(e.pos.y),
      r: e.radius,
      team: e.teamId,
      player: e.playerId,
      hp: Math.round(e.hp * 10) / 10,
      maxHp: e.maxHp,
      alive: e.alive,
      facing: r3(e.facing),
      kx: r2(e.knockbackVel.x),
      ky: r2(e.knockbackVel.y),
      mt: e.moveTarget ? [r2(e.moveTarget.x), r2(e.moveTarget.y)] : null,
      speed: world ? r2(world.moveSpeed(e)) : e.moveSpeed,
      mass: e.mass,
      kbm: r3(e.knockbackMul),
      fz: e.frozen,
    };
  }
  if (e.kind === 'projectile') {
    return {
      kind: 'projectile',
      id: e.id,
      rk: e.renderKey,
      x: r2(e.pos.x),
      y: r2(e.pos.y),
      r: e.radius,
      team: e.teamId,
      owner: e.ownerId,
      vx: r2(e.vel.x),
      vy: r2(e.vel.y),
      ...(e.trail ? { pts: e.trail.map((p) => [r2(p.x), r2(p.y)] as [number, number]) } : {}),
    };
  }
  return {
    kind: 'obstacle',
    id: e.id,
    rk: e.renderKey,
    x: r2(e.pos.x),
    y: r2(e.pos.y),
    r: e.radius,
    color: e.color,
    bu: e.blocksUnits,
    bp: e.blocksProjectiles,
    ...(e.hp !== null && e.maxHp !== null ? { hp: Math.ceil(e.hp), mhp: e.maxHp } : {}),
  };
}

/** Copy a unit snapshot's state onto an existing unit. */
export function applyUnitSnapshot(unit: Unit, s: UnitSnapshot): void {
  unit.renderKey = s.rk;
  unit.pos = { x: s.x, y: s.y };
  unit.radius = s.r;
  unit.teamId = s.team;
  unit.playerId = s.player;
  unit.hp = s.hp;
  unit.maxHp = s.maxHp;
  unit.alive = s.alive;
  unit.facing = s.facing;
  unit.knockbackVel = { x: s.kx, y: s.ky };
  unit.moveTarget = s.mt ? { x: s.mt[0], y: s.mt[1] } : null;
  unit.moveSpeed = s.speed;
  unit.mass = s.mass;
  unit.knockbackMul = s.kbm;
  unit.frozen = s.fz;
  unit.statuses = (s.st ?? []).map(statusFromSnapshot);
}

/**
 * Client-side stand-in for a status: id, tags, color and timing relative to the snapshot
 * (behavior stays on the server).
 */
function statusFromSnapshot(s: StatusSnapshot): StatusEffect {
  return {
    id: s.id,
    tags: s.tags,
    sourceId: null,
    appliedAt: -(s.dur - s.left),
    expiresAt: s.left,
    breaksOnCast: false,
    color: s.c ?? null,
    mods: {},
    hooks: {},
  };
}

/**
 * On clients: how much of a status / zone / link's time is left, from 1 (just started) to 0.
 * Pass its start (`appliedAt` or `createdAt`) and `expiresAt`.
 */
export function timeLeftFraction(start: number, expiresAt: number): number {
  const total = expiresAt - start;
  return total > 0 ? Math.min(1, Math.max(0, expiresAt / total)) : 0;
}

/** A unit's ability slots with cooldowns, for its owner's ability bar. */
export function snapshotAbilities(world: World, unit: Unit): (AbilitySlotSnapshot | null)[] {
  return unit.abilities.map((slot) => {
    if (!slot) return null;
    const def = world.abilities.definition(slot);
    return {
      id: slot.abilityId,
      level: slot.level,
      cd: r2(world.abilities.cooldownLeft(slot)),
      cdMax: def ? statsAt(def, slot.level).cooldown : 0,
    };
  });
}

/** A unit's inventory with cooldowns and charges, for its owner's item bar. */
export function snapshotItems(world: World, unit: Unit): (ItemSlotSnapshot | null)[] {
  return unit.items.map((slot) => {
    if (!slot) return null;
    const def = world.items.definition(slot);
    return {
      id: slot.itemId,
      level: slot.level,
      cd: r2(world.items.cooldownLeft(slot)),
      cdMax: def ? (statsAt(def, slot.level).cooldown ?? 0) : 0,
      ...(slot.charges !== null ? { ch: slot.charges } : {}),
    };
  });
}

const trailFrom = (pts: [number, number][] | undefined): Vec2[] | null =>
  pts ? pts.map(([x, y]) => ({ x, y })) : null;

/** Build (or update in place, if `existing` matches) an entity from its snapshot. */
export function entityFromSnapshot(s: EntitySnapshot, existing?: Entity): Entity {
  if (s.kind === 'zone') {
    const zone: Zone =
      existing?.kind === 'zone' && existing.id === s.id
        ? existing
        : {
            id: s.id,
            kind: 'zone',
            renderKey: s.rk,
            pos: { x: s.x, y: s.y },
            radius: s.r,
            teamId: s.team,
            layers: Layer.None,
            collidesWith: Layer.None,
            ownerId: s.owner,
            abilityId: null,
            createdAt: 0,
            expiresAt: 0,
            sight: 0,
            hidden: false,
            hooks: {},
          };
    zone.pos = { x: s.x, y: s.y };
    zone.radius = s.r;
    zone.createdAt = -(s.dur - s.left);
    zone.expiresAt = s.left;
    return zone;
  }
  if (s.kind === 'link') {
    const link: Link =
      existing?.kind === 'link' && existing.id === s.id
        ? existing
        : {
            id: s.id,
            kind: 'link',
            renderKey: s.rk,
            pos: { x: s.x, y: s.y },
            radius: 0,
            teamId: s.team,
            layers: Layer.None,
            collidesWith: Layer.None,
            ownerId: s.owner,
            abilityId: null,
            a: s.a,
            b: s.b,
            createdAt: 0,
            expiresAt: 0,
            hooks: {},
          };
    link.pos = { x: s.x, y: s.y };
    link.createdAt = -(s.dur - s.left);
    link.expiresAt = s.left;
    return link;
  }
  if (s.kind === 'unit') {
    const unit =
      existing?.kind === 'unit' && existing.id === s.id
        ? existing
        : createUnit(s.id, { pos: { x: s.x, y: s.y }, teamId: s.team });
    applyUnitSnapshot(unit, s);
    return unit;
  }
  if (s.kind === 'projectile') {
    if (existing?.kind === 'projectile' && existing.id === s.id) {
      existing.pos = { x: s.x, y: s.y };
      existing.vel = { x: s.vx, y: s.vy };
      existing.trail = trailFrom(s.pts);
      return existing;
    }
    const projectile: Projectile = {
      id: s.id,
      kind: 'projectile',
      renderKey: s.rk,
      pos: { x: s.x, y: s.y },
      radius: s.r,
      teamId: s.team,
      layers: Layer.Projectile,
      collidesWith: 0,
      ownerId: s.owner ?? null,
      abilityId: null,
      vel: { x: s.vx, y: s.vy },
      expiresAt: Infinity,
      hitIds: new Set(),
      structureDamage: 0,
      bounces: 0,
      trail: trailFrom(s.pts),
      hooks: {},
    };
    return projectile;
  }
  if (existing?.kind === 'obstacle' && existing.id === s.id) {
    existing.pos = { x: s.x, y: s.y };
    existing.hp = s.hp ?? null;
    return existing;
  }
  const obstacle: Obstacle = {
    id: s.id,
    kind: 'obstacle',
    renderKey: s.rk,
    pos: { x: s.x, y: s.y },
    radius: s.r,
    teamId: null,
    layers: Layer.Obstacle,
    collidesWith: (s.bu ? Layer.Unit : 0) | (s.bp ? Layer.Projectile : 0),
    mapObstacleId: null,
    blocksUnits: s.bu,
    blocksProjectiles: s.bp,
    color: s.color,
    hp: s.hp ?? null,
    maxHp: s.mhp ?? null,
  };
  return obstacle;
}

export function snapshotTerrain(terrain: Terrain): TerrainSnapshot {
  return {
    version: terrain.version,
    types: Object.fromEntries([...terrain.types].map(([id, t]) => [id, { ...t }])),
    regions: terrain.regions.map((r) => ({ ...r, shape: cloneShape(r.shape) })),
  };
}

export function applyTerrainSnapshot(terrain: Terrain, snap: TerrainSnapshot): void {
  terrain.types.clear();
  for (const [id, t] of Object.entries(snap.types)) terrain.types.set(id, { ...t });
  terrain.regions.splice(
    0,
    terrain.regions.length,
    ...snap.regions.map((r) => ({ ...r, shape: cloneShape(r.shape) })),
  );
  terrain.version = snap.version;
}
