import type { AbilitySlotSnapshot } from '../net/snapshot.js';
import type { AbilityDefinition } from './ability.js';

/**
 * Shop pricing shared by servers and clients: what buying an ability would do for a given
 * loadout and wallet. The server uses it to validate purchases, the client to label buttons,
 * so both always agree. Gold itself is the mode's business.
 */

/** One owned ability, as the shop sees it (a unit's `AbilitySlot` fits). */
export interface OwnedAbility {
  readonly abilityId: string;
  readonly level: number;
}

export type Loadout = readonly (OwnedAbility | null | undefined)[];

export type ShopOffer =
  /** Not owned: buy level 1 into `slot` (the first free one). */
  | { kind: 'buy'; cost: number; slot: number; toLevel: 1; affordable: boolean }
  /** Owned in `slot`: upgrade to `toLevel`. */
  | { kind: 'upgrade'; cost: number; slot: number; toLevel: number; affordable: boolean }
  /** Owned and at max level. */
  | { kind: 'maxed'; slot: number; level: number }
  /** Not owned and every slot is taken. */
  | { kind: 'no-slot' };

export function shopOffer(
  def: AbilityDefinition,
  loadout: Loadout,
  gold: number,
  maxSlots: number,
): ShopOffer {
  const owned = loadout.findIndex((s) => s?.abilityId === def.id);
  const current = loadout[owned];
  if (current) {
    if (current.level >= def.levels.length) {
      return { kind: 'maxed', slot: owned, level: current.level };
    }
    const cost = def.upgradeCosts[current.level - 1] ?? 0;
    return {
      kind: 'upgrade',
      cost,
      slot: owned,
      toLevel: current.level + 1,
      affordable: gold >= cost,
    };
  }
  let slot = loadout.findIndex((s) => !s);
  if (slot < 0) slot = loadout.length;
  if (slot >= maxSlots) return { kind: 'no-slot' };
  return { kind: 'buy', cost: def.cost, slot, toLevel: 1, affordable: gold >= def.cost };
}

/** The client's view of its own loadout, from a snapshot's `abilities`. */
export function loadoutFromSnapshot(abilities: readonly (AbilitySlotSnapshot | null)[]): Loadout {
  return abilities.map((s) => (s ? { abilityId: s.id, level: s.level } : null));
}
