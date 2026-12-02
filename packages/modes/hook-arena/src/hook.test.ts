import { describe, expect, it } from 'vitest';
import {
  FRIENDLY_FIRE,
  Teams,
  distance,
  normalize,
  parseMap,
  sub,
  type FriendlyFirePolicy,
  type Projectile,
  type Unit,
  type Vec2,
  type World,
} from '@gandaland/engine';
import { HOOK_ARENA_CONFIG } from './config.js';
import { HOOKED_STATUS, activeHook, hookedBy } from './hook.js';
import { HOOK_MOD } from './mods.js';
import { setRules } from './rules.js';
import { RuneRiver, applyRune } from './runes.js';
import { createHookWorld, spawnBrute } from './world.js';

const DT = 1 / 30;

/**
 * 1600 × 800: a straight river from x 700 to 900, a rock in the west's bottom corner and one
 * on the east bank.
 */
const TEST_MAP = parseMap({
  formatVersion: 1,
  id: 'test',
  name: 'Test',
  author: 'Tests',
  modes: ['hook-arena'],
  size: { width: 1600, height: 800 },
  terrain: {
    bank: { name: 'Bank', color: '#38452c' },
    river: { name: 'River', color: '#17435f', impassable: true },
  },
  background: 'bank',
  regions: [
    {
      id: 'river',
      terrain: 'river',
      shape: {
        type: 'polygon',
        points: [
          { x: 700, y: -20 },
          { x: 900, y: -20 },
          { x: 900, y: 820 },
          { x: 700, y: 820 },
        ],
      },
    },
  ],
  obstacles: [
    { id: 'rock-w', center: { x: 400, y: 650 }, radius: 40 },
    { id: 'rock-e', center: { x: 1300, y: 650 }, radius: 40 },
  ],
  spawns: { type: 'ring', center: { x: 800, y: 400 }, radius: 500 },
});

function setup(friendlyFire: FriendlyFirePolicy = FRIENDLY_FIRE.knockbackOnly) {
  const teams = new Teams(
    [
      { id: 'w', name: 'West', color: 0xff0000 },
      { id: 'e', name: 'East', color: 0x0000ff },
    ],
    friendlyFire,
  );
  const world = createHookWorld(TEST_MAP, { teams, seed: 1 });
  setRules(world, {
    sideOf: (p) => (p.x < 800 ? 0 : 1),
    teamSide: (t) => (t === 'w' ? 0 : t === 'e' ? 1 : null),
  });
  const brute = (team: 'w' | 'e', pos: Vec2) =>
    spawnBrute(world, { pos, teamId: team, playerId: null });
  const run = (seconds: number) => {
    for (let i = 0; i < Math.round(seconds / DT); i++) world.step(DT);
  };
  /** Throw `caster`'s hook toward a point. */
  const hookAt = (caster: Unit, at: Vec2) => {
    const dir = normalize(sub(at, caster.pos));
    return world.abilities.cast(caster, 0, { kind: 'direction', x: dir.x, y: dir.y });
  };
  /** Step until nothing is hooked any more (or the time runs out). */
  const settle = (maxSeconds = 4) => {
    for (let i = 0; i < maxSeconds / DT; i++) {
      world.step(DT);
      if ([...world.projectiles()].length === 0) return;
    }
  };
  /** Step until `caster`'s hook has turned for home (`turned` says when). */
  const untilTurned = (caster: Unit, turned: (hook: Projectile) => boolean) => {
    const hook = activeHook(world, caster)!;
    for (let i = 0; i < 90 && !turned(hook); i++) world.step(DT);
    expect(turned(hook)).toBe(true);
    return hook;
  };
  return { world, brute, run, hookAt, settle, untilTurned };
}

const effects = (world: World) => {
  const kinds: string[] = [];
  world.events.on('effect', (e) => kinds.push(e.kind));
  return kinds;
};

