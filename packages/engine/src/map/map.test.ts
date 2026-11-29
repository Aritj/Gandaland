import { describe, expect, it } from 'vitest';
import { testMap } from '../test-utils.js';
import { containsPoint, signedDistance } from './geometry.js';
import { MapValidationError, parseMap } from './map-schema.js';
import { computeSpawnPoints, supportsTeamLayout } from './spawns.js';
import { Terrain } from './terrain.js';
import { distance } from '../math/vec2.js';

describe('map schema', () => {
  it('fills defaults', () => {
    const map = testMap();
    expect(map.obstacles).toEqual([]);
    expect(map.terrain.ground?.damagePerSecond).toBe(0);
    expect(map.terrain.ground?.impassable).toBe(false);
  });

  it('rejects unknown terrain references', () => {
    expect(() => testMap({ background: 'nope' })).toThrow(MapValidationError);
    expect(() =>
      testMap({
        regions: [
          { terrain: 'missing', shape: { type: 'circle', center: { x: 0, y: 0 }, radius: 1 } },
        ],
      }),
    ).toThrow(/unknown terrain "missing"/);
  });

  it('rejects duplicate region ids', () => {
    const shape = { type: 'circle' as const, center: { x: 0, y: 0 }, radius: 1 };
    expect(() =>
      testMap({
        regions: [
          { id: 'a', terrain: 'ground', shape },
          { id: 'a', terrain: 'ground', shape },
        ],
      }),
    ).toThrow(/duplicate region id/);
  });

  it('rejects junk input and absurd sizes', () => {
    expect(() => parseMap(null)).toThrow(MapValidationError);
    expect(() => parseMap({ formatVersion: 2 })).toThrow(MapValidationError);
    expect(() => testMap({ size: { width: 1e9, height: 100 } })).toThrow(MapValidationError);
  });
});

describe('geometry', () => {
  it('computes signed distance for circles, rects and polygons', () => {
    const circle = { type: 'circle' as const, center: { x: 0, y: 0 }, radius: 10 };
    expect(signedDistance(circle, { x: 15, y: 0 }).distance).toBeCloseTo(5);
    expect(signedDistance(circle, { x: 5, y: 0 }).distance).toBeCloseTo(-5);

    const rect = { type: 'rect' as const, center: { x: 0, y: 0 }, width: 20, height: 10 };
    expect(signedDistance(rect, { x: 13, y: 0 })).toEqual({ distance: 3, normal: { x: 1, y: 0 } });
    expect(signedDistance(rect, { x: 0, y: -4 }).distance).toBeCloseTo(-1);
    expect(signedDistance(rect, { x: 0, y: -4 }).normal).toEqual({ x: 0, y: -1 });

    const tri = {
      type: 'polygon' as const,
      points: [
        { x: 0, y: 0 },
        { x: 10, y: 0 },
        { x: 0, y: 10 },
      ],
    };
    expect(containsPoint(tri, { x: 2, y: 2 })).toBe(true);
    expect(containsPoint(tri, { x: 8, y: 8 })).toBe(false);
    const inside = signedDistance(tri, { x: 2, y: 1 });
    expect(inside.distance).toBeCloseTo(-1);
    expect(inside.normal.y).toBeCloseTo(-1); // nearest edge is y=0, push out downward
  });
});

describe('terrain', () => {
  it('samples the last containing region, else the background', () => {
    const terrain = new Terrain(testMap());
    expect(terrain.sample({ x: 500, y: 500 }).id).toBe('ground');
    expect(terrain.sample({ x: 50, y: 50 }).id).toBe('lava');
  });

  it('bumps its version when changed', () => {
    const terrain = new Terrain(testMap());
    const v = terrain.version;
    terrain.setRegionShape('platform', {
      type: 'circle',
      center: { x: 500, y: 500 },
      radius: 100,
    });
    expect(terrain.version).toBe(v + 1);
    expect(terrain.sample({ x: 500, y: 650 }).id).toBe('lava');
  });

  it('does not mutate the map definition', () => {
    const map = testMap();
    const terrain = new Terrain(map);
    terrain.setTypeProps('lava', { damagePerSecond: 99 });
    terrain.setRegionShape('platform', { type: 'circle', center: { x: 0, y: 0 }, radius: 1 });
    expect(map.terrain.lava?.damagePerSecond).toBe(10);
    expect(map.regions[0]?.shape).toMatchObject({ radius: 300 });
  });
});

describe('spawns', () => {
  const ring = testMap().spawns;

  it('places FFA players evenly on the ring', () => {
    const pts = computeSpawnPoints(ring, [1, 1, 1, 1]).map((t) => t[0]!);
    for (const p of pts) expect(distance(p, { x: 500, y: 500 })).toBeCloseTo(200);
    const d01 = distance(pts[0]!, pts[1]!);
    const d12 = distance(pts[1]!, pts[2]!);
    expect(d01).toBeCloseTo(d12);
  });

  it('groups teammates and separates teams', () => {
    const [a, b] = computeSpawnPoints(ring, [2, 2]);
    const mates = distance(a![0]!, a![1]!);
    const foes = distance(a![0]!, b![0]!);
    expect(mates).toBeLessThan(80);
    expect(foes).toBeGreaterThan(300);
  });

  it('uses fixed layouts by team count', () => {
    const map = testMap({
      spawns: {
        type: 'fixed',
        layouts: [
          {
            teams: 2,
            points: [[{ x: 1, y: 1 }], [{ x: 9, y: 9 }]],
          },
        ],
      },
    });
    expect(computeSpawnPoints(map.spawns, [1, 1])).toEqual([[{ x: 1, y: 1 }], [{ x: 9, y: 9 }]]);
    expect(supportsTeamLayout(map.spawns, [1, 1, 1])).toBe(false);
    expect(supportsTeamLayout(map.spawns, [2, 1])).toBe(false);
  });
});
