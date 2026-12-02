import { STATUS_TAGS, hasStatusTag, type ItemSlot, type Unit } from '../core/entity.js';
import type { World } from '../core/world.js';
import { statsAt } from '../abilities/ability.js';
import { faceTarget, resolveTarget } from '../abilities/targeting.js';
import type { CastTarget } from '../net/protocol.js';
import { ItemRegistry, type ItemDefinition } from './item.js';

export type UseFailure =
  | 'dead'
  | 'frozen'
  | 'stunned'
  | 'empty-slot'
  | 'unknown-item'
  | 'passive'
  | 'cooldown'
  | 'invalid-target'
  | 'denied';

/**
 * Inventories: granting, upgrading and restocking items, their passive bonuses (`modSum`,
 * read through `World.mod`), and using active items, validated like ability casts.
 */
export class ItemSystem {
  constructor(
    private readonly world: World,
    readonly registry: ItemRegistry = new ItemRegistry(),
  ) {}

  /** Put an item in a unit's inventory slot (replacing what was there). */
  grant(unit: Unit, slot: number, itemId: string, level = 1): void {
    const def = this.registry.get(itemId);
    if (!def) throw new Error(`Unknown item "${itemId}"`);
    while (unit.items.length <= slot) unit.items.push(null);
    unit.items[slot] = {
      itemId,
      level: Math.min(Math.max(1, level), def.levels.length),
      readyAt: 0,
      charges: def.charges ? def.charges.perPurchase : null,
    };
  }

  /** Raise an item one level. False if the slot is empty or already at max level. */
  upgrade(unit: Unit, slot: number): boolean {
    const s = unit.items[slot];
    const def = s ? this.registry.get(s.itemId) : undefined;
    if (!s || !def || s.level >= def.levels.length) return false;
    s.level++;
    return true;
  }

  /** Add uses to a consumable (capped at its max). False if it isn't one. */
  addCharges(unit: Unit, slot: number, count: number): boolean {
    const s = unit.items[slot];
    const def = s ? this.registry.get(s.itemId) : undefined;
    if (!s || !def?.charges || s.charges === null) return false;
    s.charges = Math.min(def.charges.max, s.charges + count);
    return true;
  }

  /** Empty an inventory slot. */
  remove(unit: Unit, slot: number): void {
    if (slot < unit.items.length) unit.items[slot] = null;
    while (unit.items.length > 0 && unit.items[unit.items.length - 1] === null) unit.items.pop();
  }

  /** The slot holding an item, or -1. */
  slotOf(unit: Unit, itemId: string): number {
    return unit.items.findIndex((s) => s?.itemId === itemId);
  }

  cooldownLeft(slot: ItemSlot): number {
    return Math.max(0, slot.readyAt - this.world.time);
  }

  definition(slot: ItemSlot): ItemDefinition | undefined {
    return this.registry.get(slot.itemId);
  }

  /** The sum of a modifier over the items a unit carries (each at its level). */
  modSum(unit: Unit, key: string): number {
    let sum = 0;
    for (const s of unit.items) {
      if (!s) continue;
      const def = this.registry.get(s.itemId);
      const value = def ? statsAt(def, s.level).mods?.[key] : undefined;
      if (value !== undefined) sum += value;
    }
    return sum;
  }

  /** Use an active item. Consumables spend a charge and are removed at 0. */
  use(unit: Unit, slotIndex: number, raw: CastTarget): UseFailure | null {
    if (!unit.alive) return 'dead';
    if (unit.frozen) return 'frozen';
    if (hasStatusTag(unit, STATUS_TAGS.stunned)) return 'stunned';
    const slot = unit.items[slotIndex];
    if (!slot) return 'empty-slot';
    const def = this.registry.get(slot.itemId);
    if (!def) return 'unknown-item';
    if (!def.targeting || !def.onUse) return 'passive';
    if (this.cooldownLeft(slot) > 0) return 'cooldown';

    const stats = statsAt(def, slot.level);
    const spec = {
      targeting: def.targeting,
      targetsObstacles: def.targetsObstacles,
      range: stats.range,
    };
    const target = resolveTarget(this.world, unit, spec, raw);
    if (!target) return 'invalid-target';
    const ctx = {
      world: this.world,
      caster: unit,
      itemId: def.id,
      level: slot.level,
      slot: slotIndex,
      cause: `item:${def.id}`,
    };
    if (def.canUse && !def.canUse(ctx, target, stats)) return 'denied';

    faceTarget(unit, target);
    slot.readyAt = this.world.time + (stats.cooldown ?? 0);
    if (slot.charges !== null) {
      slot.charges--;
      if (slot.charges <= 0) this.remove(unit, slotIndex);
    }
    this.world.breakStatusesOnCast(unit);
    def.onUse(ctx, target, stats);
    this.world.events.emit('use', { casterId: unit.id, itemId: def.id });
    return null;
  }
}
