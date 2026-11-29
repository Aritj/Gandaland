import { describe, expect, it } from 'vitest';
import {
  FRIENDLY_FIRE,
  Teams,
  type EffectEvent,
  type FriendlyFirePolicy,
  type MatchContext,
} from '@gandaland/engine';
import { LAVA_ARENA_CONFIG, type LavaArenaConfig } from './config.js';
import { lavaArenaSettings, type LavaArenaSettings } from './definition.js';
import { getLavaMap } from './maps.js';
import { LavaArenaMatch } from './match.js';
import { SHOP_MESSAGES } from './shop.js';
import { LAVA_SPELLS } from './spells/index.js';
import { createArenaWorld, spawnWizard } from './world.js';

const DT = 1 / 30;
const COUNTDOWN = LAVA_ARENA_CONFIG.rounds.countdownSeconds + 0.1;
const ROUND_END = LAVA_ARENA_CONFIG.rounds.roundEndSeconds + 0.1;
const MATCH_END = LAVA_ARENA_CONFIG.rounds.matchEndSeconds + 0.1;

function arena(ff: FriendlyFirePolicy = FRIENDLY_FIRE.full) {
  const teams = new Teams(
    [
      { id: 'red', name: 'Red', color: 0 },
      { id: 'blue', name: 'Blue', color: 0 },
    ],
    { ...ff },
  );
  const world = createArenaWorld(getLavaMap('classic'), LAVA_ARENA_CONFIG, teams, 1);
  /** A wizard with every spell: Q fireball, W blink, E shout, R shockwave. */
  const wizard = (x: number, y: number, teamId: string) => {
    const u = spawnWizard(world, { pos: { x, y }, teamId });
    LAVA_SPELLS.list().forEach((s, slot) => world.abilities.grant(u, slot, s.id));
    return u;
  };
  const effects: EffectEvent[] = [];
  world.events.on('effect', (e) => effects.push(e));
  const run = (seconds: number) => {
    for (let i = 0; i < Math.round(seconds / DT); i++) world.step(DT);
  };
  return { world, wizard, effects, run };
}

