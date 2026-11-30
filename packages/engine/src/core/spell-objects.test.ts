import { describe, expect, it } from 'vitest';
import { testMap } from '../test-utils.js';
import { entityFromSnapshot, snapshotEntities, timeLeftFraction } from '../net/snapshot.js';
import { isUnit } from './entity.js';
import { scaleShape } from '../map/geometry.js';
import { Teams, FRIENDLY_FIRE } from '../teams/teams.js';
import { AbilityRegistry, defineAbility } from '../abilities/ability.js';
import { World } from './world.js';
import type { StatusEndReason } from './entity.js';

const DT = 1 / 30;

function makeWorld(abilities?: AbilityRegistry): World {
  const teams = new Teams(
    [
      { id: 'red', name: 'Red', color: 0 },
      { id: 'blue', name: 'Blue', color: 0 },
    ],
    { ...FRIENDLY_FIRE.full },
  );
  return new World({
    map: testMap({ obstacles: [{ center: { x: 500, y: 300 }, radius: 20 }] }),
    teams,
    config: { hazards: false },
    ...(abilities ? { abilities } : {}),
  });
}

const run = (w: World, seconds: number) => {
  for (let i = 0; i < Math.round(seconds / DT); i++) w.step(DT);
};

describe('statuses', () => {
  it('tick every step, then expire', () => {
    const w = makeWorld();
    const u = w.spawnUnit({ pos: { x: 500, y: 500 }, teamId: 'red' });
    let ticks = 0;
    const ended: StatusEndReason[] = [];
    w.addStatus(u, {
      id: 'slow',
      duration: 0.5,
      tags: ['test'],
      hooks: { onTick: () => void ticks++, onRemove: (_w, _u, _s, why) => void ended.push(why) },
    });
    expect(w.hasTag(u, 'test')).toBe(true);
    run(w, 1);
    expect(ticks).toBe(15);
    expect(ended).toEqual(['expired']);
    expect(w.hasStatus(u, 'slow')).toBe(false);
  });

  it('are replaced by the same id, removed on death, and cleared on revive', () => {
    const w = makeWorld();
    const u = w.spawnUnit({ pos: { x: 500, y: 500 }, teamId: 'red' });
    const ended: StatusEndReason[] = [];
    const hooks = {
      onRemove: (_w: World, _u: unknown, _s: unknown, why: StatusEndReason) => void ended.push(why),
    };
    w.addStatus(u, { id: 'a', duration: 5, hooks });
    w.addStatus(u, { id: 'a', duration: 5, hooks });
    expect(u.statuses).toHaveLength(1);
    w.kill(u, 'test');
    expect(ended).toEqual(['replaced', 'death']);
    w.revive(u, { x: 500, y: 500 });
    w.addStatus(u, { id: 'b', duration: 5, hooks });
    w.revive(u, { x: 500, y: 500 });
    expect(u.statuses).toHaveLength(0);
  });

  it('can break when the unit casts', () => {
    const zap = defineAbility({
      id: 'zap',
      name: 'Zap',
      description: '',
      icon: 'Z',
      color: 0,
      targeting: 'self',
      cost: 0,
      upgradeCosts: [],
      levels: [{ cooldown: 1 }],
      onCast: () => {},
    });
    const w = makeWorld(new AbilityRegistry([zap]));
    const u = w.spawnUnit({ pos: { x: 500, y: 500 }, teamId: 'red' });
    w.abilities.grant(u, 0, 'zap');
    w.addStatus(u, { id: 'invis', duration: 5, tags: ['hidden'], breaksOnCast: true });
    w.addStatus(u, { id: 'sturdy', duration: 5 });
    expect(w.isHidden(u)).toBe(true);
    w.abilities.cast(u, 0, { kind: 'self' });
    expect(u.statuses.map((s) => s.id)).toEqual(['sturdy']);
  });

  it('can intercept projectiles before they hit', () => {
    const w = makeWorld();
    const shooter = w.spawnUnit({ pos: { x: 300, y: 500 }, teamId: 'blue' });
    const target = w.spawnUnit({ pos: { x: 500, y: 500 }, teamId: 'red' });
    let hits = 0;
    w.addStatus(target, {
      id: 'shield',
      duration: 5,
      hooks: {
        interceptProjectile(_w, _unit, _s, p) {
          p.vel = { x: -p.vel.x, y: p.vel.y };
          return true;
        },
      },
    });
    w.spawnProjectile({
      owner: shooter,
      pos: { x: 340, y: 500 },
      vel: { x: 600, y: 0 },
      radius: 8,
      lifetime: 2,
      renderKey: 'test',
      hooks: { onHitUnit: () => (hits++, 'destroy') },
    });
    run(w, 0.4);
    const [p] = [...w.projectiles()];
    expect(hits).toBe(0);
    expect(p?.vel.x).toBe(-600); // bounced off
  });
});