describe('the hook', () => {
  it('catches an enemy across the river, damages them and drags them over', () => {
    const { world, brute, hookAt, settle } = setup();
    const a = brute('w', { x: 450, y: 300 });
    const b = brute('e', { x: 1050, y: 300 });
    expect(hookAt(a, b.pos)).toBeNull();
    settle();
    expect(b.hp).toBe(100 - HOOK_ARENA_CONFIG.hook.levels.damage[0]!);
    // Dragged all the way: next to the hooker, on the west bank.
    expect(distance(a.pos, b.pos)).toBeLessThan(a.radius + b.radius + 10);
    expect(b.pos.x).toBeLessThan(700);
    expect(world.hasStatus(b, HOOKED_STATUS)).toBe(false);
    expect(activeHook(world, a)).toBeUndefined();
  });

  it('roots and carries its catch over the river (flying), then lets go', () => {
    const { world, brute, hookAt } = setup();
    const a = brute('w', { x: 450, y: 300 });
    const b = brute('e', { x: 1050, y: 300 });
    hookAt(a, b.pos);
    let sawHooked = false;
    for (let i = 0; i < 90 && [...world.projectiles()].length > 0; i++) {
      world.step(DT);
      if (world.hasStatus(b, HOOKED_STATUS)) {
        sawHooked = true;
        // Over the river, it's still riding the hook, not pushed back to the bank.
        expect(hookedBy(world, b)).toBeDefined();
      }
    }
    expect(sawHooked).toBe(true);
    world.commandMove(b, { x: 1100, y: 300 }); // it can walk again (to the water's edge)
    world.step(DT);
    expect(b.moveTarget).not.toBeNull();
  });

  it('can only be thrown once at a time', () => {
    const { world, brute, hookAt, run } = setup();
    const a = brute('w', { x: 450, y: 300 });
    hookAt(a, { x: 450, y: 0 });
    run(HOOK_ARENA_CONFIG.hook.cooldown + 0.1);
    // The cooldown is over, and the hook is long back.
    expect(hookAt(a, { x: 450, y: 0 })).toBeNull();
    world.abilities.resetCooldowns(a);
    expect(hookAt(a, { x: 450, y: 0 })).toBe('denied');
  });

  it('flies its range and comes back empty', () => {
    const { world, brute, hookAt } = setup();
    const a = brute('w', { x: 100, y: 400 });
    hookAt(a, { x: 1600, y: 400 });
    const hook = activeHook(world, a)!;
    let furthest = 0;
    for (let i = 0; i < 120 && world.get(hook.id); i++) {
      world.step(DT);
      furthest = Math.max(furthest, hook.pos.x - 100);
    }
    expect(world.get(hook.id)).toBeUndefined();
    const range = HOOK_ARENA_CONFIG.hook.levels.range[0]!;
    expect(furthest).toBeGreaterThan(range);
    expect(furthest).toBeLessThan(range + a.radius + 20);
  });

  it('bounces off the map edge, and a bounce adds damage with Ricochet Gear', () => {
    const { world, brute, hookAt, settle } = setup();
    const a = brute('w', { x: 200, y: 200 });
    const b = brute('e', { x: 500, y: 200 });
    world.items.grant(a, 0, 'ricochet-gear');
    // Off the top edge (a mirror image of b), then down onto b.
    const r = HOOK_ARENA_CONFIG.hook.levels.size[0]!;
    hookAt(a, { x: 500, y: 2 * r - 200 });
    const hook = activeHook(world, a)!;
    for (let i = 0; i < 30 && hook.bounces === 0; i++) world.step(DT);
    expect(hook.bounces).toBe(1);
    expect(hook.trail).toHaveLength(1);
    settle();
    expect(b.hp).toBe(100 - HOOK_ARENA_CONFIG.hook.levels.damage[0]! - 12);
  });

  it('upgrades make it faster, longer, bigger and deadlier', () => {
    const { world, brute, hookAt, settle } = setup();
    const a = brute('w', { x: 450, y: 300 });
    const b = brute('e', { x: 1050, y: 300 });
    a.bonuses[HOOK_MOD.damage] = 20;
    a.bonuses[HOOK_MOD.size] = 8;
    hookAt(a, b.pos);
    expect(activeHook(world, a)?.radius).toBe(HOOK_ARENA_CONFIG.hook.levels.size[0]! + 8);
    settle();
    expect(b.hp).toBe(100 - HOOK_ARENA_CONFIG.hook.levels.damage[0]! - 20);
  });

  it('heals with Leech Barbs and tears with Rending Barbs', () => {
    const { world, brute, hookAt, settle } = setup();
    const a = brute('w', { x: 450, y: 300 });
    const b = brute('e', { x: 1050, y: 300 });
    a.hp = 50;
    world.items.grant(a, 0, 'leech-barbs');
    world.items.grant(a, 1, 'rending-barbs');
    hookAt(a, b.pos);
    settle();
    const hit = HOOK_ARENA_CONFIG.hook.levels.damage[0]!;
    expect(a.hp).toBeCloseTo(50 + hit * 0.4, 5);
    // Dragged about 550 units at 0.025 per unit, on top of the catch.
    expect(b.hp).toBeLessThan(100 - hit - 10);
    expect(b.hp).toBeGreaterThan(100 - hit - 18);
  });

  it('headshot: two enemy hooks catching the same brute kill it outright', () => {
    const { world, brute, hookAt, settle } = setup();
    const fx = effects(world);
    const a1 = brute('w', { x: 500, y: 250 });
    const a2 = brute('w', { x: 500, y: 550 });
    const b = brute('e', { x: 1100, y: 400 });
    const deaths: (number | null)[] = [];
    world.events.on('death', (e) => deaths.push(e.killerId));
    hookAt(a1, b.pos);
    hookAt(a2, b.pos);
    settle();
    expect(b.alive).toBe(false);
    expect(fx).toContain('headshot');
    expect(deaths).toHaveLength(1);
    expect([a1.id, a2.id]).toContain(deaths[0]);
  });

  it('a teammate can pull you out of an enemy hook', () => {
    const { world, brute, hookAt } = setup();
    const a = brute('w', { x: 400, y: 400 });
    const ally = brute('w', { x: 300, y: 700 });
    const b = brute('e', { x: 1150, y: 400 });
    hookAt(b, a.pos);
    // Wait for the catch, then hook the victim back from just ahead of them.
    for (let i = 0; i < 60 && !hookedBy(world, a); i++) world.step(DT);
    const enemyHook = hookedBy(world, a)!;
    expect(world.projectileOwner(enemyHook)).toBe(b);
    world.teleport(ally, { x: a.pos.x + 180, y: a.pos.y + 30 });
    hookAt(ally, a.pos);
    for (let i = 0; i < 10 && world.projectileOwner(hookedBy(world, a) ?? enemyHook) === b; i++) {
      world.step(DT);
    }
    const ours = hookedBy(world, a);
    expect(ours && world.projectileOwner(ours)).toBe(ally);
    for (let i = 0; i < 90 && [...world.projectiles()].length > 0; i++) world.step(DT);
    expect(a.pos.x).toBeLessThan(700); // still home
    expect(a.hp).toBe(100 - HOOK_ARENA_CONFIG.hook.levels.damage[0]!); // the enemy's catch only
  });

  it('flies through teammates when friendly fire is off', () => {
    const { world, brute, hookAt, settle } = setup(FRIENDLY_FIRE.off);
    const a = brute('w', { x: 300, y: 400 });
    const ally = brute('w', { x: 500, y: 400 });
    const b = brute('e', { x: 1000, y: 400 });
    hookAt(a, b.pos);
    settle();
    expect(world.hasStatus(ally, HOOKED_STATUS)).toBe(false);
    expect(b.hp).toBeLessThan(100);
  });

  it('catches an enemy who walks into it on its way back', () => {
    const { world, brute, hookAt, settle, untilTurned } = setup();
    const a = brute('w', { x: 400, y: 400 });
    const b = brute('e', { x: 300, y: 100 }); // stranded on the west bank, off the line
    hookAt(a, { x: 1600, y: 400 });
    untilTurned(a, (hook) => hook.vel.x < 0);
    world.teleport(b, { x: 620, y: 410 });
    settle();
    expect(b.hp).toBe(100 - HOOK_ARENA_CONFIG.hook.levels.damage[0]!);
    expect(distance(a.pos, b.pos)).toBeLessThan(a.radius + b.radius + 10);
    expect(world.hasStatus(b, HOOKED_STATUS)).toBe(false);
    expect(activeHook(world, a)).toBeUndefined();
  });

  it('comes back around its bounces, catching on the way', () => {
    const { world, brute, hookAt, settle, untilTurned } = setup();
    const a = brute('w', { x: 200, y: 200 });
    const b = brute('e', { x: 600, y: 700 });
    // Off the top edge near (350, 14), then on down to the end of its range.
    const r = HOOK_ARENA_CONFIG.hook.levels.size[0]!;
    hookAt(a, { x: 500, y: 2 * r - 200 });
    untilTurned(a, (hook) => hook.bounces === 1 && hook.vel.y < 0);
    // Halfway between a and the bounce: only on the way back if it goes via the corner.
    world.teleport(b, { x: 275, y: 107 });
    settle();
    expect(b.hp).toBe(100 - HOOK_ARENA_CONFIG.hook.levels.damage[0]!);
    expect(distance(a.pos, b.pos)).toBeLessThan(a.radius + b.radius + 10);
  });

  it("doesn't catch anyone else on the way back while it's dragging someone", () => {
    const { world, brute, hookAt } = setup();
    const a = brute('w', { x: 400, y: 400 });
    const b = brute('e', { x: 1000, y: 400 });
    const c = brute('e', { x: 300, y: 100 });
    hookAt(a, b.pos);
    for (let i = 0; i < 60 && !hookedBy(world, b); i++) world.step(DT);
    expect(hookedBy(world, b)).toBeDefined();
    world.teleport(c, { x: 600, y: 400 });
    for (let i = 0; i < 90 && [...world.projectiles()].length > 0; i++) {
      world.step(DT);
      expect(world.hasStatus(c, HOOKED_STATUS)).toBe(false);
    }
    expect(c.hp).toBe(100);
    expect(b.hp).toBe(100 - HOOK_ARENA_CONFIG.hook.levels.damage[0]!);
    expect(distance(a.pos, b.pos)).toBeLessThan(a.radius + b.radius + 10);
  });
});

