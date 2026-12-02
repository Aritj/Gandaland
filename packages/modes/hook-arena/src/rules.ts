import type { TeamId, Unit, Vec2, World } from '@gandaland/engine';

/**
 * What the hook, runes and items need from the match they're in (gold, stats, which side of
 * the river is whose). The match registers itself with `setRules`; a world without rules
 * (a test, a client prediction world) gets harmless defaults.
 */
export interface HookRules {
  /** A hook brought a rune to `collector`. */
  collectRune(collector: Unit, rune: Unit): void;
  /** `owner`'s hook caught an enemy (not a headshot). */
  onHookHit(owner: Unit, target: Unit): void;
  /** `killer`'s hook headshot `victim`. */
  onHeadshot(killer: Unit, victim: Unit): void;
  /** A hook was thrown. */
  onHookThrown(owner: Unit): void;
  /** Which bank a point is on (0: the first team's, 1: the second's), or null if unknown. */
  sideOf(p: Vec2): number | null;
  /** A team's bank, or null if unknown. */
  teamSide(teamId: TeamId | null): number | null;
}

const NO_RULES: HookRules = {
  collectRune: () => {},
  onHookHit: () => {},
  onHeadshot: () => {},
  onHookThrown: () => {},
  sideOf: () => null,
  teamSide: () => null,
};

const byWorld = new WeakMap<World, HookRules>();

export function setRules(world: World, rules: Partial<HookRules>): void {
  byWorld.set(world, { ...NO_RULES, ...rules });
}

export function rulesFor(world: World): HookRules {
  return byWorld.get(world) ?? NO_RULES;
}
