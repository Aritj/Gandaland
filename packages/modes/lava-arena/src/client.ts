import { unitRenderer, type ClientGameMode } from '@gandaland/client-kit';
import { lavaArenaDefinition, type LavaArenaSettings } from './definition.js';

/** Client entry: registered in packages/client/src/modes.ts. */
export const lavaArenaClient: ClientGameMode<LavaArenaSettings> = {
  ...lavaArenaDefinition,
  registerRenderers(registry) {
    // Procedural wizard for now; a dedicated look comes with the polish milestone.
    registry.register('wizard', unitRenderer);
  },
  controlHints: [{ keys: ['P', 'O'], text: 'shrink / reset platform (debug)' }],
  attach(ctx) {
    const onKey = (e: KeyboardEvent): void => {
      if (e.repeat || e.target instanceof HTMLInputElement) return;
      const key = e.key.toLowerCase();
      if (key === 'p') ctx.sendModeMessage('debug.shrink');
      else if (key === 'o') ctx.sendModeMessage('debug.resetPlatform');
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  },
};
