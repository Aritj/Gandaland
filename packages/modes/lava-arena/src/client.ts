import type { ClientGameMode } from '@gandaland/client-kit';
import { createLavaHud } from './client/hud.js';
import { registerLavaEffects, registerLavaRenderers } from './client/visuals.js';
import { lavaArenaDefinition, type LavaArenaSettings } from './definition.js';

export { registerLavaEffects, registerLavaRenderers, wizardRenderer } from './client/visuals.js';

/** Client entry: registered in packages/client/src/modes.ts. */
export const lavaArenaClient: ClientGameMode<LavaArenaSettings> = {
  ...lavaArenaDefinition,
  // Wizards (with status visuals), spell projectiles, zones and ropes.
  registerRenderers: registerLavaRenderers,
  registerEffects: registerLavaEffects,
  controlHints: [{ keys: ['Tab'], text: 'scoreboard' }],
  attach: createLavaHud,
};
