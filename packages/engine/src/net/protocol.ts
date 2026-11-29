import { z } from 'zod';
import type { EntityId, PlayerId, TeamId } from '../core/ids.js';
import type { WorldConfig } from '../core/world.js';
import type { MapInput } from '../map/map-schema.js';
import type { TeamDef } from '../teams/teams.js';
import type { EntitySnapshot, GameEventSnapshot, TerrainSnapshot } from './snapshot.js';

/**
 * The one core protocol. Mode-specific messages travel inside the `modeMessage` envelope, so
 * modes never need to change this file. Bump PROTOCOL_VERSION on breaking changes.
 */
export const PROTOCOL_VERSION = 1;

export const NET_LIMITS = {
  maxMessageBytes: 4096,
  maxNameLength: 20,
  maxModeMessageName: 64,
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
]);
export type Command = z.output<typeof commandSchema>;

export const clientMessageSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('hello'),
    protocol: z.number().int(),
    name: z.string().max(64),
    accessPassword: z.string().max(200).optional(),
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
}

export type ErrorCode =
  | 'invalid_message'
  | 'protocol_mismatch'
  | 'access_denied'
  | 'server_full'
  | 'rate_limited'
  | 'not_ready';

export interface SnapshotMessage {
  type: 'snapshot';
  tick: number;
  /** Last input seq the server applied for this player (-1 if none yet). */
  ack: number;
  /** The unit this player controls, if any. */
  you: EntityId | null;
  entities: EntitySnapshot[];
  /** Present only when the terrain changed since the last snapshot sent to this player. */
  terrain?: TerrainSnapshot;
  events: GameEventSnapshot[];
  /** Mode-specific state for this player (phase, timers, scores...). */
  mode?: unknown;
}

export type ServerMessage =
  | { type: 'welcome'; playerId: PlayerId; protocol: number }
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
  | { type: 'modeMessage'; modeId: string; name: string; payload: unknown };

export type ServerMessageOf<T extends ServerMessage['type']> = Extract<ServerMessage, { type: T }>;
