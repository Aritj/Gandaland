import type { PlayerId, ServerMessage } from '@gandaland/engine';
import type { Lobby } from './lobby/lobby.js';
import type { PlayerConnection } from './match/match-runner.js';
import { TokenBucket } from './security/rate-limit.js';

/** One connected player (after hello). */
export class PlayerSession {
  lobby: Lobby | null = null;
  closed = false;
  /** Lobby create/join attempts: slows down password guessing. */
  readonly joinLimiter = new TokenBucket(0.5, 5);
  readonly chatLimiter = new TokenBucket(1, 5);

  constructor(
    readonly id: PlayerId,
    readonly name: string,
    readonly conn: PlayerConnection,
  ) {}

  send(msg: ServerMessage): void {
    if (!this.closed) this.conn.send(msg);
  }
}
