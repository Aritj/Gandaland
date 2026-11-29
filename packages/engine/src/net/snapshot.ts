import { Layer, createUnit, type Entity, type Obstacle, type Unit } from '../core/entity.js';
import type { EntityId, PlayerId, TeamId } from '../core/ids.js';
import type { EngineEvents } from '../core/world.js';
import { cloneShape } from '../map/geometry.js';
import type { TerrainType } from '../map/map-schema.js';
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
}

export type EntitySnapshot = UnitSnapshot | ObstacleSnapshot;

export interface TerrainSnapshot {
  version: number;
  types: Record<string, TerrainType>;
  regions: RuntimeRegion[];
}

/** Gameplay events forwarded to clients (effects, kill feed, sounds). */
export type GameEventSnapshot =
  ({ type: 'damage' } & EngineEvents['damage']) | ({ type: 'death' } & EngineEvents['death']);

const r2 = (n: number): number => Math.round(n * 100) / 100;
const r3 = (n: number): number => Math.round(n * 1000) / 1000;

export function snapshotEntity(e: Entity): EntitySnapshot {
  if (e.kind === 'unit') {
    return {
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
      speed: e.moveSpeed,
      mass: e.mass,
      kbm: r3(e.knockbackMul),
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
}

/** Build (or update in place, if `existing` matches) an entity from its snapshot. */
export function entityFromSnapshot(s: EntitySnapshot, existing?: Entity): Entity {
  if (s.kind === 'unit') {
    const unit =
      existing?.kind === 'unit' && existing.id === s.id
        ? existing
        : createUnit(s.id, { pos: { x: s.x, y: s.y }, teamId: s.team });
    applyUnitSnapshot(unit, s);
    return unit;
  }
  if (existing?.kind === 'obstacle' && existing.id === s.id) {
    existing.pos = { x: s.x, y: s.y };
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
