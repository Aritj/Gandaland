import { afterEach, describe, expect, it, vi } from 'vitest';
import { READY_CHECK_MS, Rng, type TeamSlot } from '@gandaland/engine';
import { SERVER_MODES } from '../modes.js';
import { FakeConnection, fakeSession } from '../test-utils.js';
import { LobbyManager } from './lobby-manager.js';
import { balanceTeams, reconcileTeams, shuffleTeams, startProblem } from './teams.js';

const slots = (n: number, size: number): TeamSlot[] =>
  Array.from({ length: n }, (_, i) => ({ id: `t${i + 1}`, name: `T${i + 1}`, color: 0, size }));

describe('team helpers', () => {
  it('keeps valid choices and fills the emptiest teams', () => {
    const current = new Map([
      ['a', 't1'],
      ['b', 't1'],
      ['c', 't1'], // t1 only fits 2
      ['d', null],
    ]);
    const result = reconcileTeams(['a', 'b', 'c', 'd'], slots(2, 2), current);
    expect([...result]).toEqual([
      ['a', 't1'],
      ['b', 't1'],
      ['c', 't2'],
      ['d', 't2'],
    ]);
  });

  it('leaves players unassigned when teams are full', () => {
    const result = reconcileTeams(['a', 'b', 'c'], slots(2, 1), new Map());
    expect(result.get('c')).toBeNull();
  });

  it('balances and shuffles evenly', () => {
    const ids = ['a', 'b', 'c', 'd', 'e', 'f'];
    const count = (m: Map<string, string | null>, t: string) =>
      [...m.values()].filter((v) => v === t).length;
    const balanced = balanceTeams(ids, slots(3, 4));
    expect([count(balanced, 't1'), count(balanced, 't2'), count(balanced, 't3')]).toEqual([
      2, 2, 2,
    ]);
    const shuffled = shuffleTeams(ids, slots(2, 3), new Rng(1));
    expect([count(shuffled, 't1'), count(shuffled, 't2')]).toEqual([3, 3]);
  });

  it('explains why a match cannot start', () => {
    const base = {
      format: 'teams' as const,
      teams: slots(2, 2),
      hostId: 'a',
      minPlayers: 2,
      maxPlayers: 4,
    };
    expect(startProblem({ ...base, members: [{ id: 'a', teamId: 't1', ready: false }] })).toMatch(
      /at least 2/,
    );
    expect(
      startProblem({
        ...base,
        members: [
          { id: 'a', teamId: 't1', ready: false },
          { id: 'b', teamId: 't1', ready: true },
        ],
      }),
    ).toMatch(/two teams/);
    expect(
      startProblem({
        ...base,
        members: [
          { id: 'a', teamId: 't1', ready: false },
          { id: 'b', teamId: null, ready: true },
        ],
      }),
    ).toMatch(/needs a team/);
    expect(
      startProblem({
        ...base,
        members: [
          { id: 'a', teamId: 't1', ready: false },
          { id: 'b', teamId: 't2', ready: false },
        ],
      }),
    ).toMatch(/ready up/);
    expect(
      startProblem({
        ...base,
        members: [
          { id: 'a', teamId: 't1', ready: false }, // host doesn't need to ready
          { id: 'b', teamId: 't2', ready: true },
        ],
      }),
    ).toBeNull();
  });
});

