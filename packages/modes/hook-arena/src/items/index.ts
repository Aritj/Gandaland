import { ItemRegistry } from '@gandaland/engine';
import { barrierTotem } from './barrier-totem.js';
import { grapple } from './grapple.js';
import { hurl } from './hurl.js';
import { leechBarbs, momentumBoots, rendingBarbs, ricochetGear } from './passives.js';
import { flare, ward } from './sight.js';

export { GRAPPLE_STATUS } from './grapple.js';
export { HURLED_STATUS, hurlVictim } from './hurl.js';
export {
  barrierTotem,
  flare,
  grapple,
  hurl,
  leechBarbs,
  momentumBoots,
  rendingBarbs,
  ricochetGear,
  ward,
};

/** Every Hook Arena item, in shop order: hook upgrades' companions, tools, then sight. */
export const HOOK_ITEMS = new ItemRegistry([
  ricochetGear,
  leechBarbs,
  rendingBarbs,
  momentumBoots,
  grapple,
  hurl,
  barrierTotem,
  flare,
  ward,
]);
