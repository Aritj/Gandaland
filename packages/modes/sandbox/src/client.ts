import { unitRenderer, type ClientGameMode } from '@gandaland/client-kit';
import { sandboxDefinition, type SandboxSettings } from './definition.js';

export const sandboxClient: ClientGameMode<SandboxSettings> = {
  ...sandboxDefinition,
  registerRenderers(registry) {
    registry.register('dummy', unitRenderer);
  },
};
