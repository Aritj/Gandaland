import { describe, expect, it } from 'vitest';
import { createUnit } from '../core/entity.js';
import { length } from '../math/vec2.js';
import {
  clampToBounds,
  resolveUnitPair,
  resolveUnitVsCircle,
  resolveUnitVsShape,
} from './collision.js';
import { stepUnitMotion, type MotionConfig } from './movement.js';

const cfg: MotionConfig = { friction: 3, knockbackControlLoss: 0, minKnockbackSpeed: 1 };

describe('movement', () => {
  it('walks toward the target at move speed and stops exactly on arrival', () => {
    const u = createUnit(1, { pos: { x: 0, y: 0 }, teamId: 'a', moveSpeed: 100 });
    u.moveTarget = { x: 50, y: 0 };
    stepUnitMotion(u, 0.25, cfg);
    expect(u.pos.x).toBeCloseTo(25);
    expect(u.facing).toBeCloseTo(0);
    stepUnitMotion(u, 0.5, cfg);
    expect(u.pos).toEqual({ x: 50, y: 0 });
    expect(u.moveTarget).toBeNull();
  });

  it('applies terrain speed multipliers', () => {
    const u = createUnit(1, { pos: { x: 0, y: 0 }, teamId: 'a', moveSpeed: 100 });
    u.moveTarget = { x: 100, y: 0 };
    stepUnitMotion(u, 0.5, cfg, 0.5);
    expect(u.pos.x).toBeCloseTo(25);
  });

  it('decays knockback exponentially and snaps tiny values to zero', () => {
    const u = createUnit(1, { pos: { x: 0, y: 0 }, teamId: 'a' });
    u.knockbackVel = { x: 300, y: 0 };
    stepUnitMotion(u, 0.1, cfg);
    expect(u.pos.x).toBeCloseTo((300 * (1 - Math.exp(-0.3))) / 3);
    expect(u.knockbackVel.x).toBeCloseTo(300 * Math.exp(-0.3));
    for (let i = 0; i < 100; i++) stepUnitMotion(u, 0.1, cfg);
    expect(u.knockbackVel).toEqual({ x: 0, y: 0 });
    // Total travel approaches v0 / friction.
    expect(u.pos.x).toBeCloseTo(300 / 3, 0);
  });

  it('knockback distance is independent of tick rate', () => {
    const travel = (hz: number): number => {
      const u = createUnit(1, { pos: { x: 0, y: 0 }, teamId: 'a' });
      u.knockbackVel = { x: 500, y: 0 };
      for (let i = 0; i < hz; i++) stepUnitMotion(u, 1 / hz, cfg);
      return u.pos.x;
    };
    expect(travel(10)).toBeCloseTo(travel(60), 6);
    expect(travel(30)).toBeCloseTo((500 / 3) * (1 - Math.exp(-3)), 6);
  });

  it('reduces walking control while being knocked back', () => {
    const lossy: MotionConfig = { ...cfg, friction: 0, knockbackControlLoss: 100 };
    const u = createUnit(1, { pos: { x: 0, y: 0 }, teamId: 'a', moveSpeed: 100 });
    u.moveTarget = { x: 0, y: 1000 };
    u.knockbackVel = { x: 100, y: 0 };
    stepUnitMotion(u, 1, lossy);
    expect(u.pos.y).toBeCloseTo(50); // walking at 50% at kb speed == controlLoss
  });

  it('does not walk when dead', () => {
    const u = createUnit(1, { pos: { x: 0, y: 0 }, teamId: 'a' });
    u.alive = false;
    u.moveTarget = { x: 100, y: 0 };
    stepUnitMotion(u, 1, cfg);
    expect(u.pos).toEqual({ x: 0, y: 0 });
  });
});

describe('collisions', () => {
  it('separates overlapping units by mass', () => {
    const a = createUnit(1, { pos: { x: 0, y: 0 }, teamId: 'a', radius: 10, mass: 1 });
    const b = createUnit(2, { pos: { x: 10, y: 0 }, teamId: 'b', radius: 10, mass: 3 });
    expect(resolveUnitPair(a, b, 0)).toBe(true);
    expect(b.pos.x - a.pos.x).toBeCloseTo(20);
    expect(a.pos.x).toBeCloseTo(-7.5); // light unit moves 3x as far
    expect(b.pos.x).toBeCloseTo(12.5);
    expect(resolveUnitPair(a, b, 0)).toBe(false);
  });

  it('transfers knockback when a flying unit hits another (momentum conserved)', () => {
    const a = createUnit(1, { pos: { x: 0, y: 0 }, teamId: 'a', radius: 10 });
    const b = createUnit(2, { pos: { x: 19, y: 0 }, teamId: 'b', radius: 10 });
    a.knockbackVel = { x: 400, y: 0 };
    resolveUnitPair(a, b, 0);
    expect(a.knockbackVel.x).toBeCloseTo(200);
    expect(b.knockbackVel.x).toBeCloseTo(200);
  });

  it('pushes units out of obstacles and bounces knockback off them', () => {
    const u = createUnit(1, { pos: { x: 25, y: 0 }, teamId: 'a', radius: 10 });
    u.knockbackVel = { x: -100, y: 50 };
    resolveUnitVsCircle(u, { x: 0, y: 0 }, 20, 0.5);
    expect(u.pos.x).toBeCloseTo(30);
    expect(u.knockbackVel.x).toBeCloseTo(50);
    expect(u.knockbackVel.y).toBeCloseTo(50);
  });

  it('pushes units out of impassable rects', () => {
    const u = createUnit(1, { pos: { x: 5, y: 0 }, teamId: 'a', radius: 10 });
    const wall = { type: 'rect' as const, center: { x: 0, y: 0 }, width: 20, height: 100 };
    resolveUnitVsShape(u, wall, 0);
    expect(u.pos.x).toBeCloseTo(20);
  });

  it('keeps units inside world bounds', () => {
    const u = createUnit(1, { pos: { x: -50, y: 2000 }, teamId: 'a', radius: 10 });
    u.knockbackVel = { x: -100, y: 100 };
    clampToBounds(u, { minX: 0, minY: 0, maxX: 1000, maxY: 1000 }, 0);
    expect(u.pos).toEqual({ x: 10, y: 990 });
    expect(length(u.knockbackVel)).toBe(0);
  });
});
