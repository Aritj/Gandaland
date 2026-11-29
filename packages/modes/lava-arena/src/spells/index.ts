import { AbilityRegistry } from '@gandaland/engine';
import { blink } from './blink.js';
import { boomerang } from './boomerang.js';
import { fireball } from './fireball.js';
import { gravityWell } from './gravity-well.js';
import { homingOrb } from './homing-orb.js';
import { invisibility } from './invisibility.js';
import { lightning } from './lightning.js';
import { meteor } from './meteor.js';
import { shockwave } from './shockwave.js';
import { spellShield } from './spell-shield.js';
import { swap } from './swap.js';
import { tether } from './tether.js';
import { thrust } from './thrust.js';

export {
  blink,
  boomerang,
  fireball,
  gravityWell,
  homingOrb,
  invisibility,
  lightning,
  meteor,
  shockwave,
  spellShield,
  swap,
  tether,
  thrust,
};

/**
 * Every Lava Arena spell, in shop order: the starting three, then the shop spells.
 * Everything here is for sale between rounds at its `cost`, and upgrades at its
 * `upgradeCosts`.
 */
export const LAVA_SPELLS = new AbilityRegistry([
  fireball,
  blink,
  shockwave,
  homingOrb,
  boomerang,
  lightning,
  thrust,
  swap,
  tether,
  meteor,
  gravityWell,
  spellShield,
  invisibility,
]);

/** Spells every wizard starts with, by hotkey slot (0 = Q, 1 = W, ...). The rest are bought. */
export const STARTING_LOADOUT: readonly string[] = [fireball.id, blink.id, shockwave.id];
