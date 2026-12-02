import { AbilityRegistry } from '@gandaland/engine';
import { hook } from './hook.js';

/** Hook Arena has one ability, the hook (Q); everything else is items and upgrades. */
export const HOOK_ABILITIES = new AbilityRegistry([hook]);
