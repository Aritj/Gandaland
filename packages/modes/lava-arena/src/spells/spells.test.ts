import { describe, expect, it } from 'vitest';
import {
  FRIENDLY_FIRE,
  Teams,
  distance,
  snapshotEntities,
  type CastTarget,
  type EffectEvent,
  type FriendlyFirePolicy,
  type Unit,
} from '@gandaland/engine';
import { LAVA_ARENA_CONFIG } from '../config.js';
import { getLavaMap } from '../maps.js';
import { createArenaWorld, spawnWizard } from '../world.js';
import { LAVA_SPELLS, fireball } from './index.js';

const DT = 1 / 30;
/** Read from the spell so balance tweaks don't break the tests. */
const FIREBALL_DAMAGE = fireball.levels[0]!.damage;

/** A Classic arena (platform: center 800,800, radius 520) with red and blue teams. */
function arena(ff: FriendlyFirePolicy = FRIENDLY_FIRE.full) {
  const teams = new Teams(
    [
      { id: 'red', name: 'Red', color: 0 },
      { id: 'blue', name: 'Blue', color: 0 },
    ],
    { ...ff },
  );
  const world = createArenaWorld(getLavaMap('classic'), LAVA_ARENA_CONFIG, teams, 1);
  /** A wizard owning the given spells (by default every spell, in registry order). */
  const wizard = (x: number, y: number, teamId: string, spells?: string[]): Unit => {
    const u = spawnWizard(world, { pos: { x, y }, teamId });
    (spells ?? LAVA_SPELLS.list().map((s) => s.id)).forEach((id, slot) =>
      world.abilities.grant(u, slot, id),
    );
    return u;
  };
  const cast = (u: Unit, abilityId: string, target: CastTarget) =>
    world.abilities.cast(
      u,
      u.abilities.findIndex((s) => s?.abilityId === abilityId),
      target,
    );
  const at = (x: number, y: number): CastTarget => ({ kind: 'point', x, y });
  const effects: EffectEvent[] = [];
  world.events.on('effect', (e) => effects.push(e));
  const run = (seconds: number) => {
    for (let i = 0; i < Math.round(seconds / DT); i++) world.step(DT);
  };
  return { world, wizard, cast, at, effects, run };
}

describe('starting spells', () => {
  it('Fireball damages and knocks back the first enemy it hits', () => {
    const { world, wizard, cast, at, effects, run } = arena();
    const me = wizard(600, 800, 'red');
    const enemy = wizard(800, 800, 'blue');
    expect(cast(me, 'fireball', at(1000, 800))).toBeNull();
    run(0.3);
    expect(enemy.hp).toBe(100 - FIREBALL_DAMAGE);
    expect(enemy.knockbackVel.x).toBeGreaterThan(200);
    expect(effects.some((e) => e.kind === 'explosion')).toBe(true);
    expect([...world.projectiles()]).toHaveLength(0);
  });

  it('Fireball starts short-ranged and reaches further when upgraded', () => {
    const { world, wizard, cast, at, effects, run } = arena();
    const me = wizard(500, 800, 'red');
    const enemy = wizard(1100, 800, 'blue'); // 600 away
    cast(me, 'fireball', at(1100, 800));
    run(1.2);
    expect(enemy.hp).toBe(enemy.maxHp);
    expect(effects.map((e) => e.kind)).toEqual(['fizzle']);

    world.abilities.upgrade(me, 0);
    world.abilities.resetCooldowns(me);
    cast(me, 'fireball', at(1100, 800));
    run(1.2);
    expect(enemy.hp).toBeLessThan(enemy.maxHp);
  });

  it('Blink teleports within range and cancels knockback', () => {
    const { wizard, cast, at, effects } = arena();
    const me = wizard(600, 800, 'red');
    me.knockbackVel = { x: 500, y: 0 };
    cast(me, 'blink', at(1400, 800));
    expect(me.pos.x).toBeCloseTo(960); // range 360
    expect(me.knockbackVel).toEqual({ x: 0, y: 0 });
    expect(effects[0]).toMatchObject({ kind: 'blink', pos: { x: 600, y: 800 } });
  });

  it('Shockwave hits hard and close, respecting friendly fire', () => {
    const { wizard, cast, run } = arena(FRIENDLY_FIRE.off);
    const me = wizard(800, 800, 'red');
    const enemy = wizard(900, 800, 'blue');
    const ally = wizard(700, 800, 'red');
    const far = wizard(800, 1000, 'blue'); // outside the 130 radius
    expect(cast(me, 'shockwave', { kind: 'self' })).toBeNull();
    expect(enemy.knockbackVel.x).toBeGreaterThan(700);
    expect(enemy.hp).toBe(96);
    expect(ally.knockbackVel).toEqual({ x: 0, y: 0 });
    expect(far.knockbackVel).toEqual({ x: 0, y: 0 });
    run(0.5);
    expect(enemy.pos.x).toBeGreaterThan(1000);
  });
});

