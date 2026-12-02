import type { ItemSlotSnapshot } from '../net/snapshot.js';
import type { ItemDefinition } from './item.js';

/**
 * Item shop pricing shared by servers and clients (like `shopOffer` for abilities): what
 * buying an item would do for a given inventory and wallet. Gold is the mode's business.
 */

/** One carried item, as the shop sees it (a unit's `ItemSlot` fits). */
export interface OwnedItem {
  readonly itemId: string;
  readonly level: number;
  readonly charges: number | null;
}

export type Inventory = readonly (OwnedItem | null | undefined)[];

export type ItemOffer =
  /** Not carried: buy level 1 (with its first charges) into `slot`, the first free one. */
  | { kind: 'buy'; cost: number; slot: number; toLevel: 1; affordable: boolean }
  /** Carried in `slot`: upgrade to `toLevel`. */
  | { kind: 'upgrade'; cost: number; slot: number; toLevel: number; affordable: boolean }
  /** A consumable carried in `slot`: buy more uses, ending up with `charges`. */
  | { kind: 'restock'; cost: number; slot: number; charges: number; affordable: boolean }
  /** Carried and at max level (or a consumable at max charges). */
  | { kind: 'maxed'; slot: number; level: number }
  /** Not carried and the inventory is full. */
  | { kind: 'no-slot' };

export function itemOffer(
  def: ItemDefinition,
  inventory: Inventory,
  gold: number,
  maxSlots: number,
): ItemOffer {
  const owned = inventory.findIndex((s) => s?.itemId === def.id);
  const current = inventory[owned];
  if (current) {
    if (def.charges && current.charges !== null) {
      if (current.charges >= def.charges.max) {
        return { kind: 'maxed', slot: owned, level: current.level };
      }
      const charges = Math.min(def.charges.max, current.charges + def.charges.perPurchase);
      return {
        kind: 'restock',
        cost: def.cost,
        slot: owned,
        charges,
        affordable: gold >= def.cost,
      };
    }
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
  let slot = inventory.findIndex((s) => !s);
  if (slot < 0) slot = inventory.length;
  if (slot >= maxSlots) return { kind: 'no-slot' };
  return { kind: 'buy', cost: def.cost, slot, toLevel: 1, affordable: gold >= def.cost };
}

/** The client's view of its own inventory, from a snapshot's `items`. */
export function inventoryFromSnapshot(items: readonly (ItemSlotSnapshot | null)[]): Inventory {
  return items.map((s) => (s ? { itemId: s.id, level: s.level, charges: s.ch ?? null } : null));
}