describe('zones and links', () => {
  it('zones tick, then fire onExpire once and disappear', () => {
    const w = makeWorld();
    let ticks = 0;
    let expired = 0;
    w.spawnZone({
      owner: null,
      pos: { x: 500, y: 500 },
      radius: 50,
      lifetime: 0.5,
      renderKey: 'z',
      hooks: { onTick: () => void ticks++, onExpire: () => void expired++ },
    });
    run(w, 1);
    expect(ticks).toBe(15);
    expect(expired).toBe(1);
    expect([...w.zones()]).toHaveLength(0);
  });

  it('links follow their ends and break when one dies', () => {
    const w = makeWorld();
    const a = w.spawnUnit({ pos: { x: 400, y: 500 }, teamId: 'red' });
    const b = w.spawnUnit({ pos: { x: 600, y: 500 }, teamId: 'blue', moveSpeed: 300 });
    let broke = 0;
    const link = w.spawnLink({
      owner: a,
      a,
      b,
      lifetime: 10,
      renderKey: 'l',
      hooks: { onBreak: () => void broke++ },
    });
    w.commandMove(b, { x: 600, y: 700 });
    run(w, 1);
    expect(link.pos).toEqual({ x: (a.pos.x + b.pos.x) / 2, y: (a.pos.y + b.pos.y) / 2 });
    w.kill(b, 'test');
    w.step(DT);
    expect(broke).toBe(1);
    expect([...w.links()]).toHaveLength(0);
  });

  it('clearTransient removes projectiles, zones and links but not units', () => {
    const w = makeWorld();
    const a = w.spawnUnit({ pos: { x: 400, y: 500 }, teamId: 'red' });
    const b = w.spawnUnit({ pos: { x: 600, y: 500 }, teamId: 'blue' });
    w.spawnZone({ owner: a, pos: a.pos, radius: 10, lifetime: 5, renderKey: 'z' });
    w.spawnLink({ owner: a, a, b, lifetime: 5, renderKey: 'l' });
    w.spawnProjectile({
      owner: a,
      pos: a.pos,
      vel: { x: 1, y: 0 },
      radius: 4,
      lifetime: 5,
      renderKey: 'p',
    });
    w.clearTransient();
    expect([...w.entities.values()].map((e) => e.kind).sort()).toEqual([
      'obstacle',
      'unit',
      'unit',
    ]);
  });
});

describe('breakable obstacles', () => {
  it('take projectile structure damage and shatter at 0 hp', () => {
    const w = makeWorld();
    const shooter = w.spawnUnit({ pos: { x: 200, y: 700 }, teamId: 'red' });
    const boulder = w.spawnObstacle({ pos: { x: 500, y: 700 }, radius: 30, hp: 100 });
    const effects: string[] = [];
    w.events.on('effect', (e) => effects.push(e.kind));
    const shoot = () =>
      w.spawnProjectile({
        owner: shooter,
        pos: { x: 240, y: 700 },
        vel: { x: 900, y: 0 },
        radius: 8,
        lifetime: 1,
        renderKey: 'p',
        structureDamage: 60,
      });
    shoot();
    run(w, 0.5);
    expect(boulder.hp).toBe(40);
    shoot();
    run(w, 0.5);
    expect(w.get(boulder.id)).toBeUndefined();
    expect(effects).toEqual(['obstacle-break']);
  });

  it('ignore damage when indestructible, and come from map data with hp', () => {
    const w = new World({
      map: testMap({
        obstacles: [
          { center: { x: 300, y: 300 }, radius: 20 },
          { center: { x: 600, y: 300 }, radius: 20, hp: 50 },
        ],
      }),
    });
    const [pillar, rock] = [...w.obstacles()];
    expect(w.damageObstacle(pillar!, 999)).toBe(0);
    expect(rock).toMatchObject({ hp: 50, maxHp: 50 });
    expect(w.obstaclesInRadius({ x: 640, y: 300 }, 25)).toEqual([rock]);
    const snap = snapshotEntities(w).find((e) => e.id === rock!.id);
    expect(snap).toMatchObject({ kind: 'obstacle', hp: 50, mhp: 50 });
  });
});

