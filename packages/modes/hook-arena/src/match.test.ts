import { describe, expect, it } from 'vitest';
import {
  FRIENDLY_FIRE,
  snapshotEntities,
  type Command,
  type MatchContext,
  type PlayerInfo,
  type Unit,
  type World,
} from '@gandaland/engine';
import { HOOK_BOT_DIFFICULTY, HookBot } from './bot.js';
import { HOOK_ARENA_CONFIG } from './config.js';
import { hookArenaDefinition, hookArenaSettings, type HookArenaSettings } from './definition.js';
import { HOOK_MAPS, hookMapProblems } from './maps.js';
import { HookArenaMatch } from './match.js';
import { SHOP_MESSAGES } from './shop.js';

const DT = 1 / 30;
const COUNTDOWN = HOOK_ARENA_CONFIG.match.countdownSeconds + 0.1;

const TEAMS = [
  { id: 'team-1', name: 'Red', color: 0xef4444 },
  { id: 'team-2', name: 'Blue', color: 0x3b82f6 },
];

function context(perTeam: number, bots = false): MatchContext {
  const players: PlayerInfo[] = [];
  TEAMS.forEach((t, ti) => {
    for (let i = 0; i < perTeam; i++) {
      const id = `${'ab'[ti]}${i + 1}`;
      players.push({ id, name: id, teamId: t.id, color: t.color, ...(bots ? { bot: true } : {}) });
    }
  });
  return { teams: TEAMS, players, friendlyFire: FRIENDLY_FIRE.knockbackOnly, seed: 3 };
}

function setup(overrides: Partial<HookArenaSettings> = {}, perTeam = 1) {
  const parsed = hookArenaSettings.parse({ ...overrides });
  if (!parsed.ok) throw new Error(parsed.error);
  const match = new HookArenaMatch(context(perTeam), parsed.value);
  const run = (seconds: number) => {
    for (let i = 0; i < Math.round(seconds / DT); i++) match.tick(DT);
  };
  return {
    match,
    world: match.world,
    run,
    a: match.controlledUnit('a1')!,
    b: match.controlledUnit('b1')!,
    state: (playerId = 'a1') => match.serializeForPlayer(playerId),
    msg: (playerId: string, name: string, payload: unknown) =>
      match.onModeMessage(playerId, name, payload),
  };
}

/** `killer` gets credit for `victim`'s death. */
function kill(world: World, killer: Unit, victim: Unit) {
  world.dealDamage(victim, victim.hp, { source: killer, cause: 'ability:hook' });
}

describe('Hook Arena maps', () => {
  it('bundled maps are valid, with teams on opposite banks', () => {
    expect(HOOK_MAPS.length).toBeGreaterThan(0);
    for (const map of HOOK_MAPS) expect(hookMapProblems(map)).toEqual([]);
    const m = setup();
    expect(m.match.sideOfTeam('team-1')).not.toBe(m.match.sideOfTeam('team-2'));
    expect(m.match.river.sideOf(m.a.pos)).toBe(m.match.sideOfTeam('team-1'));
  });

  it('is a two-team mode with hooks that pull (but never hurt) teammates', () => {
    const s = hookArenaSettings.parse({ teamSize: 3 });
    if (!s.ok) throw new Error(s.error);
    const teams = hookArenaDefinition.teamConfig(s.value);
    expect(teams.teams).toHaveLength(2);
    expect(teams.friendlyFire).toEqual(FRIENDLY_FIRE.knockbackOnly);
    expect(hookArenaDefinition.formatLabel(s.value)).toBe('3v3');
    const off = hookArenaSettings.parse({ hookAllies: false });
    if (!off.ok) throw new Error(off.error);
    expect(hookArenaDefinition.teamConfig(off.value).friendlyFire).toEqual(FRIENDLY_FIRE.off);
  });
});

