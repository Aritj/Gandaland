import type { ServerGameMode } from '@gandaland/engine';
import { lavaArenaDefinition, type LavaArenaSettings } from './definition.js';
import { LavaArenaMatch } from './match.js';

/** Server entry: registered in packages/server/src/modes.ts. */
export const lavaArenaServer: ServerGameMode<LavaArenaSettings> = {
  ...lavaArenaDefinition,
  createMatch: (ctx, settings) => new LavaArenaMatch(ctx, settings),
};
