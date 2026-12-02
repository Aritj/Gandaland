import { randomUUID } from 'node:crypto';
import type { WebSocket } from 'ws';
import type { FastifyBaseLogger } from 'fastify';
import {
  NET_LIMITS,
  PROTOCOL_VERSION,
  parseClientMessage,
  type ClientMessage,
  type ErrorCode,
  type ServerMessage,
} from '@gandaland/engine';
import type { Env } from '../env.js';
import { LobbyError } from '../lobby/lobby.js';
import type { LobbyManager } from '../lobby/lobby-manager.js';
import type { PlayerConnection } from '../match/match-runner.js';
import { TokenBucket } from '../security/rate-limit.js';
import { safeEqual, sanitizeName } from '../security/sanitize.js';
import { PlayerSession } from '../session.js';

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
  lobbies: LobbyManager;
  log: FastifyBaseLogger;
}

const welcome = (session: PlayerSession, resumed: boolean): ServerMessage => ({
  type: 'welcome',
  playerId: session.id,
  protocol: PROTOCOL_VERSION,
  resumeToken: session.resumeToken,
  resumed,
});

/** Wraps a ws socket as a typed PlayerConnection. */
class WsConnection implements PlayerConnection {
  constructor(private readonly socket: WebSocket) {}

  get bufferedAmount(): number {
    return this.socket.bufferedAmount;
  }

  send(msg: ServerMessage): void {
    if (this.socket.readyState === this.socket.OPEN) this.socket.send(JSON.stringify(msg));
  }

  close(code: number, reason: string): void {
    this.socket.close(code, reason);
  }
}

export function handleSocket(socket: WebSocket, ctx: SocketContext): void {
  const { env, lobbies, log } = ctx;
  const conn = new WsConnection(socket);
  const limiter = new TokenBucket(env.MSG_RATE, env.MSG_BURST);
  let session: PlayerSession | null = null;
  let violations = 0;

  const fail = (code: ErrorCode, message: string, closeCode?: number): void => {
    conn.send({ type: 'error', code, message, fatal: closeCode !== undefined });
    if (closeCode !== undefined) socket.close(closeCode, code);
  };
  const violation = (): void => {
    if (++violations > MAX_VIOLATIONS) {
      fail('rate_limited', 'Too many bad messages', CloseCode.Abuse);
    }
  };
  /** Run a handler; lobby errors become error messages, anything else is logged. */
  const guarded = (fn: () => void | Promise<void>): void => {
    const onError = (err: unknown): void => {
      if (err instanceof LobbyError) fail(err.code, err.message);
      else {
        log.error({ err }, 'handler failed');
        fail('invalid_message', 'Something went wrong');
      }
    };
    try {
      const r = fn();
      if (r instanceof Promise) r.catch(onError);
    } catch (err) {
      onError(err);
    }
  };

  const helloTimer = setTimeout(() => {
    if (!session) socket.close(CloseCode.HelloTimeout, 'hello timeout');
  }, HELLO_TIMEOUT_MS);

  const onHello = (msg: Extract<ClientMessage, { type: 'hello' }>): void => {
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
    // Picking up a session after a dropped connection (or a page reload)?
    const resumed = msg.resume ? lobbies.resume(msg.resume, conn) : null;
    if (resumed) {
      clearTimeout(helloTimer);
      session = resumed;
      session.send(welcome(session, true));
      lobbies.restore(session);
      log.info({ playerId: session.id }, 'player reconnected');
      return;
    }
    if (lobbies.sessionCount >= env.MAX_PLAYERS) {
      return fail('server_full', 'Server is full', CloseCode.ServerFull);
    }
    clearTimeout(helloTimer);
    session = new PlayerSession(
      randomUUID(),
      sanitizeName(msg.name, NET_LIMITS.maxNameLength),
      conn,
    );
    session.send(welcome(session, false));
    lobbies.connect(session);
    log.info({ playerId: session.id, name: session.name }, 'player connected');
  };

  const onMessage = (s: PlayerSession, msg: ClientMessage): void => {
    const lobby = s.lobby;
    const inLobby = (): NonNullable<typeof lobby> => {
      if (!lobby) throw new LobbyError('not_in_lobby', 'You are not in a lobby');
      return lobby;
    };
    switch (msg.type) {
      case 'hello':
        return fail('invalid_message', 'Already said hello');
      case 'ping':
        return s.send({ type: 'pong', t: msg.t });
      case 'input':
        return lobby?.matchRunner?.receiveInput(s.id, msg);
      case 'modeMessage':
        return lobby?.matchRunner?.receiveModeMessage(s.id, msg.modeId, msg.name, msg.payload);
      case 'lobby.list':
        return lobbies.sendList(s);
      case 'lobby.create':
      case 'lobby.join':
        if (!s.joinLimiter.take()) return fail('rate_limited', 'Slow down a little');
        return guarded(() =>
          msg.type === 'lobby.create'
            ? lobbies.create(s, msg)
            : lobbies.join(s, msg.lobbyId, msg.password),
        );
      case 'lobby.leave':
        return guarded(() => lobbies.leave(s));
      case 'lobby.updateSettings':
        return guarded(() => inLobby().updateSettings(s.id, msg.modeId, msg.settings));
      case 'lobby.setTeam':
        return guarded(() => inLobby().setTeam(s.id, msg.teamId));
      case 'lobby.movePlayer':
        return guarded(() => inLobby().movePlayer(s.id, msg.playerId, msg.teamId));
      case 'lobby.arrangeTeams':
        return guarded(() => inLobby().arrangeTeams(s.id, msg.how));
      case 'lobby.setReady':
        return guarded(() => inLobby().setReady(s.id, msg.ready));
      case 'lobby.readyCheck':
        return guarded(() => inLobby().startReadyCheck(s.id));
      case 'lobby.setColor':
        return guarded(() => inLobby().setColor(s.id, msg.color));
      case 'lobby.kick':
        return guarded(() => inLobby().kick(s.id, msg.playerId));
      case 'lobby.addBot':
        return guarded(() => inLobby().addBot(s.id));
      case 'lobby.transferHost':
        return guarded(() => inLobby().transferHost(s.id, msg.playerId));
      case 'lobby.start':
        return guarded(() => inLobby().start(s.id));
      case 'lobby.endMatch':
        return guarded(() => inLobby().endMatch(s.id));
      case 'chat.send':
        if (!s.chatLimiter.take()) return fail('rate_limited', 'You are sending messages too fast');
        return guarded(() => inLobby().chat(s.id, msg.channel, msg.text));
    }
  };

  socket.on('message', (data, isBinary) => {
    if (isBinary) {
      return fail('invalid_message', 'Binary frames not supported', CloseCode.ProtocolError);
    }
    if (!limiter.take()) return violation();
    const msg = parseClientMessage(data.toString());
    if (!msg) {
      violation();
      return fail('invalid_message', 'Invalid message');
    }
    if (!session) {
      if (msg.type !== 'hello') return fail('not_ready', 'Send hello first');
      return onHello(msg);
    }
    onMessage(session, msg);
  });

  socket.on('close', () => {
    clearTimeout(helloTimer);
    if (session) {
      lobbies.disconnect(session, conn);
      log.info({ playerId: session.id }, 'connection closed');
    }
  });

  socket.on('error', (err) => log.warn({ err }, 'socket error'));
}
