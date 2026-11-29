import { unitRenderer, type ClientGameMode } from '@gandaland/client-kit';
import { registerLavaEffects, registerLavaRenderers } from '@gandaland/mode-lava-arena/client';
import { sandboxDefinition, type SandboxSettings } from './definition.js';

export const sandboxClient: ClientGameMode<SandboxSettings> = {
  ...sandboxDefinition,
  registerRenderers(registry) {
    registry.register('dummy', unitRenderer);
    registerLavaRenderers(registry); // Sandbox uses the Lava Arena spells
  },
  registerEffects: registerLavaEffects,
  attach(ctx) {
    const msg = document.createElement('div');
    msg.className = 'hud-center';
    ctx.hud.appendChild(msg);
    return {
      onState(state) {
        const s = state as { respawnIn?: unknown } | null;
        const secs = typeof s?.respawnIn === 'number' ? Math.ceil(s.respawnIn) : null;
        msg.textContent = secs !== null ? `Respawning in ${secs}…` : '';
      },
      destroy: () => msg.remove(),
    };
  },
};
