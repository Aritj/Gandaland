import type { Unit } from '../core/entity.js';
import type { PlayerId } from '../core/ids.js';
import type { World } from '../core/world.js';
import type { CastTarget, PlayerInfo } from '../net/protocol.js';

export interface MatchPlayer {
  id: PlayerId;
  name: string;
}

/**
 * Server-side driver of one running match, implemented by each game mode. The server's match
 * runner owns the clock, network I/O and input routing; the controller owns the rules.
 *
 * Milestone 2 subset. Milestone 3 adds the GameModeDefinition (settings schema, team config,
 * createMatch) and phases; milestone 4 replaces `onCast` with the engine ability system.
 */
export interface MatchController {
  readonly modeId: string;
  readonly world: World;

  /** Current players with their team and color (teams can change as players join). */
  players(): PlayerInfo[];
  onPlayerJoin(player: MatchPlayer): void;
  onPlayerLeave(playerId: PlayerId): void;
  /** The unit a player commands with move/stop/cast, if any. */
  controlledUnit(playerId: PlayerId): Unit | undefined;
  onCast(playerId: PlayerId, slot: number, target: CastTarget): void;
  /** Mode-specific client messages (validate `payload` yourself). */
  onModeMessage(playerId: PlayerId, name: string, payload: unknown): void;
  /** Advance rules and the world by one tick. Must call `world.step(dt)`. */
  tick(dt: number): void;
  /** Mode-specific state for one player, sent with every snapshot. */
  serializeForPlayer(playerId: PlayerId): unknown;
}
