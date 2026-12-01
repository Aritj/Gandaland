import { describe, expect, it } from 'vitest';
import {
  FRIENDLY_FIRE,
  Rng,
  Teams,
  angleOf,
  sub,
  type Command,
  type Unit,
  type Vec2,
} from '@gandaland/engine';
import { BOT_DIFFICULTY, LavaBot, type BotDifficulty } from './bot.js';
import { LAVA_ARENA_CONFIG } from './config.js';
import { getLavaMap } from './maps.js';
import { createArenaWorld, spawnWizard } from './world.js';

const DT = 1 / 30;

/** Classic arena: platform centered at (800, 800) with radius 520. */
function setup(difficulty: BotDifficulty, random: () => number = () => 0.5) {
  const teams = new Teams(
    [
      { id: 'bot', name: 'Bot', color: 0 },
      { id: 'foe', name: 'Foe', color: 0 },
    ],
    { ...FRIENDLY_FIRE.full },
  );
  const world = createArenaWorld(getLavaMap('classic'), LAVA_ARENA_CONFIG, teams, 1);
  const wizard = (x: number, y: number, teamId: string, spells: string[]): Unit => {
    const u = spawnWizard(world, { pos: { x, y }, teamId });
    spells.forEach((id, slot) => world.abilities.grant(u, slot, id));
    return u;
  };
  const brain = new LavaBot({ platformRegionId: 'platform', difficulty, random });
  /** Run like the server does: the bot thinks, its command is applied, the world steps. */
  const play = (me: Unit, seconds: number) => {
    const log: Entry[] = [];
    for (let i = 0; i < Math.round(seconds / DT); i++) {
      const cmd = brain.think(world, me);
      if (cmd) {
        log.push({ time: world.time, cmd, pos: { ...me.pos } });
        if (cmd.type === 'cast') world.abilities.cast(me, cmd.slot, cmd.target);
        else if (cmd.type === 'move') world.commandMove(me, { x: cmd.x, y: cmd.y });
      }
      world.step(DT);
    }
    return log;
  };
  return { world, wizard, brain, play };
}

/** A command the bot gave, when, and where it stood. */
interface Entry {
  time: number;
  cmd: Command;
  pos: Vec2;
}

const casts = (log: Entry[], slot: number) =>
  log.filter((e) => e.cmd.type === 'cast' && e.cmd.slot === slot);

