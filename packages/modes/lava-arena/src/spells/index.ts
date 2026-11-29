import { AbilityRegistry } from '@gandaland/engine';
import { blink } from './blink.js';
import { fireball } from './fireball.js';
import { shockwave } from './shockwave.js';
import { shout } from './shout.js';

export { blink, fireball, shockwave, shout };

/**
 * Every Lava Arena spell, in shop order. Everything here is for sale between rounds at its
 * `cost`, and upgrades at its `upgradeCosts`.
 */
export const LAVA_SPELLS = new AbilityRegistry([fireball, blink, shout, shockwave]);

/** Spells every wizard starts with, by hotkey slot (0 = Q, 1 = W, ...). The rest are bought. */
export const STARTING_LOADOUT: readonly string[] = [fireball.id, blink.id, shout.id];
