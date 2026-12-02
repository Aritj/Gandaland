import { describe, expect, it } from 'vitest';
import { testMap } from '../test-utils.js';
import { FRIENDLY_FIRE, Teams } from '../teams/teams.js';
import { ItemRegistry, defineItem } from '../items/item.js';
import { itemOffer } from '../items/item-shop.js';
import { eventsForTeam, snapshotEntities, snapshotItems } from '../net/snapshot.js';
import { LocalPredictor } from '../net/prediction.js';
import type { UnitSnapshot } from '../net/snapshot.js';
import { snapshotEntity } from '../net/snapshot.js';
import { STATUS_TAGS, type Contact, type HitResponse } from './entity.js';
import { World } from './world.js';

const DT = 1 / 30;

const run = (w: World, seconds: number): void => {
  for (let i = 0; i < Math.round(seconds / DT); i++) w.step(DT);
};

function teams(): Teams {
  return new Teams(
    [
      { id: 'red', name: 'Red', color: 0 },
      { id: 'blue', name: 'Blue', color: 0 },
    ],
    { ...FRIENDLY_FIRE.full },
  );
}

/** Open ground everywhere (no lava), a stone block in the middle that blocks projectiles. */
function openMap(withWall = false) {
  return testMap({
    terrain: {
      ground: { color: '#333333' },
      stone: { color: '#000000', impassable: true, blocksProjectiles: true },
    },
    background: 'ground',
    regions: withWall
      ? [
          {
            terrain: 'stone',
            shape: { type: 'rect', center: { x: 700, y: 500 }, width: 40, height: 400 },
          },
        ]
      : [],
  });
}

describe('projectile bounces', () => {
  const bouncer = (contacts: Contact[], response: HitResponse = 'bounce') => ({
    onHitObstacle(_w: World, _p: unknown, _o: unknown, c: Contact): HitResponse {
      contacts.push(c);
      return response;
    },
  });

  it('reflect off an obstacle with the right normal and keep flying', () => {
    const w = new World({
      map: testMap({ obstacles: [{ center: { x: 700, y: 500 }, radius: 40 }] }),
      teams: teams(),
      config: { hazards: false },
    });
    const contacts: Contact[] = [];
    const p = w.spawnProjectile({
      owner: null,
      pos: { x: 500, y: 500 },
      vel: { x: 600, y: 0 },
      radius: 10,
      lifetime: 5,
      renderKey: 'p',
      hooks: bouncer(contacts),
    });
    run(w, 0.6);
    expect(contacts).toHaveLength(1);
    expect(contacts[0]?.normal.x).toBeCloseTo(-1);
    expect(contacts[0]?.point.x).toBeCloseTo(650, 0); // 700 - 40 - 10
    expect(p.bounces).toBe(1);
    expect(p.vel.x).toBeCloseTo(-600);
    expect(p.pos.x).toBeLessThan(650);
    expect(w.entities.has(p.id)).toBe(true);
  });

  it('reflect off walls that block projectiles', () => {
    const w = new World({ map: openMap(true), teams: teams(), config: { hazards: false } });
    const contacts: Contact[] = [];
    const p = w.spawnProjectile({
      owner: null,
      pos: { x: 500, y: 500 },
      vel: { x: 500, y: 300 },
      radius: 8,
      lifetime: 5,
      renderKey: 'p',
      hooks: bouncer(contacts),
    });
    run(w, 0.5);
    expect(contacts).toHaveLength(1);
    expect(contacts[0]?.normal.x).toBeCloseTo(-1); // the wall's left face
    expect(contacts[0]?.point.x).toBeCloseTo(673.1, 0); // 680 - radius along the (diagonal) path
    expect(p.vel.x).toBeCloseTo(-500);
    expect(p.vel.y).toBeCloseTo(300); // only the normal part flips
  });

  it('reflect off the map edge when there is no out-of-bounds margin', () => {
    const w = new World({ map: openMap(), teams: teams(), config: { hazards: false } });
    const contacts: Contact[] = [];
    const p = w.spawnProjectile({
      owner: null,
      pos: { x: 900, y: 500 },
      vel: { x: 0, y: -900 },
      radius: 10,
      lifetime: 5,
      renderKey: 'p',
      hooks: bouncer(contacts),
    });
    run(w, 0.6);
    expect(contacts[0]?.normal).toEqual({ x: 0, y: 1 });
    expect(p.vel.y).toBeCloseTo(900);
    expect(p.pos.y).toBeGreaterThan(10);
  });

  it('are destroyed by walls by default', () => {
    const w = new World({ map: openMap(true), teams: teams(), config: { hazards: false } });
    const p = w.spawnProjectile({
      owner: null,
      pos: { x: 500, y: 500 },
      vel: { x: 800, y: 0 },
      radius: 8,
      lifetime: 5,
      renderKey: 'p',
    });
    run(w, 0.5);
    expect(w.entities.has(p.id)).toBe(false);
  });
});

