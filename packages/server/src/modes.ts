import { ModeRegistry, type ServerGameMode } from '@gandaland/engine';
import { hookArenaServer } from '@gandaland/mode-hook-arena/server';
import { lavaArenaServer } from '@gandaland/mode-lava-arena/server';
import { sandboxServer } from '@gandaland/mode-sandbox/server';

/**
 * Every game mode the server can run. To add a mode: create packages/modes/<id> and add its
 * server entry here (and its client entry in packages/client/src/modes.ts). The first is the
 * default for new lobbies.
 */
export const SERVER_MODES = new ModeRegistry<ServerGameMode<unknown>>([
  lavaArenaServer,
  hookArenaServer,
  sandboxServer,
]);
