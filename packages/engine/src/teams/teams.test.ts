import { describe, expect, it } from 'vitest';
import { FRIENDLY_FIRE, Teams } from './teams.js';

describe('Teams', () => {
  it('treats same team as allies and different teams as enemies', () => {
    const t = new Teams();
    expect(t.isAlly('a', 'a')).toBe(true);
    expect(t.isEnemy('a', 'b')).toBe(true);
  });

  it('treats the neutral (null) team as hostile to everyone, including itself', () => {
    const t = new Teams();
    expect(t.isAlly(null, null)).toBe(false);
    expect(t.isEnemy(null, 'a')).toBe(true);
  });

  it('FFA is just one team per player', () => {
    const t = new Teams([
      { id: 'p1', name: 'P1', color: 0 },
      { id: 'p2', name: 'P2', color: 0 },
    ]);
    expect(t.isEnemy('p1', 'p2')).toBe(true);
  });

  it.each([
    ['off', FRIENDLY_FIRE.off, [false, false, false]],
    ['knockbackOnly', FRIENDLY_FIRE.knockbackOnly, [true, false, true]],
    ['full', FRIENDLY_FIRE.full, [true, true, true]],
  ] as const)('friendly fire %s', (_name, policy, [collide, damage, knockback]) => {
    const t = new Teams([], { ...policy });
    expect(t.canAffect('a', 'a', 'collide')).toBe(collide);
    expect(t.canAffect('a', 'a', 'damage')).toBe(damage);
    expect(t.canAffect('a', 'a', 'knockback')).toBe(knockback);
    // Enemies are always affected.
    expect(t.canAffect('a', 'b', 'damage')).toBe(true);
  });
});
