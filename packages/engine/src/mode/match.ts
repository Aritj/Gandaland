import type { Unit, UnitOptions } from '../core/entity.js';
import type { PlayerId } from '../core/ids.js';
import type { World } from '../core/world.js';
import type { SpawnsDefinition } from '../map/map-schema.js';
import { computeSpawnPoints } from '../map/spawns.js';
import type { Vec2 } from '../math/vec2.js';
import type { PlayerInfo } from '../net/protocol.js';
import { playersByTeam, type MatchContext, type MatchResult } from './game-mode.js';

/**
 * Server-side driver of one running match, implemented by each game mode (created by
 * `ServerGameMode.createMatch`). The server's match runner owns the clock, network I/O and
 * input routing (move/stop go to `controlledUnit`, casts go through `world.abilities`); the
 * controller owns the rules.
 */
export interface MatchController {
  readonly world: World;

  /** Current players with their team and color. */
  players(): PlayerInfo[];
  onPlayerLeave(playerId: PlayerId): void;
  /** The unit a player commands with move/stop/cast, if any. */
  controlledUnit(playerId: PlayerId): Unit | undefined;
  /**
   * Should this player see everything, like a spectator, even though they have a unit? For
   * fog of war in modes without respawns: a team that's out of the round can watch the rest.
   * Default: they see what their team sees.
   */
  seesEverything?(playerId: PlayerId): boolean;
  /** Mode-specific client messages (validate `payload` yourself). */
  onModeMessage(playerId: PlayerId, name: string, payload: unknown): void;
  /** Advance rules and the world by one tick. Must call `world.step(dt)`. */
  tick(dt: number): void;
  /** Mode-specific state for one player, sent with every snapshot. */
  serializeForPlayer(playerId: PlayerId): unknown;
  /** Non-null once the match is over; the server then returns everyone to the lobby. */
  result(): MatchResult | null;
}

/**
 * Spawn point per player from the map (or `spawns`, e.g. a freshly generated layout): teams
 * spread out, teammates grouped. Points that land in a hazard or an obstacle are moved to the
 * nearest safe spot.
 */
export function playerSpawnPoints(
  world: World,
  ctx: MatchContext,
  spawns: SpawnsDefinition = world.map.spawns,
): Map<PlayerId, Vec2> {
  const groups = playersByTeam(ctx);
  const points = computeSpawnPoints(
    spawns,
    groups.map((g) => g.players.length),
  );
  const center = { x: world.map.size.width / 2, y: world.map.size.height / 2 };
  const result = new Map<PlayerId, Vec2>();
  groups.forEach((g, teamIndex) => {
    g.players.forEach((p, slot) => {
      result.set(p.id, nearestSafeSpot(world, points[teamIndex]?.[slot] ?? center, 24));
    });
  });
  return result;
}

/**
 * The closest point to `near` where a unit of `radius` stands on harmless terrain, clear of
 * obstacles (searching outward in rings). Returns `near` itself if it's already fine, or if
 * nothing safe is found within `maxDistance`.
 */
export function nearestSafeSpot(world: World, near: Vec2, radius: number, maxDistance = 400): Vec2 {
  const ok = (p: Vec2): boolean => {
    if (world.terrain.isHazard(p)) return false;
    // The whole body should be on safe ground.
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2;
      if (
        world.terrain.isHazard({ x: p.x + Math.cos(a) * radius, y: p.y + Math.sin(a) * radius })
      ) {
        return false;
      }
    }
    return world.obstaclesInRadius(p, radius + 4).length === 0;
  };
  if (ok(near)) return near;
  for (let d = 16; d <= maxDistance; d += 16) {
    const steps = Math.max(8, Math.round((d * Math.PI * 2) / 24));
    for (let i = 0; i < steps; i++) {
      const a = (i / steps) * Math.PI * 2;
      const p = { x: near.x + Math.cos(a) * d, y: near.y + Math.sin(a) * d };
      if (ok(p)) return p;
    }
  }
  return near;
}

/** Angle from a point toward the middle of the map (nice initial facing). */
export function facingCenter(world: World, pos: Vec2): number {
  return Math.atan2(world.map.size.height / 2 - pos.y, world.map.size.width / 2 - pos.x);
}

/** Spawn one unit per player at the map's spawn points. Returns playerId → unit. */
export function spawnPlayerUnits(
  world: World,
  ctx: MatchContext,
  unitOptions: (player: PlayerInfo) => Omit<UnitOptions, 'pos' | 'teamId' | 'playerId'>,
  spawnPoints: Map<PlayerId, Vec2> = playerSpawnPoints(world, ctx),
): Map<PlayerId, Unit> {
  const spawns = spawnPoints;
  const units = new Map<PlayerId, Unit>();
  for (const p of ctx.players) {
    const pos = spawns.get(p.id);
    if (!pos) continue;
    units.set(
      p.id,
      world.spawnUnit({
        ...unitOptions(p),
        pos,
        teamId: p.teamId,
        playerId: p.id,
        facing: facingCenter(world, pos),
      }),
    );
  }
  return units;
}