describe('status tags and modifiers', () => {
  it('rooted units keep their order but stop walking; stunned ones cannot cast', () => {
    const w = new World({ map: openMap(), teams: teams(), config: { hazards: false } });
    const u = w.spawnUnit({ pos: { x: 300, y: 500 }, teamId: 'red', moveSpeed: 300 });
    w.commandMove(u, { x: 700, y: 500 });
    w.addStatus(u, { id: 'root', duration: 0.5, tags: [STATUS_TAGS.rooted] });
    run(w, 0.4);
    expect(u.pos.x).toBeCloseTo(300);
    run(w, 0.5);
    expect(u.pos.x).toBeGreaterThan(400);
    w.addStatus(u, { id: 'stun', duration: 1, tags: [STATUS_TAGS.stunned] });
    expect(w.abilities.cast(u, 0, { kind: 'self' })).toBe('stunned');
  });

  it('flying units are not pushed out of walls', () => {
    const w = new World({ map: openMap(true), teams: teams(), config: { hazards: false } });
    const u = w.spawnUnit({ pos: { x: 700, y: 500 }, teamId: 'red' });
    w.addStatus(u, { id: 'hooked', duration: 0.2, tags: [STATUS_TAGS.flying] });
    w.step(DT);
    expect(u.pos.x).toBeCloseTo(700);
    run(w, 0.3);
    expect(Math.abs(u.pos.x - 700)).toBeGreaterThan(30); // landed: pushed out
  });

  it('mods sum bonuses, statuses and items; move speed uses them', () => {
    const items = new ItemRegistry([
      defineItem({
        id: 'boots',
        name: 'Boots',
        description: '',
        icon: 'B',
        color: 0,
        cost: 10,
        upgradeCosts: [5],
        levels: [{ mods: { moveSpeed: 20 } }, { mods: { moveSpeed: 40 } }],
      }),
    ]);
    const w = new World({ map: openMap(), teams: teams(), items, config: { hazards: false } });
    const u = w.spawnUnit({ pos: { x: 300, y: 500 }, teamId: 'red', moveSpeed: 200 });
    u.bonuses.moveSpeed = 10;
    w.items.grant(u, 0, 'boots');
    w.items.upgrade(u, 0);
    w.addStatus(u, { id: 'haste', duration: 1, mods: { moveSpeedPct: 0.5 } });
    expect(w.mod(u, 'moveSpeed')).toBe(50);
    expect(w.moveSpeed(u)).toBe(375); // (200 + 50) × 1.5
    // Snapshots carry the effective speed, so prediction walks at the same pace.
    expect((snapshotEntity(u, 0, { world: w }) as UnitSnapshot).speed).toBe(375);
  });

  it('prediction honors roots from the server for as long as they last', () => {
    const w = new World({ map: openMap(), teams: teams(), config: { hazards: false } });
    const u = w.spawnUnit({ pos: { x: 300, y: 500 }, teamId: 'red', moveSpeed: 300 });
    w.addStatus(u, { id: 'root', duration: 0.3, tags: [STATUS_TAGS.rooted] });
    const predictor = new LocalPredictor(w.map, { hazards: false }, DT);
    predictor.reconcile(-1, snapshotEntity(u, w.time, { world: w }) as UnitSnapshot);
    predictor.applyInput(0, { type: 'move', x: 700, y: 500 });
    for (let i = 1; i < 6; i++) predictor.applyInput(i, undefined);
    expect(predictor.state?.pos.x).toBeCloseTo(300);
    for (let i = 6; i < 15; i++) predictor.applyInput(i, undefined);
    expect(predictor.state?.pos.x).toBeGreaterThan(330);
  });
});

describe('items', () => {
  const flare = defineItem<{ cooldown: number; range: number }>({
    id: 'flare',
    name: 'Flare',
    description: '',
    icon: 'F',
    color: 0,
    cost: 20,
    upgradeCosts: [],
    levels: [{ cooldown: 1, range: 400 }],
    charges: { perPurchase: 2, max: 3 },
    targeting: 'point',
    onUse({ world, caster }, target) {
      if (target.kind !== 'point') return;
      world.spawnZone({
        owner: caster,
        pos: target.point,
        radius: 10,
        lifetime: 2,
        renderKey: 'flare',
        sight: 300,
      });
    },
  });
  const registry = new ItemRegistry([flare]);

  it('use spends charges, respects cooldown and range, and is gone at 0', () => {
    const w = new World({
      map: openMap(),
      teams: teams(),
      items: registry,
      config: { hazards: false },
    });
    const u = w.spawnUnit({ pos: { x: 300, y: 500 }, teamId: 'red' });
    w.items.grant(u, 0, 'flare');
    expect(u.items[0]?.charges).toBe(2);
    expect(w.items.use(u, 0, { kind: 'point', x: 900, y: 500 })).toBeNull();
    const zone = [...w.zones()][0];
    expect(zone?.pos.x).toBeCloseTo(700); // clamped to range
    expect(w.items.use(u, 0, { kind: 'point', x: 400, y: 500 })).toBe('cooldown');
    run(w, 1.1);
    expect(w.items.use(u, 0, { kind: 'point', x: 400, y: 500 })).toBeNull();
    expect(u.items[0] ?? null).toBeNull();
    expect(w.items.use(u, 0, { kind: 'point', x: 400, y: 500 })).toBe('empty-slot');
  });

  it('shop offers buy, restock up to max, and say when the inventory is full', () => {
    const w = new World({
      map: openMap(),
      teams: teams(),
      items: registry,
      config: { hazards: false },
    });
    const u = w.spawnUnit({ pos: { x: 300, y: 500 }, teamId: 'red' });
    expect(itemOffer(flare, u.items, 100, 2)).toMatchObject({ kind: 'buy', slot: 0 });
    w.items.grant(u, 0, 'flare');
    expect(itemOffer(flare, u.items, 100, 2)).toMatchObject({ kind: 'restock', charges: 3 });
    w.items.addCharges(u, 0, 5);
    expect(u.items[0]?.charges).toBe(3);
    expect(itemOffer(flare, u.items, 100, 2)).toMatchObject({ kind: 'maxed' });
    expect(snapshotItems(w, u)[0]).toMatchObject({ id: 'flare', ch: 3, cdMax: 1 });
  });
});

