import { STATUS_TAGS, hasStatusTag, type AbilitySlot, type Unit } from '../core/entity.js';
import type { World } from '../core/world.js';
import type { CastTarget } from '../net/protocol.js';
import { AbilityRegistry, statsAt, type AbilityDefinition } from './ability.js';
import { faceTarget, resolveTarget } from './targeting.js';

export type CastFailure =
  | 'dead'
  | 'frozen'
  | 'stunned'
  | 'empty-slot'
  | 'unknown-ability'
  | 'cooldown'
  | 'invalid-target'
  | 'denied';

/**
 * Validates and executes casts: alive, not frozen, slot owned, cooldown ready, target valid
 * and in range. Abilities themselves only implement `onCast`.
 */
export class AbilitySystem {
  constructor(
    private readonly world: World,
    readonly registry: AbilityRegistry = new AbilityRegistry(),
  ) {}

  /** Put an ability in a unit's slot (replacing what was there). */
  grant(unit: Unit, slot: number, abilityId: string, level = 1): void {
    if (!this.registry.has(abilityId)) throw new Error(`Unknown ability "${abilityId}"`);
    while (unit.abilities.length <= slot) unit.abilities.push(null);
    unit.abilities[slot] = { abilityId, level, readyAt: 0 };
  }

  /** Raise a slot's ability one level. False if the slot is empty or already at max level. */
  upgrade(unit: Unit, slot: number): boolean {
    const s = unit.abilities[slot];
    return s ? this.setLevel(unit, slot, s.level + 1) : false;
  }

  /** Set a slot's level (1..max). False if the slot is empty or the level is out of range. */
  setLevel(unit: Unit, slot: number, level: number): boolean {
    const s = unit.abilities[slot];
    const def = s ? this.registry.get(s.abilityId) : undefined;
    if (!s || !def || !Number.isInteger(level) || level < 1 || level > def.levels.length) {
      return false;
    }
    s.level = level;
    return true;
  }

  /** Empty a slot. */
  revoke(unit: Unit, slot: number): void {
    if (slot < unit.abilities.length) unit.abilities[slot] = null;
    while (unit.abilities.length > 0 && unit.abilities[unit.abilities.length - 1] === null) {
      unit.abilities.pop();
    }
  }

  /** Make every ability ready immediately (e.g. at round start). */
  resetCooldowns(unit: Unit): void {
    for (const s of unit.abilities) if (s) s.readyAt = 0;
  }

  cooldownLeft(slot: AbilitySlot): number {
    return Math.max(0, slot.readyAt - this.world.time);
  }

  definition(slot: AbilitySlot): AbilityDefinition | undefined {
    return this.registry.get(slot.abilityId);
  }

  cast(unit: Unit, slotIndex: number, raw: CastTarget): CastFailure | null {
    if (!unit.alive) return 'dead';
    if (unit.frozen) return 'frozen';
    if (hasStatusTag(unit, STATUS_TAGS.stunned)) return 'stunned';
    const slot = unit.abilities[slotIndex];
    if (!slot) return 'empty-slot';
    const def = this.registry.get(slot.abilityId);
    if (!def) return 'unknown-ability';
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
      abilityId: def.id,
      level: slot.level,
      cause: `ability:${def.id}`,
    };
    if (def.canCast && !def.canCast(ctx, target, stats)) return 'denied';

    faceTarget(unit, target);
    slot.readyAt = this.world.time + stats.cooldown;
    this.world.breakStatusesOnCast(unit); // e.g. invisibility, before the spell reveals anything
    def.onCast(ctx, target, stats);
    this.world.events.emit('cast', { casterId: unit.id, abilityId: def.id });
    return null;
  }
}
