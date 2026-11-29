import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { supportsTeamLayout } from '@gandaland/engine';
import { LAVA_ARENA_CONFIG } from './config.js';
import { lavaArenaDefinition, lavaArenaSettings } from './definition.js';
import { LAVA_MAPS, lavaMapProblems, loadLavaMap } from './maps.js';
import { createArenaWorld, shrinkPlatform, spawnWizard } from './world.js';

const mapsDir = fileURLToPath(new URL('../maps/', import.meta.url));
const mapFiles = readdirSync(mapsDir).filter((f) => f.endsWith('.json'));

describe('Lava Arena maps', () => {
  it.each(mapFiles)('%s is a valid Lava Arena map', (file) => {
    const json: unknown = JSON.parse(readFileSync(mapsDir + file, 'utf8'));
    const map = loadLavaMap(json);
    expect(`${map.id}.json`).toBe(file);
    // Must support FFA up to 8 players and the common team formats.
    for (const layout of [
      [1, 1],
      [1, 1, 1, 1, 1, 1, 1, 1],
      [2, 2],
      [3, 3],
      [2, 2, 2],
      [2, 2, 2, 2],
    ]) {
      expect(supportsTeamLayout(map.spawns, layout)).toBe(true);
    }
  });

  it('registers every map file', () => {
    expect(LAVA_MAPS.map((m) => `${m.id}.json`).sort()).toEqual([...mapFiles].sort());
  });

  it('reports missing platform / lava', () => {
    const map = { ...LAVA_MAPS[0]!, regions: [], terrain: { rock: LAVA_MAPS[0]!.terrain.ground! } };
    expect(lavaMapProblems(map)).toHaveLength(2);
  });
});

describe('Lava Arena settings', () => {
  it('labels formats and builds team configs', () => {
    const ffa = lavaArenaSettings.defaults;
    expect(lavaArenaDefinition.formatLabel(ffa)).toBe('FFA');
    expect(lavaArenaDefinition.teamConfig(ffa).format).toBe('ffa');

    const parsed = lavaArenaSettings.parse({ format: 'teams', teamCount: 3, teamSize: 2 });
    if (!parsed.ok) throw new Error(parsed.error);
    expect(lavaArenaDefinition.formatLabel(parsed.value)).toBe('2v2v2');
    const cfg = lavaArenaDefinition.teamConfig(parsed.value);
    expect(cfg.teams).toHaveLength(3);
    expect(cfg.friendlyFire).toEqual({ collide: true, damage: false, knockback: true });
  });

  it('rejects more players than the mode supports', () => {
    expect(lavaArenaSettings.parse({ format: 'teams', teamCount: 4, teamSize: 4 }).ok).toBe(false);
    expect(lavaArenaSettings.parse({ format: 'teams', teamCount: 4, teamSize: 2 }).ok).toBe(true);
  });

  it('offers every bundled map', () => {
    const mapField = lavaArenaSettings.fields.find((f) => f.key === 'map');
    expect(mapField?.kind === 'select' && mapField.options.map((o) => o.value)).toEqual(
      LAVA_MAPS.map((m) => m.id),
    );
  });
});

describe('Lava Arena world', () => {
  it('uses config lava damage, not the map value', () => {
    const config = {
      ...LAVA_ARENA_CONFIG,
      lava: { ...LAVA_ARENA_CONFIG.lava, damagePerSecond: 50 },
    };
    const world = createArenaWorld(LAVA_MAPS[0]!, config);
    const w = spawnWizard(world, { pos: { x: 40, y: 40 }, teamId: 'a' }, config);
    for (let i = 0; i < 30; i++) world.step(1 / 30);
    expect(w.hp).toBeCloseTo(50, 0);
  });

  it('shrinks the platform down to the minimum radius', () => {
    const world = createArenaWorld(LAVA_MAPS[0]!);
    const first = shrinkPlatform(world);
    expect(first).toBeCloseTo(520 * 0.9);
    let r = first;
    for (let i = 0; i < 50; i++) r = shrinkPlatform(world);
    expect(r).toBe(LAVA_ARENA_CONFIG.platform.minRadius);
  });
});
