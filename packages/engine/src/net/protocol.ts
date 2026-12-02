import { z } from 'zod';
import type { EntityId, PlayerId, TeamId } from '../core/ids.js';
import type { WorldConfig } from '../core/world.js';
import type { MapInput } from '../map/map-schema.js';
import type { MatchResult } from '../mode/game-mode.js';
import type { TeamDef } from '../teams/teams.js';
import type {
  AbilitySlotSnapshot,
  EntitySnapshot,
  GameEventSnapshot,
  ItemSlotSnapshot,
  TerrainSnapshot,
} from './snapshot.js';

/**
 * The one core protocol. Mode-specific messages travel inside the `modeMessage` envelope, so
 * modes never need to change this file. Bump PROTOCOL_VERSION on breaking changes.
 */
export const PROTOCOL_VERSION = 7;

export const NET_LIMITS = {
  maxMessageBytes: 4096,
  maxNameLength: 20,
  maxModeMessageName: 64,
  maxLobbyNameLength: 32,
  maxLobbyPasswordLength: 64,
  maxChatLength: 200,
} as const;

// ---- client → server (validated with Zod on the server) ----------------------------------

const finite = z.number().finite();
const coord = finite.min(-100_000).max(100_000);

export const castTargetSchema = z.discriminatedUnion('kind', [
  /** Unit-length (or shorter) direction vector. */
  z.object({
    kind: z.literal('direction'),
    x: finite.min(-1.01).max(1.01),
    y: finite.min(-1.01).max(1.01),
  }),
  z.object({ kind: z.literal('point'), x: coord, y: coord }),
  z.object({ kind: z.literal('unit'), id: z.number().int().nonnegative() }),
  /** For unit-targeted abilities that also take obstacles (see `targetsObstacles`). */
  z.object({ kind: z.literal('obstacle'), id: z.number().int().nonnegative() }),
  z.object({ kind: z.literal('self') }),
]);
export type CastTarget = z.output<typeof castTargetSchema>;

export const commandSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('move'), x: coord, y: coord }),
  z.object({ type: z.literal('stop') }),
  z.object({
    type: z.literal('cast'),
    slot: z.number().int().min(0).max(7),
    target: castTargetSchema,
  }),
  /** Use the active item in an inventory slot. */
  z.object({
    type: z.literal('use'),
    slot: z.number().int().min(0).max(7),
    target: castTargetSchema,
  }),
]);
export type Command = z.output<typeof commandSchema>;

export const clientMessageSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('hello'),
    protocol: z.number().int(),
    name: z.string().max(64),
    accessPassword: z.string().max(200).optional(),
    /**
     * The `resumeToken` from an earlier `welcome`: picks the same player back up (same id,
     * lobby and match) if the server still holds it.
     */
    resume: z.string().max(64).optional(),
  }),
  z.object({ type: z.literal('ping'), t: finite }),
  /**
   * Sent once per client tick, with or without a command. `seq` increases by one per tick so
   * the server's ack maps exactly onto the client's prediction history.
   */
  z.object({
    type: z.literal('input'),
    seq: z
      .number()
      .int()
      .nonnegative()
      .max(2 ** 31),
    cmd: commandSchema.optional(),
  }),
  z.object({
    type: z.literal('modeMessage'),
    modeId: z.string().max(64),
    name: z.string().max(NET_LIMITS.maxModeMessageName),
    payload: z.unknown(),
  }),

  // -- lobbies (most are host-only; the server checks) --
  z.object({ type: z.literal('lobby.list') }),
  z.object({
    type: z.literal('lobby.create'),
    name: z.string().max(100),
    password: z.string().max(NET_LIMITS.maxLobbyPasswordLength).optional(),
    modeId: z.string().max(64),
    settings: z.unknown(),
  }),
  z.object({
    type: z.literal('lobby.join'),
    lobbyId: z.string().max(32),
    password: z.string().max(NET_LIMITS.maxLobbyPasswordLength).optional(),
  }),
  z.object({ type: z.literal('lobby.leave') }),
  z.object({
    type: z.literal('lobby.updateSettings'),
    modeId: z.string().max(64),
    settings: z.unknown(),
  }),
  z.object({ type: z.literal('lobby.setTeam'), teamId: z.string().max(32).nullable() }),
  z.object({
    type: z.literal('lobby.movePlayer'),
    playerId: z.string().max(64),
    teamId: z.string().max(32).nullable(),
  }),
  z.object({ type: z.literal('lobby.arrangeTeams'), how: z.enum(['shuffle', 'balance']) }),
  /** Also answers a ready check: ready = accept, not ready = decline. */
  z.object({ type: z.literal('lobby.setReady'), ready: z.boolean() }),
  /** Host only: ask everyone whether they're ready (see `LobbyInfo.readyCheck`). */
  z.object({ type: z.literal('lobby.readyCheck') }),
  z.object({ type: z.literal('lobby.setColor'), color: z.number().int().min(0).max(0xffffff) }),
  z.object({ type: z.literal('lobby.kick'), playerId: z.string().max(64) }),
  /** Host only, in modes with `bots`; remove a bot with `lobby.kick`. */
  z.object({ type: z.literal('lobby.addBot') }),
  z.object({ type: z.literal('lobby.transferHost'), playerId: z.string().max(64) }),
  z.object({ type: z.literal('lobby.start') }),
  z.object({ type: z.literal('lobby.endMatch') }),
  z.object({
    type: z.literal('chat.send'),
    channel: z.enum(['all', 'team']),
    text: z.string().max(500),
  }),
]);
export type ClientMessage = z.output<typeof clientMessageSchema>;
export type InputMessage = Extract<ClientMessage, { type: 'input' }>;

