import { z } from 'zod';

const optionalString = z
  .string()
  .optional()
  .transform((s) => (s && s.trim() !== '' ? s : undefined));

const envSchema = z.object({
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  HOST: z.string().default('0.0.0.0'),
  /** Simulation ticks per second. */
  TICK_RATE: z.coerce.number().int().min(10).max(60).default(30),
  /** Send a snapshot every N ticks (1 = every tick). */
  SNAPSHOT_EVERY: z.coerce.number().int().min(1).max(6).default(1),
  /** Optional server-wide password required to connect at all. */
  ACCESS_PASSWORD: optionalString,
  /** Connected players allowed at once, across all lobbies. */
  MAX_PLAYERS: z.coerce.number().int().min(1).max(1000).default(64),
  MAX_LOBBIES: z.coerce.number().int().min(1).max(500).default(20),
  /** Client messages per second allowed per connection (token bucket) and burst size. */
  MSG_RATE: z.coerce.number().min(1).default(60),
  MSG_BURST: z.coerce.number().min(1).default(120),
  /**
   * Seconds a player who lost connection keeps their place in a lobby and match while their
   * browser reconnects. 0 removes them right away.
   */
  RECONNECT_GRACE_SECONDS: z.coerce.number().min(0).max(600).default(30),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
});

export type Env = z.output<typeof envSchema>;

export function loadEnv(source: Record<string, string | undefined> = process.env): Env {
  const result = envSchema.safeParse(source);
  if (!result.success) {
    throw new Error(`Invalid environment:\n${z.prettifyError(result.error)}`);
  }
  return result.data;
}
