import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { playerSpawnPoints, supportsTeamLayout } from '@gandaland/engine';
import { LAVA_ARENA_CONFIG } from './config.js';
import { lavaArenaDefinition, lavaArenaSettings } from './definition.js';
import { RANDOM_MAP_ID, generateLavaLayout, generateLavaMap } from './map-gen.js';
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

  it('offers Random (the default) and every bundled map', () => {
    const mapField = lavaArenaSettings.fields.find((f) => f.key === 'map');
    expect(mapField?.kind === 'select' && mapField.options.map((o) => o.value)).toEqual([
      RANDOM_MAP_ID,
      ...LAVA_MAPS.map((m) => m.id),
    ]);
    expect(lavaArenaSettings.defaults.map).toBe(RANDOM_MAP_ID);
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

  it('shrinks the whole layout toward the middle, not just the platform', () => {
    const world = createArenaWorld(generateLavaMap(3));
    const radii = () =>
      world.terrain.regions.map((r) => (r.shape.type === 'circle' ? r.shape.radius : 0));
    const before = radii();
    shrinkPlatform(world);
    radii().forEach((r, i) => expect(r).toBeCloseTo((before[i] ?? 0) * 0.9));
  });
});

describe('Random maps', () => {
  const seeds = Array.from({ length: 40 }, (_, i) => i + 1);

  it('are valid Lava Arena maps, the same for the same seed', () => {
    for (const seed of seeds) {
      const map = generateLavaMap(seed);
      expect(lavaMapProblems(map), `seed ${seed}`).toEqual([]);
      expect(generateLavaMap(seed)).toEqual(map);
    }
    expect(generateLavaMap(1)).not.toEqual(generateLavaMap(2));
  });

  it('are rotationally symmetric', () => {
    for (const seed of seeds.slice(0, 12)) {
      const layout = generateLavaLayout(seed);
      const n = layout.symmetry ?? 1;
      const world = createArenaWorld(generateLavaMap(seed));
      let same = 0;
      let total = 0;
      for (let i = 0; i < 400; i++) {
        const a = (i * 2.399) % (Math.PI * 2);
        const d = 30 + ((i * 37) % 520);
        const p = { x: 800 + Math.cos(a) * d, y: 800 + Math.sin(a) * d };
        const a2 = a + (Math.PI * 2) / n;
        const q = { x: 800 + Math.cos(a2) * d, y: 800 + Math.sin(a2) * d };
        total++;
        if (world.terrain.sample(p).id === world.terrain.sample(q).id) same++;
      }
      expect(same / total, `seed ${seed}`).toBeGreaterThan(0.98); // edges may round differently
    }
  });

  it('put breakable 200 hp boulders only on solid ground', () => {
    let boulders = 0;
    for (const seed of seeds) {
      const world = createArenaWorld(generateLavaMap(seed));
      for (const o of world.obstacles()) {
        boulders++;
        expect(o.hp).toBe(LAVA_ARENA_CONFIG.boulders.hp);
        expect(world.terrain.isHazard(o.pos)).toBe(false);
      }
    }
    expect(boulders).toBeGreaterThan(0);
  });

  it('give every player a safe spawn, even with 8 players', () => {
    const players = Array.from({ length: 8 }, (_, i) => ({
      id: `p${i}`,
      name: `P${i}`,
      teamId: `t${i}`,
      color: 0,
    }));
    const ctx = {
      players,
      teams: players.map((p) => ({ id: p.teamId, name: p.name, color: 0 })),
      friendlyFire: { collide: true, damage: true, knockback: true },
      seed: 1,
    };
    for (const seed of seeds) {
      const world = createArenaWorld(generateLavaMap(seed));
      for (const pos of playerSpawnPoints(world, ctx).values()) {
        expect(world.terrain.isHazard(pos), `seed ${seed}`).toBe(false);
        expect(world.obstaclesInRadius(pos, 20)).toHaveLength(0);
      }
    }
  });
});
