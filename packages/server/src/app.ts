import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import Fastify, { type FastifyInstance } from 'fastify';
import websocket from '@fastify/websocket';
import fastifyStatic from '@fastify/static';
import { NET_LIMITS } from '@gandaland/engine';
import { LavaPlayground, getLavaMap } from '@gandaland/mode-lava-arena';
import type { Env } from './env.js';
import { MatchRunner } from './match/match-runner.js';
import { handleSocket } from './net/socket-handler.js';

export interface AppOptions {
  env: Env;
  /** Directory with the built client; served if it exists. */
  clientDir?: string;
  /** Start the tick loop (tests drive the runner manually instead). */
  autoStart?: boolean;
}

export interface App {
  fastify: FastifyInstance;
  runner: MatchRunner;
}

export const DEFAULT_CLIENT_DIR = fileURLToPath(new URL('../../client/dist/', import.meta.url));

export async function buildApp({ env, clientDir, autoStart = true }: AppOptions): Promise<App> {
  const fastify = Fastify({ logger: { level: env.LOG_LEVEL } });

  // Milestone 2: one shared room. Milestone 3 replaces this with lobbies and the mode registry.
  const map = getLavaMap(env.DEV_MAP);
  const runner = new MatchRunner(new LavaPlayground(map), {
    matchId: 'dev-room',
    map,
    tickRate: env.TICK_RATE,
    snapshotEvery: env.SNAPSHOT_EVERY,
  });

  await fastify.register(websocket, {
    options: { maxPayload: NET_LIMITS.maxMessageBytes },
  });
  fastify.get('/ws', { websocket: true }, (socket) => {
    handleSocket(socket, { env, runner, log: fastify.log });
  });
  fastify.get('/healthz', () => ({ ok: true, players: runner.playerCount }));

  if (clientDir && existsSync(clientDir)) {
    await fastify.register(fastifyStatic, { root: clientDir });
    // Client-side routes (e.g. /lobby/<id>) fall back to the SPA entry point.
    fastify.setNotFoundHandler((req, reply) => {
      if (req.method === 'GET' && !req.url.startsWith('/ws')) return reply.sendFile('index.html');
      return reply.code(404).send({ error: 'Not found' });
    });
  }

  fastify.addHook('onClose', () => runner.stop());
  if (autoStart) runner.start();
  return { fastify, runner };
}
