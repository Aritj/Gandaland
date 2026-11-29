import { describe, expect, it } from 'vitest';
import { testMap } from '../test-utils.js';
import { World } from '../core/world.js';
import type { Unit } from '../core/entity.js';
import { FRIENDLY_FIRE, Teams, type FriendlyFirePolicy } from '../teams/teams.js';
import { sweptCircleHit } from '../physics/collision.js';
import { PhaseMachine } from '../mode/phases.js';
import { AbilityRegistry, defineAbility, type ResolvedTarget } from './ability.js';
import { loadoutFromSnapshot, shopOffer } from './shop.js';

const DT = 1 / 30;

function world(ff: FriendlyFirePolicy = FRIENDLY_FIRE.full, abilities?: AbilityRegistry): World {
  const teams = new Teams(
    [
      { id: 'red', name: 'Red', color: 0 },
      { id: 'blue', name: 'Blue', color: 0 },
    ],
    { ...ff },
  );
  return new World({
    map: testMap({
      obstacles: [{ center: { x: 500, y: 300 }, radius: 20 }],
    }),
    teams,
    config: { hazards: false },
    ...(abilities ? { abilities } : {}),
  });
}

function shoot(w: World, owner: Unit, dirX: number, dirY = 0, speed = 600) {
  const hits: string[] = [];
  const p = w.spawnProjectile({
    owner,
    pos: { x: owner.pos.x + dirX * 30, y: owner.pos.y + dirY * 30 },
    vel: { x: dirX * speed, y: dirY * speed },
    radius: 8,
    lifetime: 2,
    renderKey: 'test',
    hooks: {
      onHitUnit: (world, self, unit) => {
        hits.push(`unit:${unit.id}`);
        world.dealDamage(unit, 10, { source: world.projectileOwner(self) ?? null });
        return 'destroy';
      },
      onHitObstacle: () => {
        hits.push('obstacle');
        return 'destroy';
      },
      onExpire: () => hits.push('expire'),
    },
  });
  return { p, hits };
}

const run = (w: World, seconds: number) => {
  for (let i = 0; i < Math.round(seconds / DT); i++) w.step(DT);
};

describe('sweptCircleHit', () => {
  it('finds the first contact along a path', () => {
    expect(sweptCircleHit({ x: 0, y: 0 }, { x: 100, y: 0 }, 5, { x: 50, y: 0 }, 5)).toBeCloseTo(
      0.4,
    );
    expect(sweptCircleHit({ x: 0, y: 0 }, { x: 100, y: 0 }, 5, { x: 50, y: 30 }, 5)).toBeNull();
    expect(sweptCircleHit({ x: 0, y: 0 }, { x: 100, y: 0 }, 5, { x: 2, y: 0 }, 5)).toBe(0);
  });
});

describe('projectiles', () => {
  it('hit the first enemy in their path, never their owner', () => {
    const w = world();
    const me = w.spawnUnit({ pos: { x: 300, y: 500 }, teamId: 'red' });
    const near = w.spawnUnit({ pos: { x: 450, y: 500 }, teamId: 'blue' });
    const far = w.spawnUnit({ pos: { x: 600, y: 500 }, teamId: 'blue' });
    const { p, hits } = shoot(w, me, 1);
    run(w, 1);
    expect(hits).toEqual([`unit:${near.id}`]);
    expect(near.hp).toBe(90);
    expect(far.hp).toBe(100);
    expect(w.entities.has(p.id)).toBe(false);
  });

  it("don't tunnel through targets at high speed", () => {
    const w = world();
    const me = w.spawnUnit({ pos: { x: 300, y: 500 }, teamId: 'red' });
    const target = w.spawnUnit({ pos: { x: 420, y: 500 }, teamId: 'blue', radius: 10 });
    const { hits } = shoot(w, me, 1, 0, 6000); // 200 px per tick
    run(w, 0.2);
    expect(hits).toEqual([`unit:${target.id}`]);
  });

  it('pass through allies when friendly fire is off, hit them otherwise', () => {
    for (const [ff, expected] of [
      [FRIENDLY_FIRE.off, 0],
      [FRIENDLY_FIRE.knockbackOnly, 1],
    ] as const) {
      const w = world(ff);
      const me = w.spawnUnit({ pos: { x: 300, y: 500 }, teamId: 'red' });
      const ally = w.spawnUnit({ pos: { x: 450, y: 500 }, teamId: 'red' });
      const { hits } = shoot(w, me, 1);
      run(w, 1);
      expect(hits.filter((h) => h === `unit:${ally.id}`)).toHaveLength(expected);
      expect(ally.hp).toBe(100); // never damaged: knockback-only blocks damage
    }
  });

  it('are blocked by obstacles and expire at the end of their life', () => {
    const w = world();
    const me = w.spawnUnit({ pos: { x: 500, y: 500 }, teamId: 'red' });
    const up = shoot(w, me, 0, -1);
    run(w, 1);
    expect(up.hits).toEqual(['obstacle']);

    const down = shoot(w, me, 0, 1, 50);
    run(w, 2.1);
    expect(down.hits).toEqual(['expire']);
  });

  it('destroy each other on contact (enemies only)', () => {
    const w = world();
    const a = w.spawnUnit({ pos: { x: 300, y: 600 }, teamId: 'red' });
    const b = w.spawnUnit({ pos: { x: 700, y: 600 }, teamId: 'blue' });
    const pa = shoot(w, a, 1).p;
    const pb = shoot(w, b, -1).p;
    run(w, 0.5);
    expect(w.entities.has(pa.id)).toBe(false);
    expect(w.entities.has(pb.id)).toBe(false);
    expect(a.hp).toBe(100);
    expect(b.hp).toBe(100);
  });

  it('are removed by clearProjectiles', () => {
    const w = world();
    const me = w.spawnUnit({ pos: { x: 300, y: 500 }, teamId: 'red' });
    shoot(w, me, 1);
    w.clearProjectiles();
    expect([...w.projectiles()]).toHaveLength(0);
  });
});

