import { describe, expect, it } from 'vitest';
import { FRIENDLY_FIRE, type MatchContext } from '@gandaland/engine';
import { sandboxSettings, type SandboxSettings } from './definition.js';
import { SandboxMatch } from './match.js';
import { SANDBOX_LIMITS, SANDBOX_MESSAGES } from './tools.js';

const ctx: MatchContext = {
  teams: [{ id: 'p:a', name: 'Alice', color: 0 }],
  players: [{ id: 'a', name: 'Alice', teamId: 'p:a', color: 0 }],
  friendlyFire: FRIENDLY_FIRE.full,
  seed: 1,
};

function setup(overrides: Partial<SandboxSettings> = {}) {
  const parsed = sandboxSettings.parse({ dummies: 2, ...overrides });
  if (!parsed.ok) throw new Error(parsed.error);
  const match = new SandboxMatch(ctx, parsed.value);
  const me = match.controlledUnit('a')!;
  return {
    match,
    me,
    send: (name: string, payload?: unknown) => match.onModeMessage('a', name, payload),
    setLevel: (ability: string, level: number) =>
      match.onModeMessage('a', SANDBOX_MESSAGES.setLevel, { ability, level }),
    spells: () => me.abilities.map((s) => s && `${s.abilityId}:${s.level}`),
    dummies: () => match.serializeForPlayer('a').dummies,
  };
}

describe('Sandbox', () => {
  it('starts with the starting spells at the lobby spell level', () => {
    const s = setup({ spellLevel: 3 });
    expect(s.spells()).toEqual(['fireball:3', 'blink:3', 'shockwave:3']);
  });

  it('adds, levels up, levels down and removes spells', () => {
    const s = setup();
    s.setLevel('meteor', 1);
    expect(s.spells()).toEqual(['fireball:1', 'blink:1', 'shockwave:1', 'meteor:1']);
    s.setLevel('meteor', 5);
    s.setLevel('meteor', 6); // past the max: ignored
    expect(s.spells()[3]).toBe('meteor:5');
    s.setLevel('blink', 0); // removed; the slot is free again
    expect(s.spells()).toEqual(['fireball:1', null, 'shockwave:1', 'meteor:5']);
    s.setLevel('swap', 2);
    expect(s.spells()[1]).toBe('swap:2');
  });

  it('never fills more than the spell slots', () => {
    const s = setup();
    for (const id of ['meteor', 'swap', 'tether', 'lightning', 'boomerang']) s.setLevel(id, 1);
    expect(s.spells()).toHaveLength(SANDBOX_LIMITS.maxSlots);
    expect(s.spells()).not.toContain('boomerang:1');
  });

  it('free spells refunds cooldowns, per player', () => {
    const s = setup();
    const { world } = s.match;
    world.abilities.cast(s.me, 0, { kind: 'point', x: 900, y: 500 });
    expect(world.abilities.cooldownLeft(s.me.abilities[0]!)).toBeGreaterThan(0);
    s.send(SANDBOX_MESSAGES.freeSpells, { on: true }); // also clears the current cooldown
    expect(world.abilities.cooldownLeft(s.me.abilities[0]!)).toBe(0);
    world.abilities.cast(s.me, 0, { kind: 'point', x: 900, y: 500 });
    expect(world.abilities.cooldownLeft(s.me.abilities[0]!)).toBe(0);
    expect(s.match.serializeForPlayer('a').freeSpells).toBe(true);
    s.send(SANDBOX_MESSAGES.freeSpells, { on: false });
    world.abilities.cast(s.me, 2, { kind: 'self' });
    expect(world.abilities.cooldownLeft(s.me.abilities[2]!)).toBeGreaterThan(0);
  });

  it('places, removes and clears dummies, up to the limit', () => {
    const s = setup();
    expect(s.dummies()).toBe(2);
    s.send(SANDBOX_MESSAGES.placeDummy, { x: 300, y: 300 });
    expect(s.dummies()).toBe(3);
    s.send(SANDBOX_MESSAGES.removeDummy, { x: 1500, y: 1000 }); // nothing there
    expect(s.dummies()).toBe(3);
    s.send(SANDBOX_MESSAGES.removeDummy, { x: 310, y: 305 });
    expect(s.dummies()).toBe(2);
    s.send(SANDBOX_MESSAGES.clearDummies);
    expect(s.dummies()).toBe(0);
    for (let i = 0; i < SANDBOX_LIMITS.maxDummies + 5; i++) {
      s.send(SANDBOX_MESSAGES.placeDummy, { x: 100 + i * 20, y: 900 });
    }
    expect(s.dummies()).toBe(SANDBOX_LIMITS.maxDummies);
  });

  it('ignores malformed tool messages', () => {
    const s = setup();
    for (const payload of [null, 'x', { x: 'a', y: 1 }, { x: Infinity, y: 1 }]) {
      s.send(SANDBOX_MESSAGES.placeDummy, payload);
    }
    s.send(SANDBOX_MESSAGES.setLevel, { ability: 'meteor', level: 1.5 });
    s.send(SANDBOX_MESSAGES.setLevel, { ability: 'nope', level: 1 });
    s.send(SANDBOX_MESSAGES.freeSpells, { on: 'yes' });
    expect(s.dummies()).toBe(2);
    expect(s.spells()).toEqual(['fireball:1', 'blink:1', 'shockwave:1']);
    expect(s.match.serializeForPlayer('a').freeSpells).toBe(false);
  });
});
