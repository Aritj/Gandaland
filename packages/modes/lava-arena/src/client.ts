import { unitRenderer, type ClientGameMode } from '@gandaland/client-kit';
import { createLavaHud } from './client/hud.js';
import { registerLavaEffects, registerLavaRenderers } from './client/visuals.js';
import { lavaArenaDefinition, type LavaArenaSettings } from './definition.js';

export { registerLavaEffects, registerLavaRenderers } from './client/visuals.js';

/** Client entry: registered in packages/client/src/modes.ts. */
export const lavaArenaClient: ClientGameMode<LavaArenaSettings> = {
  ...lavaArenaDefinition,
  registerRenderers(registry) {
    // Procedural wizard for now; a dedicated look comes with the polish milestone.
    registry.register('wizard', unitRenderer);
    registerLavaRenderers(registry);
  },
  registerEffects: registerLavaEffects,
  controlHints: [{ keys: ['Tab'], text: 'scoreboard' }],
  attach: createLavaHud,
};
