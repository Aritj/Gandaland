import type { Mods, Unit } from '../core/entity.js';
import { Registry } from '../core/registry.js';
import type { World } from '../core/world.js';
import type { ResolvedTarget, Targeting } from '../abilities/ability.js';

/** Every item's per-level stats may include these. */
export interface BaseItemStats {
  /** Seconds between uses of its active part. */
  cooldown?: number;
  /** Max range of its active part, for point/unit targeting. */
  range?: number;
  /**
   * Bonuses while carried, summed into `World.mod` (e.g. `{ moveSpeed: 30 }`, or mode keys an
   * ability reads, like `{ hookLifesteal: 0.4 }`). This is how passive items work.
   */
  mods?: Mods;
}

export interface ItemContext {
  world: World;
  caster: Unit;
  itemId: string;
  /** 1-based level. */
  level: number;
  /** Inventory slot it was used from. */
  slot: number;
  /** Damage/kill cause string, e.g. "item:flare". */
  cause: string;
}

/**
 * Something a unit carries in its inventory. Passive items only have `mods`; active items
 * also have `targeting` and `onUse` (aimed and validated exactly like abilities). Upgradeable
 * through `levels`, like abilities; consumables have `charges` instead.
 */
export interface ItemDefinition<S extends BaseItemStats = BaseItemStats> {
  readonly id: string;
  readonly name: string;
  readonly description: string;
  /** Short glyph (emoji or 1–2 letters). */
  readonly icon: string;
  /** 0xRRGGBB accent. */
  readonly color: number;
  /** Shop price for level 1 (and, for consumables, for each restock). */
  readonly cost: number;
  /** Price to upgrade to level 2, 3, ... (length = levels.length - 1). */
  readonly upgradeCosts: readonly number[];
  /** Stats per level (index 0 = level 1). */
  readonly levels: readonly S[];
  /**
   * Consumable: each purchase adds `perPurchase` uses (up to `max`), each use spends one, and
   * the item is gone at 0.
   */
  readonly charges?: { readonly perPurchase: number; readonly max: number };
  /** How the active part is aimed. Omit for passive items. */
  readonly targeting?: Targeting;
  /** Unit-targeted only: may also be used on an obstacle. */
  readonly targetsObstacles?: boolean;
  canUse?(ctx: ItemContext, target: ResolvedTarget, stats: S): boolean;
  onUse?(ctx: ItemContext, target: ResolvedTarget, stats: S): void;
  /** Tooltip lines for a level's stats. */
  describe?(stats: S): string[];
}

/** Declare an item. Validates its tables early so mistakes fail at startup. */
export function defineItem<S extends BaseItemStats>(def: ItemDefinition<S>): ItemDefinition<S> {
  if (def.levels.length === 0) throw new Error(`Item "${def.id}" needs at least one level`);
  if (def.upgradeCosts.length !== def.levels.length - 1) {
    throw new Error(
      `Item "${def.id}": ${def.levels.length} levels need ${def.levels.length - 1} upgrade costs`,
    );
  }
  if (def.targeting !== undefined && !def.onUse) {
    throw new Error(`Item "${def.id}" has targeting but no onUse`);
  }
  if (def.charges && (def.charges.perPurchase < 1 || def.charges.max < def.charges.perPurchase)) {
    throw new Error(`Item "${def.id}": bad charges`);
  }
  return def;
}

export class ItemRegistry extends Registry<ItemDefinition> {}

/** Has an active part (can be used from the inventory)? */
export const isActiveItem = (def: ItemDefinition): boolean => def.targeting !== undefined;