describe('terrain layouts', () => {
  it('can be replaced wholesale and scaled about a point', () => {
    const w = makeWorld();
    const v = w.terrain.version;
    w.terrain.setRegions([
      {
        id: 'platform',
        terrain: 'ground',
        shape: { type: 'circle', center: { x: 500, y: 500 }, radius: 300 },
      },
      { terrain: 'lava', shape: { type: 'circle', center: { x: 600, y: 500 }, radius: 50 } },
    ]);
    expect(w.terrain.version).toBe(v + 1);
    expect(w.terrain.isHazard({ x: 600, y: 500 })).toBe(true);
    expect(w.terrain.isHazard({ x: 450, y: 500 })).toBe(false);
    const lake = w.terrain.regions[1]!.shape;
    expect(scaleShape(lake, { x: 500, y: 500 }, 0.5)).toEqual({
      type: 'circle',
      center: { x: 550, y: 500 },
      radius: 25,
    });
  });
});

describe('traceLine', () => {
  it('finds the first unit along a line, and obstacles block it', () => {
    const w = makeWorld();
    const near = w.spawnUnit({ pos: { x: 600, y: 500 }, teamId: 'blue' });
    w.spawnUnit({ pos: { x: 800, y: 500 }, teamId: 'blue' });
    const hit = w.traceLine({ x: 400, y: 500 }, { x: 1000, y: 500 }, 0);
    expect(hit?.unit).toBe(near);
    expect(hit?.point.x).toBeCloseTo(580);
    expect(
      w.traceLine({ x: 400, y: 500 }, { x: 1000, y: 500 }, 0, (u) => u !== near)?.unit?.pos.x,
    ).toBe(800);

    const blocked = w.traceLine({ x: 500, y: 100 }, { x: 500, y: 500 }, 0);
    expect(blocked?.obstacle?.pos).toEqual({ x: 500, y: 300 });
    expect(w.traceLine({ x: 100, y: 900 }, { x: 300, y: 900 }, 0)).toBeNull();
  });
});

describe('snapshotEntities', () => {
  it('leaves hidden units (and their links) out for enemies only', () => {
    const w = makeWorld();
    const ghost = w.spawnUnit({ pos: { x: 400, y: 500 }, teamId: 'red' });
    const enemy = w.spawnUnit({ pos: { x: 600, y: 500 }, teamId: 'blue' });
    w.spawnLink({ owner: enemy, a: enemy, b: ghost, lifetime: 5, renderKey: 'l' });
    w.addStatus(ghost, { id: 'invis', duration: 5, tags: ['hidden'] });

    const forBlue = snapshotEntities(w, { teamId: 'blue' });
    expect(forBlue.some((e) => e.id === ghost.id)).toBe(false);
    expect(forBlue.some((e) => e.kind === 'link')).toBe(false);

    const forRed = snapshotEntities(w, { teamId: 'red' });
    expect(forRed.find((e) => e.id === ghost.id)).toMatchObject({
      st: [{ id: 'invis', tags: ['hidden'] }],
    });
    expect(forRed.some((e) => e.kind === 'link')).toBe(true);
    expect(snapshotEntities(w)).toHaveLength(forRed.length); // no viewer: everything
  });

  it('sends status timing and bar color, and clients read the fraction left', () => {
    const w = makeWorld();
    const u = w.spawnUnit({ pos: { x: 500, y: 500 }, teamId: 'red' });
    w.addStatus(u, { id: 'shield', duration: 2, color: 0x22d3ee });
    run(w, 0.5);
    const snap = snapshotEntities(w).find((e) => e.id === u.id);
    expect(snap).toMatchObject({ st: [{ id: 'shield', left: 1.5, dur: 2, c: 0x22d3ee }] });
    const client = entityFromSnapshot(snap!);
    const status = isUnit(client) ? client.statuses[0] : undefined;
    expect(status && timeLeftFraction(status.appliedAt, status.expiresAt)).toBeCloseTo(0.75);
  });

  it('sends zone timing as seconds left of the total', () => {
    const w = makeWorld();
    w.spawnZone({ owner: null, pos: { x: 500, y: 500 }, radius: 40, lifetime: 2, renderKey: 'z' });
    run(w, 0.5);
    const zone = snapshotEntities(w).find((e) => e.kind === 'zone');
    expect(zone).toMatchObject({ kind: 'zone', r: 40, dur: 2, left: 1.5 });
  });
});
