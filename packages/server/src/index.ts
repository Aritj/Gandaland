import { fileURLToPath } from 'node:url';
import { DEFAULT_CLIENT_DIR, buildApp } from './app.js';
import { loadEnv } from './env.js';

// Load <repo>/.env if present (same relative path from src/ in dev and dist/ in production).
try {
  process.loadEnvFile(fileURLToPath(new URL('../../../.env', import.meta.url)));
} catch {
  // No .env file: rely on real environment variables and defaults.
}

const env = loadEnv();
const { fastify } = await buildApp({ env, clientDir: DEFAULT_CLIENT_DIR });

const shutdown = (): void => {
  void fastify.close().then(() => process.exit(0));
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

await fastify.listen({ port: env.PORT, host: env.HOST });
if (env.ACCESS_PASSWORD) fastify.log.info('Server access password is enabled');
