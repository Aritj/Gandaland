import { describe, expect, it } from 'vitest';
import { FRIENDLY_FIRE, type MatchContext } from '@gandaland/engine';
import { LAVA_ARENA_CONFIG, type LavaArenaConfig } from './config.js';
import { lavaArenaSettings, type LavaArenaSettings } from './definition.js';
import { LavaArenaMatch } from './match.js';
import { SHOP_MESSAGES } from './shop.js';

const DT = 1 / 30;
const COUNTDOWN = LAVA_ARENA_CONFIG.rounds.countdownSeconds + 0.1;
const ROUND_END = LAVA_ARENA_CONFIG.rounds.roundEndSeconds + 0.1;
const MATCH_END = LAVA_ARENA_CONFIG.rounds.matchEndSeconds + 0.1;

describe('LavaArenaMatch', () => {
  const ctx: MatchContext = {
    teams: [
      { id: 'p:a', name: 'Alice', color: 0xff0000 },
      { id: 'p:b', name: 'Bob', color: 0x0000ff },
    ],
    players: [
      { id: 'a', name: 'Alice', teamId: 'p:a', color: 0xff0000 },
      { id: 'b', name: 'Bob', teamId: 'p:b', color: 0x0000ff },
    ],
    friendlyFire: FRIENDLY_FIRE.full,
    seed: 7,
  };

  function setup(overrides: Partial<LavaArenaSettings> = {}, config?: LavaArenaConfig) {
    const parsed = lavaArenaSettings.parse({ rounds: 2, shrinkInterval: 5, ...overrides });
    if (!parsed.ok) throw new Error(parsed.error);
    const match = new LavaArenaMatch(ctx, parsed.value, config);
    const run = (seconds: number) => {
      for (let i = 0; i < Math.round(seconds / DT); i++) match.tick(DT);
    };
    const a = match.controlledUnit('a')!;
    const b = match.controlledUnit('b')!;
    return {
      match,
      run,
      a,
      b,
      state: (playerId = 'a') => match.serializeForPlayer(playerId),
      gold: (playerId: string) => match.serializeForPlayer(playerId).you?.gold,
      buy: (playerId: string, ability: string, toLevel: number) =>
        match.onModeMessage(playerId, SHOP_MESSAGES.buy, { ability, toLevel }),
      ready: (playerId: string, ready = true) =>
        match.onModeMessage(playerId, SHOP_MESSAGES.ready, { ready }),
    };
  }

  /** Alice pushes Bob, then Bob dies (as if he fell in the lava): Alice gets the kill. */
  function aliceKillsBob(m: ReturnType<typeof setup>) {
    m.match.world.applyKnockback(m.b, { x: 1, y: 0 }, { source: m.a });
    m.match.world.kill(m.b, 'hazard:lava');
  }

  /** Play round 1 (Alice knocks Bob out) and arrive in the shop. */
  function toShop(m: ReturnType<typeof setup>) {
    m.run(COUNTDOWN);
    aliceKillsBob(m);
    m.run(ROUND_END);
    expect(m.state().phase).toBe('shop');
  }

  const spellIds = (u: { abilities: ({ abilityId: string; level: number } | null)[] }) =>
    u.abilities.map((s) => s && `${s.abilityId}:${s.level}`);
  const STARTER = ['fireball:1', 'blink:1', 'shockwave:1'];

  it('fog of war: off by default; on, each wizard sees around itself until its team is out', () => {
    expect(setup().match.world.config.fogOfWar).toBe(false);
    const m = setup({ fogOfWar: true });
    const { world } = m.match;
    expect(world.config.fogOfWar).toBe(true);
    expect(m.a.sight).toBe(LAVA_ARENA_CONFIG.wizard.sight);
    m.run(COUNTDOWN);
    world.teleport(m.a, { x: 500, y: 800 });
    world.teleport(m.b, { x: 500 + LAVA_ARENA_CONFIG.wizard.sight + 100, y: 800 });
    world.vision.invalidate();
    expect(world.vision.canSee(m.a.teamId, m.b)).toBe(false);
    world.teleport(m.b, { x: 500 + LAVA_ARENA_CONFIG.wizard.sight - 100, y: 800 });
    world.vision.invalidate();
    expect(world.vision.canSee(m.a.teamId, m.b)).toBe(true);
    expect(m.match.seesEverything('a')).toBe(false);
    world.kill(m.a, 'hazard:lava');
    expect(m.match.seesEverything('a')).toBe(true); // out of the round: watches the rest
    expect(m.match.seesEverything('b')).toBe(false);
  });

  it('starts with a frozen countdown, then a round with the starting spells and no gold', () => {
    const m = setup();
    expect(m.state()).toMatchObject({ phase: 'countdown', round: 1, rounds: 2 });
    expect(m.a.frozen).toBe(true);
    expect(spellIds(m.a)).toEqual(STARTER);
    expect(m.gold('a')).toBe(0);
    m.run(COUNTDOWN);
    expect(m.state().phase).toBe('round');
    expect(m.a.frozen).toBe(false);
  });

  it('shrinks the platform on the interval', () => {
    const m = setup();
    m.run(COUNTDOWN);
    const radius = () => {
      const r = m.match.world.terrain.region('platform');
      return r?.shape.type === 'circle' ? r.shape.radius : 0;
    };
    const before = radius();
    m.run(5.1);
    expect(radius()).toBeCloseTo(before * 0.9);
    expect(m.state().shrinkIn).toBeGreaterThan(4);
  });

  it('ends the round when one team is left and awards points', () => {
    const m = setup();
    m.run(COUNTDOWN);
    aliceKillsBob(m);
    m.run(DT);
    const s = m.state();
    expect(s.phase).toBe('roundEnd');
    // outlasted 1 team + win bonus + 1 kill
    expect(s.lastRound).toMatchObject({ winnerTeamId: 'p:a', placements: [['p:a'], ['p:b']] });
    expect(s.scores).toEqual([
      { teamId: 'p:a', points: 3 },
      { teamId: 'p:b', points: 0 },
    ]);
    expect(s.stats.find((x) => x.id === 'a')).toMatchObject({ kills: 1, deaths: 0 });
    expect(s.stats.find((x) => x.id === 'b')).toMatchObject({ kills: 0, deaths: 1 });
  });

  it('pays itemized gold after each round', () => {
    const m = setup();
    m.run(COUNTDOWN);
    aliceKillsBob(m);
    m.run(DT);
    // Alice: 10 round income + 2 for outlasting Bob + 3 last one standing + 4 for the kill
    const alice = m.state('a').you;
    expect(alice).toMatchObject({ gold: 19, income: { round: 1, total: 19 }, ready: false });
    expect(alice?.income?.parts.map((p) => p.amount)).toEqual([10, 2, 3, 4]);
    expect(m.state('b').you).toMatchObject({
      gold: 10,
      income: { total: 10, parts: [{ label: 'Round income', amount: 10 }] },
    });
  });

  it('breaks down who damaged whom last round, lava included', () => {
    const m = setup();
    m.run(COUNTDOWN);
    m.match.world.dealDamage(m.b, 12, { source: m.a, cause: 'ability:fireball' });
    m.match.world.dealDamage(m.b, 8.4, { source: m.a, cause: 'ability:fireball' });
    m.match.world.dealDamage(m.a, 5, { source: m.b, cause: 'ability:shockwave' });
    m.match.world.dealDamage(m.b, 3, { cause: 'hazard:lava' });
    expect(m.state('a').you?.breakdown).toBeNull(); // nothing until the round is over
    aliceKillsBob(m);
    m.run(DT);
    expect(m.state('a').you?.breakdown).toEqual({
      round: 1,
      dealt: [{ playerId: 'b', damage: 20, killed: true }],
      taken: [{ playerId: 'b', damage: 5, killed: false }],
    });
    expect(m.state('b').you?.breakdown).toEqual({
      round: 1,
      dealt: [{ playerId: 'a', damage: 5, killed: false }],
      taken: [
        { playerId: 'a', damage: 20, killed: true },
        { playerId: null, damage: 3, killed: false },
      ],
    });
  });

  it('uses the lobby gold-per-round setting', () => {
    const m = setup({ roundGold: 25 });
    toShop(m);
    expect(m.gold('b')).toBe(25);
  });

  it('buys spells into the next free slot and upgrades owned ones', () => {
    const m = setup();
    toShop(m); // Alice 19 gold, Bob 10
    m.buy('a', 'homing-orb', 1); // 12
    expect(spellIds(m.a)).toEqual([...STARTER, 'homing-orb:1']);
    expect(m.gold('a')).toBe(7);
    m.buy('a', 'homing-orb', 1); // a doubled click: it's owned now, so this is ignored
    expect(m.gold('a')).toBe(7);
    m.buy('a', 'fireball', 2); // 6
    expect(spellIds(m.a)).toEqual(['fireball:2', 'blink:1', 'shockwave:1', 'homing-orb:1']);
    expect(m.gold('a')).toBe(1);
    m.buy('a', 'shockwave', 2); // costs 5
    expect(m.gold('a')).toBe(1);

    m.buy('b', 'lightning', 1); // 14 > 10
    m.buy('b', 'blink', 2); // 6
    expect(spellIds(m.b)).toEqual(['fireball:1', 'blink:2', 'shockwave:1']);
    expect(m.gold('b')).toBe(4);
  });

  it('keeps bought spells into the next round, ready to cast', () => {
    const m = setup();
    toShop(m);
    m.buy('a', 'homing-orb', 1);
    m.run(LAVA_ARENA_CONFIG.rounds.shopSeconds + COUNTDOWN);
    expect(m.state()).toMatchObject({ phase: 'round', round: 2 });
    expect(m.match.world.abilities.cast(m.a, 3, { kind: 'point', x: 800, y: 800 })).toBeNull();
  });

  it('clears leftover spell objects when a round starts', () => {
    const m = setup();
    toShop(m);
    m.match.world.spawnZone({
      owner: m.a,
      pos: { x: 800, y: 800 },
      radius: 100,
      lifetime: 60,
      renderKey: 'gravity-well',
    });
    m.run(LAVA_ARENA_CONFIG.rounds.shopSeconds + DT * 2);
    expect(m.state().phase).toBe('countdown');
    expect([...m.match.world.zones()]).toHaveLength(0);
  });

  it('only sells during the shop and ignores malformed messages', () => {
    const rich = {
      ...LAVA_ARENA_CONFIG,
      economy: { ...LAVA_ARENA_CONFIG.economy, startingGold: 50 },
    };
    const m = setup({}, rich);
    m.buy('a', 'homing-orb', 1); // countdown
    m.run(COUNTDOWN);
    m.buy('a', 'homing-orb', 1); // round
    expect(spellIds(m.a)).toEqual(STARTER);

    aliceKillsBob(m);
    m.run(ROUND_END);
    for (const payload of [null, 'meteor', { ability: 5, toLevel: 1 }, { ability: 'meteor' }]) {
      m.match.onModeMessage('a', SHOP_MESSAGES.buy, payload);
    }
    m.buy('a', 'nope', 1); // no such spell
    m.match.onModeMessage('a', 'shop.steal', { ability: 'meteor', toLevel: 1 });
    expect(spellIds(m.a)).toEqual(STARTER);
    expect(m.gold('a')).toBe(50 + 19);
  });

  it('ends the shop early once everyone is ready', () => {
    const m = setup();
    toShop(m);
    m.ready('a');
    m.run(DT);
    expect(m.state()).toMatchObject({ phase: 'shop', shopReady: ['a'] });
    expect(m.state('a').you?.ready).toBe(true);
    m.ready('a', false);
    m.ready('b');
    m.run(DT);
    expect(m.state().phase).toBe('shop');
    m.ready('a');
    m.run(DT);
    expect(m.state()).toMatchObject({ phase: 'countdown', round: 2, shopReady: [] });
  });

  it('runs every round with a shop in between, then finishes with standings', () => {
    const m = setup({ shopTime: 10 });
    for (let round = 1; round <= 2; round++) {
      m.run(COUNTDOWN);
      expect(m.state()).toMatchObject({ phase: 'round', round });
      expect(m.b.alive).toBe(true); // everyone respawns each round
      aliceKillsBob(m);
      m.run(ROUND_END);
      if (round === 1) {
        expect(m.state()).toMatchObject({ phase: 'shop', timeLeft: expect.closeTo(10, 0) });
        m.run(10);
      }
    }
    // No shop after the last round.
    expect(m.state().phase).toBe('matchEnd');
    expect(m.match.result()).toBeNull();
    m.run(MATCH_END);
    const result = m.match.result();
    expect(result).toMatchObject({ reason: 'finished', winnerTeamIds: ['p:a'] });
    expect(result?.standings?.map((s) => [s.name, s.points])).toEqual([
      ['Alice', 6],
      ['Bob', 0],
    ]);
  });

  it('calls a draw at the time limit', () => {
    const config = {
      ...LAVA_ARENA_CONFIG,
      rounds: { ...LAVA_ARENA_CONFIG.rounds, timeLimitSeconds: 2 },
    };
    const m = setup({}, config);
    m.run(COUNTDOWN + 2.1);
    const s = m.state();
    expect(s.phase).toBe('roundEnd');
    expect(s.lastRound).toMatchObject({ winnerTeamId: null, placements: [['p:a', 'p:b']] });
    expect(s.scores.every((x) => x.points === 0)).toBe(true);
  });

  it('wraps up when only one team is left in the match', () => {
    const m = setup();
    m.run(COUNTDOWN);
    m.match.onPlayerLeave('b');
    m.run(DT * 2);
    expect(m.state().phase).toBe('matchEnd');
  });

  it('builds a new random layout every round, with everyone spawning on solid ground', () => {
    const m = setup({ map: 'random' });
    const layout = () => JSON.stringify(m.match.world.terrain.regions);
    const first = layout();
    toShop(m);
    m.ready('a');
    m.ready('b');
    m.run(DT * 2);
    expect(m.state()).toMatchObject({ phase: 'countdown', round: 2 });
    expect(layout()).not.toBe(first);
    for (const u of [m.a, m.b]) expect(m.match.world.terrain.isHazard(u.pos)).toBe(false);
  });

  it('restores a fixed map (unshrunk) every round', () => {
    const m = setup({ map: 'classic' });
    const radius = () => {
      const r = m.match.world.terrain.region('platform');
      return r?.shape.type === 'circle' ? r.shape.radius : 0;
    };
    m.run(COUNTDOWN + 5.1);
    expect(radius()).toBeLessThan(520);
    aliceKillsBob(m);
    m.run(ROUND_END + LAVA_ARENA_CONFIG.rounds.shopSeconds + DT);
    expect(m.state().round).toBe(2);
    expect(radius()).toBe(520);
  });

  it('lets bots shop and ready up on their own', () => {
    const withBot: MatchContext = {
      ...ctx,
      players: [ctx.players[0]!, { ...ctx.players[1]!, bot: true }],
    };
    const parsed = lavaArenaSettings.parse({ rounds: 2 });
    if (!parsed.ok) throw new Error(parsed.error);
    const match = new LavaArenaMatch(withBot, parsed.value);
    const run = (seconds: number) => {
      for (let i = 0; i < Math.round(seconds / DT); i++) match.tick(DT);
    };
    run(COUNTDOWN);
    match.world.kill(match.controlledUnit('a')!, 'hazard:lava'); // the bot wins round 1
    run(ROUND_END);
    const s = match.serializeForPlayer('b');
    expect(s.phase).toBe('shop');
    expect(s.shopReady).toEqual(['b']);
    expect(s.you!.gold).toBeLessThan(15); // it spent most of its 15
    expect(match.controlledUnit('b')!.abilities[0]?.level).toBe(2); // fireball first
  });

  it('ignores deaths outside of rounds for scoring', () => {
    const m = setup();
    aliceKillsBob(m); // during the countdown
    m.run(COUNTDOWN);
    expect(m.state().stats.find((x) => x.id === 'a')?.kills).toBe(0);
    expect(m.b.alive).toBe(true);
  });
});