describe('runes', () => {
  it('drift down the river and are collected by hooking them', () => {
    const { world, brute, hookAt, settle } = setup();
    const lane = [
      { x: 800, y: 30 },
      { x: 800, y: 770 },
    ];
    const runes = new RuneRiver(world, lane);
    setRules(world, {
      collectRune: (collector, rune) => runes.collect(collector, rune),
    });
    const rune = runes.spawn('haste');
    world.step(DT);
    expect(rune.pos.y).toBeGreaterThan(30);
    const a = brute('w', { x: 450, y: 60 });
    hookAt(a, { x: 800, y: 75 });
    settle();
    expect(world.get(rune.id)).toBeUndefined();
    expect(world.hasStatus(a, 'rune-haste')).toBe(true);
    expect(world.moveSpeed(a)).toBeCloseTo(HOOK_ARENA_CONFIG.brute.moveSpeed * 1.4, 5);
  });

  it('that reach the end of the river are gone', () => {
    const { world, run } = setup();
    const runes = new RuneRiver(world, [
      { x: 800, y: 30 },
      { x: 800, y: 200 },
    ]);
    const rune = runes.spawn('gold');
    run(170 / HOOK_ARENA_CONFIG.runes.speed + 0.5);
    runes.tick();
    expect(world.get(rune.id)).toBeUndefined();
    expect(runes.runes()).toHaveLength(0);
  });

  it('Shield: enemy hooks glance off', () => {
    const { world, brute, hookAt, settle } = setup();
    const fx = effects(world);
    const a = brute('w', { x: 450, y: 300 });
    const b = brute('e', { x: 1050, y: 300 });
    applyRune(world, b, 'shield');
    hookAt(a, b.pos);
    settle();
    expect(b.hp).toBe(100);
    expect(b.pos.x).toBeGreaterThan(900);
    expect(fx).toContain('hook-clang');
  });

  it('Shield: a hook coming back empty glances off too', () => {
    const { world, brute, hookAt, settle, untilTurned } = setup();
    const fx = effects(world);
    const a = brute('w', { x: 400, y: 400 });
    const b = brute('e', { x: 300, y: 100 });
    applyRune(world, b, 'shield');
    hookAt(a, { x: 1600, y: 400 });
    untilTurned(a, (hook) => hook.vel.x < 0);
    world.teleport(b, { x: 620, y: 410 });
    settle();
    expect(b.hp).toBe(100);
    expect(distance(b.pos, { x: 620, y: 410 })).toBeLessThan(5);
    expect(fx).toContain('hook-clang');
    expect(activeHook(world, a)).toBeUndefined();
  });

  it('Dynamite: the next hook blows up what it catches, and enemies around it', () => {
    const { world, brute, hookAt, settle } = setup();
    const a = brute('w', { x: 450, y: 300 });
    const b = brute('e', { x: 1050, y: 300 });
    const b2 = brute('e', { x: 1100, y: 420 });
    applyRune(world, a, 'dynamite');
    hookAt(a, b.pos);
    expect(world.hasStatus(a, 'rune-dynamite')).toBe(false); // used up
    settle();
    const hit = HOOK_ARENA_CONFIG.hook.levels.damage[0]!;
    expect(b.hp).toBe(100 - hit - 70);
    expect(b2.hp).toBe(100 - 70);
  });

  it('Fire: the hook leaves burning patches behind', () => {
    const { world, brute, hookAt, run } = setup();
    const a = brute('w', { x: 450, y: 300 });
    applyRune(world, a, 'fire');
    hookAt(a, { x: 1500, y: 300 });
    run(0.5);
    expect([...world.zones()].filter((z) => z.renderKey === 'fire').length).toBeGreaterThan(2);
  });
});

