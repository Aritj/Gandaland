import { describe, expect, it } from 'vitest';
import { testMap } from '../test-utils.js';
import { FRIENDLY_FIRE, Teams, type FriendlyFirePolicy } from '../teams/teams.js';
import { World, type DeathEvent } from './world.js';

const DT = 1 / 30;

function makeWorld(friendlyFire: FriendlyFirePolicy = FRIENDLY_FIRE.knockbackOnly): World {
  const teams = new Teams(
    [
      { id: 'red', name: 'Red', color: 0xff0000 },
      { id: 'blue', name: 'Blue', color: 0x0000ff },
    ],
    { ...friendlyFire },
  );
  return new World({ map: testMap(), teams, config: { seed: 1 } });
}

function run(world: World, seconds: number): void {
  for (let i = 0; i < Math.round(seconds / DT); i++) world.step(DT);
}

describe('World', () => {
  it('moves units on command', () => {
    const w = makeWorld();
    const u = w.spawnUnit({ pos: { x: 500, y: 500 }, teamId: 'red', moveSpeed: 100 });
    w.commandMove(u, { x: 600, y: 500 });
    run(w, 2);
    expect(u.pos.x).toBeCloseTo(600);
  });

  it('damages units standing in lava until they die', () => {
    const w = makeWorld();
    const u = w.spawnUnit({ pos: { x: 50, y: 50 }, teamId: 'red', maxHp: 20 });
    const safe = w.spawnUnit({ pos: { x: 500, y: 500 }, teamId: 'blue', maxHp: 20 });
    const deaths: DeathEvent[] = [];
    w.events.on('death', (e) => deaths.push(e));
    run(w, 1);
    expect(u.hp).toBeCloseTo(10, 0);
    run(w, 1.5);
    expect(u.alive).toBe(false);
    expect(safe.hp).toBe(20);
    expect(deaths).toHaveLength(1);
    expect(deaths[0]).toMatchObject({ unitId: u.id, killerId: null, cause: 'hazard:lava' });
  });

  it('bounces units off the map edge by default', () => {
    const w = makeWorld();
    const u = w.spawnUnit({ pos: { x: 900, y: 500 }, teamId: 'red', maxHp: 1000 });
    w.applyKnockback(u, { x: 3000, y: 0 });
    run(w, 0.5);
    expect(u.pos.x).toBeLessThanOrEqual(1000 - u.radius);
    expect(u.knockbackVel.x).toBeLessThanOrEqual(0); // sent back toward the middle
  });

  it('lets units fly past the map edge with outOfBounds, and walk or teleport back', () => {
    const teams = new Teams([{ id: 'red', name: 'Red', color: 0 }], { ...FRIENDLY_FIRE.full });
    const w = new World({ map: testMap(), teams, config: { seed: 1, outOfBounds: 2000 } });
    const u = w.spawnUnit({ pos: { x: 900, y: 500 }, teamId: 'red', maxHp: 1000 });
    w.applyKnockback(u, { x: 3000, y: 0 });
    run(w, 1);
    expect(u.pos.x).toBeGreaterThan(1300); // off the map, into the lava beyond
    expect(u.knockbackVel.x).toBeGreaterThanOrEqual(0);
    expect(u.hp).toBeLessThan(1000); // the lava out there still burns
    w.commandMove(u, { x: 1500, y: 500 }); // move orders can point off the map too
    expect(u.moveTarget).toEqual({ x: 1500, y: 500 });
    w.teleport(u, { x: 5000, y: 500 }); // but not past the outer limit
    expect(u.pos.x).toBe(3000 - u.radius);
  });

  it('credits the last enemy attacker for a lava death', () => {
    const w = makeWorld();
    const attacker = w.spawnUnit({ pos: { x: 500, y: 500 }, teamId: 'blue' });
    const helper = w.spawnUnit({ pos: { x: 520, y: 600 }, teamId: 'blue' });
    const victim = w.spawnUnit({ pos: { x: 760, y: 500 }, teamId: 'red', maxHp: 10 });
    const deaths: DeathEvent[] = [];
    w.events.on('death', (e) => deaths.push(e));
    w.dealDamage(victim, 1, { source: helper });
    run(w, 0.5);
    w.applyKnockback(victim, { x: 800, y: 0 }, { source: attacker });
    run(w, 3);
    expect(victim.alive).toBe(false);
    expect(deaths[0]?.killerId).toBe(attacker.id);
    expect(deaths[0]?.assistIds).toEqual([helper.id]);
  });

  it('credits a slow lava death to whoever knocked the victim in', () => {
    const w = makeWorld();
    const attacker = w.spawnUnit({ pos: { x: 500, y: 500 }, teamId: 'blue' });
    const victim = w.spawnUnit({ pos: { x: 780, y: 500 }, teamId: 'red', maxHp: 100 });
    const deaths: DeathEvent[] = [];
    w.events.on('death', (e) => deaths.push(e));
    w.applyKnockback(victim, { x: 300, y: 0 }, { source: attacker, cause: 'ability:fireball' });
    run(w, 12); // 10 dps lava: dies after ~10 s, well past the 6 s window
    expect(victim.alive).toBe(false);
    expect(deaths[0]).toMatchObject({
      killerId: attacker.id,
      killerCause: 'ability:fireball', // what knocked them in, for the kill announcer
      cause: 'hazard:lava',
    });
  });

  it('drops that credit if the victim made it back to safe ground', () => {
    const w = makeWorld();
    const attacker = w.spawnUnit({ pos: { x: 500, y: 500 }, teamId: 'blue' });
    const victim = w.spawnUnit({ pos: { x: 780, y: 500 }, teamId: 'red', maxHp: 100 });
    w.applyKnockback(victim, { x: 300, y: 0 }, { source: attacker });
    run(w, 1);
    w.commandMove(victim, { x: 700, y: 500 }); // walk back onto the platform...
    run(w, 7);
    w.commandMove(victim, { x: 900, y: 500 }); // ...then wander into the lava alone
    let killer: number | null = -1;
    w.events.on('death', (e) => (killer = e.killerId));
    run(w, 12);
    expect(victim.alive).toBe(false);
    expect(killer).toBeNull();
  });

  it('gives no kill credit to allies or after the credit window', () => {
    const w = makeWorld();
    const ally = w.spawnUnit({ pos: { x: 500, y: 500 }, teamId: 'red' });
    const enemy = w.spawnUnit({ pos: { x: 400, y: 400 }, teamId: 'blue' });
    const victim = w.spawnUnit({ pos: { x: 600, y: 500 }, teamId: 'red', maxHp: 10 });
    w.applyKnockback(victim, { x: 10, y: 0 }, { source: enemy });
    run(w, 7); // credit window is 6s
    w.applyKnockback(victim, { x: 10, y: 0 }, { source: ally });
    let killer: number | null = -1;
    w.events.on('death', (e) => (killer = e.killerId));
    w.kill(victim, 'test');
    expect(killer).toBeNull();
  });

  it('applies friendly fire policy: knockback only', () => {
    const w = makeWorld(FRIENDLY_FIRE.knockbackOnly);
    const a = w.spawnUnit({ pos: { x: 500, y: 500 }, teamId: 'red' });
    const b = w.spawnUnit({ pos: { x: 600, y: 500 }, teamId: 'red' });
    expect(w.dealDamage(b, 10, { source: a })).toBe(0);
    expect(w.applyKnockback(b, { x: 100, y: 0 }, { source: a })).toBe(true);
    expect(b.hp).toBe(b.maxHp);
  });

  it('applies friendly fire policy: off and full', () => {
    const off = makeWorld(FRIENDLY_FIRE.off);
    const a = off.spawnUnit({ pos: { x: 500, y: 500 }, teamId: 'red' });
    const b = off.spawnUnit({ pos: { x: 600, y: 500 }, teamId: 'red' });
    expect(off.applyKnockback(b, { x: 100, y: 0 }, { source: a })).toBe(false);
    expect(off.dealDamage(b, 10, { source: a })).toBe(0);

    const full = makeWorld(FRIENDLY_FIRE.full);
    const c = full.spawnUnit({ pos: { x: 500, y: 500 }, teamId: 'red' });
    const d = full.spawnUnit({ pos: { x: 600, y: 500 }, teamId: 'red' });
    expect(full.dealDamage(d, 10, { source: c })).toBe(10);
  });

  it('always lets enemies and the environment affect units', () => {
    const w = makeWorld(FRIENDLY_FIRE.off);
    const a = w.spawnUnit({ pos: { x: 500, y: 500 }, teamId: 'red' });
    const b = w.spawnUnit({ pos: { x: 600, y: 500 }, teamId: 'blue' });
    expect(w.dealDamage(b, 10, { source: a })).toBe(10);
    expect(w.dealDamage(b, 10)).toBe(10);
  });

  it('scales knockback by mass and the knockback multiplier', () => {
    const w = makeWorld();
    const light = w.spawnUnit({ pos: { x: 500, y: 500 }, teamId: 'red', mass: 1 });
    const heavy = w.spawnUnit({ pos: { x: 500, y: 600 }, teamId: 'red', mass: 2 });
    heavy.knockbackMul = 3;
    w.applyKnockback(light, { x: 100, y: 0 });
    w.applyKnockback(heavy, { x: 100, y: 0 });
    expect(light.knockbackVel.x).toBe(100);
    expect(heavy.knockbackVel.x).toBe(150);
  });

  it('grows the knockback multiplier with damage when enabled', () => {
    const w = new World({
      map: testMap(),
      config: { knockbackGrowth: { enabled: true, perDamage: 0.01, max: 3 } },
    });
    const a = w.spawnUnit({ pos: { x: 500, y: 500 }, teamId: 'a' });
    const b = w.spawnUnit({ pos: { x: 600, y: 500 }, teamId: 'b' });
    w.dealDamage(b, 50, { source: a });
    expect(b.knockbackMul).toBeCloseTo(1.5);
  });

  it('blocks units with obstacles and impassable regions', () => {
    const map = testMap({
      regions: [
        {
          id: 'platform',
          terrain: 'ground',
          shape: { type: 'circle', center: { x: 500, y: 500 }, radius: 300 },
        },
        {
          terrain: 'wall',
          shape: { type: 'rect', center: { x: 600, y: 500 }, width: 20, height: 400 },
        },
      ],
      obstacles: [{ center: { x: 500, y: 350 }, radius: 30 }],
    });
    const w = new World({ map });
    const u = w.spawnUnit({ pos: { x: 500, y: 500 }, teamId: 'a', radius: 10, moveSpeed: 200 });
    w.commandMove(u, { x: 700, y: 500 });
    run(w, 2);
    expect(u.pos.x).toBeLessThanOrEqual(580 + 1e-6);

    // Walk straight at the obstacle's center: the unit ends up touching it, never inside.
    w.commandMove(u, { x: 500, y: 350 });
    run(w, 3);
    expect(Math.hypot(u.pos.x - 500, u.pos.y - 350)).toBeCloseTo(40, 3);
  });

  it('revives units with full state reset', () => {
    const w = makeWorld();
    const u = w.spawnUnit({ pos: { x: 500, y: 500 }, teamId: 'red' });
    w.kill(u, 'test');
    w.revive(u, { x: 400, y: 400 });
    expect(u).toMatchObject({ alive: true, hp: u.maxHp, pos: { x: 400, y: 400 }, knockbackMul: 1 });
  });
});