/** Parse an untrusted text frame. Returns null for oversized, malformed or invalid messages. */
export function parseClientMessage(raw: string): ClientMessage | null {
  if (raw.length > NET_LIMITS.maxMessageBytes) return null;
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    return null;
  }
  const result = clientMessageSchema.safeParse(json);
  return result.success ? result.data : null;
}

// ---- server → client (trusted, typed only) ------------------------------------------------

export interface PlayerInfo {
  id: PlayerId;
  name: string;
  teamId: TeamId;
  /** 0xRRGGBB */
  color: number;
  /** A computer player. */
  bot?: boolean;
}

export type ErrorCode =
  | 'invalid_message'
  | 'protocol_mismatch'
  | 'access_denied'
  | 'server_full'
  | 'rate_limited'
  | 'not_ready'
  | 'lobby_not_found'
  | 'password_required'
  | 'wrong_password'
  | 'lobby_full'
  | 'too_many_lobbies'
  | 'already_in_lobby'
  | 'not_in_lobby'
  | 'not_host'
  | 'in_match'
  | 'unknown_mode'
  | 'invalid_settings'
  | 'invalid_team'
  | 'invalid_color'
  | 'cannot_start'
  | 'ready_check_running';

export interface LobbySummary {
  id: string;
  name: string;
  modeId: string;
  modeName: string;
  /** e.g. "FFA" or "2v2" */
  format: string;
  players: number;
  maxPlayers: number;
  locked: boolean;
  inMatch: boolean;
}

export interface LobbyMemberInfo {
  id: PlayerId;
  name: string;
  color: number;
  /** Assigned team slot (team format), null in FFA or if unassigned. */
  teamId: TeamId | null;
  ready: boolean;
  /** Lost connection; the server is holding their place while they reconnect. */
  away: boolean;
  /** A computer player. */
  bot: boolean;
  /** Their answer to the current or last ready check (null: they weren't asked). */
  readyCheck: ReadyCheckAnswer | null;
}

/**
 * An answer to the host's ready check. Answering sets the member's `ready` (accept = ready),
 * and changing `ready` later changes the answer. Anyone who hasn't answered when it runs out
 * is counted as declined.
 */
export type ReadyCheckAnswer = 'pending' | 'accepted' | 'declined';

/** How long everyone has to answer a ready check. */
export const READY_CHECK_MS = 30_000;

export interface ReadyCheckInfo {
  /** The host who started it. */
  startedBy: PlayerId;
  /** Milliseconds left to answer when this state was sent (0: it's over; answers stay). */
  msLeft: number;
}

export interface LobbyTeamInfo extends TeamDef {
  size: number;
}

export interface LobbyInfo {
  id: string;
  name: string;
  hasPassword: boolean;
  hostId: PlayerId;
  modeId: string;
  settings: unknown;
  format: 'ffa' | 'teams';
  teams: LobbyTeamInfo[];
  allowTeamPick: boolean;
  minPlayers: number;
  maxPlayers: number;
  members: LobbyMemberInfo[];
  inMatch: boolean;
  /** Why the host can't start yet (null = ready to start). */
  startProblem: string | null;
  /** The current or last ready check (cleared when a match starts or the settings change). */
  readyCheck: ReadyCheckInfo | null;
}

export type ChatChannel = 'all' | 'team' | 'system';

export interface ChatMessage {
  channel: ChatChannel;
  fromId: PlayerId | null;
  fromName: string;
  text: string;
  /** Server time, ms since epoch. */
  ts: number;
}

export interface SnapshotMessage {
  type: 'snapshot';
  tick: number;
  /** Last input seq the server applied for this player (-1 if none yet). */
  ack: number;
  /** The unit this player controls, if any. */
  you: EntityId | null;
  /** That unit's ability slots and cooldowns (for the ability bar). */
  abilities: (AbilitySlotSnapshot | null)[];
  /** That unit's inventory (for the item bar). */
  items: (ItemSlotSnapshot | null)[];
  entities: EntitySnapshot[];
  /** With fog of war: your team's vision circles as `[x, y, radius]`, for drawing the fog. */
  vision?: [number, number, number][];
  /** Present only when the terrain changed since the last snapshot sent to this player. */
  terrain?: TerrainSnapshot;
  events: GameEventSnapshot[];
  /** Mode-specific state for this player (phase, timers, scores...). */
  mode?: unknown;
}

export type ServerMessage =
  | {
      type: 'welcome';
      playerId: PlayerId;
      protocol: number;
      /** Secret for `hello.resume` after a dropped connection (keep it per browser tab). */
      resumeToken: string;
      /** True when this connection picked up an existing player. */
      resumed: boolean;
    }
  | { type: 'error'; code: ErrorCode; message: string; fatal: boolean }
  | { type: 'pong'; t: number }
  | {
      type: 'match.start';
      matchId: string;
      modeId: string;
      /** The map itself, so clients can play maps they don't have bundled. */
      map: MapInput;
      /** Physics config, so client-side prediction matches the server exactly. */
      worldConfig: Omit<WorldConfig, 'seed'>;
      tickRate: number;
      snapshotEvery: number;
      teams: TeamDef[];
      players: PlayerInfo[];
    }
  | { type: 'match.players'; teams: TeamDef[]; players: PlayerInfo[] }
  | SnapshotMessage
  | { type: 'match.end'; result: MatchResult }
  | { type: 'modeMessage'; modeId: string; name: string; payload: unknown }
  | { type: 'lobby.list'; lobbies: LobbySummary[] }
  | { type: 'lobby.state'; lobby: LobbyInfo }
  | { type: 'lobby.left'; reason: 'left' | 'kicked' }
  | ({ type: 'chat.message' } & ChatMessage);

export type ServerMessageOf<T extends ServerMessage['type']> = Extract<ServerMessage, { type: T }>;