describe('items', () => {
  it('Grapple pulls you to a rock on your side, over the river', () => {
    const { world, brute, run } = setup();
    const a = brute('w', { x: 1000, y: 500 }); // stranded on the east bank
    world.items.grant(a, 0, 'grapple');
    const rocks = [...world.obstacles()];
    const west = rocks.find((o) => o.pos.x < 800)!;
    const east = rocks.find((o) => o.pos.x > 800)!;
    expect(world.items.use(a, 0, { kind: 'obstacle', id: east.id })).toBe('denied');
    expect(world.items.use(a, 0, { kind: 'obstacle', id: west.id })).toBeNull();
    run(1.5);
    expect(a.pos.x).toBeLessThan(700);
    expect(distance(a.pos, west.pos)).toBeLessThan(west.radius + a.radius + 10);
  });

  it('Hurl throws the nearest brute; enemies where it lands take damage', () => {
    const { world, brute, run } = setup();
    const a = brute('w', { x: 300, y: 300 });
    const b = brute('e', { x: 360, y: 300 });
    world.items.grant(a, 0, 'hurl');
    expect(world.items.use(a, 0, { kind: 'point', x: 300, y: 700 })).toBeNull();
    run(1);
    expect(distance(b.pos, { x: 300, y: 700 })).toBeLessThan(40);
    expect(b.hp).toBe(70);
  });

  it('Barrier Totem raises a rock hooks bounce off, which crumbles later', () => {
    const { world, brute, hookAt, run } = setup();
    const a = brute('w', { x: 300, y: 300 });
    world.items.grant(a, 0, 'barrier-totem');
    world.items.use(a, 0, { kind: 'point', x: 500, y: 300 });
    const barrier = [...world.obstacles()].find((o) => o.renderKey === 'barrier')!;
    expect(barrier).toBeDefined();
    hookAt(a, { x: 600, y: 300 });
    run(0.3);
    expect(activeHook(world, a)?.bounces ?? 1).toBeGreaterThan(0);
    run(8);
    expect(world.get(barrier.id)).toBeUndefined();
  });

  it('Ward and Flare light up the fog for your team only', () => {
    const teams = new Teams(
      [
        { id: 'w', name: 'West', color: 0 },
        { id: 'e', name: 'East', color: 1 },
      ],
      FRIENDLY_FIRE.knockbackOnly,
    );
    const world = createHookWorld(TEST_MAP, { teams, fogOfWar: true });
    const a = spawnBrute(world, { pos: { x: 100, y: 100 }, teamId: 'w', playerId: null });
    const b = spawnBrute(world, { pos: { x: 1500, y: 700 }, teamId: 'e', playerId: null });
    expect(world.vision.canSee('w', b)).toBe(false);
    world.items.grant(a, 0, 'flare');
    world.items.use(a, 0, { kind: 'point', x: 1450, y: 650 });
    world.vision.invalidate();
    expect(world.vision.canSee('w', b)).toBe(true);
    expect(a.items[0]?.charges).toBe(1);
    // The east team never sees the ward.
    world.items.grant(a, 1, 'ward');
    world.items.use(a, 1, { kind: 'point', x: 400, y: 100 });
    const ward = [...world.zones()].find((z) => z.renderKey === 'ward')!;
    expect(world.vision.canSee('e', ward)).toBe(false);
    expect(world.vision.canSee('w', ward)).toBe(true);
  });
});
