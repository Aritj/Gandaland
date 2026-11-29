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
import { STARTING_LOADOUT } from './spells/index.js';
import { createArenaWorld, spawnWizard } from './world.js';

const DT = 1 / 30;

function arena(ff: FriendlyFirePolicy = FRIENDLY_FIRE.full) {
  const teams = new Teams(
    [
      { id: 'red', name: 'Red', color: 0 },
      { id: 'blue', name: 'Blue', color: 0 },
    ],
    { ...ff },
  );
  const world = createArenaWorld(getLavaMap('classic'), LAVA_ARENA_CONFIG, teams, 1);
  const wizard = (x: number, y: number, teamId: string) => {
    const u = spawnWizard(world, { pos: { x, y }, teamId });
    STARTING_LOADOUT.forEach((id, slot) => world.abilities.grant(u, slot, id));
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
    world.abilities.cast(me, 2, { kind: 'self' });
    expect(enemy.knockbackVel.x).toBeGreaterThan(400);
    expect(ally.knockbackVel).toEqual({ x: 0, y: 0 });
    expect(far.knockbackVel).toEqual({ x: 0, y: 0 });
    run(0.5);
    expect(enemy.pos.x).toBeGreaterThan(950);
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
    return { match, run, a, b, state: () => match.serializeForPlayer() };
  }

  /** Alice pushes Bob, then Bob dies (as if he fell in the lava): Alice gets the kill. */
  function aliceKillsBob(m: ReturnType<typeof setup>) {
    m.match.world.applyKnockback(m.b, { x: 1, y: 0 }, { source: m.a });
    m.match.world.kill(m.b, 'hazard:lava');
  }

  it('starts with a frozen countdown, then a round with spells ready', () => {
    const m = setup();
    expect(m.state()).toMatchObject({ phase: 'countdown', round: 1, rounds: 2 });
    expect(m.a.frozen).toBe(true);
    expect(m.a.abilities.map((s) => s?.abilityId)).toEqual(['fireball', 'blink', 'shockwave']);
    m.run(3.1);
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

  it('runs every round, then finishes with standings', () => {
    const m = setup();
    for (let round = 1; round <= 2; round++) {
      m.run(3.1); // countdown
      expect(m.state()).toMatchObject({ phase: 'round', round });
      expect(m.b.alive).toBe(true); // everyone respawns each round
      aliceKillsBob(m);
      m.run(5.1); // round end
    }
    expect(m.state().phase).toBe('matchEnd');
    expect(m.match.result()).toBeNull();
    m.run(10.1);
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
    m.run(3.1 + 2.1);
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
