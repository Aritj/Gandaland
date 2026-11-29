import { describe, expect, it } from 'vitest';
import { FRIENDLY_FIRE, Teams, type Unit } from '@gandaland/engine';
import { LavaBot } from './bot.js';
import { LAVA_ARENA_CONFIG } from './config.js';
import { getLavaMap } from './maps.js';
import { createArenaWorld, spawnWizard } from './world.js';

/** Classic arena: platform centered at (800, 800) with radius 520. */
function setup() {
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
  const brain = new LavaBot({ platformRegionId: 'platform', skill: 1, random: () => 0.5 });
  return { world, wizard, brain };
}

describe('LavaBot', () => {
  it('heads back to the middle when it gets near the edge', () => {
    const { world, wizard, brain } = setup();
    const me = wizard(1250, 800, 'bot', ['fireball']); // 450 from the center
    const cmd = brain.think(world, me);
    expect(cmd?.type).toBe('move');
    if (cmd?.type === 'move') expect(cmd.x).toBeLessThan(1250);
  });

  it('blinks home when it is knocked into the lava', () => {
    const { world, wizard, brain } = setup();
    const me = wizard(1340, 800, 'bot', ['fireball', 'blink']);
    const cmd = brain.think(world, me);
    expect(cmd).toMatchObject({ type: 'cast', slot: 1, target: { kind: 'point' } });
  });

  it('fireballs an enemy in range, and shockwaves one up close', () => {
    const { world, wizard, brain } = setup();
    const me = wizard(700, 800, 'bot', ['fireball', 'blink', 'shockwave']);
    const foe = wizard(1000, 800, 'foe', ['fireball']);
    const shot = brain.think(world, me);
    expect(shot).toMatchObject({ type: 'cast', slot: 0, target: { kind: 'point', y: 800 } });

    foe.pos = { x: 800, y: 800 };
    world.time += 1; // past the bot's think delay
    expect(brain.think(world, me)).toMatchObject({ type: 'cast', slot: 2 });
  });

  it('moves into position when nothing is ready, and does nothing while frozen', () => {
    const { world, wizard, brain } = setup();
    const me = wizard(700, 800, 'bot', ['fireball']);
    wizard(1300, 800, 'foe', ['fireball']); // out of range
    expect(brain.think(world, me)?.type).toBe('move');
    me.frozen = true;
    world.time += 1;
    expect(brain.think(world, me)).toBeNull();
  });
});
