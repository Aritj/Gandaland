import { unitRenderer, type ClientGameMode } from '@gandaland/client-kit';
import { registerLavaEffects, registerLavaRenderers } from '@gandaland/mode-lava-arena/client';
import { createSandboxHud } from './client/panel.js';
import { sandboxDefinition, type SandboxSettings } from './definition.js';

export const sandboxClient: ClientGameMode<SandboxSettings> = {
  ...sandboxDefinition,
  registerRenderers(registry) {
    registry.register('dummy', unitRenderer);
    registerLavaRenderers(registry); // wizards and the Lava Arena spells
  },
  registerEffects: registerLavaEffects,
  attach: createSandboxHud,
};
