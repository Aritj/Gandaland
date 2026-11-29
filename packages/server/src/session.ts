import { randomBytes } from 'node:crypto';
import type { PlayerId, ServerMessage } from '@gandaland/engine';
import type { Lobby } from './lobby/lobby.js';
import type { PlayerConnection } from './match/match-runner.js';
import { TokenBucket } from './security/rate-limit.js';

/** Where messages go while a player is disconnected: nowhere. */
export const NO_CONNECTION: PlayerConnection = { send: () => {}, bufferedAmount: 0 };

/**
 * One player on the server (after hello). It outlives a single WebSocket: when the connection
 * drops, the session waits (away) for a resume with its `resumeToken` before it's ended.
 */
export class PlayerSession {
  lobby: Lobby | null = null;
  /** Ended for good: left the server, or the reconnect grace period ran out. */
  closed = false;
  /** Lobby create/join attempts: slows down password guessing. */
  readonly joinLimiter = new TokenBucket(0.5, 5);
  readonly chatLimiter = new TokenBucket(1, 5);
  /** Secret the client presents to pick this session back up. */
  readonly resumeToken = randomBytes(24).toString('base64url');
  /** Ends the session if no resume arrives in time (set while away). */
  graceTimer: ReturnType<typeof setTimeout> | null = null;
  private connection: PlayerConnection | null;

  constructor(
    readonly id: PlayerId,
    readonly name: string,
    conn: PlayerConnection,
    /** A computer player: lives only in its lobby, never connects. */
    readonly bot = false,
  ) {
    this.connection = conn;
  }

  /** The live connection, or a sink that drops everything while away. */
  get conn(): PlayerConnection {
    return this.connection ?? NO_CONNECTION;
  }

  /** Connection dropped; waiting for a resume. */
  get away(): boolean {
    return this.connection === null && !this.closed && !this.bot;
  }

  /** Is `conn` the connection this session currently uses? */
  isUsing(conn: PlayerConnection): boolean {
    return this.connection === conn;
  }

  attach(conn: PlayerConnection): void {
    this.connection = conn;
  }

  detach(): void {
    this.connection = null;
  }

  send(msg: ServerMessage): void {
    if (!this.closed) this.connection?.send(msg);
  }
}
