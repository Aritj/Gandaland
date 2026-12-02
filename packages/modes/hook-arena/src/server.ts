import type { ServerGameMode } from '@gandaland/engine';
import { HOOK_BOT_DIFFICULTY, HookBot } from './bot.js';
import { hookArenaDefinition, type HookArenaSettings } from './definition.js';
import { HookArenaMatch } from './match.js';

export { HookArenaMatch } from './match.js';
export { HOOK_BOT_DIFFICULTY, HookBot } from './bot.js';

/** Server entry: registered in packages/server/src/modes.ts. */
export const hookArenaServer: ServerGameMode<HookArenaSettings> = {
  ...hookArenaDefinition,
  createMatch: (ctx, settings) => new HookArenaMatch(ctx, settings),
  createBot: (match, _playerId, settings) =>
    new HookBot({
      river: (match as HookArenaMatch).river,
      difficulty: HOOK_BOT_DIFFICULTY[settings.botDifficulty],
    }),
};
