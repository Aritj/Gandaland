import type { ClientGameMode } from '@gandaland/client-kit';
import { createHookHud } from './client/hud.js';
import { registerHookEffects, registerHookRenderers } from './client/visuals.js';
import { hookArenaDefinition, type HookArenaSettings } from './definition.js';

export { bruteRenderer, registerHookEffects, registerHookRenderers } from './client/visuals.js';

/** Client entry: registered in packages/client/src/modes.ts. */
export const hookArenaClient: ClientGameMode<HookArenaSettings> = {
  ...hookArenaDefinition,
  // Brutes, hooks and their chains, runes, fire, wards, barriers.
  registerRenderers: registerHookRenderers,
  registerEffects: registerHookEffects,
  controlHints: [
    { keys: ['B'], text: 'shop (hook upgrades and items)' },
    { keys: ['Tab'], text: 'scoreboard' },
  ],
  attach: createHookHud,
};
