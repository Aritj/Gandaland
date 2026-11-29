import type { Unit } from '../core/entity.js';
import type { World } from '../core/world.js';
import type { Command } from '../net/protocol.js';

/**
 * A computer player's brain, created per bot by a mode (`ServerGameMode.createBot`). The
 * server calls `think` every tick for the bot's unit while it's alive, and applies the
 * returned command exactly like a player's input (move / stop / cast, all validated).
 */
export interface BotBrain {
  think(world: World, unit: Unit, dt: number): Command | null | undefined;
}

/** Friendly names for bots in a lobby (in order, with numbers once they run out). */
export const BOT_NAMES: readonly string[] = [
  'Bot Ember',
  'Bot Cinder',
  'Bot Flint',
  'Bot Ash',
  'Bot Magma',
  'Bot Soot',
  'Bot Blaze',
  'Bot Pyra',
];