describe('LavaBot', () => {
  it('walks back toward the middle when it gets near the edge', () => {
    const { world, wizard, brain } = setup(BOT_DIFFICULTY.normal);
    const me = wizard(1290, 800, 'bot', ['fireball']); // 490 from the center
    const cmd = brain.think(world, me);
    expect(cmd?.type).toBe('move');
    if (cmd?.type === 'move') expect(cmd.x).toBeLessThan(1290);
  });

  it('heads back for the platform when thrown far off the map', () => {
    const { world, wizard, brain } = setup(BOT_DIFFICULTY.normal);
    const me = wizard(2600, 800, 'bot', ['fireball']); // way past the map's right edge
    expect(me.pos.x).toBe(2600); // nothing pulled it back in
    const cmd = brain.think(world, me);
    expect(cmd?.type).toBe('move');
    if (cmd?.type === 'move') {
      expect(cmd.x).toBeLessThan(800 + 520); // onto the platform (center 800, radius 520)
      expect(world.terrain.isHazard({ x: cmd.x, y: cmd.y })).toBe(false);
    }
  });

  it('walks out of a lava lake to the nearest solid ground, and around lakes', () => {
    const { world, wizard, brain, play } = setup(BOT_DIFFICULTY.normal);
    world.terrain.setRegions([
      {
        id: 'platform',
        terrain: 'ground',
        shape: { type: 'circle', center: { x: 800, y: 800 }, radius: 520 },
      },
      { terrain: 'lava', shape: { type: 'circle', center: { x: 800, y: 800 }, radius: 120 } },
    ]);
    const me = wizard(830, 800, 'bot', ['fireball']); // in the middle lake
    const cmd = brain.think(world, me);
    expect(cmd?.type).toBe('move');
    if (cmd?.type === 'move') expect(world.terrain.isHazard({ x: cmd.x, y: cmd.y })).toBe(false);
    // Once out, it never picks a spot it would have to wade through lava to reach.
    me.pos = { x: 1100, y: 800 };
    for (const { cmd: c, pos } of play(me, 5)) {
      if (c.type !== 'move') continue;
      for (let t = 0.05; t <= 1; t += 0.05) {
        const p = { x: pos.x + (c.x - pos.x) * t, y: pos.y + (c.y - pos.y) * t };
        expect(world.terrain.isHazard(p)).toBe(false);
      }
    }
  });

  it('finds its way off an island across the only bridge, never touching lava', () => {
    let s = 7;
    const random = () => (s = (s * 16807) % 2147483647) / 2147483647;
    const { world, wizard, play } = setup(BOT_DIFFICULTY.normal, random);
    const c = { x: 800, y: 800 };
    world.terrain.setRegions([
      { id: 'platform', terrain: 'ground', shape: { type: 'circle', center: c, radius: 520 } },
      { terrain: 'lava', shape: { type: 'circle', center: c, radius: 300 } }, // the moat
      { terrain: 'ground', shape: { type: 'circle', center: c, radius: 100 } }, // the island
      {
        terrain: 'ground', // one bridge, to the north
        shape: {
          type: 'polygon',
          points: [
            { x: 755, y: 470 },
            { x: 845, y: 470 },
            { x: 845, y: 720 },
            { x: 755, y: 720 },
          ],
        },
      },
    ]);
    const me = wizard(800, 830, 'bot', ['shockwave']); // on the island, south side
    wizard(1290, 800, 'foe', ['fireball']); // on the outer ring, east
    let reachedRing = false;
    for (let i = 0; i < 12 * 30; i++) {
      play(me, 1 / 30);
      expect(world.terrain.isHazard(me.pos)).toBe(false);
      if (Math.hypot(me.pos.x - c.x, me.pos.y - c.y) > 310) reachedRing = true;
    }
    expect(reachedRing).toBe(true);
  });

  it('only blinks out of the lava once it has had time to notice', () => {
    const { wizard, play } = setup(BOT_DIFFICULTY.hard);
    const me = wizard(1340, 800, 'bot', ['fireball', 'blink']); // in the lava
    const log = play(me, 1);
    expect(log[0]?.cmd.type).toBe('move'); // first it just walks
    const blink = casts(log, 1)[0];
    expect(blink).toBeDefined();
    expect(blink!.time).toBeGreaterThanOrEqual(BOT_DIFFICULTY.hard.reaction - DT);
  });

  it('can’t answer a blink into range faster than its reaction time', () => {
    const d = BOT_DIFFICULTY.normal;
    const { wizard, play } = setup(d);
    const me = wizard(400, 800, 'bot', ['fireball', 'blink', 'shockwave']);
    const foe = wizard(1250, 800, 'foe', ['fireball']); // out of reach
    play(me, 1);
    // The foe blinks right next to the bot...
    foe.pos = { x: me.pos.x + 60, y: me.pos.y };
    const log = play(me, 1);
    const shock = casts(log, 2)[0];
    expect(shock).toBeDefined();
    const after = shock!.time - (1 - DT); // seconds after the blink (play() advanced 1 s first)
    expect(after).toBeGreaterThanOrEqual(d.reaction - DT);
    expect(after).toBeLessThan(d.reaction + d.thinkEvery * 1.25 + 0.1);
  });

  it('blinks to the inner side of an enemy and Shockwaves them toward the lava', () => {
    const d = BOT_DIFFICULTY.hard;
    const { wizard, play } = setup(d, () => 0.05);
    const me = wizard(600, 800, 'bot', ['blink', 'shockwave']);
    const foe = wizard(950, 800, 'foe', []); // right of the center (800, 800)
    const log = play(me, 1.5);
    const blink = casts(log, 0)[0];
    const shock = casts(log, 1)[0];
    expect(blink).toBeDefined();
    const at = blink!.cmd.type === 'cast' ? blink!.cmd.target : null;
    if (at?.kind !== 'point') throw new Error('expected a point target');
    expect(at.x).toBeLessThan(950); // between the foe and the middle
    expect(Math.abs(at.x - 950)).toBeLessThan(80);
    expect(shock).toBeDefined();
    expect(shock!.time - blink!.time).toBeCloseTo(d.comboDelay, 1);
    expect(foe.knockbackVel.x).toBeGreaterThan(0); // thrown outward
  });

  it('goes for the combo rarely on Easy, sometimes on Normal, and constantly on Hard', () => {
    const rng = new Rng(42);
    const tries = (d: BotDifficulty): number => {
      let combos = 0;
      for (let i = 0; i < 20; i++) {
        const { wizard, play } = setup(d, () => rng.next());
        const me = wizard(600, 800, 'bot', ['blink', 'shockwave']);
        wizard(950, 800, 'foe', []); // within a blink, out of Shockwave range
        if (casts(play(me, 3), 0).length > 0) combos++;
      }
      return combos;
    };
    const easy = tries(BOT_DIFFICULTY.easy);
    const normal = tries(BOT_DIFFICULTY.normal);
    const hard = tries(BOT_DIFFICULTY.hard);
    expect(easy).toBeLessThanOrEqual(4);
    expect(normal).toBeGreaterThan(easy);
    expect(hard).toBeGreaterThan(normal);
    expect(hard).toBeGreaterThanOrEqual(17);
  });

  it('aims worse on Easy than on Hard', () => {
    const aimError = (d: BotDifficulty) => {
      const { wizard, play } = setup(d, () => 0.99); // worst-case error every time
      const me = wizard(600, 800, 'bot', ['fireball']);
      const foe = wizard(900, 800, 'foe', ['fireball']);
      const shot = casts(play(me, 1.5), 0)[0];
      expect(shot).toBeDefined();
      const target = shot!.cmd.type === 'cast' ? shot!.cmd.target : null;
      if (target?.kind !== 'point') throw new Error('expected a point target');
      const from = shot!.pos; // where the bot stood when it cast
      return Math.abs(angleOf(sub(target, from)) - angleOf(sub(foe.pos, from)));
    };
    expect(aimError(BOT_DIFFICULTY.hard)).toBeLessThan(0.1);
    expect(aimError(BOT_DIFFICULTY.easy)).toBeGreaterThan(0.25);
  });

  it('shields a projectile it saw coming, in time', () => {
    const { world, wizard, play } = setup(BOT_DIFFICULTY.hard);
    const me = wizard(600, 800, 'bot', ['spell-shield']);
    const foe = wizard(1050, 800, 'foe', ['fireball']);
    world.abilities.cast(foe, 0, { kind: 'point', x: 600, y: 800 });
    const log = play(me, 1.5);
    expect(casts(log, 0)[0]?.time).toBeGreaterThanOrEqual(BOT_DIFFICULTY.hard.reaction - DT);
    expect(me.hp).toBe(me.maxHp); // reflected back...
    expect(foe.hp).toBeLessThan(foe.maxHp); // ...into its caster
  });

  it('ignores enemies it can’t see, and does nothing while frozen', () => {
    const { world, wizard, play } = setup(BOT_DIFFICULTY.hard);
    const me = wizard(600, 800, 'bot', ['fireball']);
    const ghost = wizard(800, 800, 'foe', ['fireball']);
    world.addStatus(ghost, { id: 'invisibility', duration: 5, tags: ['hidden'] });
    expect(casts(play(me, 1), 0)).toHaveLength(0);

    me.frozen = true;
    world.removeStatus(ghost, 'invisibility');
    expect(play(me, 1)).toHaveLength(0);
  });
});
