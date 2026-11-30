import type { ServerGameMode } from '@gandaland/engine';
import { BOT_DIFFICULTY, LavaBot } from './bot.js';
import { LAVA_ARENA_CONFIG } from './config.js';
import { lavaArenaDefinition, type LavaArenaSettings } from './definition.js';
import { LavaArenaMatch } from './match.js';

/** Server entry: registered in packages/server/src/modes.ts. */
export const lavaArenaServer: ServerGameMode<LavaArenaSettings> = {
  ...lavaArenaDefinition,
  createMatch: (ctx, settings) => new LavaArenaMatch(ctx, settings),
  createBot: (_match, _playerId, settings) =>
    new LavaBot({
      platformRegionId: LAVA_ARENA_CONFIG.platform.regionId,
      difficulty: BOT_DIFFICULTY[settings.botDifficulty],
    }),
};
