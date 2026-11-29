import { afterEach, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import {
  LocalPredictor,
  PROTOCOL_VERSION,
  parseMap,
  type Command,
  type ServerMessage,
  type ServerMessageOf,
  type UnitSnapshot,
} from '@gandaland/engine';
import { LavaPlayground, getLavaMap } from '@gandaland/mode-lava-arena';
import { buildApp, type App } from './app.js';
import { loadEnv } from './env.js';
import { MatchRunner, type PlayerConnection } from './match/match-runner.js';
import { TokenBucket } from './security/rate-limit.js';
import { safeEqual, sanitizeName } from './security/sanitize.js';

class FakeConnection implements PlayerConnection {
  bufferedAmount = 0;
  readonly messages: ServerMessage[] = [];
  send(msg: ServerMessage): void {
    this.messages.push(structuredClone(msg));
  }
  last<T extends ServerMessage['type']>(type: T): ServerMessageOf<T> | undefined {
    return this.messages.filter((m): m is ServerMessageOf<T> => m.type === type).at(-1);
  }
}

describe('sanitize', () => {
  it('cleans names', () => {
    expect(sanitizeName('  Ari\u0000‮  the   Wise ', 20)).toBe('Ari the Wise');
    expect(sanitizeName('​​', 20)).toBe('Wizard');
    expect(sanitizeName('x'.repeat(50), 20)).toHaveLength(20);
    expect(sanitizeName('ＡＢＣ', 20)).toBe('ABC'); // NFKC
  });

  it('compares secrets safely', () => {
    expect(safeEqual('hunter2', 'hunter2')).toBe(true);
    expect(safeEqual('hunter2', 'hunter3')).toBe(false);
    expect(safeEqual('', 'x')).toBe(false);
  });
});

describe('TokenBucket', () => {
  it('allows bursts then refills at the configured rate', () => {
    let now = 0;
    const bucket = new TokenBucket(10, 3, () => now);
    expect([bucket.take(), bucket.take(), bucket.take(), bucket.take()]).toEqual([
      true,
      true,
      true,
      false,
    ]);
    now += 100; // 1 token per 100 ms
    expect(bucket.take()).toBe(true);
    expect(bucket.take()).toBe(false);
  });
});

describe('MatchRunner', () => {
  function setup() {
    const map = getLavaMap('classic');
    const runner = new MatchRunner(new LavaPlayground(map, undefined, 0), {
      matchId: 't',
      map,
      tickRate: 30,
      snapshotEvery: 1,
    });
    return { runner, map };
  }

  it('sends match.start and snapshots with the controlled unit', () => {
    const { runner } = setup();
    const a = new FakeConnection();
    runner.join('a', 'Alice', a);
    runner.step();
    const start = a.last('match.start');
    expect(start?.players).toEqual([expect.objectContaining({ id: 'a', name: 'Alice' })]);
    const snap = a.last('snapshot');
    expect(snap?.you).not.toBeNull();
    expect(snap?.ack).toBe(-1);
    expect(snap?.terrain).toBeDefined(); // first snapshot carries terrain
    runner.step();
    expect(a.last('snapshot')?.terrain).toBeUndefined(); // unchanged since
  });

  it('applies one input per tick, acks it, and ignores duplicates', () => {
    const { runner } = setup();
    const a = new FakeConnection();
    runner.join('a', 'Alice', a);
    runner.receiveInput('a', { type: 'input', seq: 0, cmd: { type: 'move', x: 900, y: 800 } });
    runner.receiveInput('a', { type: 'input', seq: 1 });
    runner.receiveInput('a', { type: 'input', seq: 1 }); // duplicate
    runner.step();
    expect(a.last('snapshot')?.ack).toBe(0);
    runner.step();
    expect(a.last('snapshot')?.ack).toBe(1);
    runner.step();
    expect(a.last('snapshot')?.ack).toBe(1);
    const unit = runner.controller.controlledUnit('a');
    expect(unit?.moveTarget).toEqual({ x: 900, y: 800 });
  });

  it('keeps client prediction in sync end to end (no corrections)', () => {
    const { runner, map } = setup();
    const a = new FakeConnection();
    runner.join('a', 'Alice', a);
    const start = a.last('match.start')!;
    const predictor = new LocalPredictor(parseMap(start.map), start.worldConfig, 1 / 30);

    const unitSnap = (): UnitSnapshot | null => {
      const s = a.last('snapshot');
      return (s?.entities.find((e) => e.id === s.you) as UnitSnapshot | undefined) ?? null;
    };
    runner.step();
    predictor.reconcile(-1, unitSnap());

    const center = map.regions[0]!.shape.type === 'circle' ? map.regions[0]!.shape.center : null;
    const path: (Command | undefined)[] = [
      { type: 'move', x: center!.x + 200, y: center!.y },
      ...Array<undefined>(20).fill(undefined),
      { type: 'move', x: center!.x - 150, y: center!.y + 100 },
      ...Array<undefined>(40).fill(undefined),
      { type: 'stop' },
      ...Array<undefined>(5).fill(undefined),
    ];
    path.forEach((cmd, seq) => {
      predictor.applyInput(seq, cmd);
      runner.receiveInput('a', cmd ? { type: 'input', seq, cmd } : { type: 'input', seq });
      runner.step();
      predictor.reconcile(a.last('snapshot')!.ack, unitSnap());
    });
    expect(predictor.corrections).toBe(0);
    const server = unitSnap()!;
    expect(predictor.state!.pos.x).toBeCloseTo(server.x, 1);
    expect(predictor.state!.pos.y).toBeCloseTo(server.y, 1);
  });

  it('broadcasts player list changes and removes leavers', () => {
    const { runner } = setup();
    const a = new FakeConnection();
    const b = new FakeConnection();
    runner.join('a', 'Alice', a);
    runner.join('b', 'Bob', b);
    expect(a.last('match.players')?.players.map((p) => p.name)).toEqual(['Alice', 'Bob']);
    runner.leave('b');
    expect(a.last('match.players')?.players.map((p) => p.name)).toEqual(['Alice']);
    runner.step();
    expect(a.last('snapshot')?.entities.filter((e) => e.kind === 'unit')).toHaveLength(1);
  });
});

describe('server over WebSocket', () => {
  let app: App | null = null;
  afterEach(async () => {
    await app?.fastify.close();
    app = null;
  });

  async function startServer(extraEnv: Record<string, string> = {}): Promise<string> {
    app = await buildApp({
      env: loadEnv({ LOG_LEVEL: 'silent', ...extraEnv }),
      autoStart: false,
    });
    await app.fastify.listen({ port: 0, host: '127.0.0.1' });
    const addr = app.fastify.server.address();
    if (!addr || typeof addr === 'string') throw new Error('no address');
    return `ws://127.0.0.1:${addr.port}/ws`;
  }

  function connect(url: string) {
    const ws = new WebSocket(url);
    const messages: ServerMessage[] = [];
    ws.on('message', (d) => messages.push(JSON.parse(d.toString()) as ServerMessage));
    const opened = new Promise<void>((resolve, reject) => {
      ws.once('open', () => resolve());
      ws.once('error', reject);
    });
    const closed = new Promise<number>((resolve) => ws.once('close', (code) => resolve(code)));
    const waitFor = async (type: ServerMessage['type']): Promise<ServerMessage> => {
      for (let i = 0; i < 100; i++) {
        const m = messages.find((x) => x.type === type);
        if (m) return m;
        await new Promise((r) => setTimeout(r, 10));
      }
      throw new Error(`timed out waiting for ${type}`);
    };
    return { ws, messages, opened, closed, waitFor };
  }

  it('lets two players join the same match and see each other', async () => {
    const url = await startServer();
    const a = connect(url);
    const b = connect(url);
    await Promise.all([a.opened, b.opened]);
    a.ws.send(JSON.stringify({ type: 'hello', protocol: PROTOCOL_VERSION, name: 'Alice' }));
    b.ws.send(JSON.stringify({ type: 'hello', protocol: PROTOCOL_VERSION, name: '<b>Bob</b>' }));
    await a.waitFor('welcome');
    await b.waitFor('match.start');
    app!.runner.step();
    const snap = (await a.waitFor('snapshot')) as ServerMessageOf<'snapshot'>;
    expect(snap.entities.filter((e) => e.kind === 'unit' && e.player)).toHaveLength(2);
    a.ws.close();
    b.ws.close();
  });

  it('rejects wrong protocol versions and wrong access passwords', async () => {
    const url = await startServer({ ACCESS_PASSWORD: 'secret' });
    const a = connect(url);
    await a.opened;
    a.ws.send(
      JSON.stringify({
        type: 'hello',
        protocol: PROTOCOL_VERSION,
        name: 'A',
        accessPassword: 'nope',
      }),
    );
    expect(await a.closed).toBe(4003);

    const b = connect(url);
    await b.opened;
    b.ws.send(
      JSON.stringify({ type: 'hello', protocol: 999, name: 'B', accessPassword: 'secret' }),
    );
    expect(await b.closed).toBe(4000);

    const c = connect(url);
    await c.opened;
    c.ws.send(
      JSON.stringify({
        type: 'hello',
        protocol: PROTOCOL_VERSION,
        name: 'C',
        accessPassword: 'secret',
      }),
    );
    expect((await c.waitFor('welcome')).type).toBe('welcome');
    c.ws.close();
  });

  it('requires hello before anything else', async () => {
    const url = await startServer();
    const a = connect(url);
    await a.opened;
    a.ws.send(JSON.stringify({ type: 'input', seq: 0 }));
    const err = (await a.waitFor('error')) as ServerMessageOf<'error'>;
    expect(err.code).toBe('not_ready');
    a.ws.close();
  });
});