describe('AbilitySystem', () => {
  const casts: ResolvedTarget[] = [];
  const zap = defineAbility({
    id: 'zap',
    name: 'Zap',
    description: '',
    icon: 'Z',
    color: 0,
    targeting: 'point',
    cost: 0,
    upgradeCosts: [1],
    levels: [
      { cooldown: 2, range: 100 },
      { cooldown: 1, range: 200 },
    ],
    onCast: (_ctx, target) => void casts.push(target),
  });
  const aim = defineAbility({
    ...zap,
    id: 'aim',
    targeting: 'direction',
    upgradeCosts: [],
    levels: [{ cooldown: 0, range: 1000 }],
  });

  function setup() {
    casts.length = 0;
    const w = world(FRIENDLY_FIRE.full, new AbilityRegistry([zap, aim]));
    const u = w.spawnUnit({ pos: { x: 500, y: 500 }, teamId: 'red' });
    w.abilities.grant(u, 0, 'zap');
    w.abilities.grant(u, 1, 'aim');
    return { w, u };
  }

  it('validates level tables', () => {
    expect(() => defineAbility({ ...zap, upgradeCosts: [] })).toThrow(/upgrade costs/);
  });

  it('enforces cooldowns', () => {
    const { w, u } = setup();
    expect(w.abilities.cast(u, 0, { kind: 'point', x: 550, y: 500 })).toBeNull();
    expect(w.abilities.cast(u, 0, { kind: 'point', x: 550, y: 500 })).toBe('cooldown');
    run(w, 2.1);
    expect(w.abilities.cast(u, 0, { kind: 'point', x: 550, y: 500 })).toBeNull();
    expect(casts).toHaveLength(2);
  });

  it('refuses dead, frozen and empty slots', () => {
    const { w, u } = setup();
    expect(w.abilities.cast(u, 5, { kind: 'self' })).toBe('empty-slot');
    u.frozen = true;
    expect(w.abilities.cast(u, 0, { kind: 'self' })).toBe('frozen');
    u.frozen = false;
    w.kill(u, 'test');
    expect(w.abilities.cast(u, 0, { kind: 'self' })).toBe('dead');
  });

  it('clamps point targets to range and turns the caster', () => {
    const { w, u } = setup();
    w.abilities.cast(u, 0, { kind: 'point', x: 900, y: 500 });
    expect(casts[0]).toEqual({ kind: 'point', point: { x: 600, y: 500 } });
    expect(u.facing).toBeCloseTo(0);
  });

  it('uses per-level stats', () => {
    const { w, u } = setup();
    u.abilities[0]!.level = 2;
    w.abilities.cast(u, 0, { kind: 'point', x: 900, y: 500 });
    expect(casts[0]).toEqual({ kind: 'point', point: { x: 700, y: 500 } });
    expect(w.abilities.cooldownLeft(u.abilities[0]!)).toBeCloseTo(1);
  });

  it('turns a cursor point into a direction for skillshots', () => {
    const { w, u } = setup();
    w.abilities.cast(u, 1, { kind: 'point', x: 500, y: 900 });
    expect(casts[0]).toEqual({ kind: 'direction', dir: { x: 0, y: 1 } });
  });

  it('emits a cast event and can reset cooldowns', () => {
    const { w, u } = setup();
    const events: string[] = [];
    w.events.on('cast', (e) => events.push(e.abilityId));
    w.abilities.cast(u, 0, { kind: 'self' });
    expect(events).toEqual(['zap']);
    w.abilities.resetCooldowns(u);
    expect(w.abilities.cooldownLeft(u.abilities[0]!)).toBe(0);
  });

  it('upgrades a slot up to the max level', () => {
    const { w, u } = setup();
    expect(w.abilities.upgrade(u, 0)).toBe(true);
    expect(u.abilities[0]?.level).toBe(2);
    expect(w.abilities.upgrade(u, 0)).toBe(false); // zap has 2 levels
    expect(w.abilities.upgrade(u, 4)).toBe(false); // empty slot
  });

  it('sets levels within range and revokes slots', () => {
    const { w, u } = setup();
    expect(w.abilities.setLevel(u, 0, 2)).toBe(true);
    expect(w.abilities.setLevel(u, 0, 3)).toBe(false);
    expect(w.abilities.setLevel(u, 0, 0)).toBe(false);
    expect(u.abilities[0]?.level).toBe(2);
    w.abilities.revoke(u, 0);
    expect(u.abilities).toEqual([null, expect.objectContaining({ abilityId: 'aim' })]);
    w.abilities.revoke(u, 1);
    expect(u.abilities).toEqual([]); // trailing empty slots are trimmed
  });
});

