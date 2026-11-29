import { AbilityRegistry } from '@gandaland/engine';
import { blink } from './blink.js';
import { fireball } from './fireball.js';
import { shockwave } from './shockwave.js';

export { blink, fireball, shockwave };

/** Every Lava Arena spell. Shop spells are added here as they're written. */
export const LAVA_SPELLS = new AbilityRegistry([fireball, blink, shockwave]);

/** Spells every wizard starts with, by hotkey slot (0 = Q, 1 = W, 2 = E). */
export const STARTING_LOADOUT: readonly string[] = [fireball.id, blink.id, shockwave.id];