describe('LobbyManager', () => {
  let manager: LobbyManager;
  afterEach(() => manager?.shutdown());

  function setup(reconnectGraceMs = 0) {
    manager = new LobbyManager({
      modes: SERVER_MODES,
      maxLobbies: 2,
      tickRate: 30,
      snapshotEvery: 1,
      bcryptRounds: 4,
      reconnectGraceMs,
    });
    const alice = fakeSession('alice', 'Alice');
    const bob = fakeSession('bob', 'Bob');
    manager.connect(alice.session);
    manager.connect(bob.session);
    return { alice, bob };
  }

  it('creates a lobby with the creator as host and validated settings', async () => {
    const { alice } = setup();
    await manager.create(alice.session, {
      name: '  Friday   night ',
      modeId: 'lava-arena',
      settings: { format: 'teams', teamCount: 2, teamSize: 2, junk: 1 },
    });
    const state = alice.conn.last('lobby.state')!.lobby;
    expect(state.name).toBe('Friday night');
    expect(state.hostId).toBe('alice');
    expect(state.settings).toEqual(
      expect.objectContaining({ format: 'teams', teamCount: 2, teamSize: 2 }),
    );
    expect(state.settings).not.toHaveProperty('junk');
    expect(state.members[0]?.teamId).toBe('team-1');
  });

  it('rejects unknown modes, invalid settings, and too many lobbies', async () => {
    const { alice, bob } = setup();
    await expect(
      manager.create(alice.session, { name: 'x', modeId: 'nope', settings: {} }),
    ).rejects.toMatchObject({ code: 'unknown_mode' });
    await expect(
      manager.create(alice.session, {
        name: 'x',
        modeId: 'lava-arena',
        settings: { teamCount: 99 },
      }),
    ).rejects.toMatchObject({ code: 'invalid_settings' });

    await manager.create(alice.session, { name: 'a', modeId: 'sandbox', settings: {} });
    await manager.create(bob.session, { name: 'b', modeId: 'sandbox', settings: {} });
    const carol = fakeSession('carol');
    manager.connect(carol.session);
    await expect(
      manager.create(carol.session, { name: 'c', modeId: 'sandbox', settings: {} }),
    ).rejects.toMatchObject({ code: 'too_many_lobbies' });
  });

  it('protects lobbies with a hashed password that never reaches clients', async () => {
    const { alice, bob } = setup();
    await manager.create(alice.session, {
      name: 'secret',
      password: 'hunter2',
      modeId: 'sandbox',
      settings: {},
    });
    const id = alice.conn.last('lobby.state')!.lobby.id;
    await expect(manager.join(bob.session, id, undefined)).rejects.toMatchObject({
      code: 'password_required',
    });
    await expect(manager.join(bob.session, id, 'wrong')).rejects.toMatchObject({
      code: 'wrong_password',
    });
    await manager.join(bob.session, id, 'hunter2');
    expect(bob.conn.last('lobby.state')?.lobby.members).toHaveLength(2);
    const everything = JSON.stringify([...alice.conn.messages, ...bob.conn.messages]);
    expect(everything).not.toContain('hunter2');
    expect(everything).not.toMatch(/\$2[aby]\$/); // no bcrypt hashes either
    expect(manager.list()[0]).toMatchObject({ locked: true, players: 2 });
  });

  it('enforces host-only actions and team capacity', async () => {
    const { alice, bob } = setup();
    await manager.create(alice.session, {
      name: 'teams',
      modeId: 'lava-arena',
      settings: { format: 'teams', teamCount: 2, teamSize: 1, allowTeamPick: true },
    });
    const lobby = alice.session.lobby!;
    await manager.join(bob.session, lobby.id, undefined);
    expect(() => lobby.updateSettings('bob', 'sandbox', {})).toThrow(/Only the host/);
    expect(() => lobby.kick('bob', 'alice')).toThrow(/Only the host/);
    // Alice is on team-1 (size 1), Bob was placed on team-2.
    expect(() => lobby.setTeam('bob', 'team-1')).toThrow(/full/);
    lobby.setTeam('bob', null);
    lobby.setTeam('bob', 'team-2');
    expect(bob.conn.last('lobby.state')?.lobby.members.find((m) => m.id === 'bob')?.teamId).toBe(
      'team-2',
    );
  });

  it('re-fits teams when settings change and resets ready flags', async () => {
    const { alice, bob } = setup();
    await manager.create(alice.session, {
      name: 't',
      modeId: 'lava-arena',
      settings: { format: 'teams', teamCount: 2, teamSize: 2 },
    });
    const lobby = alice.session.lobby!;
    await manager.join(bob.session, lobby.id, undefined);
    lobby.setReady('bob', true);
    lobby.updateSettings('alice', 'lava-arena', { format: 'ffa' });
    let info = alice.conn.last('lobby.state')!.lobby;
    expect(info.format).toBe('ffa');
    expect(info.members.every((m) => m.teamId === null && !m.ready)).toBe(true);
    lobby.updateSettings('alice', 'lava-arena', { format: 'teams', teamCount: 3, teamSize: 1 });
    info = alice.conn.last('lobby.state')!.lobby;
    expect(new Set(info.members.map((m) => m.teamId)).size).toBe(2);
  });

  it('starts a match for everyone and returns to the lobby when the host ends it', async () => {
    const { alice, bob } = setup();
    await manager.create(alice.session, { name: 'm', modeId: 'lava-arena', settings: {} });
    const lobby = alice.session.lobby!;
    await manager.join(bob.session, lobby.id, undefined);
    expect(() => lobby.start('alice')).toThrow(/ready up/);
    lobby.setReady('bob', true);
    lobby.start('alice');
    expect(alice.conn.last('match.start')?.modeId).toBe('lava-arena');
    expect(
      bob.conn
        .last('match.start')
        ?.players.map((p) => p.name)
        .sort(),
    ).toEqual(['Alice', 'Bob']);
    expect(manager.list()[0]?.inMatch).toBe(true);
    expect(() => lobby.updateSettings('alice', 'sandbox', {})).toThrow(/match is running/);

    lobby.endMatch('alice');
    expect(bob.conn.last('match.end')?.result.reason).toBe('ended-by-host');
    const info = bob.conn.last('lobby.state')!.lobby;
    expect(info.inMatch).toBe(false);
    expect(info.members.find((m) => m.id === 'bob')?.ready).toBe(false);
  });

  it('hands the host to the next player and deletes empty lobbies', async () => {
    const { alice, bob } = setup();
    await manager.create(alice.session, { name: 'h', modeId: 'sandbox', settings: {} });
    const id = alice.session.lobby!.id;
    await manager.join(bob.session, id, undefined);
    manager.leave(alice.session);
    expect(alice.session.lobby).toBeNull();
    expect(alice.conn.last('lobby.left')?.reason).toBe('left');
    expect(bob.conn.last('lobby.state')?.lobby.hostId).toBe('bob');
    manager.disconnect(bob.session, bob.conn);
    expect(manager.get(id)).toBeUndefined();
  });

  it('lets the host kick players and transfer host', async () => {
    const { alice, bob } = setup();
    await manager.create(alice.session, { name: 'k', modeId: 'sandbox', settings: {} });
    const lobby = alice.session.lobby!;
    await manager.join(bob.session, lobby.id, undefined);
    lobby.transferHost('alice', 'bob');
    expect(alice.conn.last('lobby.state')?.lobby.hostId).toBe('bob');
    lobby.kick('bob', 'alice');
    expect(alice.conn.last('lobby.left')?.reason).toBe('kicked');
    expect(alice.session.lobby).toBeNull();
    expect(alice.conn.last('lobby.list')).toBeDefined(); // back on the landing page
  });

  it('sanitizes chat and keeps team chat within the team', async () => {
    const { alice, bob } = setup();
    const carol = fakeSession('carol', 'Carol');
    manager.connect(carol.session);
    await manager.create(alice.session, {
      name: 'c',
      modeId: 'lava-arena',
      settings: { format: 'teams', teamCount: 2, teamSize: 2 },
    });
    const lobby = alice.session.lobby!;
    await manager.join(bob.session, lobby.id, undefined);
    await manager.join(carol.session, lobby.id, undefined);
    // Auto-placement put Carol on Red with Alice; move her out first (Red holds 2).
    lobby.movePlayer('alice', 'carol', 'team-2');
    lobby.movePlayer('alice', 'bob', 'team-1');

    lobby.chat('alice', 'all', '  hello\u0000  everyone ');
    expect(carol.conn.last('chat.message')).toMatchObject({
      text: 'hello everyone',
      fromName: 'Alice',
    });

    lobby.chat('alice', 'team', 'push left');
    expect(bob.conn.last('chat.message')).toMatchObject({ channel: 'team', text: 'push left' });
    expect(carol.conn.all('chat.message').some((m) => m.text === 'push left')).toBe(false);
  });

  it('with fog of war, sends each player what their team sees, and everything once out', async () => {
    const { alice, bob } = setup();
    const settings = { map: 'classic', fogOfWar: true };
    await manager.create(alice.session, { name: 'f', modeId: 'lava-arena', settings });
    const lobby = alice.session.lobby!;
    await manager.join(bob.session, lobby.id, undefined);
    lobby.setReady('bob', true);
    lobby.start('alice');
    const runner = lobby.matchRunner!;
    const { world } = runner.controller;
    const a = runner.controller.controlledUnit('alice')!;
    const b = runner.controller.controlledUnit('bob')!;
    // Further apart than a wizard can see.
    world.teleport(a, { x: 450, y: 800 });
    world.teleport(b, { x: 1150, y: 800 });
    runner.step();
    const seesBob = () => alice.conn.last('snapshot')!.entities.some((e) => e.id === b.id);
    expect(alice.conn.last('snapshot')!.vision).toBeDefined();
    expect(seesBob()).toBe(false);

    world.kill(a, 'hazard:lava'); // alice is out of the round
    runner.step();
    expect(alice.conn.last('snapshot')!.vision).toBeUndefined();
    expect(seesBob()).toBe(true);
    // Bob is still in it: still in the fog.
    expect(bob.conn.last('snapshot')!.vision).toBeDefined();
    lobby.endMatch('alice');
  });

  describe('ready check', () => {
    afterEach(() => vi.useRealTimers());

    async function lobbyWithBot() {
      const { alice, bob } = setup();
      await manager.create(alice.session, { name: 'r', modeId: 'lava-arena', settings: {} });
      const lobby = alice.session.lobby!;
      await manager.join(bob.session, lobby.id, undefined);
      lobby.addBot('alice');
      const info = () => alice.conn.last('lobby.state')!.lobby;
      const answerOf = (id: string) => info().members.find((m) => m.id === id)?.readyCheck;
      const chat = () => bob.conn.all('chat.message').map((m) => m.text);
      return { alice, bob, lobby, info, answerOf, chat };
    }

    it('asks everyone; answers set ready flags, and it ends once all have answered', async () => {
      const { lobby, info, answerOf, chat } = await lobbyWithBot();
      const bot = info().members.find((m) => m.bot)!;
      expect(info().readyCheck).toBeNull();
      expect(() => lobby.startReadyCheck('bob')).toThrow(/host/);

      lobby.startReadyCheck('alice');
      expect(info().readyCheck).toMatchObject({ startedBy: 'alice' });
      expect(info().readyCheck!.msLeft).toBeGreaterThan(READY_CHECK_MS - 1000);
      expect(answerOf('alice')).toBe('accepted'); // the host asked
      expect(answerOf(bot.id)).toBe('accepted'); // bots are always ready
      expect(answerOf('bob')).toBe('pending');
      expect(chat()).toContain('Alice started a ready check');
      expect(() => lobby.startReadyCheck('alice')).toThrow(/already running/);

      lobby.setReady('bob', true); // Accept
      expect(answerOf('bob')).toBe('accepted');
      expect(info().readyCheck!.msLeft).toBe(0); // everyone answered: over
      expect(chat()).toContain('Ready check: everyone is ready');
      expect(info().startProblem).toBeNull();

      // The answers stay, and follow later changes of mind.
      lobby.setReady('bob', false);
      expect(answerOf('bob')).toBe('declined');
      lobby.setReady('bob', true);
      lobby.start('alice');
      expect(info().readyCheck).toBeNull();
      expect(answerOf('bob')).toBeNull();
      lobby.endMatch('alice');
    });

    it('counts no answer as declined when time runs out; latecomers are asked too', async () => {
      vi.useFakeTimers();
      const { lobby, info, answerOf, chat } = await lobbyWithBot();
      lobby.setReady('bob', true);
      lobby.startReadyCheck('alice');
      expect(info().members.find((m) => m.id === 'bob')?.ready).toBe(false); // asked again
      const carol = fakeSession('carol', 'Carol');
      manager.connect(carol.session);
      await manager.join(carol.session, lobby.id, undefined);
      expect(answerOf('carol')).toBe('pending');

      lobby.setReady('carol', false); // Decline
      expect(answerOf('carol')).toBe('declined');
      vi.advanceTimersByTime(READY_CHECK_MS - 1000);
      expect(answerOf('bob')).toBe('pending');
      vi.advanceTimersByTime(2000);
      expect(answerOf('bob')).toBe('declined');
      expect(info().readyCheck!.msLeft).toBe(0);
      expect(chat()).toContain('Ready check: not ready: Bob, Carol');
      expect(info().startProblem).not.toBeNull();
    });

    it('is forgotten when the settings change', async () => {
      const { lobby, info, answerOf } = await lobbyWithBot();
      lobby.startReadyCheck('alice');
      lobby.updateSettings('alice', 'lava-arena', { rounds: 3 });
      expect(info().readyCheck).toBeNull();
      expect(answerOf('bob')).toBeNull();
      lobby.startReadyCheck('alice'); // and can be started again
      expect(answerOf('bob')).toBe('pending');
    });
  });

  describe('bots', () => {
    it('lets the host add always-ready bots that play in the match', async () => {
      const { alice, bob } = setup();
      // A fixed map: Random maps use a random seed per match.
      const settings = { map: 'classic' };
      await manager.create(alice.session, { name: 'b', modeId: 'lava-arena', settings });
      const lobby = alice.session.lobby!;
      expect(() => lobby.addBot('bob')).toThrow(); // bob isn't in it, let alone the host
      lobby.addBot('alice');
      let info = alice.conn.last('lobby.state')!.lobby;
      const bot = info.members.find((m) => m.bot)!;
      expect(bot).toMatchObject({ name: 'Bot Ember', ready: true, away: false });
      expect(info.startProblem).toBeNull(); // alice + a ready bot can start
      expect(() => lobby.transferHost('alice', bot.id)).toThrow(/Bots can/);

      lobby.start('alice');
      const runner = lobby.matchRunner!;
      expect(runner.controller.players().find((p) => p.id === bot.id)?.bot).toBe(true);
      const unit = runner.controller.controlledUnit(bot.id)!;
      for (let i = 0; i < 150; i++) runner.step(); // countdown, then the bot gets going
      expect(unit.moveTarget !== null || unit.abilities.some((s) => s && s.readyAt > 0)).toBe(true);

      lobby.endMatch('alice');
      lobby.kick('alice', bot.id);
      info = alice.conn.last('lobby.state')!.lobby;
      expect(info.members).toHaveLength(1);
      void bob;
    });

    it('closes a lobby with only bots left, and drops bots for modes without them', async () => {
      const { alice, bob } = setup();
      await manager.create(alice.session, { name: 'c', modeId: 'lava-arena', settings: {} });
      const lobby = alice.session.lobby!;
      await manager.join(bob.session, lobby.id, undefined);
      lobby.addBot('alice');
      lobby.updateSettings('alice', 'sandbox', {});
      expect(alice.conn.last('lobby.state')!.lobby.members.some((m) => m.bot)).toBe(false);
      expect(() => lobby.addBot('alice')).toThrow(/doesn't have bots/);

      lobby.updateSettings('alice', 'lava-arena', {});
      lobby.addBot('alice');
      manager.leave(alice.session);
      manager.leave(bob.session);
      expect(manager.get(lobby.id)).toBeUndefined();
    });
  });

  describe('reconnecting', () => {
    afterEach(() => vi.useRealTimers());

    it('holds a dropped player’s place, then picks them up with their token', async () => {
      const { alice, bob } = setup(30_000);
      await manager.create(alice.session, { name: 'r', modeId: 'sandbox', settings: {} });
      const lobby = alice.session.lobby!;
      await manager.join(bob.session, lobby.id, undefined);

      manager.disconnect(bob.session, bob.conn);
      let info = alice.conn.last('lobby.state')!.lobby;
      expect(info.members.find((m) => m.id === 'bob')?.away).toBe(true);
      expect(info.startProblem).toMatch(/Bob to reconnect/);
      expect(alice.conn.last('chat.message')?.text).toMatch(/Bob lost connection/);

      const fresh = new FakeConnection();
      expect(manager.resume('not-a-token', fresh)).toBeNull();
      const resumed = manager.resume(bob.session.resumeToken, fresh);
      expect(resumed).toBe(bob.session);
      manager.restore(bob.session);
      expect(fresh.last('lobby.state')?.lobby.id).toBe(lobby.id);
      expect(fresh.all('chat.message').length).toBeGreaterThan(1); // history came along
      info = alice.conn.last('lobby.state')!.lobby;
      expect(info.members.find((m) => m.id === 'bob')?.away).toBe(false);
      // The old connection closing late must not drop the resumed player.
      manager.disconnect(bob.session, bob.conn);
      expect(bob.session.away).toBe(false);
    });

    it('removes the player once the grace period runs out', async () => {
      vi.useFakeTimers();
      const { alice, bob } = setup(30_000);
      await manager.create(alice.session, { name: 'g', modeId: 'sandbox', settings: {} });
      const lobby = alice.session.lobby!;
      await manager.join(bob.session, lobby.id, undefined);
      manager.disconnect(bob.session, bob.conn);
      vi.advanceTimersByTime(29_000);
      expect(lobby.size).toBe(2);
      vi.advanceTimersByTime(2_000);
      expect(lobby.size).toBe(1);
      expect(manager.resume(bob.session.resumeToken, new FakeConnection())).toBeNull();
    });

    it('puts a resumed player back into the running match', async () => {
      const { alice, bob } = setup(30_000);
      await manager.create(alice.session, { name: 'm', modeId: 'sandbox', settings: {} });
      const lobby = alice.session.lobby!;
      await manager.join(bob.session, lobby.id, undefined);
      lobby.setReady('bob', true);
      lobby.start('alice');
      const unit = lobby.matchRunner!.controller.controlledUnit('bob')!;
      unit.moveTarget = { x: 100, y: 100 };

      manager.disconnect(bob.session, bob.conn);
      expect(unit.moveTarget).toBeNull(); // their wizard stops and waits
      expect(lobby.matchRunner!.controller.players().some((p) => p.id === 'bob')).toBe(true);

      const fresh = new FakeConnection();
      manager.resume(bob.session.resumeToken, fresh);
      manager.restore(bob.session);
      expect(
        fresh
          .last('match.start')
          ?.players.map((p) => p.id)
          .sort(),
      ).toEqual(['alice', 'bob']);
    });

    it('replaces a stale connection that hasn’t noticed it’s dead', () => {
      const { bob } = setup(30_000);
      const fresh = new FakeConnection();
      manager.resume(bob.session.resumeToken, fresh);
      expect(bob.conn.closedWith).toBe(4009);
      expect(bob.session.isUsing(fresh)).toBe(true);
    });
  });

  it('allows only free palette colors', async () => {
    const { alice, bob } = setup();
    await manager.create(alice.session, { name: 'col', modeId: 'sandbox', settings: {} });
    const lobby = alice.session.lobby!;
    await manager.join(bob.session, lobby.id, undefined);
    const aliceColor = alice.conn.last('lobby.state')!.lobby.members[0]!.color;
    expect(() => lobby.setColor('bob', aliceColor)).toThrow(/taken/);
    expect(() => lobby.setColor('bob', 0x123456)).toThrow(/palette/);
  });
});
