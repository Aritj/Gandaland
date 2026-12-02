import { describe, expect, it } from 'vitest';
import { testMap } from '../test-utils.js';
import { World } from '../core/world.js';
import { Terrain } from '../map/terrain.js';
import { DEFAULT_MOTION } from '../physics/movement.js';
import { SnapshotBuffer, TickClock, interpolateEntities } from './interpolation.js';
import { LocalPredictor } from './prediction.js';
import { NET_LIMITS, parseClientMessage, type Command } from './protocol.js';
import {
  applyTerrainSnapshot,
  entityFromSnapshot,
  snapshotEntity,
  snapshotTerrain,
  type EntitySnapshot,
  type UnitSnapshot,
} from './snapshot.js';

describe('protocol', () => {
  it('accepts valid messages', () => {
    expect(parseClientMessage('{"type":"ping","t":5}')).toEqual({ type: 'ping', t: 5 });
    expect(
      parseClientMessage('{"type":"input","seq":3,"cmd":{"type":"move","x":10,"y":20}}'),
    ).toEqual({ type: 'input', seq: 3, cmd: { type: 'move', x: 10, y: 20 } });
  });

  it('rejects malformed, invalid and oversized messages', () => {
    expect(parseClientMessage('not json')).toBeNull();
    expect(parseClientMessage('{"type":"nope"}')).toBeNull();
    expect(parseClientMessage('{"type":"input","seq":-1}')).toBeNull();
    expect(
      parseClientMessage('{"type":"input","seq":1,"cmd":{"type":"move","x":1e300,"y":0}}'),
    ).toBeNull();
    expect(
      parseClientMessage(
        '{"type":"input","seq":1,"cmd":{"type":"cast","slot":99,"target":{"kind":"self"}}}',
      ),
    ).toBeNull();
    const huge = JSON.stringify({
      type: 'hello',
      protocol: 1,
      name: 'x'.repeat(NET_LIMITS.maxMessageBytes),
    });
    expect(parseClientMessage(huge)).toBeNull();
  });
});

describe('snapshots', () => {
  it('round-trips units and obstacles', () => {
    const map = testMap({ obstacles: [{ center: { x: 100, y: 100 }, radius: 30 }] });
    const w = new World({ map });
    const u = w.spawnUnit({ pos: { x: 500.123456, y: 500 }, teamId: 'a', playerId: 'p1' });
    u.moveTarget = { x: 600, y: 650 };
    u.knockbackVel = { x: 12.3456, y: -7 };
    const snaps = [...w.entities.values()].map((e) => snapshotEntity(e));
    const rebuilt = snaps.map((s) => entityFromSnapshot(s));
    const unit = rebuilt.find((e) => e.kind === 'unit');
    expect(unit).toMatchObject({
      id: u.id,
      pos: { x: 500.12, y: 500 },
      playerId: 'p1',
      moveTarget: { x: 600, y: 650 },
      knockbackVel: { x: 12.35, y: -7 },
    });
    expect(rebuilt.find((e) => e.kind === 'obstacle')).toMatchObject({ radius: 30 });
  });

  it('updates existing entities in place', () => {
    const w = new World({ map: testMap() });
    const u = w.spawnUnit({ pos: { x: 500, y: 500 }, teamId: 'a' });
    const first = entityFromSnapshot(snapshotEntity(u));
    u.pos = { x: 510, y: 500 };
    const second = entityFromSnapshot(snapshotEntity(u), first);
    expect(second).toBe(first);
    expect(second.pos.x).toBe(510);
  });

  it('transfers terrain changes', () => {
    const server = new Terrain(testMap());
    server.setRegionShape('platform', { type: 'circle', center: { x: 500, y: 500 }, radius: 100 });
    const client = new Terrain(testMap());
    applyTerrainSnapshot(client, snapshotTerrain(server));
    expect(client.version).toBe(server.version);
    expect(client.sample({ x: 500, y: 650 }).id).toBe('lava');
  });
});

describe('interpolation', () => {
  const unitAt = (x: number, alive = true): EntitySnapshot =>
    ({ ...baseUnit, x, alive }) as UnitSnapshot;

  it('samples between bracketing snapshots', () => {
    const buf = new SnapshotBuffer<{ tick: number }>();
    buf.push({ tick: 10 });
    buf.push({ tick: 12 });
    buf.push({ tick: 11 }); // out of order
    expect(buf.sample(11.5)).toMatchObject({ from: { tick: 11 }, to: { tick: 12 }, t: 0.5 });
    expect(buf.sample(5)).toMatchObject({ from: { tick: 10 }, t: 0 });
    expect(buf.sample(50)).toMatchObject({ from: { tick: 12 }, t: 0 });
  });

  it('lerps positions but snaps teleports and respawns', () => {
    expect(interpolateEntities([unitAt(0)], [unitAt(10)], 0.5)[0]?.x).toBe(5);
    expect(interpolateEntities([unitAt(0)], [unitAt(500)], 0.5)[0]?.x).toBe(500);
    expect(interpolateEntities([unitAt(0, false)], [unitAt(10)], 0.5)[0]?.x).toBe(10);
  });

  it('keeps a smoothed clock behind the newest snapshot', () => {
    const clock = new TickClock(30, 3);
    clock.onSnapshot(100);
    clock.advance(1 / 30);
    expect(clock.renderTick()).toBeCloseTo(98);
  });
});

