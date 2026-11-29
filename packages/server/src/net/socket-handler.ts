import { randomUUID } from 'node:crypto';
import type { WebSocket } from 'ws';
import type { FastifyBaseLogger } from 'fastify';
import {
  NET_LIMITS,
  PROTOCOL_VERSION,
  parseClientMessage,
  type ErrorCode,
  type PlayerId,
  type ServerMessage,
} from '@gandaland/engine';
import type { Env } from '../env.js';
import type { MatchRunner, PlayerConnection } from '../match/match-runner.js';
import { TokenBucket } from '../security/rate-limit.js';
import { safeEqual, sanitizeName } from '../security/sanitize.js';

const HELLO_TIMEOUT_MS = 5000;
/** Close connections that keep sending garbage or keep exceeding the rate limit. */
const MAX_VIOLATIONS = 50;

/** Close codes in the 4000–4999 range are application-defined. */
export const CloseCode = {
  ProtocolError: 4000,
  HelloTimeout: 4001,
  AccessDenied: 4003,
  ServerFull: 4004,
  Abuse: 4008,
} as const;

export interface SocketContext {
  env: Env;
  runner: MatchRunner;
  log: FastifyBaseLogger;
}

/** Wraps a ws socket as a typed PlayerConnection. */
class WsConnection implements PlayerConnection {
  constructor(private readonly socket: WebSocket) {}

  get bufferedAmount(): number {
    return this.socket.bufferedAmount;
  }

  send(msg: ServerMessage): void {
    if (this.socket.readyState === this.socket.OPEN) this.socket.send(JSON.stringify(msg));
  }
}

export function handleSocket(socket: WebSocket, ctx: SocketContext): void {
  const { env, runner, log } = ctx;
  const conn = new WsConnection(socket);
  const limiter = new TokenBucket(env.MSG_RATE, env.MSG_BURST);
  let playerId: PlayerId | null = null;
  let violations = 0;

  const fail = (code: ErrorCode, message: string, closeCode?: number): void => {
    conn.send({ type: 'error', code, message, fatal: closeCode !== undefined });
    if (closeCode !== undefined) socket.close(closeCode, code);
  };
  const violation = (): void => {
    if (++violations > MAX_VIOLATIONS)
      fail('rate_limited', 'Too many bad messages', CloseCode.Abuse);
  };

  const helloTimer = setTimeout(() => {
    if (!playerId) socket.close(CloseCode.HelloTimeout, 'hello timeout');
  }, HELLO_TIMEOUT_MS);

  socket.on('message', (data, isBinary) => {
    if (isBinary)
      return fail('invalid_message', 'Binary frames not supported', CloseCode.ProtocolError);
    if (!limiter.take()) return violation();
    const msg = parseClientMessage(data.toString());
    if (!msg) {
      violation();
      return fail('invalid_message', 'Invalid message');
    }

    if (!playerId) {
      if (msg.type !== 'hello') return fail('not_ready', 'Send hello first');
      if (msg.protocol !== PROTOCOL_VERSION) {
        return fail(
          'protocol_mismatch',
          `Server speaks protocol ${PROTOCOL_VERSION}; reload the page`,
          CloseCode.ProtocolError,
        );
      }
      if (env.ACCESS_PASSWORD && !safeEqual(msg.accessPassword ?? '', env.ACCESS_PASSWORD)) {
        return fail('access_denied', 'Wrong server password', CloseCode.AccessDenied);
      }
      if (runner.playerCount >= env.MAX_PLAYERS) {
        return fail('server_full', 'Server is full', CloseCode.ServerFull);
      }
      clearTimeout(helloTimer);
      playerId = randomUUID();
      const name = sanitizeName(msg.name, NET_LIMITS.maxNameLength);
      conn.send({ type: 'welcome', playerId, protocol: PROTOCOL_VERSION });
      runner.join(playerId, name, conn);
      log.info({ playerId, name }, 'player joined');
      return;
    }

    switch (msg.type) {
      case 'hello':
        return fail('invalid_message', 'Already said hello');
      case 'ping':
        return conn.send({ type: 'pong', t: msg.t });
      case 'input':
        return runner.receiveInput(playerId, msg);
      case 'modeMessage':
        return runner.receiveModeMessage(playerId, msg.modeId, msg.name, msg.payload);
    }
  });

  socket.on('close', () => {
    clearTimeout(helloTimer);
    if (playerId) {
      runner.leave(playerId);
      log.info({ playerId }, 'player left');
    }
  });

  socket.on('error', (err) => log.warn({ err }, 'socket error'));
}
