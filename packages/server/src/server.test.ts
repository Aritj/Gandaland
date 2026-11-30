import { afterEach, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import {
  FRIENDLY_FIRE,
  LocalPredictor,
  PROTOCOL_VERSION,
  parseMap,
  type Command,
  type MatchContext,
  type ServerMessage,
  type ServerMessageOf,
  type UnitSnapshot,
} from '@gandaland/engine';
import { sandboxServer } from '@gandaland/mode-sandbox/server';
import { buildApp, type App } from './app.js';
import { loadEnv } from './env.js';
import { MatchRunner } from './match/match-runner.js';
import { TokenBucket } from './security/rate-limit.js';
import { safeEqual, sanitizeName } from './security/sanitize.js';
import { FakeConnection } from './test-utils.js';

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
  const ctx: MatchContext = {
    teams: [{ id: 'p:a', name: 'Alice', color: 0xff0000 }],
    players: [{ id: 'a', name: 'Alice', teamId: 'p:a', color: 0xff0000 }],
    friendlyFire: FRIENDLY_FIRE.full,
    seed: 1,
  };

  function setup(onEnd?: () => void, dummies = 0) {
    const parsed = sandboxServer.settings.parse({ dummies });
    if (!parsed.ok) throw new Error(parsed.error);
    const controller = sandboxServer.createMatch(ctx, parsed.value);
    const runner = new MatchRunner(controller, {
      matchId: 't',
      modeId: 'sandbox',
      tickRate: 30,
      snapshotEvery: 1,
      ...(onEnd ? { onEnd } : {}),
    });
    const a = new FakeConnection();
    runner.join('a', a);
    return { runner, a, controller };
  }

  it('sends match.start and snapshots with the controlled unit', () => {
    const { runner, a } = setup();
    runner.step();
    const start = a.last('match.start');
    expect(start?.modeId).toBe('sandbox');
    expect(start?.players).toEqual([expect.objectContaining({ id: 'a', name: 'Alice' })]);
    const snap = a.last('snapshot');
    expect(snap?.you).not.toBeNull();
    expect(snap?.ack).toBe(-1);
    expect(snap?.terrain).toBeDefined(); // first snapshot carries terrain
    runner.step();
    expect(a.last('snapshot')?.terrain).toBeUndefined(); // unchanged since
  });

  it('applies one input per tick, acks it, and ignores duplicates', () => {
    const { runner, a, controller } = setup();
    runner.receiveInput('a', { type: 'input', seq: 0, cmd: { type: 'move', x: 900, y: 600 } });
    runner.receiveInput('a', { type: 'input', seq: 1 });
    runner.receiveInput('a', { type: 'input', seq: 1 }); // duplicate
    runner.step();
    expect(a.last('snapshot')?.ack).toBe(0);
    runner.step();
    expect(a.last('snapshot')?.ack).toBe(1);
    runner.step();
    expect(a.last('snapshot')?.ack).toBe(1);
    expect(controller.controlledUnit('a')?.moveTarget).toEqual({ x: 900, y: 600 });
  });

  it('keeps client prediction in sync end to end (no corrections)', () => {
    const { runner, a } = setup();
    const start = a.last('match.start')!;
    const predictor = new LocalPredictor(parseMap(start.map), start.worldConfig, 1 / 30);
    const unitSnap = (): UnitSnapshot | null => {
      const s = a.last('snapshot');
      return (s?.entities.find((e) => e.id === s.you) as UnitSnapshot | undefined) ?? null;
    };
    runner.step();
    predictor.reconcile(-1, unitSnap());

    // Walk around the meadow, including through the mud patch (slower terrain).
    const path: (Command | undefined)[] = [
      { type: 'move', x: 800, y: 550 },
      ...Array<undefined>(60).fill(undefined),
      { type: 'move', x: 600, y: 700 },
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

  it('sends announcer callouts with deaths, tracked over the whole match', () => {
    const { runner, a, controller } = setup(undefined, 3);
    const { world } = controller;
    const alice = controller.controlledUnit('a')!;
    const dummies = [...world.units()].filter((u) => u !== alice);
    const deaths = () =>
      a.messages.flatMap((m) =>
        m.type === 'snapshot' ? m.events.filter((e) => e.type === 'death') : [],
      );
    runner.step();
    for (const d of dummies.slice(0, 3)) {
      world.dealDamage(d, 9999, { source: alice, cause: 'ability:fireball' });
      runner.step();
    }
    expect(deaths().map((e) => (e.type === 'death' ? e.callouts : []))).toEqual([
      ['first-blood'],
      ['double-kill'],
      ['triple-kill', 'killing-spree'],
    ]);
  });

  it('ends when the controller reports a result', () => {
    let ended = 0;
    const { runner } = setup(() => ended++);
    runner.leave('a'); // last player leaves → sandbox reports "abandoned"
    runner.step();
    runner.step();
    expect(ended).toBe(1);
  });
});

describe('server over WebSocket', () => {
  let app: App | null = null;
  afterEach(async () => {
    await app?.fastify.close();
    app = null;
  });

  async function startServer(extraEnv: Record<string, string> = {}): Promise<string> {
    app = await buildApp({ env: loadEnv({ LOG_LEVEL: 'silent', ...extraEnv }), bcryptRounds: 4 });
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
    const send = (msg: unknown): void => ws.send(JSON.stringify(msg));
    const waitFor = async <T extends ServerMessage['type']>(
      type: T,
      pred: (m: ServerMessageOf<T>) => boolean = () => true,
    ): Promise<ServerMessageOf<T>> => {
      for (let i = 0; i < 200; i++) {
        const m = messages.find(
          (x): x is ServerMessageOf<T> => x.type === type && pred(x as ServerMessageOf<T>),
        );
        if (m) return m;
        await new Promise((r) => setTimeout(r, 10));
      }
      throw new Error(`timed out waiting for ${type}`);
    };
    return { ws, messages, opened, closed, send, waitFor };
  }

  async function hello(c: ReturnType<typeof connect>, name: string) {
    await c.opened;
    c.send({ type: 'hello', protocol: PROTOCOL_VERSION, name });
    return c.waitFor('welcome');
  }

  it('lets two players create, join and start a lobby match', async () => {
    const url = await startServer();
    const a = connect(url);
    const b = connect(url);
    await hello(a, 'Alice');
    await hello(b, '<b>Bob</b>');

    a.send({ type: 'lobby.create', name: 'Test', modeId: 'sandbox', settings: { dummies: 1 } });
    const created = await a.waitFor('lobby.state');
    const id = created.lobby.id;
    await b.waitFor('lobby.list', (m) => m.lobbies.some((l) => l.id === id));

    b.send({ type: 'lobby.join', lobbyId: id });
    await b.waitFor('lobby.state');
    b.send({ type: 'lobby.setReady', ready: true });
    await a.waitFor('lobby.state', (m) => m.lobby.startProblem === null);
    a.send({ type: 'lobby.start' });

    const start = await b.waitFor('match.start');
    expect(start.players.map((p) => p.name).sort()).toEqual(['<b>Bob</b>', 'Alice']);
    const snap = await a.waitFor('snapshot');
    expect(snap.entities.filter((e) => e.kind === 'unit' && e.player)).toHaveLength(2);

    a.send({ type: 'lobby.endMatch' });
    expect((await b.waitFor('match.end')).result.reason).toBe('ended-by-host');
    a.ws.close();
    b.ws.close();
  });

  it('rejects wrong protocol versions and wrong access passwords', async () => {
    const url = await startServer({ ACCESS_PASSWORD: 'secret' });
    const a = connect(url);
    await a.opened;
    a.send({ type: 'hello', protocol: PROTOCOL_VERSION, name: 'A', accessPassword: 'nope' });
    expect(await a.closed).toBe(4003);

    const b = connect(url);
    await b.opened;
    b.send({ type: 'hello', protocol: 999, name: 'B', accessPassword: 'secret' });
    expect(await b.closed).toBe(4000);

    const c = connect(url);
    await c.opened;
    c.send({ type: 'hello', protocol: PROTOCOL_VERSION, name: 'C', accessPassword: 'secret' });
    expect((await c.waitFor('welcome')).type).toBe('welcome');
    c.ws.close();
  });

  it('requires hello first and reports lobby errors as messages', async () => {
    const url = await startServer();
    const a = connect(url);
    await a.opened;
    a.send({ type: 'input', seq: 0 });
    expect((await a.waitFor('error')).code).toBe('not_ready');
    a.send({ type: 'hello', protocol: PROTOCOL_VERSION, name: 'A' });
    await a.waitFor('welcome');
    a.send({ type: 'lobby.join', lobbyId: 'nope' });
    expect((await a.waitFor('error', (m) => m.code !== 'not_ready')).code).toBe('lobby_not_found');
    a.ws.close();
  });
});
