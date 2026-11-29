import type { Unit, UnitOptions } from '../core/entity.js';
import type { PlayerId } from '../core/ids.js';
import type { World } from '../core/world.js';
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
  /** Mode-specific client messages (validate `payload` yourself). */
  onModeMessage(playerId: PlayerId, name: string, payload: unknown): void;
  /** Advance rules and the world by one tick. Must call `world.step(dt)`. */
  tick(dt: number): void;
  /** Mode-specific state for one player, sent with every snapshot. */
  serializeForPlayer(playerId: PlayerId): unknown;
  /** Non-null once the match is over; the server then returns everyone to the lobby. */
  result(): MatchResult | null;
}

/** Spawn point per player from the map: teams spread out, teammates grouped. */
export function playerSpawnPoints(world: World, ctx: MatchContext): Map<PlayerId, Vec2> {
  const groups = playersByTeam(ctx);
  const points = computeSpawnPoints(
    world.map.spawns,
    groups.map((g) => g.players.length),
  );
  const center = { x: world.map.size.width / 2, y: world.map.size.height / 2 };
  const result = new Map<PlayerId, Vec2>();
  groups.forEach((g, teamIndex) => {
    g.players.forEach((p, slot) => result.set(p.id, points[teamIndex]?.[slot] ?? center));
  });
  return result;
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
): Map<PlayerId, Unit> {
  const spawns = playerSpawnPoints(world, ctx);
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