describe('shopOffer', () => {
  const orb = defineAbility({
    id: 'orb',
    name: 'Orb',
    description: '',
    icon: 'O',
    color: 0,
    targeting: 'self',
    cost: 10,
    upgradeCosts: [4, 6],
    levels: [{ cooldown: 1 }, { cooldown: 1 }, { cooldown: 1 }],
    onCast: () => {},
  });
  const other = { abilityId: 'other', level: 1 };

  it('offers to buy into the first free slot', () => {
    expect(shopOffer(orb, [other], 10, 3)).toEqual({
      kind: 'buy',
      cost: 10,
      slot: 1,
      toLevel: 1,
      affordable: true,
    });
    expect(shopOffer(orb, [other, null, other], 9, 3)).toMatchObject({
      kind: 'buy',
      slot: 1,
      affordable: false,
    });
    expect(shopOffer(orb, [other, other, other], 99, 3)).toEqual({ kind: 'no-slot' });
  });

  it('offers upgrades at the next level price, then reports max level', () => {
    expect(shopOffer(orb, [other, { abilityId: 'orb', level: 1 }], 4, 3)).toEqual({
      kind: 'upgrade',
      cost: 4,
      slot: 1,
      toLevel: 2,
      affordable: true,
    });
    expect(shopOffer(orb, [{ abilityId: 'orb', level: 2 }], 5, 3)).toMatchObject({
      cost: 6,
      toLevel: 3,
      affordable: false,
    });
    expect(shopOffer(orb, [{ abilityId: 'orb', level: 3 }], 99, 3)).toEqual({
      kind: 'maxed',
      slot: 0,
      level: 3,
    });
  });

  it('reads a loadout from snapshot slots', () => {
    const loadout = loadoutFromSnapshot([null, { id: 'orb', level: 2, cd: 0, cdMax: 1 }]);
    expect(loadout).toEqual([null, { abilityId: 'orb', level: 2 }]);
    expect(shopOffer(orb, loadout, 6, 3)).toMatchObject({ kind: 'upgrade', slot: 1 });
  });
});

describe('PhaseMachine', () => {
  it('runs timed phases, hooks, and explicit transitions', () => {
    const log: string[] = [];
    const m = new PhaseMachine<'a' | 'b' | 'c'>(
      {
        a: {
          duration: 1,
          onEnter: () => log.push('enter a'),
          onExit: () => log.push('exit a'),
          next: () => 'b',
        },
        b: { onTick: () => log.push('tick b') },
        c: { onEnter: () => log.push('enter c') },
      },
      'a',
    );
    m.tick(0.6);
    expect(m.current).toBe('a');
    expect(m.timeLeft).toBeCloseTo(0.4);
    m.tick(0.6);
    expect(m.current).toBe('b');
    expect(m.timeLeft).toBeNull();
    m.tick(0.1);
    m.go('c');
    expect(log).toEqual(['enter a', 'exit a', 'tick b', 'enter c']);
  });
});