describe('spells', () => {
  it('Fireball damages and knocks back the first enemy it hits', () => {
    const { world, wizard, effects, run } = arena();
    const me = wizard(600, 800, 'red');
    const enemy = wizard(800, 800, 'blue');
    expect(world.abilities.cast(me, 0, { kind: 'point', x: 1000, y: 800 })).toBeNull();
    run(0.3);
    expect(enemy.hp).toBe(91);
    expect(enemy.knockbackVel.x).toBeGreaterThan(200);
    expect(effects.some((e) => e.kind === 'explosion')).toBe(true);
    expect([...world.projectiles()]).toHaveLength(0);
  });

  it('Fireball starts short-ranged and reaches further when upgraded', () => {
    const { world, wizard, effects, run } = arena();
    const me = wizard(500, 800, 'red');
    const enemy = wizard(1100, 800, 'blue'); // 600 away
    world.abilities.cast(me, 0, { kind: 'point', x: 1100, y: 800 });
    run(1.2);
    expect(enemy.hp).toBe(enemy.maxHp);
    expect(effects.map((e) => e.kind)).toEqual(['fizzle']);

    world.abilities.upgrade(me, 0);
    world.abilities.resetCooldowns(me);
    world.abilities.cast(me, 0, { kind: 'point', x: 1100, y: 800 });
    run(1.2);
    expect(enemy.hp).toBeLessThan(enemy.maxHp);
  });

  it('Blink teleports within range and cancels knockback', () => {
    const { world, wizard, effects } = arena();
    const me = wizard(600, 800, 'red');
    me.knockbackVel = { x: 500, y: 0 };
    world.abilities.cast(me, 1, { kind: 'point', x: 1400, y: 800 });
    expect(me.pos.x).toBeCloseTo(960); // range 360
    expect(me.knockbackVel).toEqual({ x: 0, y: 0 });
    expect(effects[0]).toMatchObject({ kind: 'blink', pos: { x: 600, y: 800 } });
  });

  it('Shockwave throws nearby enemies outward, respecting friendly fire', () => {
    const { world, wizard, run } = arena(FRIENDLY_FIRE.off);
    const me = wizard(800, 800, 'red');
    const enemy = wizard(900, 800, 'blue');
    const ally = wizard(700, 800, 'red');
    const far = wizard(800, 1150, 'blue');
    world.abilities.cast(me, 3, { kind: 'self' });
    expect(enemy.knockbackVel.x).toBeGreaterThan(400);
    expect(ally.knockbackVel).toEqual({ x: 0, y: 0 });
    expect(far.knockbackVel).toEqual({ x: 0, y: 0 });
    run(0.5);
    expect(enemy.pos.x).toBeGreaterThan(950);
  });

  it('Shout pushes away only enemies right next to the caster', () => {
    const { world, wizard, effects } = arena();
    const me = wizard(800, 800, 'red');
    const close = wizard(860, 800, 'blue');
    const out = wizard(800, 960, 'blue'); // 160 away: outside the 120 radius
    expect(world.abilities.cast(me, 2, { kind: 'self' })).toBeNull();
    expect(close.knockbackVel.x).toBeGreaterThan(400);
    expect(close.hp).toBe(close.maxHp - 3);
    expect(out.knockbackVel).toEqual({ x: 0, y: 0 });
    expect(effects[0]).toMatchObject({ kind: 'shout', radius: 120 });
  });
});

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

  /** Play round 1 (Alice knocks Bob out) and arrive in the shop. */
  function toShop(m: ReturnType<typeof setup>) {
    m.run(COUNTDOWN);
    aliceKillsBob(m);
    m.run(ROUND_END);
    expect(m.state().phase).toBe('shop');
  }

  const spellIds = (u: { abilities: ({ abilityId: string; level: number } | null)[] }) =>
    u.abilities.map((s) => s && `${s.abilityId}:${s.level}`);
  const STARTER = ['fireball:1', 'blink:1', 'shout:1'];

  /** Alice pushes Bob, then Bob dies (as if he fell in the lava): Alice gets the kill. */
  function aliceKillsBob(m: ReturnType<typeof setup>) {
    m.match.world.applyKnockback(m.b, { x: 1, y: 0 }, { source: m.a });
    m.match.world.kill(m.b, 'hazard:lava');
  }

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
    m.run(3.1);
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
    m.run(3.1);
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

  it('uses the lobby gold-per-round setting', () => {
    const m = setup({ roundGold: 25 });
    toShop(m);
    expect(m.gold('b')).toBe(25);
  });

  it('buys spells into the next free slot and upgrades owned ones', () => {
    const m = setup();
    toShop(m); // Alice 19 gold, Bob 10
    m.buy('a', 'shockwave', 1);
    expect(spellIds(m.a)).toEqual([...STARTER, 'shockwave:1']);
    expect(m.gold('a')).toBe(7);
    m.buy('a', 'shockwave', 1); // a doubled click: Shockwave is owned now, so it's ignored
    expect(m.gold('a')).toBe(7);
    m.buy('a', 'fireball', 2);
    expect(spellIds(m.a)).toEqual(['fireball:2', 'blink:1', 'shout:1', 'shockwave:1']);
    expect(m.gold('a')).toBe(1);
    m.buy('a', 'shout', 2); // costs 5
    expect(m.gold('a')).toBe(1);

    m.buy('b', 'shockwave', 1); // 12 > 10
    m.buy('b', 'blink', 2);
    expect(spellIds(m.b)).toEqual(['fireball:1', 'blink:2', 'shout:1']);
    expect(m.gold('b')).toBe(4);
  });

  it('keeps bought spells into the next round, ready to cast', () => {
    const m = setup();
    toShop(m);
    m.buy('a', 'shockwave', 1);
    m.run(LAVA_ARENA_CONFIG.rounds.shopSeconds + COUNTDOWN);
    expect(m.state()).toMatchObject({ phase: 'round', round: 2 });
    expect(m.match.world.abilities.cast(m.a, 3, { kind: 'self' })).toBeNull();
  });

  it('only sells during the shop and ignores malformed messages', () => {
    const rich = {
      ...LAVA_ARENA_CONFIG,
      economy: { ...LAVA_ARENA_CONFIG.economy, startingGold: 50 },
    };
    const m = setup({}, rich);
    m.buy('a', 'shockwave', 1); // countdown
    m.run(COUNTDOWN);
    m.buy('a', 'shockwave', 1); // round
    expect(spellIds(m.a)).toEqual(STARTER);

    aliceKillsBob(m);
    m.run(ROUND_END);
    for (const payload of [null, 'shockwave', { ability: 5, toLevel: 1 }, { ability: 'shout' }]) {
      m.match.onModeMessage('a', SHOP_MESSAGES.buy, payload);
    }
    m.buy('a', 'meteor', 1); // no such spell
    m.match.onModeMessage('a', 'shop.steal', { ability: 'shockwave', toLevel: 1 });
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
    m.run(3.1);
    m.match.onPlayerLeave('b');
    m.run(DT * 2);
    expect(m.state().phase).toBe('matchEnd');
  });

  it('ignores deaths outside of rounds for scoring', () => {
    const m = setup();
    aliceKillsBob(m); // during the countdown
    m.run(3.1);
    expect(m.state().stats.find((x) => x.id === 'a')?.kills).toBe(0);
    expect(m.b.alive).toBe(true);
  });
});