describe('shop spells', () => {
  it('every spell has five levels and a price', () => {
    for (const spell of LAVA_SPELLS.list()) {
      expect(spell.levels, spell.id).toHaveLength(5);
      expect(
        spell.upgradeCosts.every((c) => c > 0),
        spell.id,
      ).toBe(true);
    }
  });

  it('Homing Orb curves into an enemy off its line, but not a hidden one', () => {
    const a = arena();
    const me = a.wizard(500, 800, 'red');
    const enemy = a.wizard(800, 950, 'blue');
    a.cast(me, 'homing-orb', a.at(900, 800));
    a.run(1.5);
    expect(enemy.hp).toBeLessThan(enemy.maxHp);

    const b = arena();
    const me2 = b.wizard(500, 800, 'red');
    const ghost = b.wizard(800, 950, 'blue');
    b.world.addStatus(ghost, { id: 'invisibility', duration: 5, tags: ['hidden'] });
    b.cast(me2, 'homing-orb', b.at(900, 800));
    b.run(1.5);
    expect(ghost.hp).toBe(ghost.maxHp);
  });

  it('Boomerang hits on the way out and on the way back, then returns to its owner', () => {
    const { world, wizard, cast, at, run } = arena();
    const me = wizard(400, 800, 'red');
    const enemy = wizard(600, 800, 'blue');
    cast(me, 'boomerang', at(900, 800));
    run(2.5);
    expect(enemy.hp).toBe(enemy.maxHp - 14); // 7 damage, twice
    expect([...world.projectiles()]).toHaveLength(0); // caught
  });

  it('Lightning strikes the first enemy in line instantly, within range', () => {
    const { wizard, cast, at, effects } = arena();
    const me = wizard(500, 800, 'red');
    const first = wizard(700, 800, 'blue');
    const second = wizard(800, 800, 'blue');
    cast(me, 'lightning', at(1000, 800));
    expect(first.hp).toBe(90);
    expect(second.hp).toBe(100);
    expect(effects[0]?.kind).toBe('lightning');
    expect(effects[0]?.to?.x).toBeCloseTo(676, 0); // stopped at the first enemy's edge

    const far = arena();
    const me2 = far.wizard(500, 800, 'red');
    const outOfRange = far.wizard(1100, 800, 'blue');
    far.cast(me2, 'lightning', far.at(1100, 800));
    expect(outOfRange.hp).toBe(100);
  });

  it('Thrust dashes forward and rams the first enemy', () => {
    const { world, wizard, cast, at, run } = arena();
    const me = wizard(500, 800, 'red');
    const enemy = wizard(800, 800, 'blue');
    cast(me, 'thrust', at(900, 800));
    expect(world.hasStatus(me, 'thrust')).toBe(true);
    run(0.5);
    expect(world.hasStatus(me, 'thrust')).toBe(false);
    expect(me.pos.x).toBeGreaterThan(700);
    expect(enemy.hp).toBe(94);
    expect(enemy.pos.x).toBeGreaterThan(850);
  });

  it('Swap trades places and momentum with the player you click, for kill credit', () => {
    const { wizard, cast, effects } = arena();
    const me = wizard(500, 800, 'red');
    const enemy = wizard(800, 800, 'blue');
    me.knockbackVel = { x: -900, y: 0 }; // flying toward the lava
    enemy.knockbackVel = { x: 0, y: 50 };
    expect(cast(me, 'swap', { kind: 'unit', id: enemy.id })).toBeNull();
    expect(me.pos).toEqual({ x: 800, y: 800 });
    expect(enemy.pos).toEqual({ x: 500, y: 800 });
    expect(enemy.knockbackVel).toEqual({ x: -900, y: 0 }); // now they're the one flying
    expect(me.knockbackVel).toEqual({ x: 0, y: 50 });
    expect(enemy.recentAttackers.get(me.id)?.cause).toBe('ability:swap');
    expect(effects.some((e) => e.kind === 'swap')).toBe(true);
  });

  it('Swap needs a player in range, not yourself, and respects friendly fire', () => {
    const { wizard, cast } = arena(FRIENDLY_FIRE.off);
    const me = wizard(400, 800, 'red');
    const far = wizard(1000, 800, 'blue'); // 600 away, range 450
    const ally = wizard(500, 800, 'red');
    expect(cast(me, 'swap', { kind: 'unit', id: far.id })).toBe('invalid-target');
    expect(cast(me, 'swap', { kind: 'unit', id: me.id })).toBe('invalid-target');
    expect(cast(me, 'swap', { kind: 'point', x: 1000, y: 800 })).toBe('invalid-target');
    expect(cast(me, 'swap', { kind: 'unit', id: ally.id })).toBe('denied');
    expect(me.pos).toEqual({ x: 400, y: 800 });
  });

  it('Tether ties you to the player you click and pulls you together, then lets go', () => {
    const { world, wizard, cast, at, run } = arena();
    const me = wizard(500, 800, 'red');
    const enemy = wizard(900, 800, 'blue');
    expect(cast(me, 'tether', at(1000, 800))).toBe('invalid-target'); // needs a player
    expect(cast(me, 'tether', { kind: 'unit', id: enemy.id })).toBeNull();
    expect([...world.links()]).toHaveLength(1); // attached at once, no hook to land
    expect(enemy.recentAttackers.get(me.id)?.cause).toBe('ability:tether');
    run(1);
    expect([...world.links()]).toHaveLength(1);
    expect(distance(me.pos, enemy.pos)).toBeLessThan(330);
    expect(me.pos.x).toBeGreaterThan(510); // the caster is pulled too
    run(2.5);
    expect([...world.links()]).toHaveLength(0);
  });

  it('Tether on an obstacle pulls only you, and snaps when the boulder breaks', () => {
    const { world, wizard, cast, run } = arena();
    const me = wizard(500, 800, 'red');
    const boulder = world.spawnObstacle({ pos: { x: 900, y: 800 }, radius: 40, hp: 200 });
    expect(cast(me, 'tether', { kind: 'obstacle', id: boulder.id })).toBeNull();
    expect([...world.links()]).toHaveLength(1);
    run(0.5);
    expect(me.pos.x).toBeGreaterThan(560); // reeled in
    expect(boulder.pos).toEqual({ x: 900, y: 800 }); // the boulder doesn't budge
    world.damageObstacle(boulder, 999);
    run(DT * 2);
    expect([...world.links()]).toHaveLength(0);
  });

  it('Tether can anchor to an indestructible pillar, but only in range', () => {
    const { world, wizard, cast } = arena();
    const me = wizard(500, 800, 'red');
    const pillar = world.spawnObstacle({ pos: { x: 1000, y: 800 }, radius: 46 });
    const far = world.spawnObstacle({ pos: { x: 1200, y: 800 }, radius: 40 });
    expect(cast(me, 'tether', { kind: 'obstacle', id: far.id })).toBe('invalid-target');
    expect(cast(me, 'tether', { kind: 'obstacle', id: pillar.id })).toBeNull();
  });

  it('Spells that only take players reject an obstacle target', () => {
    const { world, wizard, cast } = arena();
    const me = wizard(500, 800, 'red');
    const boulder = world.spawnObstacle({ pos: { x: 700, y: 800 }, radius: 40, hp: 200 });
    expect(cast(me, 'swap', { kind: 'obstacle', id: boulder.id })).toBe('invalid-target');
  });

  it('Tether needs a player in range and respects friendly fire', () => {
    const { world, wizard, cast } = arena(FRIENDLY_FIRE.off);
    const me = wizard(400, 800, 'red');
    const far = wizard(1300, 800, 'blue'); // 900 away, range 550
    const ally = wizard(500, 800, 'red');
    expect(cast(me, 'tether', { kind: 'unit', id: far.id })).toBe('invalid-target');
    expect(cast(me, 'tether', { kind: 'unit', id: me.id })).toBe('invalid-target');
    expect(cast(me, 'tether', { kind: 'unit', id: ally.id })).toBe('denied');
    expect([...world.links()]).toHaveLength(0);
  });

  it('Meteor warns, then lands: damage and knockback for everyone but the caster', () => {
    const { world, wizard, cast, at, run, effects } = arena();
    const me = wizard(780, 800, 'red');
    const enemy = wizard(830, 800, 'blue');
    cast(me, 'meteor', at(800, 800));
    run(1);
    expect([...world.zones()]).toHaveLength(1);
    expect(enemy.hp).toBe(100);
    run(0.5);
    expect([...world.zones()]).toHaveLength(0);
    expect(enemy.hp).toBe(86);
    expect(me.hp).toBe(100);
    expect(effects.some((e) => e.kind === 'meteor')).toBe(true);
  });

  it('Meteor can be cast anywhere on the map', () => {
    const { world, wizard, cast, at } = arena();
    const me = wizard(400, 800, 'red');
    expect(cast(me, 'meteor', at(1450, 1300))).toBeNull(); // over 1000 away
    expect([...world.zones()][0]?.pos).toEqual({ x: 1450, y: 1300 });
    world.abilities.resetCooldowns(me);
    cast(me, 'meteor', at(5000, -50)); // off the map: lands on its edge
    expect([...world.zones()][1]?.pos).toEqual({ x: 1600, y: 0 });
  });

  it('Gravity Well drags enemies inside toward its center, not the caster', () => {
    const { wizard, cast, at, run } = arena();
    const me = wizard(500, 800, 'red'); // 150 from the center: inside, but immune
    const enemy = wizard(780, 800, 'blue'); // 130 from the center
    cast(me, 'gravity-well', at(650, 800));
    run(1);
    expect(enemy.pos.x).toBeLessThan(740);
    expect(me.pos.x).toBeCloseTo(500);
  });

  it('Spell Shield reflects an enemy fireball back at its caster, as the shield owner’s', () => {
    const { world, wizard, cast, at, run, effects } = arena();
    const me = wizard(500, 800, 'red');
    const enemy = wizard(800, 800, 'blue');
    cast(me, 'spell-shield', { kind: 'self' });
    cast(enemy, 'fireball', at(400, 800));
    run(1);
    expect(me.hp).toBe(100);
    expect(enemy.hp).toBe(100 - FIREBALL_DAMAGE);
    expect(enemy.recentAttackers.has(me.id)).toBe(true);
    expect(effects.some((e) => e.kind === 'reflect')).toBe(true);
    run(0.3);
    expect(world.hasStatus(me, 'spell-shield')).toBe(false); // wore off after 1.2 s
  });

  it('Invisibility hides you from enemy snapshots until you cast', () => {
    const { world, wizard, cast, at } = arena();
    const me = wizard(500, 800, 'red');
    wizard(800, 800, 'blue');
    cast(me, 'invisibility', { kind: 'self' });
    const ids = (teamId: string) =>
      snapshotEntities(world, { teamId })
        .filter((e) => e.kind === 'unit')
        .map((e) => e.id);
    expect(ids('blue')).not.toContain(me.id);
    const mine = snapshotEntities(world, { teamId: 'red' }).find((e) => e.id === me.id);
    expect(mine).toMatchObject({ st: [{ id: 'invisibility', tags: ['hidden'] }] });

    cast(me, 'fireball', at(800, 800)); // casting breaks it
    expect(world.isHidden(me)).toBe(false);
    expect(ids('blue')).toContain(me.id);
  });
});
