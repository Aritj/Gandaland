import { afterEach, describe, expect, it } from 'vitest';
import { Rng, type TeamSlot } from '@gandaland/engine';
import { SERVER_MODES } from '../modes.js';
import { fakeSession } from '../test-utils.js';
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

  function setup() {
    manager = new LobbyManager({
      modes: SERVER_MODES,
      maxLobbies: 2,
      tickRate: 30,
      snapshotEvery: 1,
      bcryptRounds: 4,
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
    manager.disconnect(bob.session);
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
