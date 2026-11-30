import { describe, expect, it } from 'vitest';
import { describeKill, multiKillName, type KillInfo } from './kill-text.js';

const alice = { name: 'Alice', color: '#f00' };
const bob = { name: 'Bob', color: '#00f' };
const fireball = { name: 'Fireball', icon: '🔥' };
const line = (info: Partial<KillInfo>) =>
  describeKill({
    victim: bob,
    killer: null,
    spell: null,
    hazard: null,
    involvesMe: false,
    ...info,
  })
    .map((p) => p.text)
    .join('');

describe('kill announcements', () => {
  it('name the spell for a direct kill', () => {
    expect(line({ killer: alice, spell: fireball })).toBe('Alice killed Bob using 🔥 Fireball');
  });

  it('call out knockback into a hazard, with the spell when known', () => {
    expect(line({ killer: alice, hazard: 'lava' })).toBe(
      'Alice killed Bob by knockback into lava!',
    );
    expect(line({ killer: alice, hazard: 'lava', spell: fireball })).toBe(
      'Alice killed Bob by knockback into lava with 🔥 Fireball!',
    );
  });

  it('handle deaths without a killer', () => {
    expect(line({ hazard: 'lava' })).toBe('Bob fell into the lava');
    expect(line({})).toBe('Bob died');
  });

  it('keep names as separate colored pieces', () => {
    const pieces = describeKill({
      victim: bob,
      killer: alice,
      spell: null,
      hazard: null,
      involvesMe: false,
    });
    expect(pieces.filter((p) => p.color).map((p) => p.text)).toEqual(['Alice', 'Bob']);
  });

  it('name quick kill streaks', () => {
    expect([1, 2, 3, 4, 5, 9].map(multiKillName)).toEqual([
      '',
      'Double kill!',
      'Triple kill!',
      'Quadra kill!',
      'Rampage!',
      'Rampage!',
    ]);
  });
});
