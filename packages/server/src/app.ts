import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import Fastify, { type FastifyInstance } from 'fastify';
import websocket from '@fastify/websocket';
import fastifyStatic from '@fastify/static';
import { NET_LIMITS } from '@gandaland/engine';
import type { Env } from './env.js';
import { LobbyManager } from './lobby/lobby-manager.js';
import { SERVER_MODES } from './modes.js';
import { handleSocket } from './net/socket-handler.js';

export interface AppOptions {
  env: Env;
  /** Directory with the built client; served if it exists. */
  clientDir?: string;
  /** bcrypt work factor for lobby passwords (tests use a low one). */
  bcryptRounds?: number;
}

export interface App {
  fastify: FastifyInstance;
  lobbies: LobbyManager;
}

export const DEFAULT_CLIENT_DIR = fileURLToPath(new URL('../../client/dist/', import.meta.url));

export async function buildApp({ env, clientDir, bcryptRounds }: AppOptions): Promise<App> {
  const fastify = Fastify({ logger: { level: env.LOG_LEVEL } });
  const lobbies = new LobbyManager({
    modes: SERVER_MODES,
    maxLobbies: env.MAX_LOBBIES,
    tickRate: env.TICK_RATE,
    snapshotEvery: env.SNAPSHOT_EVERY,
    reconnectGraceMs: env.RECONNECT_GRACE_SECONDS * 1000,
    ...(bcryptRounds !== undefined ? { bcryptRounds } : {}),
  });

  await fastify.register(websocket, {
    options: { maxPayload: NET_LIMITS.maxMessageBytes },
  });
  fastify.get('/ws', { websocket: true }, (socket) => {
    handleSocket(socket, { env, lobbies, log: fastify.log });
  });
  fastify.get('/healthz', () => ({
    ok: true,
    players: lobbies.sessionCount,
    lobbies: lobbies.lobbyCount,
  }));

  if (clientDir && existsSync(clientDir)) {
    await fastify.register(fastifyStatic, { root: clientDir });
    // Client-side routes (e.g. /lobby/<id>) fall back to the SPA entry point.
    fastify.setNotFoundHandler((req, reply) => {
      if (req.method === 'GET' && !req.url.startsWith('/ws')) return reply.sendFile('index.html');
      return reply.code(404).send({ error: 'Not found' });
    });
  }

  fastify.addHook('onClose', () => lobbies.shutdown());
  return { fastify, lobbies };
}