describe('fog of war', () => {
  function fogWorld(): World {
    return new World({
      map: openMap(),
      teams: teams(),
      config: { hazards: false, fogOfWar: true },
    });
  }

  it('snapshots show enemies only inside the team’s vision; allies always', () => {
    const w = fogWorld();
    const me = w.spawnUnit({ pos: { x: 100, y: 500 }, teamId: 'red', sight: 300 });
    const mate = w.spawnUnit({ pos: { x: 900, y: 900 }, teamId: 'red', sight: 100 });
    const near = w.spawnUnit({ pos: { x: 350, y: 500 }, teamId: 'blue' });
    const far = w.spawnUnit({ pos: { x: 800, y: 500 }, teamId: 'blue' });
    const ids = snapshotEntities(w, { teamId: 'red' }).map((e) => e.id);
    expect(ids).toEqual(expect.arrayContaining([me.id, mate.id, near.id]));
    expect(ids).not.toContain(far.id);
    // A ward (a zone with sight) lights up the far one; enemies never see a hidden ward.
    const ward = w.spawnZone({
      owner: me,
      pos: { x: 750, y: 450 },
      radius: 10,
      lifetime: 30,
      renderKey: 'ward',
      sight: 200,
      hidden: true,
    });
    w.vision.invalidate();
    expect(snapshotEntities(w, { teamId: 'red' }).map((e) => e.id)).toContain(far.id);
    expect(snapshotEntities(w, { teamId: 'blue' }).map((e) => e.id)).not.toContain(ward.id);
  });

  it('enemy units in the fog cannot be targeted', () => {
    const w = fogWorld();
    const me = w.spawnUnit({ pos: { x: 100, y: 500 }, teamId: 'red', sight: 300 });
    const far = w.spawnUnit({ pos: { x: 800, y: 500 }, teamId: 'blue' });
    expect(w.vision.canSee(me.teamId, far)).toBe(false);
    w.teleport(me, { x: 600, y: 500 });
    expect(w.vision.canSee(me.teamId, far)).toBe(true);
  });

  it('events are filtered: effects by place, damage by target, deaths always', () => {
    const w = fogWorld();
    w.spawnUnit({ pos: { x: 100, y: 500 }, teamId: 'red', sight: 300 });
    const far = w.spawnUnit({ pos: { x: 800, y: 500 }, teamId: 'blue' });
    const events = eventsForTeam(
      w,
      [
        { type: 'effect', kind: 'boom', pos: { x: 200, y: 500 } },
        { type: 'effect', kind: 'boom', pos: { x: 800, y: 500 } },
        { type: 'damage', targetId: far.id, sourceId: null, amount: 1, cause: 'x', hpAfter: 1 },
        {
          type: 'death',
          unitId: far.id,
          killerId: null,
          killerCause: null,
          assistIds: [],
          cause: 'x',
          callouts: [],
          victimPlayerId: null,
          killerPlayerId: null,
        },
      ],
      'red',
    );
    expect(events.map((e) => e.type)).toEqual(['effect', 'death']);
  });

  it('enemy projectile trails lose the points in the fog', () => {
    const w = fogWorld();
    w.spawnUnit({ pos: { x: 100, y: 500 }, teamId: 'red', sight: 300 });
    const foe = w.spawnUnit({ pos: { x: 900, y: 500 }, teamId: 'blue' });
    const p = w.spawnProjectile({
      owner: foe,
      pos: { x: 300, y: 500 },
      vel: { x: -100, y: 0 },
      radius: 10,
      lifetime: 2,
      renderKey: 'hook',
    });
    p.trail = [
      { x: 880, y: 500 },
      { x: 350, y: 500 },
    ];
    const snap = snapshotEntities(w, { teamId: 'red' }).find((e) => e.id === p.id);
    expect(snap?.kind === 'projectile' && snap.pts).toEqual([[350, 500]]);
  });
});
