import type { AbilitySlot, Unit } from '../core/entity.js';
import type { World } from '../core/world.js';
import {
  add,
  angleOf,
  distance,
  isNearZero,
  normalize,
  scale,
  sub,
  fromAngle,
} from '../math/vec2.js';
import type { CastTarget } from '../net/protocol.js';
import {
  AbilityRegistry,
  statsAt,
  type AbilityDefinition,
  type ResolvedTarget,
} from './ability.js';

/** Extra range for unit-targeted abilities, covering the ~100 ms the client sees others late. */
export const UNIT_TARGET_SLACK = 40;

export type CastFailure =
  'dead' | 'frozen' | 'empty-slot' | 'unknown-ability' | 'cooldown' | 'invalid-target' | 'denied';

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
    const slot = unit.abilities[slotIndex];
    if (!slot) return 'empty-slot';
    const def = this.registry.get(slot.abilityId);
    if (!def) return 'unknown-ability';
    if (this.cooldownLeft(slot) > 0) return 'cooldown';

    const stats = statsAt(def, slot.level);
    const target = this.resolve(unit, def, raw, stats.range);
    if (!target) return 'invalid-target';
    const ctx = {
      world: this.world,
      caster: unit,
      abilityId: def.id,
      level: slot.level,
      cause: `ability:${def.id}`,
    };
    if (def.canCast && !def.canCast(ctx, target, stats)) return 'denied';

    // Face the target.
    if (target.kind === 'direction') unit.facing = angleOf(target.dir);
    else if (target.kind === 'point' && !isNearZero(sub(target.point, unit.pos))) {
      unit.facing = angleOf(sub(target.point, unit.pos));
    } else if (target.kind === 'unit') unit.facing = angleOf(sub(target.unit.pos, unit.pos));
    else if (target.kind === 'obstacle') {
      unit.facing = angleOf(sub(target.obstacle.pos, unit.pos));
    }

    slot.readyAt = this.world.time + stats.cooldown;
    this.world.breakStatusesOnCast(unit); // e.g. invisibility, before the spell reveals anything
    def.onCast(ctx, target, stats);
    this.world.events.emit('cast', { casterId: unit.id, abilityId: def.id });
    return null;
  }

  private resolve(
    unit: Unit,
    def: AbilityDefinition,
    raw: CastTarget,
    range: number | undefined,
  ): ResolvedTarget | null {
    const facingDir = fromAngle(unit.facing);
    switch (def.targeting) {
      case 'self':
        return { kind: 'self' };
      case 'direction': {
        let dir = facingDir;
        if (raw.kind === 'direction') dir = { x: raw.x, y: raw.y };
        else if (raw.kind === 'point') dir = sub({ x: raw.x, y: raw.y }, unit.pos);
        return { kind: 'direction', dir: isNearZero(dir) ? facingDir : normalize(dir) };
      }
      case 'point': {
        let point = add(unit.pos, scale(facingDir, range ?? 0));
        if (raw.kind === 'point') point = { x: raw.x, y: raw.y };
        else if (raw.kind === 'direction') {
          point = add(unit.pos, scale(normalize({ x: raw.x, y: raw.y }), range ?? 0));
        }
        if (range !== undefined && distance(point, unit.pos) > range) {
          point = add(unit.pos, scale(normalize(sub(point, unit.pos)), range));
        }
        return { kind: 'point', point };
      }
      case 'unit': {
        if (raw.kind === 'obstacle' && def.targetsObstacles) {
          const target = this.world.getObstacle(raw.id);
          if (!target) return null;
          if (distance(target.pos, unit.pos) > (range ?? Infinity) + target.radius) return null;
          return { kind: 'obstacle', obstacle: target };
        }
        if (raw.kind !== 'unit') return null;
        const target = this.world.getUnit(raw.id);
        if (!target?.alive || target.id === unit.id) return null;
        if (this.world.isHidden(target) && this.world.isEnemy(unit, target)) return null;
        // Players click where they see the target, slightly in the past: allow some slack.
        const reach = (range ?? Infinity) + target.radius + UNIT_TARGET_SLACK;
        if (distance(target.pos, unit.pos) > reach) return null;
        return { kind: 'unit', unit: target };
      }
    }
  }
}