describe('HookArenaMatch', () => {
  it('counts down frozen, then plays', () => {
    const m = setup();
    expect(m.state().phase).toBe('countdown');
    expect(m.a.frozen).toBe(true);
    m.run(COUNTDOWN);
    expect(m.state().phase).toBe('play');
    expect(m.a.frozen).toBe(false);
  });

  it('pays gold over time, and for kills', () => {
    const m = setup();
    m.run(COUNTDOWN);
    const before = m.state().you!.gold;
    m.run(2);
    expect(m.state().you!.gold).toBe(before + 3);
    kill(m.world, m.a, m.b);
    expect(m.state().you!.gold).toBe(before + 3 + HOOK_ARENA_CONFIG.economy.kill);
    m.run(DT);
    expect(m.state().scores.find((s) => s.teamId === 'team-1')?.kills).toBe(1);
  });

  it('respawns the dead after the respawn time', () => {
    const m = setup({ respawnTime: 3 });
    m.run(COUNTDOWN);
    kill(m.world, m.a, m.b);
    expect(m.b.alive).toBe(false);
    expect(m.state('b1').you?.respawnIn).toBeCloseTo(3, 1);
    m.run(2.9);
    expect(m.b.alive).toBe(false);
    m.run(0.2);
    expect(m.b.alive).toBe(true);
    expect(m.match.river.sideOf(m.b.pos)).toBe(m.match.sideOfTeam('team-2'));
  });

  it('the first team to the kill goal wins', () => {
    const m = setup({ killsToWin: 5, respawnTime: 1 });
    m.run(COUNTDOWN);
    for (let i = 0; i < 5; i++) {
      kill(m.world, m.b, m.a);
      m.run(1.1);
    }
    expect(m.state().phase).toBe('matchEnd');
    m.run(HOOK_ARENA_CONFIG.match.matchEndSeconds + 0.1);
    const result = m.match.result();
    expect(result?.winnerTeamIds).toEqual(['team-2']);
    expect(result?.standings?.[0]).toMatchObject({ teamId: 'team-2', points: 5 });
  });

  it('shop: hook upgrades, items, restocks and selling', () => {
    const m = setup();
    m.run(COUNTDOWN);
    const wallet = () => m.state().you!;
    const start = wallet().gold; // 60 + a few seconds of income
    m.msg('a1', SHOP_MESSAGES.upgrade, { track: 'speed', toLevel: 2 });
    expect(wallet().upgrades.speed).toBe(2);
    expect(wallet().gold).toBe(start - 40);
    // A stale click (expects a level it isn't buying) does nothing.
    m.msg('a1', SHOP_MESSAGES.upgrade, { track: 'speed', toLevel: 2 });
    expect(wallet().upgrades.speed).toBe(2);
    // Not enough gold yet for the next level.
    m.msg('a1', SHOP_MESSAGES.upgrade, { track: 'speed', toLevel: 3 });
    expect(wallet().upgrades.speed).toBe(2);

    m.run(20);
    m.msg('a1', SHOP_MESSAGES.item, { item: 'flare', kind: 'buy', to: 1 });
    expect(m.a.items[0]).toMatchObject({ itemId: 'flare', charges: 2 });
    m.msg('a1', SHOP_MESSAGES.item, { item: 'flare', kind: 'restock', to: 4 });
    expect(m.a.items[0]?.charges).toBe(4);
    const beforeSell = wallet().gold;
    m.msg('a1', SHOP_MESSAGES.sell, { slot: 0 });
    expect(m.a.items).toHaveLength(0);
    expect(wallet().gold).toBe(beforeSell + 20); // half of 2 × 20
  });

  it('upgrades change the hook', () => {
    const m = setup();
    m.run(COUNTDOWN + 30);
    m.msg('a1', SHOP_MESSAGES.upgrade, { track: 'size', toLevel: 2 });
    m.world.abilities.cast(m.a, 0, { kind: 'direction', x: 1, y: 0 });
    const hook = [...m.world.projectiles()][0];
    expect(hook?.radius).toBe(HOOK_ARENA_CONFIG.hook.levels.size[1]);
  });

  it('a rune drifts down the river after a while', () => {
    const m = setup();
    m.run(COUNTDOWN + HOOK_ARENA_CONFIG.runes.firstAfterSeconds + 0.5);
    const runes = m.match.runes.runes();
    expect(runes).toHaveLength(1);
    expect(m.match.river.contains(runes[0]!.pos)).toBe(true);
  });

  it('fog of war: the far bank is hidden until someone sees it', () => {
    const m = setup({ fogOfWar: true });
    const seen = (teamId: string) =>
      snapshotEntities(m.world, { teamId }).some((e) => e.id === m.b.id);
    expect(seen('team-1')).toBe(false);
    expect(seen('team-2')).toBe(true);
    m.world.teleport(m.a, { x: m.b.pos.x - 500, y: m.b.pos.y });
    m.world.vision.invalidate();
    expect(seen('team-1')).toBe(true);
  });

  it('bots play a whole match: they hook, hit and buy', () => {
    const parsed = hookArenaSettings.parse({ killsToWin: 60, teamSize: 2 });
    if (!parsed.ok) throw new Error(parsed.error);
    const ctx = context(2, true);
    const match = new HookArenaMatch(ctx, parsed.value);
    let seed = 42;
    const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    const brains = new Map(
      ctx.players.map((p) => [
        p.id,
        new HookBot({ river: match.river, difficulty: HOOK_BOT_DIFFICULTY.hard, random }),
      ]),
    );
    const apply = (unit: Unit, cmd: Command) => {
      const w = match.world;
      if (cmd.type === 'cast') w.abilities.cast(unit, cmd.slot, cmd.target);
      else if (cmd.type === 'use') w.items.use(unit, cmd.slot, cmd.target);
      else if (cmd.type === 'move') w.commandMove(unit, { x: cmd.x, y: cmd.y });
      else w.commandStop(unit);
    };
    /** Ticks in a row each brute has spent in the river (let go at the water's edge: one). */
    const wet = new Map<string, number>();
    for (let i = 0; i < 120 / DT; i++) {
      for (const [id, brain] of brains) {
        const unit = match.controlledUnit(id);
        if (!unit?.alive) continue;
        const cmd = brain.think(match.world, unit);
        if (cmd) apply(unit, cmd);
      }
      match.tick(DT);
      // Nobody stays in the river (a brute let go at the water's edge is out the next tick).
      for (const p of ctx.players) {
        const u = match.controlledUnit(p.id)!;
        const inRiver = u.alive && u.statuses.length === 0 && match.river.contains(u.pos);
        wet.set(p.id, inRiver ? (wet.get(p.id) ?? 0) + 1 : 0);
        expect(wet.get(p.id)).toBeLessThan(2);
      }
    }
    const stats = match.serializeForPlayer('a1').stats;
    const total = (k: 'hooks' | 'hits' | 'kills') => stats.reduce((s, x) => s + x[k], 0);
    expect(total('hooks')).toBeGreaterThan(20);
    expect(total('hits')).toBeGreaterThan(3);
    const upgrades = match.serializeForPlayer('a1').you!.upgrades;
    expect(Object.values(upgrades).some((l) => l > 1)).toBe(true);
  });
});
