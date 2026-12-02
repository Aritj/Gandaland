import type { Obstacle, Unit } from '../core/entity.js';
import { Registry } from '../core/registry.js';
import type { World } from '../core/world.js';
import type { Vec2 } from '../math/vec2.js';

export type Targeting = 'direction' | 'point' | 'unit' | 'self';

/** Every ability's per-level stats include these. */
export interface BaseAbilityStats {
  /** Seconds. */
  cooldown: number;
  /** Max cast range for point/unit targeting (direction abilities may use it too). */
  range?: number;
}

/** The validated, server-resolved target handed to `onCast`. */
export type ResolvedTarget =
  | { kind: 'direction'; dir: Vec2 }
  | { kind: 'point'; point: Vec2 }
  | { kind: 'unit'; unit: Unit }
  /** Only for unit-targeted abilities with `targetsObstacles`. */
  | { kind: 'obstacle'; obstacle: Obstacle }
  | { kind: 'self' };

export interface AbilityContext {
  world: World;
  caster: Unit;
  abilityId: string;
  /** 1-based level. */
  level: number;
  /** Damage/kill cause string for this ability, e.g. "ability:fireball". */
  cause: string;
}

export interface AbilityDefinition<S extends BaseAbilityStats = BaseAbilityStats> {
  readonly id: string;
  readonly name: string;
  readonly description: string;
  /** Short glyph (emoji or 1–2 letters) until real icons exist. */
  readonly icon: string;
  /** 0xRRGGBB accent used by the ability bar and effects. */
  readonly color: number;
  readonly targeting: Targeting;
  /** Unit-targeted abilities only: may also be cast on an obstacle (a boulder, a pillar). */
  readonly targetsObstacles?: boolean;
  /** Shop price to buy level 1. */
  readonly cost: number;
  /** Price to upgrade to level 2, 3, ... (length = levels.length - 1). */
  readonly upgradeCosts: readonly number[];
  /** Stats per level (index 0 = level 1). */
  readonly levels: readonly S[];
  /** Extra cast conditions beyond cooldown/alive/frozen (optional). */
  canCast?(ctx: AbilityContext, target: ResolvedTarget, stats: S): boolean;
  onCast(ctx: AbilityContext, target: ResolvedTarget, stats: S): void;
  /** Tooltip lines for a level's stats, e.g. ["Damage 10", "Knockback 520"]. */
  describe?(stats: S): string[];
}

/** Declare an ability. Validates the level/cost tables early so mistakes fail at startup. */
export function defineAbility<S extends BaseAbilityStats>(
  def: AbilityDefinition<S>,
): AbilityDefinition<S> {
  if (def.levels.length === 0) throw new Error(`Ability "${def.id}" needs at least one level`);
  if (def.upgradeCosts.length !== def.levels.length - 1) {
    throw new Error(
      `Ability "${def.id}": ${def.levels.length} levels need ${def.levels.length - 1} upgrade costs`,
    );
  }
  return def;
}

export class AbilityRegistry extends Registry<AbilityDefinition> {}

/** Stats at a 1-based level (clamped), for abilities and items alike. */
export function statsAt<S>(def: { readonly levels: readonly S[] }, level: number): S {
  const i = Math.min(Math.max(level, 1), def.levels.length) - 1;
  return def.levels[i] as S;
}