describe('LocalPredictor', () => {
  const DT = 1 / 30;

  /** A server world and a predictor fed the same inputs in lockstep, like the real runner. */
  function setup() {
    const map = testMap();
    const server = new World({ map, config: { hazards: false } });
    const unit = server.spawnUnit({ pos: { x: 500, y: 500 }, teamId: 'a', moveSpeed: 200 });
    const predictor = new LocalPredictor(map, {}, DT);
    predictor.reconcile(-1, snapshotEntity(unit) as UnitSnapshot);
    let seq = 0;
    const tick = (cmd?: Command, beforeServerStep?: () => void): void => {
      const s = seq++;
      predictor.applyInput(s, cmd);
      if (cmd?.type === 'move') server.commandMove(unit, { x: cmd.x, y: cmd.y });
      beforeServerStep?.();
      server.step(DT);
      predictor.reconcile(s, snapshotEntity(unit) as UnitSnapshot);
    };
    return { server, unit, predictor, tick };
  }

  it('makes no corrections when the server agrees, even while walking', () => {
    const { unit, predictor, tick } = setup();
    tick({ type: 'move', x: 700, y: 420 });
    for (let i = 0; i < 60; i++) tick();
    expect(predictor.corrections).toBe(0);
    expect(predictor.state?.pos.x).toBeCloseTo(unit.pos.x, 1);
  });

  it('makes no corrections when snapshots repeat the same ack', () => {
    const { unit, predictor } = setup();
    for (let i = 0; i < 5; i++) predictor.reconcile(-1, snapshotEntity(unit) as UnitSnapshot);
    expect(predictor.corrections).toBe(0);
  });

  it('corrects once for server-side knockback, then agrees again', () => {
    const { server, unit, predictor, tick } = setup();
    tick({ type: 'move', x: 700, y: 500 });
    tick(undefined, () => server.applyKnockback(unit, { x: 0, y: 600 }));
    expect(predictor.corrections).toBe(1);
    for (let i = 0; i < 30; i++) tick();
    expect(predictor.corrections).toBe(1);
    expect(predictor.state?.pos.y).toBeCloseTo(unit.pos.y, 1);
  });

  it('replays unacknowledged inputs on correction (latency)', () => {
    const map = testMap();
    // Knockback normally slows walking; turn that off so x isolates the replay.
    const config = { motion: { ...DEFAULT_MOTION, knockbackControlLoss: 0 } };
    const server = new World({ map, config: { ...config, hazards: false } });
    const unit = server.spawnUnit({ pos: { x: 500, y: 500 }, teamId: 'a', moveSpeed: 200 });
    const predictor = new LocalPredictor(map, config, DT);
    predictor.reconcile(-1, snapshotEntity(unit) as UnitSnapshot);
    // Client issues a move and runs 5 ticks ahead of the server.
    predictor.applyInput(0, { type: 'move', x: 800, y: 500 });
    for (let s = 1; s < 5; s++) predictor.applyInput(s, undefined);
    const predictedX = predictor.state!.pos.x;
    // Server processes input 0 but gets knocked sideways first.
    server.commandMove(unit, { x: 800, y: 500 });
    server.applyKnockback(unit, { x: 0, y: 100 });
    server.step(DT);
    predictor.reconcile(0, snapshotEntity(unit) as UnitSnapshot);
    expect(predictor.corrections).toBe(1);
    expect(predictor.pendingCount).toBe(4);
    // Still 5 ticks of walking in total, now with the server's knockback included.
    expect(predictor.state!.pos.x).toBeCloseTo(predictedX, 0);
    expect(predictor.state!.pos.y).toBeGreaterThan(500);
  });
});

const baseUnit: UnitSnapshot = {
  kind: 'unit',
  id: 1,
  rk: 'unit',
  x: 0,
  y: 0,
  r: 20,
  team: 'a',
  player: null,
  hp: 100,
  maxHp: 100,
  alive: true,
  facing: 0,
  kx: 0,
  ky: 0,
  mt: null,
  speed: 200,
  mass: 1,
  kbm: 1,
  fz: false,
};
