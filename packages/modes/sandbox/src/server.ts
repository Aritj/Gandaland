import type { ServerGameMode } from '@gandaland/engine';
import { sandboxDefinition, type SandboxSettings } from './definition.js';
import { SandboxMatch } from './match.js';

export const sandboxServer: ServerGameMode<SandboxSettings> = {
  ...sandboxDefinition,
  createMatch: (ctx, settings) => new SandboxMatch(ctx, settings),
};
