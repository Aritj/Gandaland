import type { Unit, UnitOptions } from '../core/entity.js';
import type { PlayerId } from '../core/ids.js';
import type { World } from '../core/world.js';
import { computeSpawnPoints } from '../map/spawns.js';
import { distance, fromAngle, normalize, scale, sub } from '../math/vec2.js';
import type { CastTarget, PlayerInfo } from '../net/protocol.js';
import { playersByTeam, type MatchContext, type MatchResult } from './game-mode.js';

/**
 * Server-side driver of one running match, implemented by each game mode (created by
 * `ServerGameMode.createMatch`). The server's match runner owns the clock, network I/O and
 * input routing; the controller owns the rules.
 */
export interface MatchController {
  readonly world: World;

  /** Current players with their team and color. */
  players(): PlayerInfo[];
  onPlayerLeave(playerId: PlayerId): void;
  /** The unit a player commands with move/stop/cast, if any. */
  controlledUnit(playerId: PlayerId): Unit | undefined;
  /** Milestone 4 replaces this with the engine ability system. */
  onCast(playerId: PlayerId, slot: number, target: CastTarget): void;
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
 * Spawn one unit per player at the map's spawn points: teams spread out, teammates grouped.
 * Returns playerId → unit.
 */
export function spawnPlayerUnits(
  world: World,
  ctx: MatchContext,
  unitOptions: (player: PlayerInfo) => Omit<UnitOptions, 'pos' | 'teamId' | 'playerId'>,
): Map<PlayerId, Unit> {
  const groups = playersByTeam(ctx);
  const points = computeSpawnPoints(
    world.map.spawns,
    groups.map((g) => g.players.length),
  );
  const units = new Map<PlayerId, Unit>();
  groups.forEach((g, teamIndex) => {
    g.players.forEach((p, slot) => {
      const pos = points[teamIndex]?.[slot] ?? {
        x: world.map.size.width / 2,
        y: world.map.size.height / 2,
      };
      const unit = world.spawnUnit({
        ...unitOptions(p),
        pos,
        teamId: p.teamId,
        playerId: p.id,
        facing: Math.atan2(world.map.size.height / 2 - pos.y, world.map.size.width / 2 - pos.x),
      });
      units.set(p.id, unit);
    });
  });
  return units;
}

/**
 * TEMPORARY debug ability until the ability system lands (milestone 4): pushes nearby units
 * away from the caster and nicks them. Respects friendly fire like everything else.
 */
export function debugShove(world: World, caster: Unit, radius = 220, strength = 900): void {
  for (const unit of world.units()) {
    if (unit === caster || !unit.alive) continue;
    const d = distance(unit.pos, caster.pos);
    if (d > radius) continue;
    const dir =
      d > 1 ? normalize(sub(unit.pos, caster.pos)) : fromAngle(world.rng.range(0, Math.PI * 2));
    world.applyKnockback(unit, scale(dir, strength * (1 - (d / radius) * 0.5)), {
      source: caster,
      cause: 'debug',
    });
    world.dealDamage(unit, 8, { source: caster, cause: 'debug' });
  }
}
