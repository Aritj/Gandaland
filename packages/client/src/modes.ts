import { ModeRegistry } from '@gandaland/engine';
import type { ClientGameMode } from '@gandaland/client-kit';
import { hookArenaClient } from '@gandaland/mode-hook-arena/client';
import { lavaArenaClient } from '@gandaland/mode-lava-arena/client';
import { sandboxClient } from '@gandaland/mode-sandbox/client';

/**
 * Every game mode the client can show. Keep in sync with packages/server/src/modes.ts.
 * The first is the default in the "create lobby" form.
 */
export const CLIENT_MODES = new ModeRegistry<ClientGameMode<unknown>>([
  lavaArenaClient,
  hookArenaClient,
  sandboxClient,
]);
