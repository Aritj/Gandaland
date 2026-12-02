import { add, angleOf, length, lengthSq, scale, sub, vec2 } from '../math/vec2.js';
import { canWalk, type Unit } from '../core/entity.js';

export interface MotionConfig {
  /** Knockback decay rate per second (velocity *= e^(-friction * dt)). */
  friction: number;
  /**
   * How much knockback overrides walking. At this knockback speed, walking is at 50%.
   * 0 disables the effect (walking is always at full strength).
   */
  knockbackControlLoss: number;
  /** Knockback below this speed snaps to zero. */
  minKnockbackSpeed: number;
}

export const DEFAULT_MOTION: MotionConfig = {
  friction: 3,
  knockbackControlLoss: 250,
  minKnockbackSpeed: 4,
};

/**
 * Advance one unit's motion: walk toward its move target (unless it can't walk: frozen,
 * rooted, stunned), then apply decaying knockback. Pure function of the unit's state, shared
 * by the server sim and client-side prediction. `moveSpeed` is its walking speed with bonuses
 * (the world passes `World.moveSpeed(unit)`).
 */
export function stepUnitMotion(
  unit: Unit,
  dt: number,
  cfg: MotionConfig,
  speedMultiplier = 1,
  moveSpeed = unit.moveSpeed,
): void {
  if (dt <= 0) return;
  const kbSpeed = length(unit.knockbackVel);
  const control = cfg.knockbackControlLoss > 0 ? 1 / (1 + kbSpeed / cfg.knockbackControlLoss) : 1;

  if (unit.moveTarget && canWalk(unit)) {
    const to = sub(unit.moveTarget, unit.pos);
    const dist = length(to);
    const maxStep = moveSpeed * speedMultiplier * control * dt;
    if (dist <= maxStep) {
      unit.vel = scale(to, 1 / dt);
      unit.pos = { ...unit.moveTarget };
      unit.moveTarget = null;
    } else {
      const dir = scale(to, 1 / dist);
      unit.vel = scale(dir, maxStep / dt);
      unit.pos = add(unit.pos, scale(dir, maxStep));
      unit.facing = angleOf(dir);
    }
  } else {
    unit.vel = vec2();
  }

  if (kbSpeed > 0) {
    // Exact integral of v(t) = v0·e^(-f·t) over dt, so knockback distance doesn't depend on
    // the tick rate (total travel is always v0 / friction).
    const decay = Math.exp(-cfg.friction * dt);
    const travel = cfg.friction > 0 ? (1 - decay) / cfg.friction : dt;
    unit.pos = add(unit.pos, scale(unit.knockbackVel, travel));
    unit.knockbackVel = scale(unit.knockbackVel, decay);
    if (lengthSq(unit.knockbackVel) < cfg.minKnockbackSpeed * cfg.minKnockbackSpeed) {
      unit.knockbackVel = vec2();
    }
  }
}
